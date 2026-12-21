export type SettlementStatus = 'PENDING' | 'SUBMITTED' | 'SETTLED' | 'FAILED';

export const CRYPTOVAULT_SETTLEMENT_ABI = [
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function filledAmount(bytes32 orderDigest) view returns (uint256)',
  'function cancelled(bytes32 orderDigest) view returns (bool)',
  'function hashOrder((address maker, address baseToken, address quoteToken, bool isBuy, uint256 amount, uint256 price, uint256 nonce, uint256 expiry) order) view returns (bytes32)',
  'function settleMatchedOrders((address maker, address baseToken, address quoteToken, bool isBuy, uint256 amount, uint256 price, uint256 nonce, uint256 expiry) buyOrder, bytes buySignature, (address maker, address baseToken, address quoteToken, bool isBuy, uint256 amount, uint256 price, uint256 nonce, uint256 expiry) sellOrder, bytes sellSignature, uint256 fillAmount)',
  'function cancelOrder((address maker, address baseToken, address quoteToken, bool isBuy, uint256 amount, uint256 price, uint256 nonce, uint256 expiry) order)',
  'event OrderSettled(bytes32 indexed buyDigest, bytes32 indexed sellDigest, address indexed buyer, address seller, address baseToken, address quoteToken, uint256 fillAmount, uint256 executionPrice, uint256 quoteAmount)',
  'event OrderCancelled(bytes32 indexed orderDigest, address indexed maker)',
] as const;

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

/**
 * Reads the deployed CryptoVaultSettlement contract address from
 * `VITE_SETTLEMENT_CONTRACT_ADDRESS` at runtime. Returns `null` when unset.
 */
export function getSettlementContractAddress(): string | null {
  const configured = import.meta.env?.VITE_SETTLEMENT_CONTRACT_ADDRESS;
  if (typeof configured !== 'string') {
    return null;
  }

  const trimmed = configured.trim();
  return ETHEREUM_ADDRESS_REGEX.test(trimmed) ? trimmed : null;
}

export function formatSettlementStatus(status: SettlementStatus): string {
  switch (status) {
    case 'SETTLED':
      return 'Settled On-Chain';
    case 'SUBMITTED':
      return 'Settlement Submitted';
    case 'FAILED':
      return 'Settlement Failed';
    default:
      return 'Pending Settlement';
  }
}
