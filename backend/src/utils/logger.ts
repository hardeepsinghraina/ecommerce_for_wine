import { serverConfig } from '@/config/server'

export enum LogLevel {
  ERROR = 'ERROR',
  WARN = 'WARN',
  INFO = 'INFO',
  DEBUG = 'DEBUG',
  AUDIT = 'AUDIT',
}

interface LogEntry {
  level: LogLevel
  message: string
  timestamp: string
  context?: any
  error?: Error
}

class Logger {
  private shouldLog(level: LogLevel): boolean {
    if (serverConfig.nodeEnv === 'test') return false
    
    const levels = [LogLevel.ERROR, LogLevel.WARN, LogLevel.INFO, LogLevel.DEBUG]
    const currentLevelIndex = levels.indexOf(LogLevel.INFO) // Default log level
    const messageLevelIndex = levels.indexOf(level)
    
    return messageLevelIndex <= currentLevelIndex
  }

  private formatLog(entry: LogEntry): string {
    const { level, message, timestamp, context, error } = entry
    
    let logMessage = `[${timestamp}] ${level}: ${message}`
    
    if (context) {
      logMessage += `\nContext: ${JSON.stringify(context, null, 2)}`
    }
    
    if (error) {
      logMessage += `\nError: ${error.message}`
      if (serverConfig.nodeEnv === 'development') {
        logMessage += `\nStack: ${error.stack}`
      }
    }
    
    return logMessage
  }

  private log(level: LogLevel, message: string, context?: any, error?: Error): void {
    if (!this.shouldLog(level)) return

    const entry: LogEntry = {
      level,
      message,
      timestamp: new Date().toISOString(),
      ...(context && { context }),
      ...(error && { error }),
    }

    const formattedLog = this.formatLog(entry)

    switch (level) {
      case LogLevel.ERROR:
        console.error(formattedLog)
        break
      case LogLevel.WARN:
        console.warn(formattedLog)
        break
      case LogLevel.INFO:
        console.info(formattedLog)
        break
      case LogLevel.DEBUG:
        console.debug(formattedLog)
        break
    }
  }

  error(message: string, context?: any, error?: Error): void {
    this.log(LogLevel.ERROR, message, context, error)
  }

  warn(message: string, context?: any): void {
    this.log(LogLevel.WARN, message, context)
  }

  info(message: string, context?: any): void {
    this.log(LogLevel.INFO, message, context)
  }

  debug(message: string, context?: any): void {
    this.log(LogLevel.DEBUG, message, context)
  }

  audit(message: string, context?: any): void {
    // Audit logs are always written regardless of log level
    const entry: LogEntry = {
      level: LogLevel.AUDIT,
      message,
      timestamp: new Date().toISOString(),
      ...(context && { context }),
    }

    const formattedLog = this.formatLog(entry)
    
    // In production, you might want to send audit logs to a separate system
    // For now, we'll use console.info with a special prefix
    console.info(`🔒 AUDIT: ${formattedLog}`)
    
    // TODO: In production, integrate with audit logging service
    // Examples: AWS CloudTrail, Splunk, ELK Stack, etc.
  }
}

export const logger = new Logger()