import { Router } from 'express';
import { paymentController } from '../controllers/payment.controller';
import { authenticateToken } from '../middleware/auth';
import { validateRequest } from '../middleware/joi-validation';
import { paymentValidation } from '../validation/payment.validation';

const router = Router();

// Public routes
router.get('/crypto/rates', paymentController.getCryptoRates);
router.post('/crypto/calculate', 
  validateRequest(paymentValidation.calculateCryptoAmount), 
  paymentController.calculateCryptoAmount
);

// Webhook routes (no auth required)
router.post('/crypto/callback', paymentController.handleCryptoCallback);
router.post('/stripe/webhook', paymentController.handleStripeWebhook);

// Protected routes
router.use(authenticateToken);

router.post('/crypto/initiate', 
  validateRequest(paymentValidation.initiateCryptoPayment), 
  paymentController.initiateCryptoPayment
);

router.get('/crypto/verify/:paymentId', paymentController.verifyCryptoPayment);

router.post('/stripe/initiate', 
  validateRequest(paymentValidation.initiateStripePayment), 
  paymentController.initiateStripePayment
);

router.post('/stripe/create-intent',
  validateRequest(paymentValidation.createStripePaymentIntent),
  paymentController.createStripePaymentIntent
);

router.post('/stripe/retry/:paymentIntentId',
  paymentController.retryStripePayment
);

router.get('/status/:orderId', paymentController.getPaymentStatus);

export { router as paymentRoutes };