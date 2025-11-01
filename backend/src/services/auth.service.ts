import bcrypt from 'bcryptjs'
import * as jwt from 'jsonwebtoken'
import { PrismaClient } from '@prisma/client'
import { logger } from '@/utils/logger'
import { redisService } from '@/services/redis.service'
import {
  RegisterRequest,
  LoginRequest,
  AuthResponse,
  TokenPayload,
  EmailVerificationToken,
  ForgotPasswordRequest,
  ResetPasswordRequest,
} from '@/types/auth'

const prisma = new PrismaClient()

export class AuthService {
  private readonly JWT_SECRET: string = process.env.JWT_SECRET || 'your-secret-key'
  private readonly JWT_REFRESH_SECRET: string = process.env.JWT_REFRESH_SECRET || 'your-refresh-secret-key'
  private readonly JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '15m'
  private readonly JWT_REFRESH_EXPIRES_IN = process.env.JWT_REFRESH_EXPIRES_IN || '7d'
  private readonly BCRYPT_ROUNDS = 12

  /**
   * Register a new user
   */
  async register(data: RegisterRequest): Promise<{ user: any; verificationToken: string }> {
    try {
      // Check if user already exists
      const existingUser = await prisma.user.findUnique({
        where: { email: data.email.toLowerCase() },
      })

      if (existingUser) {
        throw new Error('User already exists with this email')
      }

      // Hash password
      const passwordHash = await bcrypt.hash(data.password, this.BCRYPT_ROUNDS)

      // Create user
      const user = await prisma.user.create({
        data: {
          email: data.email.toLowerCase(),
          passwordHash,
          firstName: data.firstName,
          lastName: data.lastName,
          dateOfBirth: data.dateOfBirth ? new Date(data.dateOfBirth) : null,
          emailVerified: false,
        },
        select: {
          id: true,
          email: true,
          firstName: true,
          lastName: true,
          role: true,
          emailVerified: true,
          createdAt: true,
        },
      })

      // Generate email verification token
      const verificationToken = await this.generateEmailVerificationToken(user.id, user.email)

      logger.info('User registered successfully', { userId: user.id, email: user.email })

      return { user, verificationToken }
    } catch (error) {
      logger.error('Registration failed', { error: error instanceof Error ? error.message : 'Unknown error', email: data.email })
      throw error
    }
  }

  /**
   * Login user
   */
  async login(data: LoginRequest): Promise<AuthResponse> {
    try {
      // Find user by email
      const user = await prisma.user.findUnique({
        where: { email: data.email.toLowerCase() },
      })

      if (!user || !user.isActive) {
        throw new Error('Invalid credentials')
      }

      // Verify password
      const isPasswordValid = await bcrypt.compare(data.password, user.passwordHash)
      if (!isPasswordValid) {
        throw new Error('Invalid credentials')
      }

      // Create session
      const sessionId = await this.createUserSession(user.id)

      // Generate tokens
      const accessToken = this.generateAccessToken({
        userId: user.id,
        email: user.email,
        role: user.role,
        sessionId,
      })

      const refreshToken = this.generateRefreshToken({
        userId: user.id,
        email: user.email,
        role: user.role,
        sessionId,
      })

      // Store refresh token in database
      await this.storeRefreshToken(user.id, sessionId, refreshToken)

      logger.info('User logged in successfully', { userId: user.id, email: user.email })

      return {
        user: {
          id: user.id,
          email: user.email,
          firstName: user.firstName,
          lastName: user.lastName,
          role: user.role,
          emailVerified: user.emailVerified,
        },
        accessToken,
        refreshToken,
      }
    } catch (error) {
      logger.error('Login failed', { error: error instanceof Error ? error.message : 'Unknown error', email: data.email })
      throw error
    }
  }

  /**
   * Refresh access token
   */
  async refreshToken(refreshToken: string): Promise<{ accessToken: string; refreshToken: string }> {
    try {
      // Verify refresh token
      const payload = jwt.verify(refreshToken, this.JWT_REFRESH_SECRET) as TokenPayload

      // Check if session exists and is valid
      const session = await prisma.userSession.findUnique({
        where: { 
          sessionToken: payload.sessionId,
          refreshToken,
        },
        include: { user: true },
      })

      if (!session || session.expiresAt < new Date() || !session.user.isActive) {
        throw new Error('Invalid refresh token')
      }

      // Generate new tokens
      const newAccessToken = this.generateAccessToken({
        userId: session.userId,
        email: session.user.email,
        role: session.user.role,
        sessionId: session.sessionToken,
      })

      const newRefreshToken = this.generateRefreshToken({
        userId: session.userId,
        email: session.user.email,
        role: session.user.role,
        sessionId: session.sessionToken,
      })

      // Update refresh token in database
      await prisma.userSession.update({
        where: { id: session.id },
        data: { 
          refreshToken: newRefreshToken,
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000), // 7 days
        },
      })

      logger.info('Token refreshed successfully', { userId: session.userId })

      return {
        accessToken: newAccessToken,
        refreshToken: newRefreshToken,
      }
    } catch (error) {
      logger.error('Token refresh failed', { error: error instanceof Error ? error.message : 'Unknown error' })
      throw new Error('Invalid refresh token')
    }
  }

  /**
   * Logout user
   */
  async logout(sessionId: string): Promise<void> {
    try {
      await prisma.userSession.delete({
        where: { sessionToken: sessionId },
      })

      // Remove from Redis cache if exists
      await redisService.del(`session:${sessionId}`)

      logger.info('User logged out successfully', { sessionId })
    } catch (error) {
      logger.error('Logout failed', { error: error instanceof Error ? error.message : 'Unknown error', sessionId })
      throw error
    }
  }

  /**
   * Verify email
   */
  async verifyEmail(token: string): Promise<void> {
    try {
      const payload = jwt.verify(token, this.JWT_SECRET) as EmailVerificationToken

      if (payload.type !== 'email_verification') {
        throw new Error('Invalid token type')
      }

      await prisma.user.update({
        where: { id: payload.userId },
        data: { emailVerified: true },
      })

      logger.info('Email verified successfully', { userId: payload.userId })
    } catch (error) {
      logger.error('Email verification failed', { error: error instanceof Error ? error.message : 'Unknown error' })
      throw new Error('Invalid or expired verification token')
    }
  }

  /**
   * Forgot password
   */
  async forgotPassword(data: ForgotPasswordRequest): Promise<string> {
    try {
      const user = await prisma.user.findUnique({
        where: { email: data.email.toLowerCase() },
      })

      if (!user || !user.isActive) {
        // Don't reveal if user exists for security
        logger.info('Password reset requested for non-existent user', { email: data.email })
        return 'If an account exists, a reset link has been sent'
      }

      const resetToken = await this.generatePasswordResetToken(user.id, user.email)

      logger.info('Password reset token generated', { userId: user.id, email: user.email })

      return resetToken
    } catch (error) {
      logger.error('Forgot password failed', { error: error instanceof Error ? error.message : 'Unknown error' })
      throw error
    }
  }

  /**
   * Reset password
   */
  async resetPassword(data: ResetPasswordRequest): Promise<void> {
    try {
      const payload = jwt.verify(data.token, this.JWT_SECRET) as EmailVerificationToken

      if (payload.type !== 'password_reset') {
        throw new Error('Invalid token type')
      }

      const passwordHash = await bcrypt.hash(data.newPassword, this.BCRYPT_ROUNDS)

      await prisma.user.update({
        where: { id: payload.userId },
        data: { passwordHash },
      })

      // Invalidate all user sessions
      await prisma.userSession.deleteMany({
        where: { userId: payload.userId },
      })

      logger.info('Password reset successfully', { userId: payload.userId })
    } catch (error) {
      logger.error('Password reset failed', { error: error instanceof Error ? error.message : 'Unknown error' })
      throw new Error('Invalid or expired reset token')
    }
  }

  /**
   * Change password (authenticated user)
   */
  async changePassword(userId: string, currentPassword: string, newPassword: string): Promise<void> {
    try {
      const user = await prisma.user.findUnique({
        where: { id: userId },
      })

      if (!user) {
        throw new Error('User not found')
      }

      // Verify current password
      const isCurrentPasswordValid = await bcrypt.compare(currentPassword, user.passwordHash)
      if (!isCurrentPasswordValid) {
        throw new Error('Current password is incorrect')
      }

      // Hash new password
      const passwordHash = await bcrypt.hash(newPassword, this.BCRYPT_ROUNDS)

      await prisma.user.update({
        where: { id: userId },
        data: { passwordHash },
      })

      // Invalidate all other sessions except current one
      await prisma.userSession.deleteMany({
        where: { 
          userId,
          // Keep current session active - this would need to be passed in
        },
      })

      logger.info('Password changed successfully', { userId })
    } catch (error) {
      logger.error('Password change failed', { error: error instanceof Error ? error.message : 'Unknown error', userId })
      throw error
    }
  }

  /**
   * Generate access token
   */
  private generateAccessToken(payload: TokenPayload): string {
    return jwt.sign(payload, this.JWT_SECRET, {
      expiresIn: '15m',
    })
  }

  /**
   * Generate refresh token
   */
  private generateRefreshToken(payload: TokenPayload): string {
    return jwt.sign(payload, this.JWT_REFRESH_SECRET, {
      expiresIn: '7d',
    })
  }

  /**
   * Generate email verification token
   */
  private async generateEmailVerificationToken(userId: string, email: string): Promise<string> {
    const payload: EmailVerificationToken = {
      userId,
      email,
      type: 'email_verification',
    }

    return jwt.sign(payload, this.JWT_SECRET, {
      expiresIn: '24h', // Email verification expires in 24 hours
    })
  }

  /**
   * Generate password reset token
   */
  private async generatePasswordResetToken(userId: string, email: string): Promise<string> {
    const payload: EmailVerificationToken = {
      userId,
      email,
      type: 'password_reset',
    }

    return jwt.sign(payload, this.JWT_SECRET, {
      expiresIn: '1h', // Password reset expires in 1 hour
    })
  }

  /**
   * Create user session
   */
  private async createUserSession(userId: string): Promise<string> {
    const sessionToken = this.generateSessionId()
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) // 7 days

    await prisma.userSession.create({
      data: {
        userId,
        sessionToken,
        refreshToken: '', // Will be updated when refresh token is generated
        expiresAt,
      },
    })

    return sessionToken
  }

  /**
   * Store refresh token
   */
  private async storeRefreshToken(userId: string, sessionId: string, refreshToken: string): Promise<void> {
    await prisma.userSession.updateMany({
      where: { 
        userId,
        sessionToken: sessionId,
      },
      data: { refreshToken },
    })
  }

  /**
   * Generate session ID
   */
  private generateSessionId(): string {
    return jwt.sign({ timestamp: Date.now(), random: Math.random() }, this.JWT_SECRET, { expiresIn: '7d' })
  }

  /**
   * Verify access token
   */
  async verifyAccessToken(token: string): Promise<TokenPayload> {
    try {
      const payload = jwt.verify(token, this.JWT_SECRET) as TokenPayload
      
      // Check if session is still valid
      const session = await prisma.userSession.findUnique({
        where: { sessionToken: payload.sessionId },
        include: { user: true },
      })

      if (!session || session.expiresAt < new Date() || !session.user.isActive) {
        throw new Error('Session expired or invalid')
      }

      return payload
    } catch (error) {
      throw new Error('Invalid access token')
    }
  }
}

export const authService = new AuthService()