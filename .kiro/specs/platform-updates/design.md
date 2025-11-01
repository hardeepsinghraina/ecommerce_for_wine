# Design Document

## Overview

This design implements three critical platform updates: direct cryptocurrency payments, age verification compliance, and an intelligent chatbot system. The solution prioritizes user experience while ensuring legal compliance and payment security.

## Architecture

### Payment System Architecture
- **Direct Wallet Integration**: Replace Stripe with hardcoded wallet addresses for three cryptocurrencies
- **QR Code Generation**: Dynamic QR code creation for mobile payment convenience
- **Transaction Monitoring**: Optional blockchain verification system for payment confirmation
- **Payment UI**: Clean, crypto-focused payment interface with clear instructions

### Age Verification System
- **Session-Based Storage**: Use browser sessionStorage to prevent repeated verification prompts
- **Modal Overlay**: Full-screen blocking overlay with luxury design aesthetic
- **Legal Compliance**: Clear age requirement messaging and terms acceptance

### Chatbot System
- **Static Response Engine**: Predefined Q&A pairs with intelligent text matching
- **Floating Widget**: Non-intrusive chat interface positioned for easy access
- **Response Categories**: Organized responses covering authenticity, payments, storage, and product details

## Components and Interfaces

### 1. Crypto Payment Components

#### `CryptoPaymentSelector`
```typescript
interface CryptoPaymentProps {
  selectedCurrency: 'BTC' | 'ETH' | 'USDT_TRC20';
  onCurrencyChange: (currency: string) => void;
  amount: number;
}
```

#### `WalletAddressDisplay`
```typescript
interface WalletConfig {
  BTC: 'bc1qkgve6jynj7hnhyy3n6hz68zz66yuglzqzr83r5';
  ETH: '0xc71b5d01e24F8D0d31e464D15B2b04032f58F4b3';
  USDT_TRC20: 'TXeXRbMZuunsMS558WV6xWBFiXTmgbQQnp';
}
```

### 2. Age Verification Components

#### `AgeVerificationOverlay`
```typescript
interface AgeVerificationState {
  isVerified: boolean;
  showOverlay: boolean;
  hasAcceptedTerms: boolean;
}
```

### 3. Chatbot Components

#### `ChatbotWidget`
```typescript
interface ChatMessage {
  id: string;
  text: string;
  isUser: boolean;
  timestamp: Date;
}

interface PredefinedResponse {
  keywords: string[];
  response: string;
  category: 'authenticity' | 'payments' | 'storage' | 'product';
}
```

## Data Models

### Payment Configuration
```typescript
const WALLET_ADDRESSES = {
  BTC: 'bc1qkgve6jynj7hnhyy3n6hz68zz66yuglzqzr83r5',
  ETH: '0xc71b5d01e24F8D0d31e464D15B2b04032f58F4b3',
  USDT_TRC20: 'TXeXRbMZuunsMS558WV6xWBFiXTmgbQQnp'
};
```

### Chatbot Knowledge Base
```typescript
const CHATBOT_RESPONSES = [
  {
    keywords: ['authenticity', 'verify', 'bottle', 'real'],
    response: 'Each bottle includes a blockchain-secured digital certificate accessible through a unique QR code.',
    category: 'authenticity'
  },
  {
    keywords: ['digital', 'certificate', 'nft'],
    response: "It's a tamper-proof NFT-based record verifying the wine's origin, age, and ownership history.",
    category: 'authenticity'
  },
  // ... additional 18 responses
];
```

## Error Handling

### Payment Errors
- Invalid wallet address format validation
- Network connectivity issues during QR code generation
- Clear error messages for unsupported payment methods

### Age Verification Errors
- Browser storage unavailable fallback
- Clear messaging for age requirement failures
- Graceful degradation for users who decline verification

### Chatbot Errors
- Fallback responses for unmatched queries
- Error handling for malformed user input
- Graceful degradation when response matching fails

## Testing Strategy

### Payment System Testing
- Unit tests for wallet address validation
- Integration tests for QR code generation
- Manual testing with actual cryptocurrency wallets

### Age Verification Testing
- Unit tests for session storage functionality
- Cross-browser compatibility testing
- Accessibility testing for modal overlay

### Chatbot Testing
- Unit tests for response matching algorithm
- Integration tests for chat interface
- User acceptance testing for response accuracy and helpfulness

## Implementation Considerations

### Security
- Wallet addresses are read-only (no private keys in code)
- Age verification uses session storage (not persistent tracking)
- Chatbot responses contain no sensitive information

### Performance
- QR codes generated client-side to reduce server load
- Chatbot responses cached in memory for instant access
- Age verification overlay loads asynchronously

### Accessibility
- Age verification modal supports keyboard navigation
- Chatbot widget includes proper ARIA labels
- Payment interface supports screen readers

### Mobile Optimization
- QR codes optimized for mobile camera scanning
- Chatbot widget responsive design
- Age verification overlay mobile-friendly layout