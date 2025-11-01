export type SupportedCryptoCurrency = 'BTC' | 'ETH' | 'SOL' | 'DOGE' | 'LTC' | 'USDC' | 'USDT';

export type PaymentMethod = 'crypto' | 'stripe' | 'paypal';

export type PaymentStatus = 'pending' | 'confirming' | 'completed' | 'failed' | 'expired' | 'cancelled' | 'refunded';

export interface CryptoRates {
  BTC: number;
  ETH: number;
  SOL: number;
  DOGE: number;
  LTC: number;
  USDC: number;
  USDT: number;
  lastUpdated: Date;
}

export interface CryptoPaymentRequest {
  orderId: string;
  amount: number;
  currency: string; // EUR, USD
  cryptoCurrency: SupportedCryptoCurrency;
  description?: string;
  customerEmail?: string;
}

export interface CryptoPaymentResponse {
  paymentId: string;
  paymentUrl: string;
  paymentAddress: string;
  amount: number;
  currency: SupportedCryptoCurrency;
  status: string;
  expiresAt: number;
  qrCode?: string;
}

export interface PaymentDetails {
  id: string;
  orderId: string;
  method: PaymentMethod;
  currency: string;
  amount: number;
  cryptoAmount?: number;
  cryptoCurrency?: SupportedCryptoCurrency;
  status: PaymentStatus;
  transactionId?: string;
  transactionHash?: string;
  paymentAddress?: string;
  expiresAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface CryptoPaymentDetails {
  paymentAddress: string;
  amount: number;
  currency: SupportedCryptoCurrency;
  transactionHash?: string;
  confirmations?: number;
  requiredConfirmations?: number;
}

export interface StripePaymentRequest {
  orderId: string;
  amount: number;
  currency: string;
  customerEmail: string;
  paymentMethodId: string;
}

export interface StripePaymentResponse {
  paymentIntentId: string;
  clientSecret: string;
  status: string;
}

export interface PaymentCallback {
  paymentId: string;
  status: PaymentStatus;
  transactionHash?: string;
  amount?: number;
  currency?: string;
}