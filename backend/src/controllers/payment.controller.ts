import { Request, Response } from 'express';
import { cryptoPaymentService } from '../services/crypto-payment.service';
import { stripePaymentService } from '../services/stripe-payment.service';
import { orderService } from '../services/order.service';
import { logger } from '../utils/logger';
import { ResponseHelper } from '../utils/response';
import { CryptoPaymentRequest, StripePaymentRequest } from '../types/payment';

export class PaymentController {
  /**
   * Get current cryptocurrency rates
   */
  async getCryptoRates(req: Request, res: Response) {
    try {
      const rates = await cryptoPaymentService.getCryptoRates();
      return ResponseHelper.success(res, rates);
    } catch (error) {
      logger.error('Error fetching crypto rates:', error);
      return ResponseHelper.error(res, 'Failed to fetch cryptocurrency rates', 500);
    }
  }

  /**
   * Calculate crypto amount for given fiat amount
   */
  async calculateCryptoAmount(req: Request, res: Response) {
    try {
      const { amount, cryptoCurrency } = req.body;

      if (!amount || !cryptoCurrency) {
        return ResponseHelper.badRequest(res, 'Amount and crypto currency are required');
      }

      const cryptoAmount = await cryptoPaymentService.calculateCryptoAmount(amount, cryptoCurrency);
      
      return ResponseHelper.success(res, {
        fiatAmount: amount,
        cryptoAmount,
        cryptoCurrency
      });
    } catch (error) {
      logger.error('Error calculating crypto amount:', error);
      return ResponseHelper.error(res, 'Failed to calculate crypto amount', 500);
    }
  }

  /**
   * Initiate cryptocurrency payment
   */
  async initiateCryptoPayment(req: Request, res: Response) {
    try {
      const paymentRequest: CryptoPaymentRequest = req.body;

      // Validate order exists
      const order = await orderService.getOrderById(paymentRequest.orderId);
      if (!order) {
        return ResponseHelper.notFound(res, 'Order not found');
      }

      // Create crypto payment
      const paymentResponse = await cryptoPaymentService.createCryptoPayment(paymentRequest);

      // Update order with payment details
      await orderService.updateOrderPayment(paymentRequest.orderId, {
        method: 'crypto',
        currency: paymentRequest.cryptoCurrency,
        amount: paymentRequest.amount,
        cryptoAmount: paymentResponse.amount,
        cryptoCurrency: paymentRequest.cryptoCurrency,
        status: 'pending',
        transactionId: paymentResponse.paymentId,
        paymentAddress: paymentResponse.paymentAddress,
        expiresAt: new Date(paymentResponse.expiresAt)
      });

      return ResponseHelper.success(res, paymentResponse);
    } catch (error) {
      logger.error('Error initiating crypto payment:', error);
      return ResponseHelper.error(res, 'Failed to initiate crypto payment', 500);
    }
  }

  /**
   * Verify cryptocurrency payment status
   */
  async verifyCryptoPayment(req: Request, res: Response) {
    try {
      const { paymentId } = req.params;

      if (!paymentId) {
        return ResponseHelper.badRequest(res, 'Payment ID is required');
      }

      const verification = await cryptoPaymentService.verifyPayment(paymentId);
      
      return ResponseHelper.success(res, verification);
    } catch (error) {
      logger.error('Error verifying crypto payment:', error);
      return ResponseHelper.error(res, 'Failed to verify payment', 500);
    }
  }

  /**
   * Handle crypto payment callback/webhook
   */
  async handleCryptoCallback(req: Request, res: Response) {
    try {
      const signature = req.headers['x-coingate-signature'] as string;
      const payload = req.body;

      // Validate callback signature
      if (!cryptoPaymentService.validateCallback(payload, signature)) {
        return ResponseHelper.unauthorized(res, 'Invalid callback signature');
      }

      const { order_id, status, payment_hash } = payload;

      // Update order payment status
      if (order_id) {
        await orderService.updateOrderPaymentStatus(order_id, {
          status: status,
          transactionHash: payment_hash
        });
      }

      logger.info(`Payment callback processed for order ${order_id}: ${status}`);
      
      return ResponseHelper.success(res, { received: true });
    } catch (error) {
      logger.error('Error processing crypto callback:', error);
      return ResponseHelper.error(res, 'Failed to process callback', 500);
    }
  }

  /**
   * Initiate Stripe payment
   */
  async initiateStripePayment(req: Request, res: Response) {
    try {
      const paymentRequest: StripePaymentRequest = req.body;

      // Validate order exists
      const order = await orderService.getOrderById(paymentRequest.orderId);
      if (!order) {
        return ResponseHelper.notFound(res, 'Order not found');
      }

      // Create Stripe payment
      const paymentResponse = await stripePaymentService.createPaymentIntent(paymentRequest);

      // Update order with payment details
      await orderService.updateOrderPayment(paymentRequest.orderId, {
        method: 'stripe',
        currency: paymentRequest.currency,
        amount: paymentRequest.amount,
        status: 'pending',
        transactionId: paymentResponse.paymentIntentId
      });

      return ResponseHelper.success(res, paymentResponse);
    } catch (error) {
      logger.error('Error initiating Stripe payment:', error);
      const errorMessage = stripePaymentService.handlePaymentError(error);
      return ResponseHelper.error(res, errorMessage, 500);
    }
  }

  /**
   * Create Stripe payment intent for Elements
   */
  async createStripePaymentIntent(req: Request, res: Response) {
    try {
      const { orderId, amount, currency, customerEmail } = req.body;

      // Validate order exists
      const order = await orderService.getOrderById(orderId);
      if (!order) {
        return ResponseHelper.notFound(res, 'Order not found');
      }

      // Create payment intent for Elements
      const paymentResponse = await stripePaymentService.createPaymentIntentForElements(
        amount,
        currency,
        customerEmail,
        orderId
      );

      // Update order with payment details
      await orderService.updateOrderPayment(orderId, {
        method: 'stripe',
        currency: currency,
        amount: amount,
        status: 'pending',
        transactionId: paymentResponse.paymentIntentId
      });

      return ResponseHelper.success(res, paymentResponse);
    } catch (error) {
      logger.error('Error creating Stripe payment intent:', error);
      const errorMessage = stripePaymentService.handlePaymentError(error);
      return ResponseHelper.error(res, errorMessage, 500);
    }
  }

  /**
   * Retry failed Stripe payment
   */
  async retryStripePayment(req: Request, res: Response) {
    try {
      const { paymentIntentId } = req.params;
      const { maxRetries = 3 } = req.body;

      if (!paymentIntentId) {
        return ResponseHelper.badRequest(res, 'Payment intent ID is required');
      }

      const paymentIntent = await stripePaymentService.retryPayment(paymentIntentId, maxRetries);

      return ResponseHelper.success(res, {
        paymentIntentId: paymentIntent.id,
        status: paymentIntent.status
      });
    } catch (error) {
      logger.error('Error retrying Stripe payment:', error);
      const errorMessage = stripePaymentService.handlePaymentError(error);
      return ResponseHelper.error(res, errorMessage, 500);
    }
  }

  /**
   * Handle Stripe webhook
   */
  async handleStripeWebhook(req: Request, res: Response) {
    try {
      const signature = req.headers['stripe-signature'] as string;
      const payload = req.body;

      const event = await stripePaymentService.validateWebhook(payload, signature);
      
      if (event.type === 'payment_intent.succeeded') {
        const paymentIntent = event.data.object;
        const orderId = paymentIntent.metadata.orderId;

        if (orderId) {
          await orderService.updateOrderPaymentStatus(orderId, {
            status: 'completed',
            transactionHash: paymentIntent.id
          });
        }
      }

      return ResponseHelper.success(res, { received: true });
    } catch (error) {
      logger.error('Error processing Stripe webhook:', error);
      return ResponseHelper.error(res, 'Failed to process webhook', 500);
    }
  }

  /**
   * Get payment status
   */
  async getPaymentStatus(req: Request, res: Response) {
    try {
      const { orderId } = req.params;

      if (!orderId) {
        return ResponseHelper.badRequest(res, 'Order ID is required');
      }

      const order = await orderService.getOrderById(orderId);
      if (!order) {
        return ResponseHelper.notFound(res, 'Order not found');
      }

      const payment = order.payments && order.payments.length > 0 ? order.payments[0] : null;

      return ResponseHelper.success(res, {
        orderId,
        paymentStatus: payment?.status,
        paymentMethod: payment?.method,
        transactionId: payment?.transactionId,
        transactionHash: payment?.transactionHash
      });
    } catch (error) {
      logger.error('Error getting payment status:', error);
      return ResponseHelper.error(res, 'Failed to get payment status', 500);
    }
  }
}

export const paymentController = new PaymentController();