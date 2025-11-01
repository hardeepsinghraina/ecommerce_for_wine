import { Request, Response } from 'express';
import { affiliateService } from '@/services/affiliate.service';
import { loyaltyService } from '@/services/loyalty.service';
import { ResponseHelper } from '@/utils/response';
import { logger } from '@/utils/logger';

export class AffiliateController {
  async createAffiliateProgram(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const program = await affiliateService.createAffiliateProgram(userId);
      return ResponseHelper.created(res, program);
    } catch (error) {
      logger.error('Error in createAffiliateProgram:', error);
      const message = error instanceof Error ? error.message : 'Failed to create affiliate program';
      return ResponseHelper.internalServerError(res, message);
    }
  }

  async getAffiliateProgram(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const program = await affiliateService.getAffiliateProgram(userId);
      if (!program) {
        return ResponseHelper.notFound(res, 'Affiliate program not found');
      }

      return ResponseHelper.success(res, program);
    } catch (error) {
      logger.error('Error in getAffiliateProgram:', error);
      return ResponseHelper.internalServerError(res, 'Failed to get affiliate program');
    }
  }

  async getAffiliateStats(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const stats = await affiliateService.getAffiliateStats(userId);
      return ResponseHelper.success(res, stats);
    } catch (error) {
      logger.error('Error in getAffiliateStats:', error);
      return ResponseHelper.internalServerError(res, 'Failed to get affiliate statistics');
    }
  }

  async getUserReferrals(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const referrals = await affiliateService.getUserReferrals(userId);
      return ResponseHelper.success(res, referrals);
    } catch (error) {
      logger.error('Error in getUserReferrals:', error);
      return ResponseHelper.internalServerError(res, 'Failed to get referrals');
    }
  }

  async getUserCommissions(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const commissions = await affiliateService.getUserCommissions(userId);
      return ResponseHelper.success(res, commissions);
    } catch (error) {
      logger.error('Error in getUserCommissions:', error);
      return ResponseHelper.internalServerError(res, 'Failed to get commissions');
    }
  }

  async trackReferral(req: Request, res: Response) {
    try {
      const { affiliateCode } = req.body;
      const userId = req.user?.id;

      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      if (!affiliateCode) {
        return ResponseHelper.badRequest(res, 'Affiliate code is required');
      }

      const referral = await affiliateService.trackReferral(affiliateCode, userId);
      return ResponseHelper.success(res, referral);
    } catch (error) {
      logger.error('Error in trackReferral:', error);
      const message = error instanceof Error ? error.message : 'Failed to track referral';
      return ResponseHelper.internalServerError(res, message);
    }
  }
}

export class LoyaltyController {
  async getUserLoyaltyStatus(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const status = await loyaltyService.getUserLoyaltyStatus(userId);
      return ResponseHelper.success(res, status);
    } catch (error) {
      logger.error('Error in getUserLoyaltyStatus:', error);
      return ResponseHelper.internalServerError(res, 'Failed to get loyalty status');
    }
  }

  async getUserTransactions(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const { limit } = req.query;
      const transactions = await loyaltyService.getUserTransactions(
        userId, 
        limit ? parseInt(limit as string) : 50
      );
      return ResponseHelper.success(res, transactions);
    } catch (error) {
      logger.error('Error in getUserTransactions:', error);
      return ResponseHelper.internalServerError(res, 'Failed to get transactions');
    }
  }

  async getAvailableRewards(req: Request, res: Response) {
    try {
      const rewards = await loyaltyService.getAvailableRewards();
      return ResponseHelper.success(res, rewards);
    } catch (error) {
      logger.error('Error in getAvailableRewards:', error);
      return ResponseHelper.internalServerError(res, 'Failed to get rewards');
    }
  }

  async redeemReward(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const { rewardId } = req.params;
      if (!rewardId) {
        return ResponseHelper.badRequest(res, 'Reward ID is required');
      }

      const result = await loyaltyService.redeemReward(userId, rewardId);
      return ResponseHelper.success(res, result);
    } catch (error) {
      logger.error('Error in redeemReward:', error);
      const message = error instanceof Error ? error.message : 'Failed to redeem reward';
      return ResponseHelper.internalServerError(res, message);
    }
  }

  async awardPoints(req: Request, res: Response) {
    try {
      const { userId, points, description } = req.body;

      if (!userId || !points || !description) {
        return ResponseHelper.badRequest(res, 'User ID, points, and description are required');
      }

      const transaction = await loyaltyService.awardPoints(userId, points, description);
      return ResponseHelper.created(res, transaction);
    } catch (error) {
      logger.error('Error in awardPoints:', error);
      return ResponseHelper.internalServerError(res, 'Failed to award points');
    }
  }
}

export const affiliateController = new AffiliateController();
export const loyaltyController = new LoyaltyController();