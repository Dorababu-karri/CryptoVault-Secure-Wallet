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

const DEFAULT_ORDER_TTL_SECONDS = 86400; // 24 hours

export interface SignedLimitOrderPayload {
  walletAddress: string;
  pair: 'ETH/USDC';
  side: 'BUY' | 'SELL';
  price: string;
  amount: string;
  nonce: string;
  expiry: number;
  signature: string;
}

export interface SignedCancelOrderPayload {
  walletAddress: string;
  nonce: string;
  signature: string;
}

function generateNonce(): string {
  return ethers.hexlify(ethers.randomBytes(16));
}

/**
 * Signs an off-chain ETH/USDC limit order locally in browser memory using EIP-712.
 * Never logs or returns the private key.
 */
export async function signLimitOrder(
  privateKey: string,
  params: {
    walletAddress: string;
    pair: 'ETH/USDC';
    side: 'BUY' | 'SELL';
    price: string;
    amount: string;
  }
): Promise<SignedLimitOrderPayload> {
  const wallet = new ethers.Wallet(privateKey);
  if (wallet.address.toLowerCase() !== params.walletAddress.toLowerCase()) {
    throw new Error('Active signing key does not match the wallet address.');
  }

  const nonce = generateNonce();
  const expiry = Math.floor(Date.now() / 1000) + DEFAULT_ORDER_TTL_SECONDS;
  const typedValue = {
    walletAddress: params.walletAddress.toLowerCase(),
    pair: params.pair,
    side: params.side,
    price: params.price.trim(),
    amount: params.amount.trim(),
    nonce,
    expiry,
  };

  const signature = await wallet.signTypedData(
    CRYPTOVAULT_EIP712_DOMAIN,
    ORDER_EIP712_TYPES,
    typedValue
  );

  return {
    ...typedValue,
    signature,
  };
}

/**
 * Signs an off-chain order cancellation message locally in browser memory using EIP-712.
 * Never logs or returns the private key.
 */
export async function signCancelOrder(
  privateKey: string,
  orderId: string,
  walletAddress: string
): Promise<SignedCancelOrderPayload> {
  const wallet = new ethers.Wallet(privateKey);
  if (wallet.address.toLowerCase() !== walletAddress.toLowerCase()) {
    throw new Error('Active signing key does not match the wallet address.');
  }

  const nonce = generateNonce();
  const normalizedAddress = walletAddress.toLowerCase();
  const signature = await wallet.signTypedData(
    CRYPTOVAULT_EIP712_DOMAIN,
    CANCEL_ORDER_EIP712_TYPES,
    {
      orderId,
      walletAddress: normalizedAddress,
      nonce,
    }
  );

  return {
    walletAddress: normalizedAddress,
    nonce,
    signature,
  };
}
