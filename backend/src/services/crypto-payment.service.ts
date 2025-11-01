import axios from 'axios';
import { logger } from '../utils/logger';
import { CryptoPaymentRequest, CryptoPaymentResponse, CryptoRates, SupportedCryptoCurrency } from '../types/payment';

export class CryptoPaymentService {
  private readonly coinGateApiKey: string;
  private readonly coinGateApiUrl: string;
  private readonly bitPayApiKey: string;
  private readonly bitPayApiUrl: string;

  constructor() {
    this.coinGateApiKey = process.env.COINGATE_API_KEY || '';
    this.coinGateApiUrl = process.env.COINGATE_API_URL || 'https://api.coingate.com/v2';
    this.bitPayApiKey = process.env.BITPAY_API_KEY || '';
    this.bitPayApiUrl = process.env.BITPAY_API_URL || 'https://bitpay.com/api';
  }

  /**
   * Get real-time cryptocurrency rates
   */
  async getCryptoRates(): Promise<CryptoRates> {
    try {
      const response = await axios.get(`${this.coinGateApiUrl}/rates`, {
        headers: {
          'Authorization': `Token ${this.coinGateApiKey}`,
          'Content-Type': 'application/json'
        }
      });

      const rates = response.data;
      
      return {
        BTC: parseFloat(rates.BTC?.EUR || '0'),
        ETH: parseFloat(rates.ETH?.EUR || '0'),
        SOL: parseFloat(rates.SOL?.EUR || '0'),
        DOGE: parseFloat(rates.DOGE?.EUR || '0'),
        LTC: parseFloat(rates.LTC?.EUR || '0'),
        USDC: parseFloat(rates.USDC?.EUR || '0'),
        USDT: parseFloat(rates.USDT?.EUR || '0'),
        lastUpdated: new Date()
      };
    } catch (error) {
      logger.error('Failed to fetch crypto rates:', error);
      throw new Error('Unable to fetch cryptocurrency rates');
    }
  }

  /**
   * Create a crypto payment order
   */
  async createCryptoPayment(paymentRequest: CryptoPaymentRequest): Promise<CryptoPaymentResponse> {
    try {
      const response = await axios.post(`${this.coinGateApiUrl}/orders`, {
        order_id: paymentRequest.orderId,
        price_amount: paymentRequest.amount,
        price_currency: paymentRequest.currency,
        receive_currency: paymentRequest.cryptoCurrency,
        title: `Wine Order #${paymentRequest.orderId}`,
        description: paymentRequest.description,
        callback_url: `${process.env.BACKEND_URL}/api/payments/crypto/callback`,
        success_url: `${process.env.FRONTEND_URL}/payment/success`,
        cancel_url: `${process.env.FRONTEND_URL}/payment/cancel`
      }, {
        headers: {
          'Authorization': `Token ${this.coinGateApiKey}`,
          'Content-Type': 'application/json'
        }
      });

      const order = response.data;

      return {
        paymentId: order.id.toString(),
        paymentUrl: order.payment_url,
        paymentAddress: order.payment_address,
        amount: order.pay_amount,
        currency: order.pay_currency,
        status: this.mapCoinGateStatus(order.status),
        expiresAt: new Date(order.created_at).getTime() + (30 * 60 * 1000), // 30 minutes
        qrCode: order.payment_url // CoinGate provides QR code in payment URL
      };
    } catch (error) {
      logger.error('Failed to create crypto payment:', error);
      throw new Error('Unable to create cryptocurrency payment');
    }
  }

  /**
   * Verify crypto payment status
   */
  async verifyPayment(paymentId: string): Promise<{ status: string; transactionHash?: string }> {
    try {
      const response = await axios.get(`${this.coinGateApiUrl}/orders/${paymentId}`, {
        headers: {
          'Authorization': `Token ${this.coinGateApiKey}`,
          'Content-Type': 'application/json'
        }
      });

      const order = response.data;

      return {
        status: this.mapCoinGateStatus(order.status),
        transactionHash: order.payment_hash
      };
    } catch (error) {
      logger.error('Failed to verify payment:', error);
      throw new Error('Unable to verify payment status');
    }
  }

  /**
   * Calculate crypto amount based on fiat price
   */
  async calculateCryptoAmount(fiatAmount: number, cryptoCurrency: SupportedCryptoCurrency): Promise<number> {
    try {
      const rates = await this.getCryptoRates();
      const cryptoRate = rates[cryptoCurrency];
      
      if (!cryptoRate || cryptoRate === 0) {
        throw new Error(`Rate not available for ${cryptoCurrency}`);
      }

      return fiatAmount / cryptoRate;
    } catch (error) {
      logger.error('Failed to calculate crypto amount:', error);
      throw new Error('Unable to calculate cryptocurrency amount');
    }
  }

  /**
   * Map CoinGate status to our internal status
   */
  private mapCoinGateStatus(coinGateStatus: string): string {
    const statusMap: { [key: string]: string } = {
      'new': 'pending',
      'pending': 'pending',
      'confirming': 'confirming',
      'paid': 'completed',
      'invalid': 'failed',
      'expired': 'expired',
      'canceled': 'cancelled',
      'refunded': 'refunded'
    };

    return statusMap[coinGateStatus] || 'unknown';
  }

  /**
   * Validate crypto payment callback
   */
  validateCallback(payload: any, signature: string): boolean {
    // Implement signature validation based on CoinGate's webhook signature
    // This is a simplified version - in production, implement proper HMAC validation
    try {
      const expectedSignature = process.env.COINGATE_WEBHOOK_SECRET;
      return signature === expectedSignature;
    } catch (error) {
      logger.error('Failed to validate callback:', error);
      return false;
    }
  }
}

export const cryptoPaymentService = new CryptoPaymentService();