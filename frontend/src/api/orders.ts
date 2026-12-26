import type { TradingPair } from '../contracts/tokens';

export type OrderSide = 'BUY' | 'SELL';
export type OrderStatus = 'OPEN' | 'PARTIAL' | 'FILLED' | 'CANCELLED';
export type { TradingPair };

export interface PublicOrderRecord {
  id: string;
  walletAddress: string;
  maker: string;
  pair: TradingPair;
  side: OrderSide;
  isBuy: boolean;
  baseToken: string;
  quoteToken: string;
  verifyingContract: string;
  price: string;
  amount: string;
  remainingAmount: string;
  filledAmount: string;
  priceRaw: string;
  amountRaw: string;
  remainingAmountRaw: string;
  filledAmountRaw: string;
  nonce: string;
  expiry: number;
  status: OrderStatus;
  signed: boolean;
  createdAt: string;
}

export type SettlementStatus = 'PENDING' | 'SUBMITTED' | 'SETTLED' | 'FAILED';

export interface PublicOrderMatchRecord {
  id: string;
  buyOrderId: string;
  sellOrderId: string;
  pair: TradingPair;
  price: string;
  amount: string;
  quoteAmount: string;
  priceRaw: string;
  amountRaw: string;
  quoteAmountRaw: string;
  buyerAddress: string;
  sellerAddress: string;
  gasSponsoredEligible: boolean;
  minSponsoredQuote: string;
  settlementStatus: SettlementStatus;
  settlementTxHash: string | null;
  settledAt: string | null;
  settlementNote: string | null;
  createdAt: string;
}

export interface RelayerPolicyInfo {
  enabled: boolean;
  address: string | null;
  minSponsoredQuote: string;
}

export interface OrderBookSnapshot {
  pair: TradingPair;
  verifyingContract?: string;
  relayer?: RelayerPolicyInfo;
  bids: PublicOrderRecord[];
  asks: PublicOrderRecord[];
  recentMatches: PublicOrderMatchRecord[];
}

export interface PlaceOrderRequest {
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

export interface CancelOrderRequest {
  maker: string;
  nonce: string;
  verifyingContract: string;
  signature: string;
}

export interface PlaceOrderResponse {
  order: PublicOrderRecord;
  matches: PublicOrderMatchRecord[];
}

export interface SettleMatchResponse {
  match: PublicOrderMatchRecord;
  gasSponsored: boolean;
  gasUsed: string | null;
}

export interface VerifyMatchTxResponse {
  match: PublicOrderMatchRecord;
  verified: boolean;
  blockNumber: number | null;
  gasUsed: string | null;
}

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const UINT256_REGEX = /^\d+$/;
const SIGNATURE_REGEX = /^0x[0-9a-fA-F]{130}$/;
const TX_HASH_REGEX = /^0x[0-9a-fA-F]{64}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveUint256String(value: string): boolean {
  const trimmed = value.trim();
  if (!UINT256_REGEX.test(trimmed)) return false;
  return BigInt(trimmed) > 0n;
}

function parseOrderRecord(raw: unknown): PublicOrderRecord {
  if (!isPlainObject(raw)) {
    throw new Error('Malformed order record from server.');
  }

  const {
    id,
    walletAddress,
    maker,
    pair,
    side,
    isBuy,
    baseToken,
    quoteToken,
    verifyingContract,
    price,
    amount,
    remainingAmount,
    filledAmount,
    priceRaw,
    amountRaw,
    remainingAmountRaw,
    filledAmountRaw,
    nonce,
    expiry,
    status,
    signed,
    createdAt,
  } = raw;
  if (
    typeof id !== 'string' ||
    typeof walletAddress !== 'string' ||
    pair !== 'cvWETH/cvUSDC' ||
    (side !== 'BUY' && side !== 'SELL') ||
    typeof price !== 'string' ||
    typeof amount !== 'string' ||
    typeof remainingAmount !== 'string' ||
    (status !== 'OPEN' && status !== 'PARTIAL' && status !== 'FILLED' && status !== 'CANCELLED') ||
    typeof createdAt !== 'string'
  ) {
    throw new Error('Order record missing required fields.');
  }

  return {
    id,
    walletAddress,
    maker: typeof maker === 'string' ? maker : walletAddress,
    pair,
    side,
    isBuy: typeof isBuy === 'boolean' ? isBuy : side === 'BUY',
    baseToken: typeof baseToken === 'string' ? baseToken : '',
    quoteToken: typeof quoteToken === 'string' ? quoteToken : '',
    verifyingContract: typeof verifyingContract === 'string' ? verifyingContract : '',
    price,
    amount,
    remainingAmount,
    filledAmount: typeof filledAmount === 'string' ? filledAmount : '0',
    priceRaw: typeof priceRaw === 'string' ? priceRaw : '0',
    amountRaw: typeof amountRaw === 'string' ? amountRaw : '0',
    remainingAmountRaw: typeof remainingAmountRaw === 'string' ? remainingAmountRaw : '0',
    filledAmountRaw: typeof filledAmountRaw === 'string' ? filledAmountRaw : '0',
    nonce: typeof nonce === 'string' ? nonce : '0',
    expiry: typeof expiry === 'number' ? expiry : 0,
    status,
    signed: Boolean(signed),
    createdAt,
  };
}

function parseMatchRecord(raw: unknown): PublicOrderMatchRecord {
  if (!isPlainObject(raw)) {
    throw new Error('Malformed match record from server.');
  }

  const {
    id,
    buyOrderId,
    sellOrderId,
    pair,
    price,
    amount,
    quoteAmount,
    priceRaw,
    amountRaw,
    quoteAmountRaw,
    buyerAddress,
    sellerAddress,
    gasSponsoredEligible,
    minSponsoredQuote,
    settlementStatus,
    settlementTxHash,
    settledAt,
    settlementNote,
    createdAt,
  } = raw;

  if (
    typeof id !== 'string' ||
    typeof buyOrderId !== 'string' ||
    typeof sellOrderId !== 'string' ||
    pair !== 'cvWETH/cvUSDC' ||
    typeof price !== 'string' ||
    typeof amount !== 'string' ||
    typeof buyerAddress !== 'string' ||
    typeof sellerAddress !== 'string' ||
    typeof createdAt !== 'string'
  ) {
    throw new Error('Match record missing required fields.');
  }

  const validSettlementStatus: SettlementStatus =
    settlementStatus === 'SUBMITTED' ||
    settlementStatus === 'SETTLED' ||
    settlementStatus === 'FAILED'
      ? settlementStatus
      : 'PENDING';

  return {
    id,
    buyOrderId,
    sellOrderId,
    pair,
    price,
    amount,
    quoteAmount: typeof quoteAmount === 'string' ? quoteAmount : '0',
    priceRaw: typeof priceRaw === 'string' ? priceRaw : '0',
    amountRaw: typeof amountRaw === 'string' ? amountRaw : '0',
    quoteAmountRaw: typeof quoteAmountRaw === 'string' ? quoteAmountRaw : '0',
    buyerAddress,
    sellerAddress,
    gasSponsoredEligible: Boolean(gasSponsoredEligible),
    minSponsoredQuote: typeof minSponsoredQuote === 'string' ? minSponsoredQuote : '10',
    settlementStatus: validSettlementStatus,
    settlementTxHash: typeof settlementTxHash === 'string' ? settlementTxHash : null,
    settledAt: typeof settledAt === 'string' ? settledAt : null,
    settlementNote: typeof settlementNote === 'string' ? settlementNote : null,
    createdAt,
  };
}

export async function fetchOrderBook(
  pair: TradingPair = 'cvWETH/cvUSDC',
  fetchImpl: typeof fetch = fetch
): Promise<OrderBookSnapshot> {
  const response = await fetchImpl(`/api/orders?pair=${encodeURIComponent(pair)}`);
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new Error(`Invalid order book response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const serverMessage =
      isPlainObject(parsed) && typeof parsed.error === 'string'
        ? parsed.error
        : `Failed to fetch order book (HTTP ${response.status}).`;
    throw new Error(serverMessage);
  }

  if (
    !isPlainObject(parsed) ||
    parsed.pair !== 'cvWETH/cvUSDC' ||
    !Array.isArray(parsed.bids) ||
    !Array.isArray(parsed.asks) ||
    !Array.isArray(parsed.recentMatches)
  ) {
    throw new Error('Malformed order book response payload.');
  }

  let relayer: RelayerPolicyInfo | undefined;
  if (isPlainObject(parsed.relayer)) {
    relayer = {
      enabled: Boolean(parsed.relayer.enabled),
      address: typeof parsed.relayer.address === 'string' ? parsed.relayer.address : null,
      minSponsoredQuote:
        typeof parsed.relayer.minSponsoredQuote === 'string'
          ? parsed.relayer.minSponsoredQuote
          : '10',
    };
  }

  return {
    pair: parsed.pair,
    verifyingContract:
      typeof parsed.verifyingContract === 'string' ? parsed.verifyingContract : undefined,
    relayer,
    bids: parsed.bids.map(parseOrderRecord),
    asks: parsed.asks.map(parseOrderRecord),
    recentMatches: parsed.recentMatches.map(parseMatchRecord),
  };
}

export async function placeLimitOrder(
  request: PlaceOrderRequest,
  fetchImpl: typeof fetch = fetch
): Promise<PlaceOrderResponse> {
  if (!ETHEREUM_ADDRESS_REGEX.test(request.maker)) {
    throw new Error('A valid active wallet address is required.');
  }
  if (
    !ETHEREUM_ADDRESS_REGEX.test(request.baseToken) ||
    !ETHEREUM_ADDRESS_REGEX.test(request.quoteToken) ||
    !ETHEREUM_ADDRESS_REGEX.test(request.verifyingContract)
  ) {
    throw new Error('Valid contract addresses are required for order signing.');
  }
  if (!isPositiveUint256String(request.price)) {
    throw new Error('Enter a valid positive limit price.');
  }
  if (!isPositiveUint256String(request.amount)) {
    throw new Error('Enter a valid positive token amount.');
  }
  if (!UINT256_REGEX.test(request.nonce.trim())) {
    throw new Error('A valid uint256 order nonce is required.');
  }
  if (!SIGNATURE_REGEX.test(request.signature)) {
    throw new Error('A valid EIP-712 order signature is required.');
  }

  const payload = {
    maker: request.maker,
    baseToken: request.baseToken,
    quoteToken: request.quoteToken,
    isBuy: request.isBuy,
    amount: request.amount.trim(),
    price: request.price.trim(),
    nonce: request.nonce.trim(),
    expiry: request.expiry,
    verifyingContract: request.verifyingContract,
    signature: request.signature,
  };

  const response = await fetchImpl('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new Error(`Invalid order response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const serverMessage =
      isPlainObject(parsed) && typeof parsed.error === 'string'
        ? parsed.error
        : `Order submission failed (HTTP ${response.status}).`;
    throw new Error(serverMessage);
  }

  if (!isPlainObject(parsed) || !Array.isArray(parsed.matches)) {
    throw new Error('Malformed order placement response.');
  }

  return {
    order: parseOrderRecord(parsed.order),
    matches: parsed.matches.map(parseMatchRecord),
  };
}

export async function cancelLimitOrder(
  orderId: string,
  request: CancelOrderRequest,
  fetchImpl: typeof fetch = fetch
): Promise<PublicOrderRecord> {
  if (!ETHEREUM_ADDRESS_REGEX.test(request.maker)) {
    throw new Error('A valid active wallet address is required.');
  }
  if (!ETHEREUM_ADDRESS_REGEX.test(request.verifyingContract)) {
    throw new Error('A valid settlement verifyingContract address is required.');
  }
  if (!UINT256_REGEX.test(request.nonce.trim())) {
    throw new Error('A valid uint256 cancellation nonce is required.');
  }
  if (!SIGNATURE_REGEX.test(request.signature)) {
    throw new Error('A valid EIP-712 cancellation signature is required.');
  }

  const response = await fetchImpl(`/api/orders/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      maker: request.maker,
      nonce: request.nonce.trim(),
      verifyingContract: request.verifyingContract,
      signature: request.signature,
    }),
  });

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new Error(`Invalid cancel response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const serverMessage =
      isPlainObject(parsed) && typeof parsed.error === 'string'
        ? parsed.error
        : `Failed to cancel order (HTTP ${response.status}).`;
    throw new Error(serverMessage);
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Malformed cancel order response.');
  }

  return parseOrderRecord(parsed.order);
}

/**
 * Triggers server gas-relayer settlement for an eligible matched trade and waits
 * for on-chain Sepolia receipt + OrderSettled event verification.
 */
export async function settleOrderMatchViaRelayer(
  matchId: string,
  fetchImpl: typeof fetch = fetch
): Promise<SettleMatchResponse> {
  const response = await fetchImpl(`/api/orders/matches/${encodeURIComponent(matchId)}/settle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new Error(`Invalid settlement response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const serverMessage =
      isPlainObject(parsed) && typeof parsed.error === 'string'
        ? parsed.error
        : `Relayer settlement failed (HTTP ${response.status}).`;
    throw new Error(serverMessage);
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Malformed settlement response.');
  }

  return {
    match: parseMatchRecord(parsed.match),
    gasSponsored: Boolean(parsed.gasSponsored),
    gasUsed: typeof parsed.gasUsed === 'string' ? parsed.gasUsed : null,
  };
}

/**
 * Requests server on-chain verification of a Sepolia transaction hash against a
 * matched trade (checks receipt.status === 1, contract address, and OrderSettled event).
 */
export async function verifyOrderMatchTx(
  matchId: string,
  txHash: string,
  fetchImpl: typeof fetch = fetch
): Promise<VerifyMatchTxResponse> {
  const trimmed = txHash.trim();
  if (!TX_HASH_REGEX.test(trimmed)) {
    throw new Error('Enter a valid 32-byte Sepolia transaction hash (0x + 64 hex chars).');
  }

  const response = await fetchImpl(`/api/orders/matches/${encodeURIComponent(matchId)}/verify`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ txHash: trimmed }),
  });

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new Error(`Invalid verification response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const serverMessage =
      isPlainObject(parsed) && typeof parsed.error === 'string'
        ? parsed.error
        : `Transaction verification failed (HTTP ${response.status}).`;
    throw new Error(serverMessage);
  }

  if (!isPlainObject(parsed)) {
    throw new Error('Malformed verification response.');
  }

  return {
    match: parseMatchRecord(parsed.match),
    verified: Boolean(parsed.verified),
    blockNumber: typeof parsed.blockNumber === 'number' ? parsed.blockNumber : null,
    gasUsed: typeof parsed.gasUsed === 'string' ? parsed.gasUsed : null,
  };
}

export interface TokenReservationInfo {
  symbol: 'cvWETH' | 'cvUSDC';
  tokenAddress: string;
  decimals: number;
  reservedRaw: string;
  formattedReserved: string;
}

export async function fetchWalletReservations(
  walletAddress: string,
  fetchImpl: typeof fetch = fetch
): Promise<Record<'cvWETH' | 'cvUSDC', TokenReservationInfo>> {
  if (!ETHEREUM_ADDRESS_REGEX.test(walletAddress)) {
    throw new Error('A valid wallet address is required.');
  }

  const response = await fetchImpl(
    `/api/orders/reservations?walletAddress=${encodeURIComponent(walletAddress)}`
  );
  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    throw new Error(`Invalid reservations response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const serverMessage =
      isPlainObject(parsed) && typeof parsed.error === 'string'
        ? parsed.error
        : `Failed to fetch reservations (HTTP ${response.status}).`;
    throw new Error(serverMessage);
  }

  if (!isPlainObject(parsed) || !isPlainObject(parsed.reservations)) {
    throw new Error('Malformed reservations payload.');
  }

  const resMap = parsed.reservations as Record<string, unknown>;
  const parseEntry = (sym: 'cvWETH' | 'cvUSDC', decimals: number): TokenReservationInfo => {
    const rawEntry = resMap[sym];
    if (!isPlainObject(rawEntry)) {
      return {
        symbol: sym,
        tokenAddress: '',
        decimals,
        reservedRaw: '0',
        formattedReserved: '0',
      };
    }
    return {
      symbol: sym,
      tokenAddress: typeof rawEntry.tokenAddress === 'string' ? rawEntry.tokenAddress : '',
      decimals: typeof rawEntry.decimals === 'number' ? rawEntry.decimals : decimals,
      reservedRaw: typeof rawEntry.reservedRaw === 'string' ? rawEntry.reservedRaw : '0',
      formattedReserved:
        typeof rawEntry.formattedReserved === 'string' ? rawEntry.formattedReserved : '0',
    };
  };

  return {
    cvWETH: parseEntry('cvWETH', 18),
    cvUSDC: parseEntry('cvUSDC', 6),
  };
}
