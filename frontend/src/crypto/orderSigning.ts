import { ethers } from 'ethers';
import {
  getSettlementContractAddress,
  SEPOLIA_CHAIN_ID,
} from '../contracts/settlement';
import {
  computeQuoteAmountRaw,
  getMarketConfig,
  parseOrderAmountRaw,
  parseOrderPriceRaw,
} from '../contracts/tokens';
import type { TradingPair } from '../contracts/tokens';

export interface CryptoVaultEip712Domain {
  name: 'CryptoVault';
  version: '1';
  chainId: number;
  verifyingContract: string;
}

export function buildEip712Domain(
  verifyingContract: string = getSettlementContractAddress(),
  chainId: number = SEPOLIA_CHAIN_ID
): CryptoVaultEip712Domain {
  return {
    name: 'CryptoVault',
    version: '1',
    chainId,
    verifyingContract: ethers.getAddress(verifyingContract),
  };
}

/**
 * Matches CryptoVaultSettlement.sol ORDER_TYPEHASH byte-for-byte:
 * Order(address maker,address baseToken,address quoteToken,bool isBuy,uint256 amount,uint256 price,uint256 nonce,uint256 expiry)
 */
export const ORDER_EIP712_TYPES = {
  Order: [
    { name: 'maker', type: 'address' },
    { name: 'baseToken', type: 'address' },
    { name: 'quoteToken', type: 'address' },
    { name: 'isBuy', type: 'bool' },
    { name: 'amount', type: 'uint256' },
    { name: 'price', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'expiry', type: 'uint256' },
  ],
};

export const CANCEL_ORDER_EIP712_TYPES = {
  CancelOrder: [
    { name: 'orderId', type: 'string' },
    { name: 'maker', type: 'address' },
    { name: 'nonce', type: 'uint256' },
  ],
};

const DEFAULT_ORDER_TTL_SECONDS = 86400; // 24 hours
export const MAX_ORDER_TTL_SECONDS = 7 * 86400; // 7 days max signature lifetime

export interface SignedLimitOrderPayload {
  maker: string;
  baseToken: string;
  quoteToken: string;
  isBuy: boolean;
  amount: string;
  price: string;
  nonce: string;
  expiry: number;
  verifyingContract: string;
  signature: string;
}

export interface SignedCancelOrderPayload {
  maker: string;
  nonce: string;
  verifyingContract: string;
  signature: string;
}

function generateUint256Nonce(): bigint {
  const value = BigInt(ethers.hexlify(ethers.randomBytes(16)));
  return value === 0n ? 1n : value;
}

/**
 * Signs an off-chain limit order locally in browser memory using the exact
 * CryptoVaultSettlement.sol EIP-712 Order struct and domain (with verifyingContract).
 * Never logs or returns the private key.
 */
export async function signLimitOrder(
  privateKey: string,
  params: {
    walletAddress: string;
    pair: TradingPair;
    side: 'BUY' | 'SELL';
    price: string;
    amount: string;
    ttlSeconds?: number;
    verifyingContract?: string;
  }
): Promise<SignedLimitOrderPayload> {
  const wallet = new ethers.Wallet(privateKey);
  if (wallet.address.toLowerCase() !== params.walletAddress.toLowerCase()) {
    throw new Error('Active signing key does not match the wallet address.');
  }

  const ttlSeconds = params.ttlSeconds ?? DEFAULT_ORDER_TTL_SECONDS;
  if (!Number.isInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > MAX_ORDER_TTL_SECONDS) {
    throw new Error('Order expiry duration must be between 1 second and 7 days.');
  }

  const market = getMarketConfig(params.pair);
  const verifyingContract = ethers.getAddress(
    params.verifyingContract ?? getSettlementContractAddress()
  );

  const amountRaw = parseOrderAmountRaw(params.amount, market);
  const priceRaw = parseOrderPriceRaw(params.price, market);
  if (computeQuoteAmountRaw(amountRaw, priceRaw) <= 0n) {
    throw new Error(
      `Order total is too small to settle on-chain in ${market.quoteToken.symbol} units.`
    );
  }

  const nonceBig = generateUint256Nonce();
  const expiry = Math.floor(Date.now() / 1000) + ttlSeconds;
  const isBuy = params.side === 'BUY';
  const makerAddress = ethers.getAddress(wallet.address);
  const baseTokenAddress = ethers.getAddress(market.baseToken.address);
  const quoteTokenAddress = ethers.getAddress(market.quoteToken.address);

  const domain = buildEip712Domain(verifyingContract);
  const signature = await wallet.signTypedData(domain, ORDER_EIP712_TYPES, {
    maker: makerAddress,
    baseToken: baseTokenAddress,
    quoteToken: quoteTokenAddress,
    isBuy,
    amount: amountRaw,
    price: priceRaw,
    nonce: nonceBig,
    expiry: BigInt(expiry),
  });

  return {
    maker: makerAddress.toLowerCase(),
    baseToken: baseTokenAddress.toLowerCase(),
    quoteToken: quoteTokenAddress.toLowerCase(),
    isBuy,
    amount: amountRaw.toString(10),
    price: priceRaw.toString(10),
    nonce: nonceBig.toString(10),
    expiry,
    verifyingContract: verifyingContract.toLowerCase(),
    signature,
  };
}

/**
 * Signs an off-chain order cancellation message locally in browser memory using the
 * same CryptoVault EIP-712 domain (bound to chainId and verifyingContract).
 * Never logs or returns the private key.
 */
export async function signCancelOrder(
  privateKey: string,
  orderId: string,
  walletAddress: string,
  verifyingContractInput?: string
): Promise<SignedCancelOrderPayload> {
  const wallet = new ethers.Wallet(privateKey);
  if (wallet.address.toLowerCase() !== walletAddress.toLowerCase()) {
    throw new Error('Active signing key does not match the wallet address.');
  }

  const verifyingContract = ethers.getAddress(
    verifyingContractInput ?? getSettlementContractAddress()
  );
  const makerAddress = ethers.getAddress(wallet.address);
  const nonceBig = generateUint256Nonce();
  const domain = buildEip712Domain(verifyingContract);

  const signature = await wallet.signTypedData(domain, CANCEL_ORDER_EIP712_TYPES, {
    orderId,
    maker: makerAddress,
    nonce: nonceBig,
  });

  return {
    maker: makerAddress.toLowerCase(),
    nonce: nonceBig.toString(10),
    verifyingContract: verifyingContract.toLowerCase(),
    signature,
  };
}
