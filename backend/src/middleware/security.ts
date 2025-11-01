import { Request, Response, NextFunction } from 'express'
import helmet from 'helmet'
import DOMPurify from 'isomorphic-dompurify'
import validator from 'validator'
import { serverConfig } from '@/config/server'
import { logger } from '@/utils/logger'
import { securityMonitor, SecurityEventType } from '@/utils/security-monitor'

// Enhanced helmet configuration for luxury wine e-commerce
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com', 'https://fonts.gstatic.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'https://fonts.googleapis.com'],
      imgSrc: ["'self'", 'data:', 'https:', 'blob:', 'https://*.amazonaws.com', 'https://*.cloudfront.net'],
      scriptSrc: ["'self'", "'unsafe-eval'", 'https://js.stripe.com', 'https://checkout.stripe.com'],
      connectSrc: [
        "'self'", 
        'https://api.coingate.com', 
        'https://api.bitpay.com',
        'https://api.stripe.com',
        'https://checkout.stripe.com',
        'wss://ws.blockchain.info'
      ],
      frameSrc: ["'self'", 'https://js.stripe.com', 'https://hooks.stripe.com'],
      objectSrc: ["'none'"],
      baseUri: ["'self'"],
      formAction: ["'self'"],
      upgradeInsecureRequests: serverConfig.nodeEnv === 'production' ? [] : null,
    },
  },
  crossOriginEmbedderPolicy: false, // Allow embedding for payment processors
  hsts: {
    maxAge: 31536000, // 1 year
    includeSubDomains: true,
    preload: true,
  },
  noSniff: true,
  frameguard: { action: 'deny' },
  xssFilter: true,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
  permittedCrossDomainPolicies: false,
  hidePoweredBy: true,
})

// Enhanced input sanitization middleware with security monitoring
export const sanitizeInput = (req: Request, res: Response, next: NextFunction): void => {
  const clientIP = getClientIP(req)
  
  // Check if IP is blocked (async operation)
  securityMonitor.isIPBlocked(clientIP)
    .then(isBlocked => {
      if (isBlocked) {
        logger.warn('Blocked IP attempted access:', { ip: clientIP, url: req.url })
        res.status(403).json({
          success: false,
          error: {
            code: 'IP_BLOCKED',
            message: 'Access denied',
            timestamp: new Date().toISOString()
          }
        })
        return
      }
      
      // Continue with sanitization if IP is not blocked
      performSanitization()
    })
    .catch(error => {
      logger.error('Failed to check IP block status:', error)
      // Continue with sanitization even if IP check fails
      performSanitization()
    })

  function performSanitization(): void {
    try {
      // Sanitize request body
      if (req.body && typeof req.body === 'object') {
        req.body = sanitizeObject(req.body, req)
      }

      // Sanitize query parameters
      if (req.query && typeof req.query === 'object') {
        req.query = sanitizeObject(req.query, req)
      }

      // Sanitize URL parameters
      if (req.params && typeof req.params === 'object') {
        req.params = sanitizeObject(req.params, req)
      }

      next()
    } catch (error) {
      logger.error('Input sanitization error:', error)
      
      // Log security event for sanitization failure (async)
      securityMonitor.logSuspiciousRequest(req, 'Input sanitization failed').catch(logError => {
        logger.error('Failed to log security event:', logError)
      })
      
      res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_INPUT',
          message: 'Invalid input detected',
          timestamp: new Date().toISOString()
        }
      })
    }
  }
}

// Enhanced sanitization function with comprehensive security measures and monitoring
function sanitizeObject(obj: any, req?: Request): any {
  if (obj === null || obj === undefined) {
    return obj
  }

  if (Array.isArray(obj)) {
    return obj.map(item => sanitizeObject(item, req))
  }

  if (typeof obj === 'string') {
    // Check for XSS attempts before sanitization
    if (containsXSSAttempt(obj) && req) {
      securityMonitor.logXSSAttempt(req, obj).catch(error => {
        logger.error('Failed to log XSS attempt:', error)
      })
    }

    // Use DOMPurify for HTML sanitization
    let sanitized = DOMPurify.sanitize(obj, { 
      ALLOWED_TAGS: [],
      ALLOWED_ATTR: [],
      KEEP_CONTENT: true
    })

    // Additional sanitization for common attack vectors
    sanitized = sanitized
      .replace(/javascript:/gi, '')
      .replace(/vbscript:/gi, '')
      .replace(/on\w+\s*=/gi, '')
      .replace(/data:text\/html/gi, '')
      .replace(/data:application\/javascript/gi, '')

    // Validate and escape SQL injection attempts
    if (containsSqlInjection(sanitized)) {
      if (req) {
        securityMonitor.logSQLInjectionAttempt(req, sanitized).catch(error => {
          logger.error('Failed to log SQL injection attempt:', error)
        })
      }
      throw new Error('Potential SQL injection detected')
    }

    return sanitized
  }

  if (typeof obj === 'object') {
    const sanitizedObj: any = {}
    for (const key in obj) {
      if (obj.hasOwnProperty(key)) {
        // Sanitize the key itself
        const sanitizedKey = validator.escape(key)
        sanitizedObj[sanitizedKey] = sanitizeObject(obj[key], req)
      }
    }
    return sanitizedObj
  }

  return obj
}

// SQL injection detection
function containsSqlInjection(input: string): boolean {
  const sqlPatterns = [
    /(\b(SELECT|INSERT|UPDATE|DELETE|DROP|CREATE|ALTER|EXEC|UNION|SCRIPT)\b)/gi,
    /(--|\/\*|\*\/|;|'|"|`)/g,
    /(\bOR\b|\bAND\b).*?[=<>]/gi,
    /\b(WAITFOR|DELAY)\b/gi,
    /\b(XP_|SP_)\w+/gi,
    /\b(INFORMATION_SCHEMA|SYSOBJECTS|SYSCOLUMNS)\b/gi,
    /\b(LOAD_FILE|INTO\s+OUTFILE|INTO\s+DUMPFILE)\b/gi
  ]

  return sqlPatterns.some(pattern => pattern.test(input))
}

// XSS attempt detection
function containsXSSAttempt(input: string): boolean {
  const xssPatterns = [
    /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
    /<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi,
    /<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi,
    /<embed\b[^<]*(?:(?!<\/embed>)<[^<]*)*<\/embed>/gi,
    /javascript:/gi,
    /vbscript:/gi,
    /on\w+\s*=/gi,
    /<img[^>]+src[^>]*javascript:/gi,
    /<svg[^>]*onload[^>]*>/gi,
    /data:text\/html/gi,
    /expression\s*\(/gi
  ]

  return xssPatterns.some(pattern => pattern.test(input))
}

// Helper function to get client IP
function getClientIP(req: Request): string {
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

// Enhanced request logging middleware
export const requestLogger = (req: Request, res: Response, next: NextFunction): void => {
  const start = Date.now()
  const requestId = generateRequestId()
  
  // Add request ID to request object for tracking
  req.requestId = requestId

  res.on('finish', () => {
    const duration = Date.now() - start
    const logData = {
      requestId,
      method: req.method,
      url: req.url,
      statusCode: res.statusCode,
      duration: `${duration}ms`,
      ip: getClientIP(req),
      userAgent: req.get('User-Agent'),
      userId: (req as any).user?.id || 'anonymous',
      timestamp: new Date().toISOString(),
      contentLength: res.get('Content-Length') || '0',
      referer: req.get('Referer') || 'direct',
    }

    // Enhanced logging based on status code and endpoint sensitivity
    if (res.statusCode >= 500) {
      logger.error('Server error:', logData)
    } else if (res.statusCode >= 400) {
      logger.warn('Client error:', logData)
    } else if (isFinancialEndpoint(req.url)) {
      logger.info('Financial transaction:', logData)
    } else {
      logger.debug('Request completed:', logData)
    }
  })

  next()
}

// Audit logging middleware for financial transactions
export const auditLogger = (req: Request, res: Response, next: NextFunction): void => {
  // Only audit financial and sensitive operations
  if (!isAuditableEndpoint(req.url, req.method)) {
    return next()
  }

  const auditData = {
    requestId: req.requestId || generateRequestId(),
    action: getActionFromEndpoint(req.url, req.method),
    userId: (req as any).user?.id || 'anonymous',
    ip: getClientIP(req),
    userAgent: req.get('User-Agent'),
    timestamp: new Date().toISOString(),
    endpoint: req.url,
    method: req.method,
    requestBody: sanitizeAuditData(req.body),
    sessionId: req.sessionID,
  }

  // Store original res.json to capture response data
  const originalJson = res.json
  res.json = function(body: any) {
    // Log the audit trail
    const completeAuditData = {
      ...auditData,
      statusCode: res.statusCode,
      responseBody: sanitizeAuditData(body),
      success: res.statusCode < 400,
    }

    // Use structured logging for audit trails
    logger.audit('Financial transaction audit:', completeAuditData)

    // Call original json method
    return originalJson.call(this, body)
  }

  next()
}

// Helper functions for audit logging
function generateRequestId(): string {
  return `req_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`
}

function isFinancialEndpoint(url: string): boolean {
  const financialPatterns = [
    /\/api\/payments/,
    /\/api\/orders/,
    /\/api\/cart/,
    /\/api\/crypto/,
    /\/api\/nft/,
    /\/api\/private-sales/,
    /\/api\/affiliate/,
  ]
  return financialPatterns.some(pattern => pattern.test(url))
}

function isAuditableEndpoint(url: string, method: string): boolean {
  // Audit all financial endpoints and sensitive operations
  if (isFinancialEndpoint(url)) return true
  
  // Audit authentication operations
  if (url.includes('/api/auth') && ['POST', 'PUT', 'DELETE'].includes(method)) return true
  
  // Audit admin operations
  if (url.includes('/api/admin')) return true
  
  // Audit user data modifications
  if (url.includes('/api/users') && ['POST', 'PUT', 'DELETE'].includes(method)) return true
  
  return false
}

function getActionFromEndpoint(url: string, method: string): string {
  const pathSegments = url.split('/').filter(Boolean)
  const resource = pathSegments[pathSegments.length - 1] || 'unknown'
  
  const actionMap: Record<string, string> = {
    GET: 'read',
    POST: 'create',
    PUT: 'update',
    PATCH: 'update',
    DELETE: 'delete',
  }
  
  return `${actionMap[method] || method.toLowerCase()}_${resource}`
}

function sanitizeAuditData(data: any): any {
  if (!data || typeof data !== 'object') return data
  
  const sensitiveFields = [
    'password', 'token', 'secret', 'key', 'privateKey',
    'cardNumber', 'cvv', 'ssn', 'socialSecurityNumber',
    'bankAccount', 'routingNumber', 'walletAddress'
  ]
  
  const sanitized = { ...data }
  
  for (const field of sensitiveFields) {
    if (sanitized[field]) {
      sanitized[field] = '[REDACTED]'
    }
  }
  
  return sanitized
}

// CORS configuration
export const corsOptions = {
  origin: (origin: string | undefined, callback: (err: Error | null, allow?: boolean) => void) => {
    // Allow requests with no origin (mobile apps, Postman, etc.)
    if (!origin) return callback(null, true)

    const allowedOrigins = [
      serverConfig.corsOrigin,
      'http://localhost:3000',
      'http://localhost:3001',
      'https://localhost:3000',
      'https://localhost:3001',
    ]

    if (allowedOrigins.includes(origin) || serverConfig.nodeEnv === 'development') {
      callback(null, true)
    } else {
      callback(new Error('Not allowed by CORS'), false)
    }
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
  exposedHeaders: ['X-RateLimit-Limit', 'X-RateLimit-Remaining', 'X-RateLimit-Reset'],
}