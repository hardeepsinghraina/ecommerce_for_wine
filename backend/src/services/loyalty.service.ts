import { PrismaClient } from '@prisma/client';
import { 
  LoyaltyTierBenefits, 
  LoyaltyTransaction, 
  LoyaltyReward,
  UserLoyaltyStatus
} from '@/types/affiliate';
import { logger } from '@/utils/logger';

const prisma = new PrismaClient();

export class LoyaltyService {
  private readonly tierBenefits: Record<string, LoyaltyTierBenefits> = {
    BRONZE: {
      tier: 'BRONZE',
      minSpent: 0,
      pointsMultiplier: 1,
      discountPercentage: 0,
      freeShippingThreshold: 200,
      exclusiveAccess: false,
      personalShopper: false,
      prioritySupport: false,
      birthdayBonus: 100,
      welcomeBonus: 50
    },
    SILVER: {
      tier: 'SILVER',
      minSpent: 1000,
      pointsMultiplier: 1.25,
      discountPercentage: 2,
      freeShippingThreshold: 150,
      exclusiveAccess: false,
      personalShopper: false,
      prioritySupport: false,
      birthdayBonus: 200,
      welcomeBonus: 100
    },
    GOLD: {
      tier: 'GOLD',
      minSpent: 5000,
      pointsMultiplier: 1.5,
      discountPercentage: 5,
      freeShippingThreshold: 100,
      exclusiveAccess: true,
      personalShopper: false,
      prioritySupport: true,
      birthdayBonus: 500,
      welcomeBonus: 250
    },
    PLATINUM: {
      tier: 'PLATINUM',
      minSpent: 15000,
      pointsMultiplier: 2,
      discountPercentage: 10,
      freeShippingThreshold: 0,
      exclusiveAccess: true,
      personalShopper: true,
      prioritySupport: true,
      birthdayBonus: 1000,
      welcomeBonus: 500
    }
  };

  async getUserLoyaltyStatus(userId: string): Promise<UserLoyaltyStatus> {
    try {
      let loyaltyStatus = await prisma.loyaltyStatus.findUnique({
        where: { userId }
      });

      if (!loyaltyStatus) {
        // Create initial loyalty status
        loyaltyStatus = await prisma.loyaltyStatus.create({
          data: {
            userId,
            tier: 'BRONZE',
            points: 0,
            totalSpent: 0,
            joinedAt: new Date(),
            lastActivity: new Date()
          }
        });

        // Award welcome bonus
        const bronzeBenefits = this.tierBenefits.BRONZE;
        if (bronzeBenefits) {
          await this.awardPoints(userId, bronzeBenefits.welcomeBonus, 'Welcome bonus');
        }
      }

      // Update tier based on spending
      const updatedStatus = await this.updateUserTier(userId);
      
      const currentTier = this.tierBenefits[updatedStatus.tier];
      const nextTier = this.getNextTier(updatedStatus.tier);

      return {
        userId: updatedStatus.userId,
        tier: updatedStatus.tier as any,
        points: updatedStatus.points,
        totalSpent: Number(updatedStatus.totalSpent),
        nextTierSpent: nextTier ? nextTier.minSpent - Number(updatedStatus.totalSpent) : 0,
        nextTierPoints: nextTier ? this.calculatePointsNeeded(updatedStatus.points, nextTier.minSpent) : 0,
        joinedAt: updatedStatus.joinedAt,
        lastActivity: updatedStatus.lastActivity,
        benefits: currentTier || this.tierBenefits.BRONZE!
      };
    } catch (error) {
      logger.error('Error getting user loyalty status:', error);
      throw new Error('Failed to get loyalty status');
    }
  }

  async awardPoints(userId: string, points: number, description: string, orderId?: string): Promise<LoyaltyTransaction> {
    try {
      // Create transaction record
      const transaction = await prisma.loyaltyTransaction.create({
        data: {
          userId,
          type: 'earned',
          points,
          description,
          orderId: orderId || null,
          createdAt: new Date()
        }
      });

      // Update user's total points
      await prisma.loyaltyStatus.upsert({
        where: { userId },
        update: {
          points: {
            increment: points
          },
          lastActivity: new Date()
        },
        create: {
          userId,
          tier: 'BRONZE',
          points,
          totalSpent: 0,
          joinedAt: new Date(),
          lastActivity: new Date()
        }
      });

      return this.mapToLoyaltyTransaction(transaction);
    } catch (error) {
      logger.error('Error awarding points:', error);
      throw new Error('Failed to award points');
    }
  }

  async redeemPoints(userId: string, points: number, description: string): Promise<LoyaltyTransaction> {
    try {
      const loyaltyStatus = await prisma.loyaltyStatus.findUnique({
        where: { userId }
      });

      if (!loyaltyStatus || loyaltyStatus.points < points) {
        throw new Error('Insufficient points');
      }

      // Create transaction record
      const transaction = await prisma.loyaltyTransaction.create({
        data: {
          userId,
          type: 'redeemed',
          points: -points,
          description,
          createdAt: new Date()
        }
      });

      // Deduct points from user
      await prisma.loyaltyStatus.update({
        where: { userId },
        data: {
          points: {
            decrement: points
          },
          lastActivity: new Date()
        }
      });

      return this.mapToLoyaltyTransaction(transaction);
    } catch (error) {
      logger.error('Error redeeming points:', error);
      throw new Error(error instanceof Error ? error.message : 'Failed to redeem points');
    }
  }

  async processOrderPoints(userId: string, orderAmount: number, orderId: string): Promise<void> {
    try {
      const loyaltyStatus = await this.getUserLoyaltyStatus(userId);
      const pointsEarned = Math.floor(orderAmount * loyaltyStatus.benefits.pointsMultiplier);

      await this.awardPoints(userId, pointsEarned, `Points earned from order`, orderId);

      // Update total spent
      await prisma.loyaltyStatus.update({
        where: { userId },
        data: {
          totalSpent: {
            increment: orderAmount
          }
        }
      });

      // Check for tier upgrade
      await this.updateUserTier(userId);
    } catch (error) {
      logger.error('Error processing order points:', error);
      throw new Error('Failed to process order points');
    }
  }

  async getUserTransactions(userId: string, limit: number = 50): Promise<LoyaltyTransaction[]> {
    try {
      const transactions = await prisma.loyaltyTransaction.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        take: limit
      });

      return transactions.map(this.mapToLoyaltyTransaction);
    } catch (error) {
      logger.error('Error getting user transactions:', error);
      throw new Error('Failed to get transactions');
    }
  }

  async getAvailableRewards(): Promise<LoyaltyReward[]> {
    try {
      const rewards = await prisma.loyaltyReward.findMany({
        where: {
          isActive: true,
          OR: [
            { validUntil: null },
            { validUntil: { gte: new Date() } }
          ]
        },
        orderBy: { pointsCost: 'asc' }
      });

      return rewards.map(this.mapToLoyaltyReward);
    } catch (error) {
      logger.error('Error getting available rewards:', error);
      throw new Error('Failed to get rewards');
    }
  }

  async redeemReward(userId: string, rewardId: string): Promise<{ transaction: LoyaltyTransaction; reward: LoyaltyReward }> {
    try {
      const reward = await prisma.loyaltyReward.findUnique({
        where: { id: rewardId }
      });

      if (!reward || !reward.isActive) {
        throw new Error('Reward not available');
      }

      if (reward.validUntil && reward.validUntil < new Date()) {
        throw new Error('Reward has expired');
      }

      if (reward.usageLimit && reward.usedCount >= reward.usageLimit) {
        throw new Error('Reward usage limit reached');
      }

      const transaction = await this.redeemPoints(userId, reward.pointsCost, `Redeemed: ${reward.name}`);

      // Update reward usage count
      await prisma.loyaltyReward.update({
        where: { id: rewardId },
        data: {
          usedCount: {
            increment: 1
          }
        }
      });

      return {
        transaction,
        reward: this.mapToLoyaltyReward(reward)
      };
    } catch (error) {
      logger.error('Error redeeming reward:', error);
      throw new Error(error instanceof Error ? error.message : 'Failed to redeem reward');
    }
  }

  private async updateUserTier(userId: string): Promise<any> {
    try {
      const loyaltyStatus = await prisma.loyaltyStatus.findUnique({
        where: { userId }
      });

      if (!loyaltyStatus) {
        throw new Error('Loyalty status not found');
      }

      const currentTier = this.determineTier(Number(loyaltyStatus.totalSpent));
      
      if (currentTier !== loyaltyStatus.tier) {
        const updatedStatus = await prisma.loyaltyStatus.update({
          where: { userId },
          data: { tier: currentTier }
        });

        // Award tier upgrade bonus
        const tierBenefits = this.tierBenefits[currentTier];
        if (tierBenefits && tierBenefits.welcomeBonus > 0) {
          await this.awardPoints(userId, tierBenefits.welcomeBonus, `${currentTier} tier upgrade bonus`);
        }

        return updatedStatus;
      }

      return loyaltyStatus;
    } catch (error) {
      logger.error('Error updating user tier:', error);
      throw new Error('Failed to update tier');
    }
  }

  private determineTier(totalSpent: number): 'BRONZE' | 'SILVER' | 'GOLD' | 'PLATINUM' {
    const platinum = this.tierBenefits.PLATINUM;
    const gold = this.tierBenefits.GOLD;
    const silver = this.tierBenefits.SILVER;
    
    if (platinum && totalSpent >= platinum.minSpent) return 'PLATINUM';
    if (gold && totalSpent >= gold.minSpent) return 'GOLD';
    if (silver && totalSpent >= silver.minSpent) return 'SILVER';
    return 'BRONZE';
  }

  private getNextTier(currentTier: string): LoyaltyTierBenefits | null {
    const tiers = ['BRONZE', 'SILVER', 'GOLD', 'PLATINUM'];
    const currentIndex = tiers.indexOf(currentTier);
    
    if (currentIndex >= 0 && currentIndex < tiers.length - 1) {
      const nextTierKey = tiers[currentIndex + 1];
      if (nextTierKey && this.tierBenefits[nextTierKey]) {
        return this.tierBenefits[nextTierKey];
      }
    }
    
    return null;
  }

  private calculatePointsNeeded(currentPoints: number, nextTierMinSpent: number): number {
    // Simplified calculation - in reality this would be more complex
    return Math.max(0, Math.floor(nextTierMinSpent / 10) - currentPoints);
  }

  private mapToLoyaltyTransaction(transaction: any): LoyaltyTransaction {
    return {
      id: transaction.id,
      userId: transaction.userId,
      type: transaction.type,
      points: transaction.points,
      description: transaction.description,
      orderId: transaction.orderId,
      expiresAt: transaction.expiresAt,
      createdAt: transaction.createdAt
    };
  }

  private mapToLoyaltyReward(reward: any): LoyaltyReward {
    return {
      id: reward.id,
      name: reward.name,
      description: reward.description,
      pointsCost: reward.pointsCost,
      rewardType: reward.rewardType,
      rewardValue: Number(reward.rewardValue),
      isActive: reward.isActive,
      validUntil: reward.validUntil,
      usageLimit: reward.usageLimit,
      usedCount: reward.usedCount,
      createdAt: reward.createdAt
    };
  }
}

export const loyaltyService = new LoyaltyService();