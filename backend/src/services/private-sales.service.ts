import { PrismaClient } from '@prisma/client';
import { 
  PrivateSale, 
  PrivateSaleAccess, 
  PrivateSalePurchase,
  UserEligibilityStatus,
  EligibilityCriteria
} from '@/types/private-sales';
import { logger } from '@/utils/logger';

const prisma = new PrismaClient();

export class PrivateSalesService {
  async getActivePrivateSales(): Promise<PrivateSale[]> {
    try {
      const sales = await prisma.privateSale.findMany({
        where: {
          isActive: true,
          startDate: { lte: new Date() },
          endDate: { gte: new Date() }
        },
        include: {
          wine: true
        },
        orderBy: { startDate: 'desc' }
      });

      return sales.map(this.mapToPrivateSale);
    } catch (error) {
      logger.error('Error fetching active private sales:', error);
      throw new Error('Failed to fetch private sales');
    }
  }

  async getPrivateSaleById(id: string): Promise<PrivateSale | null> {
    try {
      const sale = await prisma.privateSale.findUnique({
        where: { id },
        include: {
          wine: true
        }
      });

      return sale ? this.mapToPrivateSale(sale) : null;
    } catch (error) {
      logger.error('Error fetching private sale:', error);
      throw new Error('Failed to fetch private sale');
    }
  }

  async getUserAccessibleSales(userId: string): Promise<PrivateSale[]> {
    try {
      // Get all active private sales
      const activeSales = await this.getActivePrivateSales();
      
      // Filter sales based on user eligibility
      const accessibleSales: PrivateSale[] = [];
      
      for (const sale of activeSales) {
        const eligibility = await this.checkUserEligibility(userId, sale.id);
        if (eligibility.isEligible) {
          accessibleSales.push(sale);
        }
      }

      return accessibleSales;
    } catch (error) {
      logger.error('Error fetching user accessible sales:', error);
      throw new Error('Failed to fetch accessible sales');
    }
  }

  async checkUserEligibility(userId: string, privateSaleId: string): Promise<UserEligibilityStatus> {
    try {
      const sale = await this.getPrivateSaleById(privateSaleId);
      if (!sale) {
        return {
          isEligible: false,
          reasons: [],
          missingCriteria: ['Private sale not found'],
          userStats: {
            totalSpent: 0,
            loyaltyTier: 'BRONZE',
            accountAge: 0,
            previousPurchases: 0
          }
        };
      }

      // Get user statistics
      const userStats = await this.getUserStats(userId);
      const criteria = sale.eligibilityCriteria;
      
      const reasons: string[] = [];
      const missingCriteria: string[] = [];
      let isEligible = true;

      // Check minimum spending requirement
      if (criteria.minSpent && userStats.totalSpent < criteria.minSpent) {
        isEligible = false;
        missingCriteria.push(`Minimum spending of $${criteria.minSpent} required`);
      } else if (criteria.minSpent) {
        reasons.push('Meets minimum spending requirement');
      }

      // Check loyalty tier requirement
      if (criteria.loyaltyTier && !criteria.loyaltyTier.includes(userStats.loyaltyTier)) {
        isEligible = false;
        missingCriteria.push(`Loyalty tier must be one of: ${criteria.loyaltyTier.join(', ')}`);
      } else if (criteria.loyaltyTier) {
        reasons.push('Meets loyalty tier requirement');
      }

      // Check account age requirement
      if (criteria.minAccountAge && userStats.accountAge < criteria.minAccountAge) {
        isEligible = false;
        missingCriteria.push(`Account must be at least ${criteria.minAccountAge} days old`);
      } else if (criteria.minAccountAge) {
        reasons.push('Meets account age requirement');
      }

      // Check previous purchases requirement
      if (criteria.previousPurchases && userStats.previousPurchases < criteria.previousPurchases) {
        isEligible = false;
        missingCriteria.push(`Must have at least ${criteria.previousPurchases} previous purchases`);
      } else if (criteria.previousPurchases) {
        reasons.push('Meets previous purchases requirement');
      }

      // Check whitelist
      if (criteria.whitelistedUsers && !criteria.whitelistedUsers.includes(userId)) {
        isEligible = false;
        missingCriteria.push('User not on whitelist');
      } else if (criteria.whitelistedUsers?.includes(userId)) {
        reasons.push('User is whitelisted');
      }

      // Check invite-only status
      if (criteria.inviteOnly) {
        const hasInvite = await this.checkUserInvite(userId, privateSaleId);
        if (!hasInvite) {
          isEligible = false;
          missingCriteria.push('Invitation required');
        } else {
          reasons.push('Has valid invitation');
        }
      }

      return {
        isEligible,
        reasons,
        missingCriteria,
        userStats
      };
    } catch (error) {
      logger.error('Error checking user eligibility:', error);
      throw new Error('Failed to check eligibility');
    }
  }

  async grantUserAccess(userId: string, privateSaleId: string, reason: string): Promise<PrivateSaleAccess> {
    try {
      const access = await prisma.privateSaleAccess.create({
        data: {
          userId,
          privateSaleId,
          accessGranted: true,
          accessReason: reason,
          grantedAt: new Date()
        }
      });

      return this.mapToPrivateSaleAccess(access);
    } catch (error) {
      logger.error('Error granting user access:', error);
      throw new Error('Failed to grant access');
    }
  }

  async purchaseFromPrivateSale(
    userId: string, 
    privateSaleId: string, 
    quantity: number
  ): Promise<PrivateSalePurchase> {
    try {
      // Check eligibility
      const eligibility = await this.checkUserEligibility(userId, privateSaleId);
      if (!eligibility.isEligible) {
        throw new Error('User not eligible for this private sale');
      }

      // Get sale details
      const sale = await this.getPrivateSaleById(privateSaleId);
      if (!sale) {
        throw new Error('Private sale not found');
      }

      // Check availability
      if (sale.soldQuantity + quantity > sale.maxQuantity) {
        throw new Error('Insufficient quantity available');
      }

      // Create purchase record
      const purchase = await prisma.privateSalePurchase.create({
        data: {
          userId,
          privateSaleId,
          wineId: sale.wineId,
          quantity,
          unitPrice: sale.price,
          totalPrice: sale.price * quantity,
          currency: sale.currency,
          status: 'pending',
          purchasedAt: new Date()
        }
      });

      // Update sold quantity
      await prisma.privateSale.update({
        where: { id: privateSaleId },
        data: {
          soldQuantity: {
            increment: quantity
          }
        }
      });

      return this.mapToPrivateSalePurchase(purchase);
    } catch (error) {
      logger.error('Error processing private sale purchase:', error);
      throw new Error(error instanceof Error ? error.message : 'Failed to process purchase');
    }
  }

  async getUserPrivateSalePurchases(userId: string): Promise<PrivateSalePurchase[]> {
    try {
      const purchases = await prisma.privateSalePurchase.findMany({
        where: { userId },
        include: {
          privateSale: {
            include: {
              wine: true
            }
          }
        },
        orderBy: { purchasedAt: 'desc' }
      });

      return purchases.map(this.mapToPrivateSalePurchase);
    } catch (error) {
      logger.error('Error fetching user private sale purchases:', error);
      throw new Error('Failed to fetch purchases');
    }
  }

  private async getUserStats(userId: string) {
    try {
      // Get user account info
      const user = await prisma.user.findUnique({
        where: { id: userId },
        include: {
          loyaltyStatus: true,
          orders: {
            where: { status: 'DELIVERED' }
          }
        }
      });

      if (!user) {
        throw new Error('User not found');
      }

      // Calculate total spent
      const totalSpent = user.orders.reduce((sum: number, order: any) => sum + Number(order.totalAmount), 0);

      // Calculate account age in days
      const accountAge = Math.floor((Date.now() - user.createdAt.getTime()) / (1000 * 60 * 60 * 24));

      return {
        totalSpent,
        loyaltyTier: user.loyaltyStatus?.tier || 'BRONZE',
        accountAge,
        previousPurchases: user.orders.length
      };
    } catch (error) {
      logger.error('Error getting user stats:', error);
      throw new Error('Failed to get user statistics');
    }
  }

  private async checkUserInvite(userId: string, privateSaleId: string): Promise<boolean> {
    try {
      const access = await prisma.privateSaleAccess.findFirst({
        where: {
          userId,
          privateSaleId,
          accessGranted: true,
          OR: [
            { expiresAt: null },
            { expiresAt: { gte: new Date() } }
          ]
        }
      });

      return !!access;
    } catch (error) {
      logger.error('Error checking user invite:', error);
      return false;
    }
  }

  private mapToPrivateSale(sale: any): PrivateSale {
    return {
      id: sale.id,
      wineId: sale.wineId,
      title: sale.title,
      description: sale.description,
      startDate: sale.startDate,
      endDate: sale.endDate,
      maxQuantity: sale.maxQuantity,
      soldQuantity: sale.soldQuantity,
      price: Number(sale.price),
      currency: sale.currency,
      eligibilityCriteria: sale.eligibilityCriteria as EligibilityCriteria,
      isActive: sale.isActive,
      isExclusive: sale.isExclusive,
      createdAt: sale.createdAt,
      updatedAt: sale.updatedAt
    };
  }

  private mapToPrivateSaleAccess(access: any): PrivateSaleAccess {
    return {
      id: access.id,
      userId: access.userId,
      privateSaleId: access.privateSaleId,
      accessGranted: access.accessGranted,
      accessReason: access.accessReason,
      grantedAt: access.grantedAt,
      expiresAt: access.expiresAt
    };
  }

  private mapToPrivateSalePurchase(purchase: any): PrivateSalePurchase {
    return {
      id: purchase.id,
      userId: purchase.userId,
      privateSaleId: purchase.privateSaleId,
      wineId: purchase.wineId,
      quantity: purchase.quantity,
      unitPrice: Number(purchase.unitPrice),
      totalPrice: Number(purchase.totalPrice),
      currency: purchase.currency,
      status: purchase.status,
      purchasedAt: purchase.purchasedAt
    };
  }
}

export const privateSalesService = new PrivateSalesService();