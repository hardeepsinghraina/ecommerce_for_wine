import { PrismaClient } from '@prisma/client'
import { logger } from '@/utils/logger'

class DatabaseService {
  private static instance: DatabaseService
  private prisma: PrismaClient

  private constructor() {
    this.prisma = new PrismaClient({
      log: ['info', 'warn', 'error'],
    })
  }

  public static getInstance(): DatabaseService {
    if (!DatabaseService.instance) {
      DatabaseService.instance = new DatabaseService()
    }
    return DatabaseService.instance
  }

  public getClient(): PrismaClient {
    return this.prisma
  }

  public async connect(): Promise<void> {
    try {
      await this.prisma.$connect()
      logger.info('Database connected successfully')
    } catch (error) {
      logger.error('Failed to connect to database', { error })
      if (process.env.NODE_ENV === 'production') {
        throw error
      } else {
        logger.warn('Database connection failed in development mode - continuing without database')
      }
    }
  }

  public async disconnect(): Promise<void> {
    try {
      await this.prisma.$disconnect()
      logger.info('Database disconnected successfully')
    } catch (error) {
      logger.error('Failed to disconnect from database', { error })
      throw error
    }
  }

  public async healthCheck(): Promise<boolean> {
    try {
      await this.prisma.$queryRaw`SELECT 1`
      return true
    } catch (error) {
      logger.error('Database health check failed', { error })
      // In development, return false but don't crash
      return false
    }
  }

  public async runMigrations(): Promise<void> {
    try {
      // This would typically be handled by Prisma CLI in production
      // but we can add custom migration logic here if needed
      logger.info('Running database migrations...')
      // await this.prisma.$executeRaw`-- Custom migration SQL if needed`
      logger.info('Database migrations completed')
    } catch (error) {
      logger.error('Failed to run database migrations', { error })
      throw error
    }
  }

  public async transaction<T>(callback: (tx: any) => Promise<T>): Promise<T> {
    return await this.prisma.$transaction(callback)
  }
}

export const databaseService = DatabaseService.getInstance()
export const prisma = databaseService.getClient()