import { Request, Response } from 'express';
import { privateSalesService } from '@/services/private-sales.service';
import { ResponseHelper } from '@/utils/response';
import { logger } from '@/utils/logger';

export class PrivateSalesController {
  async getPrivateSales(req: Request, res: Response) {
    try {
      const userId = req.user?.id;
      
      if (userId) {
        // Get sales accessible to the user
        const sales = await privateSalesService.getUserAccessibleSales(userId);
        return ResponseHelper.success(res, sales);
      } else {
        // Get all active sales (without eligibility filtering)
        const sales = await privateSalesService.getActivePrivateSales();
        return ResponseHelper.success(res, sales);
      }
    } catch (error) {
      logger.error('Error in getPrivateSales:', error);
      return ResponseHelper.internalServerError(res, 'Failed to retrieve private sales');
    }
  }

  async getPrivateSale(req: Request, res: Response) {
    try {
      const { id } = req.params;
      if (!id) {
        return ResponseHelper.badRequest(res, 'Private sale ID is required');
      }

      const sale = await privateSalesService.getPrivateSaleById(id);
      
      if (!sale) {
        return ResponseHelper.notFound(res, 'Private sale not found');
      }

      return ResponseHelper.success(res, sale);
    } catch (error) {
      logger.error('Error in getPrivateSale:', error);
      return ResponseHelper.internalServerError(res, 'Failed to retrieve private sale');
    }
  }

  async checkEligibility(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const userId = req.user?.id;

      if (!id) {
        return ResponseHelper.badRequest(res, 'Private sale ID is required');
      }

      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const eligibility = await privateSalesService.checkUserEligibility(userId, id);
      return ResponseHelper.success(res, eligibility);
    } catch (error) {
      logger.error('Error in checkEligibility:', error);
      return ResponseHelper.internalServerError(res, 'Failed to check eligibility');
    }
  }

  async purchaseFromPrivateSale(req: Request, res: Response) {
    try {
      const { id } = req.params;
      const { quantity } = req.body;
      const userId = req.user?.id;

      if (!id) {
        return ResponseHelper.badRequest(res, 'Private sale ID is required');
      }

      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      if (!quantity || quantity <= 0) {
        return ResponseHelper.badRequest(res, 'Valid quantity is required');
      }

      const purchase = await privateSalesService.purchaseFromPrivateSale(userId, id, quantity);
      return ResponseHelper.created(res, purchase);
    } catch (error) {
      logger.error('Error in purchaseFromPrivateSale:', error);
      const message = error instanceof Error ? error.message : 'Failed to process purchase';
      return ResponseHelper.internalServerError(res, message);
    }
  }

  async getUserPurchases(req: Request, res: Response) {
    try {
      const userId = req.user?.id;

      if (!userId) {
        return ResponseHelper.unauthorized(res, 'Authentication required');
      }

      const purchases = await privateSalesService.getUserPrivateSalePurchases(userId);
      return ResponseHelper.success(res, purchases);
    } catch (error) {
      logger.error('Error in getUserPurchases:', error);
      return ResponseHelper.internalServerError(res, 'Failed to retrieve purchases');
    }
  }

  async grantAccess(req: Request, res: Response) {
    try {
      const { userId, privateSaleId, reason } = req.body;

      if (!userId || !privateSaleId || !reason) {
        return ResponseHelper.badRequest(res, 'User ID, private sale ID, and reason are required');
      }

      const access = await privateSalesService.grantUserAccess(userId, privateSaleId, reason);
      return ResponseHelper.created(res, access);
    } catch (error) {
      logger.error('Error in grantAccess:', error);
      return ResponseHelper.internalServerError(res, 'Failed to grant access');
    }
  }
}

export const privateSalesController = new PrivateSalesController();