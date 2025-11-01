import { Request, Response } from 'express';
import { cartService } from '../services/cart.service';
import { orderService } from '../services/order.service';
import { ResponseHelper } from '../utils/response';

export class CartController {
  /**
   * Get user's cart or create if doesn't exist
   */
  async getCart(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const sessionId = req.sessionId;

      const cart = await cartService.getOrCreateCart(userId, sessionId);
      const summary = await cartService.getCartSummary(cart.id);

      ResponseHelper.success(res, {
        cart,
        summary
      });
    } catch (error) {
      console.error('Get cart error:', error);
      ResponseHelper.internalServerError(res, 'Failed to retrieve cart');
    }
  }

  /**
   * Add item to cart
   */
  async addToCart(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const sessionId = req.sessionId;
      const { wineId, quantity } = req.body;

      const cart = await cartService.getOrCreateCart(userId, sessionId);
      const cartItem = await cartService.addToCart(cart.id, { wineId, quantity });

      ResponseHelper.success(res, cartItem);
    } catch (error: any) {
      console.error('Add to cart error:', error);
      if (error.statusCode) {
        ResponseHelper.error(res, error.message, error.statusCode);
      } else {
        ResponseHelper.internalServerError(res, 'Failed to add item to cart');
      }
    }
  }

  /**
   * Update cart item quantity
   */
  async updateCartItem(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const sessionId = req.sessionId;
      const { wineId } = req.params;
      const { quantity } = req.body;

      if (!wineId) {
        ResponseHelper.badRequest(res, 'Wine ID is required');
        return;
      }

      const cart = await cartService.getOrCreateCart(userId, sessionId);
      const cartItem = await cartService.updateCartItem(cart.id, wineId, { quantity });

      ResponseHelper.success(res, cartItem);
    } catch (error: any) {
      console.error('Update cart item error:', error);
      if (error.statusCode) {
        ResponseHelper.error(res, error.message, error.statusCode);
      } else {
        ResponseHelper.internalServerError(res, 'Failed to update cart item');
      }
    }
  }

  /**
   * Remove item from cart
   */
  async removeFromCart(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const sessionId = req.sessionId;
      const { wineId } = req.params;

      if (!wineId) {
        ResponseHelper.badRequest(res, 'Wine ID is required');
        return;
      }

      const cart = await cartService.getOrCreateCart(userId, sessionId);
      await cartService.removeFromCart(cart.id, wineId);

      ResponseHelper.success(res, null);
    } catch (error: any) {
      console.error('Remove from cart error:', error);
      if (error.statusCode) {
        ResponseHelper.error(res, error.message, error.statusCode);
      } else {
        ResponseHelper.internalServerError(res, 'Failed to remove item from cart');
      }
    }
  }

  /**
   * Clear cart
   */
  async clearCart(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const sessionId = req.sessionId;

      const cart = await cartService.getOrCreateCart(userId, sessionId);
      await cartService.clearCart(cart.id);

      ResponseHelper.success(res, null);
    } catch (error) {
      console.error('Clear cart error:', error);
      ResponseHelper.internalServerError(res, 'Failed to clear cart');
    }
  }

  /**
   * Get cart summary
   */
  async getCartSummary(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const sessionId = req.sessionId;
      const currency = req.query.currency as string || 'USD';

      const cart = await cartService.getOrCreateCart(userId, sessionId);
      const summary = await cartService.getCartSummary(cart.id, currency);

      ResponseHelper.success(res, summary);
    } catch (error) {
      console.error('Get cart summary error:', error);
      ResponseHelper.internalServerError(res, 'Failed to retrieve cart summary');
    }
  }

  /**
   * Create order from cart
   */
  async createOrderFromCart(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      if (!userId) {
        ResponseHelper.unauthorized(res, 'Authentication required');
        return;
      }

      const { shippingAddressId, billingAddressId, notes } = req.body;

      const order = await orderService.createOrderFromCart(userId, {
        shippingAddressId,
        billingAddressId,
        notes
      });

      ResponseHelper.created(res, order);
    } catch (error: any) {
      console.error('Create order from cart error:', error);
      if (error.statusCode) {
        ResponseHelper.error(res, error.message, error.statusCode);
      } else {
        ResponseHelper.internalServerError(res, 'Failed to create order');
      }
    }
  }

  /**
   * Merge guest cart with user cart on login
   */
  async mergeGuestCart(req: Request, res: Response): Promise<void> {
    try {
      const userId = req.user?.id;
      const { guestSessionId } = req.body;

      if (!userId) {
        ResponseHelper.unauthorized(res, 'Authentication required');
        return;
      }

      if (!guestSessionId) {
        ResponseHelper.badRequest(res, 'Guest session ID is required');
        return;
      }

      const cart = await cartService.mergeGuestCart(guestSessionId, userId);
      const summary = await cartService.getCartSummary(cart.id);

      ResponseHelper.success(res, {
        cart,
        summary
      });
    } catch (error) {
      console.error('Merge guest cart error:', error);
      ResponseHelper.internalServerError(res, 'Failed to merge guest cart');
    }
  }
}

export const cartController = new CartController();