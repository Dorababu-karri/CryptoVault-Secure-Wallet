import { ethers } from 'ethers';

export const CRYPTOVAULT_EIP712_DOMAIN = {
  name: 'CryptoVault',
  version: '1',
  chainId: 11155111, // Sepolia testnet
} as const;

export const ORDER_EIP712_TYPES = {
  LimitOrder: [
    { name: 'walletAddress', type: 'address' },
    { name: 'pair', type: 'string' },
    { name: 'side', type: 'string' },
    { name: 'price', type: 'string' },
    { name: 'amount', type: 'string' },
    { name: 'nonce', type: 'string' },
    { name: 'expiry', type: 'uint256' },
  ],
};

export const CANCEL_ORDER_EIP712_TYPES = {
  CancelOrder: [
    { name: 'orderId', type: 'string' },
    { name: 'walletAddress', type: 'address' },
    { name: 'nonce', type: 'string' },
  ],
};

export interface SignableLimitOrder {
  walletAddress: string;
  pair: string;
  side: 'BUY' | 'SELL';
  price: string;
  amount: string;
  nonce: string;
  expiry: number;
}

export interface SignableCancelOrder {
  orderId: string;
  walletAddress: string;
  nonce: string;
}

/**
 * Verifies an EIP-712 LimitOrder signature and confirms the recovered signer
 * matches the claimed `walletAddress`. Never accepts or handles private keys.
 */
export function verifyOrderSignature(order: SignableLimitOrder, signature: string): boolean {
  try {
    const recovered = ethers.verifyTypedData(
      CRYPTOVAULT_EIP712_DOMAIN,
      ORDER_EIP712_TYPES,
      order,
      signature
    );
    return recovered.toLowerCase() === order.walletAddress.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Verifies an EIP-712 CancelOrder signature and confirms the recovered signer
 * matches the claimed `walletAddress`.
 */
export function verifyCancelOrderSignature(
  cancelPayload: SignableCancelOrder,
  signature: string
): boolean {
  try {
    const recovered = ethers.verifyTypedData(
      CRYPTOVAULT_EIP712_DOMAIN,
      CANCEL_ORDER_EIP712_TYPES,
      cancelPayload,
      signature
    );
    return recovered.toLowerCase() === cancelPayload.walletAddress.toLowerCase();
  } catch {
    return false;
  }
}
