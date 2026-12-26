import { ethers } from 'ethers';
import { SEPOLIA_CHAIN_ID } from '../config/markets';

const SECP256K1_HALF_ORDER =
  0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;

export interface CryptoVaultEip712Domain {
  name: 'CryptoVault';
  version: '1';
  chainId: number;
  verifyingContract: string;
}

export function buildEip712Domain(
  verifyingContract: string,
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

export interface SignableContractOrder {
  maker: string;
  baseToken: string;
  quoteToken: string;
  isBuy: boolean;
  amount: string;
  price: string;
  nonce: string;
  expiry: number | string;
}

export interface SignableCancelOrder {
  orderId: string;
  maker: string;
  nonce: string;
}

function hasValidLowSSignature(signature: string): boolean {
  if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    return false;
  }
  try {
    const parsed = ethers.Signature.from(signature);
    if (parsed.v !== 27 && parsed.v !== 28) {
      return false;
    }
    return BigInt(parsed.s) <= SECP256K1_HALF_ORDER;
  } catch {
    return false;
  }
}

export function hashContractOrder(
  order: SignableContractOrder,
  verifyingContract: string,
  chainId: number = SEPOLIA_CHAIN_ID
): string {
  const domain = buildEip712Domain(verifyingContract, chainId);
  return ethers.TypedDataEncoder.hash(domain, ORDER_EIP712_TYPES, {
    maker: ethers.getAddress(order.maker),
    baseToken: ethers.getAddress(order.baseToken),
    quoteToken: ethers.getAddress(order.quoteToken),
    isBuy: order.isBuy,
    amount: BigInt(order.amount),
    price: BigInt(order.price),
    nonce: BigInt(order.nonce),
    expiry: BigInt(order.expiry),
  });
}

/**
 * Verifies an EIP-712 Order signature using the exact contract domain and struct,
 * including low-s malleability enforcement identical to CryptoVaultSettlement.recoverSigner.
 */
export function verifyOrderSignature(
  order: SignableContractOrder,
  signature: string,
  verifyingContract: string,
  chainId: number = SEPOLIA_CHAIN_ID
): boolean {
  if (!hasValidLowSSignature(signature)) {
    return false;
  }
  try {
    const domain = buildEip712Domain(verifyingContract, chainId);
    const recovered = ethers.verifyTypedData(
      domain,
      ORDER_EIP712_TYPES,
      {
        maker: ethers.getAddress(order.maker),
        baseToken: ethers.getAddress(order.baseToken),
        quoteToken: ethers.getAddress(order.quoteToken),
        isBuy: order.isBuy,
        amount: BigInt(order.amount),
        price: BigInt(order.price),
        nonce: BigInt(order.nonce),
        expiry: BigInt(order.expiry),
      },
      signature
    );
    return recovered.toLowerCase() === order.maker.toLowerCase();
  } catch {
    return false;
  }
}

/**
 * Verifies an EIP-712 CancelOrder signature bound to the same CryptoVault domain.
 */
export function verifyCancelOrderSignature(
  cancelPayload: SignableCancelOrder,
  signature: string,
  verifyingContract: string,
  chainId: number = SEPOLIA_CHAIN_ID
): boolean {
  if (!hasValidLowSSignature(signature)) {
    return false;
  }
  try {
    const domain = buildEip712Domain(verifyingContract, chainId);
    const recovered = ethers.verifyTypedData(
      domain,
      CANCEL_ORDER_EIP712_TYPES,
      {
        orderId: cancelPayload.orderId,
        maker: ethers.getAddress(cancelPayload.maker),
        nonce: BigInt(cancelPayload.nonce),
      },
      signature
    );
    return recovered.toLowerCase() === cancelPayload.maker.toLowerCase();
  } catch {
    return false;
  }
}
