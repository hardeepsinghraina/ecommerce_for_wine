import { Request } from 'express'
import { logger } from '@/utils/logger'
import { redisService } from '@/services/redis.service'

export interface SecurityEvent {
  type: SecurityEventType
  severity: SecuritySeverity
  ip: string
  userAgent?: string
  userId?: string
  endpoint?: string
  details?: any
  timestamp: Date
}

export enum SecurityEventType {
  FAILED_LOGIN = 'FAILED_LOGIN',
  SUSPICIOUS_REQUEST = 'SUSPICIOUS_REQUEST',
  RATE_LIMIT_EXCEEDED = 'RATE_LIMIT_EXCEEDED',
  INVALID_TOKEN = 'INVALID_TOKEN',
  SQL_INJECTION_ATTEMPT = 'SQL_INJECTION_ATTEMPT',
  XSS_ATTEMPT = 'XSS_ATTEMPT',
  UNAUTHORIZED_ACCESS = 'UNAUTHORIZED_ACCESS',
  FINANCIAL_ANOMALY = 'FINANCIAL_ANOMALY',
  BRUTE_FORCE_ATTEMPT = 'BRUTE_FORCE_ATTEMPT',
  ACCOUNT_LOCKOUT = 'ACCOUNT_LOCKOUT'
}

export enum SecuritySeverity {
  LOW = 'LOW',
  MEDIUM = 'MEDIUM',
  HIGH = 'HIGH',
  CRITICAL = 'CRITICAL'
}

/**
 * Security monitoring and threat detection system
 */
export class SecurityMonitor {
  private static instance: SecurityMonitor
  private readonly REDIS_PREFIX = 'security:'
  private readonly ALERT_THRESHOLDS: Record<SecurityEventType, number> = {
    [SecurityEventType.FAILED_LOGIN]: 5, // 5 failed attempts
    [SecurityEventType.RATE_LIMIT_EXCEEDED]: 3, // 3 rate limit violations
    [SecurityEventType.SUSPICIOUS_REQUEST]: 10, // 10 suspicious requests
    [SecurityEventType.SQL_INJECTION_ATTEMPT]: 1, // Immediate alert
    [SecurityEventType.XSS_ATTEMPT]: 1, // Immediate alert
    [SecurityEventType.INVALID_TOKEN]: 10, // 10 invalid token attempts
    [SecurityEventType.UNAUTHORIZED_ACCESS]: 5, // 5 unauthorized access attempts
    [SecurityEventType.FINANCIAL_ANOMALY]: 1, // Immediate alert for financial issues
    [SecurityEventType.BRUTE_FORCE_ATTEMPT]: 3, // 3 brute force attempts
    [SecurityEventType.ACCOUNT_LOCKOUT]: 1, // Immediate alert for account lockouts
  }

  private constructor() {}

  public static getInstance(): SecurityMonitor {
    if (!SecurityMonitor.instance) {
      SecurityMonitor.instance = new SecurityMonitor()
    }
    return SecurityMonitor.instance
  }

  /**
   * Log a security event
   */
  public async logSecurityEvent(event: Omit<SecurityEvent, 'timestamp'>): Promise<void> {
    const fullEvent: SecurityEvent = {
      ...event,
      timestamp: new Date()
    }

    try {
      // Log the event
      logger.audit('Security event detected:', fullEvent)

      // Store in Redis for pattern analysis
      await this.storeEventInRedis(fullEvent)

      // Check if this triggers an alert
      await this.checkForAlerts(fullEvent)

      // Perform automatic response if needed
      await this.performAutomaticResponse(fullEvent)

    } catch (error) {
      logger.error('Failed to log security event:', { error, event: fullEvent })
    }
  }

  /**
   * Log failed login attempt
   */
  public async logFailedLogin(req: Request, email?: string): Promise<void> {
    const ip = this.getClientIP(req)
    
    await this.logSecurityEvent({
      type: SecurityEventType.FAILED_LOGIN,
      severity: SecuritySeverity.MEDIUM,
      ip,
      userAgent: req.get('User-Agent') || 'unknown',
      endpoint: req.url,
      details: { email, method: req.method }
    })

    // Check for brute force attempts
    await this.checkBruteForceAttempt(ip, email)
  }

  /**
   * Log suspicious request
   */
  public async logSuspiciousRequest(req: Request, reason: string): Promise<void> {
    await this.logSecurityEvent({
      type: SecurityEventType.SUSPICIOUS_REQUEST,
      severity: SecuritySeverity.MEDIUM,
      ip: this.getClientIP(req),
      userAgent: req.get('User-Agent') || 'unknown',
      userId: (req as any).user?.id,
      endpoint: req.url,
      details: { reason, method: req.method, body: this.sanitizeRequestBody(req.body) }
    })
  }

  /**
   * Log potential SQL injection attempt
   */
  public async logSQLInjectionAttempt(req: Request, suspiciousInput: string): Promise<void> {
    await this.logSecurityEvent({
      type: SecurityEventType.SQL_INJECTION_ATTEMPT,
      severity: SecuritySeverity.CRITICAL,
      ip: this.getClientIP(req),
      userAgent: req.get('User-Agent') || 'unknown',
      userId: (req as any).user?.id,
      endpoint: req.url,
      details: { suspiciousInput, method: req.method }
    })
  }

  /**
   * Log potential XSS attempt
   */
  public async logXSSAttempt(req: Request, suspiciousInput: string): Promise<void> {
    await this.logSecurityEvent({
      type: SecurityEventType.XSS_ATTEMPT,
      severity: SecuritySeverity.HIGH,
      ip: this.getClientIP(req),
      userAgent: req.get('User-Agent') || 'unknown',
      userId: (req as any).user?.id,
      endpoint: req.url,
      details: { suspiciousInput, method: req.method }
    })
  }

  /**
   * Log financial anomaly
   */
  public async logFinancialAnomaly(userId: string, details: any): Promise<void> {
    await this.logSecurityEvent({
      type: SecurityEventType.FINANCIAL_ANOMALY,
      severity: SecuritySeverity.HIGH,
      ip: 'system',
      userId,
      details
    })
  }

  /**
   * Check for brute force attempts
   */
  private async checkBruteForceAttempt(ip: string, email?: string): Promise<void> {
    try {
      const ipKey = `${this.REDIS_PREFIX}failed_login:ip:${ip}`
      const emailKey = email ? `${this.REDIS_PREFIX}failed_login:email:${email}` : null

      // Increment counters
      const ipCount = await redisService.incr(ipKey)
      await redisService.expire(ipKey, 3600) // 1 hour window

      let emailCount = 0
      if (emailKey) {
        emailCount = await redisService.incr(emailKey)
        await redisService.expire(emailKey, 3600)
      }

      // Check thresholds
      if (ipCount >= 10 || emailCount >= 5) {
        await this.logSecurityEvent({
          type: SecurityEventType.BRUTE_FORCE_ATTEMPT,
          severity: SecuritySeverity.CRITICAL,
          ip,
          details: { ipAttempts: ipCount, emailAttempts: emailCount, email }
        })

        // Implement temporary IP blocking
        await this.blockIP(ip, 3600) // Block for 1 hour
      }

    } catch (error) {
      logger.error('Failed to check brute force attempt:', { error, ip, email })
    }
  }

  /**
   * Store security event in Redis for analysis
   */
  private async storeEventInRedis(event: SecurityEvent): Promise<void> {
    try {
      const key = `${this.REDIS_PREFIX}events:${event.type}:${event.ip}`
      const eventData = JSON.stringify(event)
      
      await redisService.lpush(key, eventData)
      await redisService.expire(key, 86400) // Keep for 24 hours
      await redisService.ltrim(key, 0, 99) // Keep only last 100 events

    } catch (error) {
      logger.error('Failed to store security event in Redis:', { error, event })
    }
  }

  /**
   * Check if event triggers security alerts
   */
  private async checkForAlerts(event: SecurityEvent): Promise<void> {
    try {
      const threshold = this.ALERT_THRESHOLDS[event.type]
      if (!threshold) return

      const key = `${this.REDIS_PREFIX}events:${event.type}:${event.ip}`
      const eventCount = await redisService.llen(key)

      if (eventCount >= threshold) {
        logger.error('Security alert triggered:', {
          eventType: event.type,
          ip: event.ip,
          eventCount,
          threshold,
          severity: event.severity
        })

        // In production, this would trigger alerts to security team
        // Examples: Send to SIEM, trigger PagerDuty, send Slack notification
      }

    } catch (error) {
      logger.error('Failed to check security alerts:', { error, event })
    }
  }

  /**
   * Perform automatic security responses
   */
  private async performAutomaticResponse(event: SecurityEvent): Promise<void> {
    try {
      switch (event.type) {
        case SecurityEventType.SQL_INJECTION_ATTEMPT:
        case SecurityEventType.XSS_ATTEMPT:
          // Immediately block IP for critical security events
          await this.blockIP(event.ip, 7200) // Block for 2 hours
          break

        case SecurityEventType.BRUTE_FORCE_ATTEMPT:
          // Block IP for brute force attempts
          await this.blockIP(event.ip, 3600) // Block for 1 hour
          break

        case SecurityEventType.FINANCIAL_ANOMALY:
          // Flag user account for review
          if (event.userId) {
            await this.flagUserForReview(event.userId, event.details)
          }
          break
      }

    } catch (error) {
      logger.error('Failed to perform automatic security response:', { error, event })
    }
  }

  /**
   * Block IP address temporarily
   */
  private async blockIP(ip: string, duration: number): Promise<void> {
    try {
      const key = `${this.REDIS_PREFIX}blocked_ip:${ip}`
      await redisService.setex(key, duration, 'blocked')
      
      logger.warn('IP address blocked:', { ip, duration })

    } catch (error) {
      logger.error('Failed to block IP:', { error, ip, duration })
    }
  }

  /**
   * Check if IP is blocked
   */
  public async isIPBlocked(ip: string): Promise<boolean> {
    try {
      const key = `${this.REDIS_PREFIX}blocked_ip:${ip}`
      const result = await redisService.get(key)
      return result === 'blocked'

    } catch (error) {
      logger.error('Failed to check IP block status:', { error, ip })
      return false
    }
  }

  /**
   * Flag user account for security review
   */
  private async flagUserForReview(userId: string, details: any): Promise<void> {
    try {
      const key = `${this.REDIS_PREFIX}flagged_user:${userId}`
      const flagData = JSON.stringify({
        flaggedAt: new Date().toISOString(),
        reason: 'financial_anomaly',
        details
      })
      
      await redisService.setex(key, 86400 * 7, flagData) // Flag for 7 days
      
      logger.warn('User flagged for security review:', { userId, details })

    } catch (error) {
      logger.error('Failed to flag user for review:', { error, userId, details })
    }
  }

  /**
   * Get security statistics
   */
  public async getSecurityStats(timeframe: number = 3600): Promise<any> {
    try {
      const stats: any = {}
      
      for (const eventType of Object.values(SecurityEventType)) {
        const pattern = `${this.REDIS_PREFIX}events:${eventType}:*`
        const keys = await redisService.keys(pattern)
        
        let totalEvents = 0
        for (const key of keys) {
          const count = await redisService.llen(key)
          totalEvents += count
        }
        
        stats[eventType] = totalEvents
      }

      return stats

    } catch (error) {
      logger.error('Failed to get security statistics:', { error })
      return {}
    }
  }

  /**
   * Helper methods
   */
  private getClientIP(req: Request): string {
    const ip = (
      req.headers['x-forwarded-for'] as string ||
      req.headers['x-real-ip'] as string ||
      req.connection?.remoteAddress ||
      req.socket?.remoteAddress ||
      'unknown'
    )
    const ipString = String(ip || 'unknown')
    return ipString.split(',')[0]?.trim() || 'unknown'
  }

  private sanitizeRequestBody(body: any): any {
    if (!body || typeof body !== 'object') return body

    const sanitized = { ...body }
    const sensitiveFields = ['password', 'token', 'secret', 'key', 'cardNumber', 'cvv']
    
    for (const field of sensitiveFields) {
      if (sanitized[field]) {
        sanitized[field] = '[REDACTED]'
      }
    }
    
    return sanitized
  }
}

// Export singleton instance
export const securityMonitor = SecurityMonitor.getInstance()