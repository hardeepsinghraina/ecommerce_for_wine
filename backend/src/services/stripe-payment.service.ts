import Stripe from 'stripe';
import { logger } from '../utils/logger';
import { StripePaymentRequest, StripePaymentResponse } from '../types/payment';

export class StripePaymentService {
    private stripe: Stripe;

    constructor() {
        const secretKey = process.env.STRIPE_SECRET_KEY;
        if (!secretKey) {
            if (process.env.NODE_ENV === 'production') {
                throw new Error('STRIPE_SECRET_KEY environment variable is required in production');
            }
            logger.warn('STRIPE_SECRET_KEY not provided - Stripe payments will not work');
            // Create a mock stripe instance for development
            this.stripe = {} as Stripe;
            return;
        }

        this.stripe = new Stripe(secretKey, {
            apiVersion: '2025-09-30.clover'
        });
    }

    /**
     * Create a payment intent for Stripe payment
     */
    async createPaymentIntent(paymentRequest: StripePaymentRequest): Promise<StripePaymentResponse> {
        try {
            // Create or get customer first
            const customer = await this.createOrGetCustomer(
                paymentRequest.customerEmail,
                undefined // We don't have the customer name in the request
            );

            const paymentIntent = await this.stripe.paymentIntents.create({
                amount: Math.round(paymentRequest.amount * 100), // Convert to cents
                currency: paymentRequest.currency.toLowerCase(),
                customer: customer.id,
                automatic_payment_methods: {
                    enabled: true,
                },
                metadata: {
                    orderId: paymentRequest.orderId,
                    customerEmail: paymentRequest.customerEmail
                }
            });

            return {
                paymentIntentId: paymentIntent.id,
                clientSecret: paymentIntent.client_secret || '',
                status: paymentIntent.status
            };
        } catch (error) {
            logger.error('Failed to create Stripe payment intent:', error);

            // Handle specific Stripe errors
            if (error instanceof Error) {
                if (error.message.includes('currency')) {
                    throw new Error('Invalid currency specified');
                } else if (error.message.includes('amount')) {
                    throw new Error('Invalid payment amount');
                } else if (error.message.includes('customer')) {
                    throw new Error('Invalid customer information');
                }
            }

            throw new Error('Unable to create payment intent');
        }
    }

    /**
     * Create payment intent without automatic confirmation (for Elements)
     */
    async createPaymentIntentForElements(
        amount: number,
        currency: string,
        customerEmail: string,
        orderId: string
    ): Promise<StripePaymentResponse> {
        try {
            const customer = await this.createOrGetCustomer(customerEmail);

            const paymentIntent = await this.stripe.paymentIntents.create({
                amount: Math.round(amount * 100),
                currency: currency.toLowerCase(),
                customer: customer.id,
                automatic_payment_methods: {
                    enabled: true,
                },
                metadata: {
                    orderId,
                    customerEmail
                }
            });

            return {
                paymentIntentId: paymentIntent.id,
                clientSecret: paymentIntent.client_secret || '',
                status: paymentIntent.status
            };
        } catch (error) {
            logger.error('Failed to create payment intent for Elements:', error);
            throw new Error('Unable to create payment intent');
        }
    }

    /**
     * Confirm a payment intent
     */
    async confirmPaymentIntent(paymentIntentId: string): Promise<Stripe.PaymentIntent> {
        try {
            const paymentIntent = await this.stripe.paymentIntents.confirm(paymentIntentId);
            return paymentIntent;
        } catch (error) {
            logger.error('Failed to confirm payment intent:', error);
            throw new Error('Unable to confirm payment');
        }
    }

    /**
     * Retrieve payment intent
     */
    async getPaymentIntent(paymentIntentId: string): Promise<Stripe.PaymentIntent> {
        try {
            const paymentIntent = await this.stripe.paymentIntents.retrieve(paymentIntentId);
            return paymentIntent;
        } catch (error) {
            logger.error('Failed to retrieve payment intent:', error);
            throw new Error('Unable to retrieve payment intent');
        }
    }

    /**
     * Create a setup intent for saving payment methods
     */
    async createSetupIntent(customerId: string): Promise<Stripe.SetupIntent> {
        try {
            const setupIntent = await this.stripe.setupIntents.create({
                customer: customerId,
                usage: 'off_session'
            });

            return setupIntent;
        } catch (error) {
            logger.error('Failed to create setup intent:', error);
            throw new Error('Unable to create setup intent');
        }
    }

    /**
     * Create or retrieve Stripe customer
     */
    async createOrGetCustomer(email: string, name?: string): Promise<Stripe.Customer> {
        try {
            // First, try to find existing customer
            const existingCustomers = await this.stripe.customers.list({
                email: email,
                limit: 1
            });

            if (existingCustomers.data.length > 0) {
                return existingCustomers.data[0] as Stripe.Customer;
            }

            // Create new customer
            const customer = await this.stripe.customers.create({
                email: email,
                ...(name && { name })
            });

            return customer;
        } catch (error) {
            logger.error('Failed to create or get Stripe customer:', error);
            throw new Error('Unable to manage customer');
        }
    }

    /**
     * Validate Stripe webhook signature
     */
    async validateWebhook(payload: any, signature: string): Promise<Stripe.Event> {
        try {
            const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
            if (!webhookSecret) {
                throw new Error('STRIPE_WEBHOOK_SECRET is not configured');
            }

            const event = this.stripe.webhooks.constructEvent(
                payload,
                signature,
                webhookSecret
            );

            return event;
        } catch (error) {
            logger.error('Failed to validate Stripe webhook:', error);
            throw new Error('Invalid webhook signature');
        }
    }

    /**
     * Refund a payment
     */
    async refundPayment(paymentIntentId: string, amount?: number): Promise<Stripe.Refund> {
        try {
            const refund = await this.stripe.refunds.create({
                payment_intent: paymentIntentId,
                ...(amount && { amount: Math.round(amount * 100) })
            });

            return refund;
        } catch (error) {
            logger.error('Failed to refund payment:', error);
            throw new Error('Unable to process refund');
        }
    }

    /**
     * Retry a failed payment with exponential backoff
     */
    async retryPayment(
        paymentIntentId: string,
        maxRetries: number = 3,
        baseDelay: number = 1000
    ): Promise<Stripe.PaymentIntent> {
        let lastError: Error | null = null;

        for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
                const paymentIntent = await this.stripe.paymentIntents.confirm(paymentIntentId);

                if (paymentIntent.status === 'succeeded') {
                    return paymentIntent;
                } else if (paymentIntent.status === 'requires_action') {
                    // Payment requires additional action (3D Secure, etc.)
                    throw new Error('Payment requires additional authentication');
                } else if (paymentIntent.status === 'canceled') {
                    throw new Error('Payment was canceled');
                }

                // If status is still processing, wait and retry
                if (attempt < maxRetries) {
                    const delay = baseDelay * Math.pow(2, attempt - 1);
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
            } catch (error) {
                lastError = error instanceof Error ? error : new Error('Unknown error');

                if (attempt < maxRetries) {
                    logger.warn(`Payment retry attempt ${attempt} failed:`, lastError.message);
                    const delay = baseDelay * Math.pow(2, attempt - 1);
                    await new Promise(resolve => setTimeout(resolve, delay));
                }
            }
        }

        logger.error(`Payment retry failed after ${maxRetries} attempts:`, lastError?.message);
        throw lastError || new Error('Payment retry failed');
    }

    /**
     * Handle payment errors and provide user-friendly messages
     */
    handlePaymentError(error: any): string {
        if (!error) return 'An unknown error occurred';

        // Handle Stripe-specific errors
        if (error.type) {
            switch (error.type) {
                case 'card_error':
                    switch (error.code) {
                        case 'card_declined':
                            return 'Your card was declined. Please try a different payment method.';
                        case 'insufficient_funds':
                            return 'Your card has insufficient funds. Please try a different payment method.';
                        case 'expired_card':
                            return 'Your card has expired. Please use a different payment method.';
                        case 'incorrect_cvc':
                            return 'Your card\'s security code is incorrect. Please check and try again.';
                        case 'processing_error':
                            return 'An error occurred while processing your card. Please try again.';
                        default:
                            return error.message || 'Your card could not be processed. Please try again.';
                    }
                case 'rate_limit_error':
                    return 'Too many requests. Please wait a moment and try again.';
                case 'invalid_request_error':
                    return 'Invalid payment information. Please check your details and try again.';
                case 'api_connection_error':
                    return 'Network error. Please check your connection and try again.';
                case 'api_error':
                    return 'Payment service temporarily unavailable. Please try again later.';
                case 'authentication_error':
                    return 'Authentication error. Please contact support.';
                default:
                    return error.message || 'Payment failed. Please try again.';
            }
        }

        return error.message || 'An unexpected error occurred. Please try again.';
    }
}

export const stripePaymentService = new StripePaymentService();