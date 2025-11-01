import { PrismaClient } from '@prisma/client';
import { 
  AffiliateProgram, 
  AffiliateReferral, 
  AffiliateCommission,
  AffiliateStats
} from '@/types/affiliate';
import { logger } from '@/utils/logger';

const prisma = new PrismaClient();

export class AffiliateService {
  async createAffiliateProgram(userId: string): Promise<AffiliateProgram> {
    try {
      // Check if user already has an affiliate program
      const existing = await prisma.affiliateProgram.findUnique({
        where: { userId }
      });

      if (existing) {
        throw new Error('User already has an affiliate program');
      }

      // Generate unique affiliate code
      const affiliateCode = await this.generateUniqueAffiliateCode();

      const program = await prisma.affiliateProgram.create({
        data: {
          userId,
          affiliateCode,
          commissionRate: 5.0, // Default 5% commission
          totalEarnings: 0,
          totalReferrals: 0,
          isActive: true,
          joinedAt: new Date()
        }
      });

      return this.mapToAffiliateProgram(program);
    } catch (error) {
      logger.error('Error creating affiliate program:', error);
      throw new Error(error instanceof Error ? error.message : 'Failed to create affiliate program');
    }
  }

  async getAffiliateProgram(userId: string): Promise<AffiliateProgram | null> {
    try {
      const program = await prisma.affiliateProgram.findUnique({
        where: { userId }
      });

      return program ? this.mapToAffiliateProgram(program) : null;
    } catch (error) {
      logger.error('Error fetching affiliate program:', error);
      throw new Error('Failed to fetch affiliate program');
    }
  }

  async trackReferral(affiliateCode: string, referredUserId: string): Promise<AffiliateReferral> {
    try {
      // Find affiliate program
      const program = await prisma.affiliateProgram.findUnique({
        where: { affiliateCode }
      });

      if (!program) {
        throw new Error('Invalid affiliate code');
      }

      // Check if user is already referred by this affiliate
      const existingReferral = await prisma.affiliateReferral.findFirst({
        where: {
          affiliateId: program.id,
          referredUserId
        }
      });

      if (existingReferral) {
        return this.mapToAffiliateReferral(existingReferral);
      }

      // Create new referral
      const referral = await prisma.affiliateReferral.create({
        data: {
          affiliateId: program.id,
          referredUserId,
          referralCode: affiliateCode,
          status: 'pending',
          referredAt: new Date()
        }
      });

      // Update total referrals count
      await prisma.affiliateProgram.update({
        where: { id: program.id },
        data: {
          totalReferrals: {
            increment: 1
          }
        }
      });

      return this.mapToAffiliateReferral(referral);
    } catch (error) {
      logger.error('Error tracking referral:', error);
      throw new Error(error instanceof Error ? error.message : 'Failed to track referral');
    }
  }

  async confirmReferral(referralId: string, firstPurchaseAmount: number): Promise<void> {
    try {
      const referral = await prisma.affiliateReferral.findUnique({
        where: { id: referralId },
        include: { affiliate: true }
      });

      if (!referral) {
        throw new Error('Referral not found');
      }

      if (referral.status !== 'pending') {
        return; // Already confirmed or cancelled
      }

      // Calculate commission
      const commissionAmount = (firstPurchaseAmount * Number(referral.affiliate.commissionRate)) / 100;

      // Update referral status
      await prisma.affiliateReferral.update({
        where: { id: referralId },
        data: {
          status: 'confirmed',
          firstPurchaseAmount,
          commissionEarned: commissionAmount,
          confirmedAt: new Date()
        }
      });

      // Update affiliate earnings
      await prisma.affiliateProgram.update({
        where: { id: referral.affiliateId },
        data: {
          totalEarnings: {
            increment: commissionAmount
          }
        }
      });
    } catch (error) {
      logger.error('Error confirming referral:', error);
      throw new Error('Failed to confirm referral');
    }
  }

  async createCommission(
    affiliateId: string, 
    referralId: string, 
    orderId: string, 
    orderAmount: number
  ): Promise<AffiliateCommission> {
    try {
      const affiliate = await prisma.affiliateProgram.findUnique({
        where: { id: affiliateId }
      });

      if (!affiliate) {
        throw new Error('Affiliate program not found');
      }

      const commissionAmount = (orderAmount * Number(affiliate.commissionRate)) / 100;

      const commission = await prisma.affiliateCommission.create({
        data: {
          affiliateId,
          referralId,
          orderId,
          commissionAmount,
          commissionRate: affiliate.commissionRate,
          orderAmount,
          status: 'pending',
          earnedAt: new Date()
        }
      });

      return this.mapToAffiliateCommission(commission);
    } catch (error) {
      logger.error('Error creating commission:', error);
      throw new Error('Failed to create commission');
    }
  }

  async getAffiliateStats(userId: string): Promise<AffiliateStats> {
    try {
      const program = await this.getAffiliateProgram(userId);
      if (!program) {
        throw new Error('Affiliate program not found');
      }

      // Get referrals
      const referrals = await prisma.affiliateReferral.findMany({
        where: { affiliateId: program.id }
      });

      const confirmedReferrals = referrals.filter((r: any) => r.status === 'confirmed');

      // Get commissions
      const commissions = await prisma.affiliateCommission.findMany({
        where: { affiliateId: program.id }
      });

      const pendingCommissions = commissions.filter((c: any) => c.status === 'pending');
      const approvedCommissions = commissions.filter((c: any) => c.status === 'approved' || c.status === 'paid');

      // Calculate this month's stats
      const thisMonth = new Date();
      thisMonth.setDate(1);
      thisMonth.setHours(0, 0, 0, 0);

      const thisMonthReferrals = referrals.filter((r: any) => r.referredAt >= thisMonth).length;
      const thisMonthCommissions = commissions.filter((c: any) => c.earnedAt >= thisMonth);
      const thisMonthEarnings = thisMonthCommissions.reduce((sum: number, c: any) => sum + Number(c.commissionAmount), 0);

      // Calculate conversion rate
      const conversionRate = referrals.length > 0 ? (confirmedReferrals.length / referrals.length) * 100 : 0;

      // Calculate average order value
      const totalOrderValue = confirmedReferrals.reduce((sum: number, r: any) => sum + (r.firstPurchaseAmount || 0), 0);
      const averageOrderValue = confirmedReferrals.length > 0 ? totalOrderValue / confirmedReferrals.length : 0;

      return {
        totalEarnings: program.totalEarnings,
        pendingEarnings: pendingCommissions.reduce((sum: number, c: any) => sum + Number(c.commissionAmount), 0),
        totalReferrals: program.totalReferrals,
        confirmedReferrals: confirmedReferrals.length,
        conversionRate,
        averageOrderValue,
        thisMonthEarnings,
        thisMonthReferrals
      };
    } catch (error) {
      logger.error('Error getting affiliate stats:', error);
      throw new Error('Failed to get affiliate statistics');
    }
  }

  async getUserReferrals(userId: string): Promise<AffiliateReferral[]> {
    try {
      const program = await this.getAffiliateProgram(userId);
      if (!program) {
        return [];
      }

      const referrals = await prisma.affiliateReferral.findMany({
        where: { affiliateId: program.id },
        include: {
          referredUser: {
            select: {
              firstName: true,
              lastName: true,
              email: true
            }
          }
        },
        orderBy: { referredAt: 'desc' }
      });

      return referrals.map(this.mapToAffiliateReferral);
    } catch (error) {
      logger.error('Error getting user referrals:', error);
      throw new Error('Failed to get referrals');
    }
  }

  async getUserCommissions(userId: string): Promise<AffiliateCommission[]> {
    try {
      const program = await this.getAffiliateProgram(userId);
      if (!program) {
        return [];
      }

      const commissions = await prisma.affiliateCommission.findMany({
        where: { affiliateId: program.id },
        include: {
          order: {
            select: {
              orderNumber: true,
              totalAmount: true
            }
          }
        },
        orderBy: { earnedAt: 'desc' }
      });

      return commissions.map(this.mapToAffiliateCommission);
    } catch (error) {
      logger.error('Error getting user commissions:', error);
      throw new Error('Failed to get commissions');
    }
  }

  private async generateUniqueAffiliateCode(): Promise<string> {
    let code: string;
    let isUnique = false;

    while (!isUnique) {
      code = this.generateRandomCode();
      const existing = await prisma.affiliateProgram.findUnique({
        where: { affiliateCode: code }
      });
      isUnique = !existing;
    }

    return code!;
  }

  private generateRandomCode(): string {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
    let result = '';
    for (let i = 0; i < 8; i++) {
      result += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    return result;
  }

  private mapToAffiliateProgram(program: any): AffiliateProgram {
    return {
      id: program.id,
      userId: program.userId,
      affiliateCode: program.affiliateCode,
      commissionRate: Number(program.commissionRate),
      totalEarnings: Number(program.totalEarnings),
      totalReferrals: program.totalReferrals,
      isActive: program.isActive,
      joinedAt: program.joinedAt,
      createdAt: program.createdAt,
      updatedAt: program.updatedAt
    };
  }

  private mapToAffiliateReferral(referral: any): AffiliateReferral {
    return {
      id: referral.id,
      affiliateId: referral.affiliateId,
      referredUserId: referral.referredUserId,
      referralCode: referral.referralCode,
      status: referral.status,
      ...(referral.firstPurchaseAmount && { firstPurchaseAmount: Number(referral.firstPurchaseAmount) }),
      ...(referral.commissionEarned && { commissionEarned: Number(referral.commissionEarned) }),
      referredAt: referral.referredAt,
      confirmedAt: referral.confirmedAt
    };
  }

  private mapToAffiliateCommission(commission: any): AffiliateCommission {
    return {
      id: commission.id,
      affiliateId: commission.affiliateId,
      referralId: commission.referralId,
      orderId: commission.orderId,
      commissionAmount: Number(commission.commissionAmount),
      commissionRate: Number(commission.commissionRate),
      orderAmount: Number(commission.orderAmount),
      status: commission.status,
      earnedAt: commission.earnedAt,
      paidAt: commission.paidAt
    };
  }
}

export const affiliateService = new AffiliateService();