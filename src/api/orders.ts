export type OrderSide = 'BUY' | 'SELL';
export type OrderStatus = 'OPEN' | 'PARTIAL' | 'FILLED' | 'CANCELLED';
export type TradingPair = 'ETH/USDC';

export interface PublicOrderRecord {
  id: string;
  walletAddress: string;
  pair: TradingPair;
  side: OrderSide;
  price: string;
  amount: string;
  remainingAmount: string;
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
  buyerAddress: string;
  sellerAddress: string;
  settlementStatus: SettlementStatus;
  settlementTxHash: string | null;
  settledAt: string | null;
  createdAt: string;
}

export interface OrderBookSnapshot {
  pair: TradingPair;
  bids: PublicOrderRecord[];
  asks: PublicOrderRecord[];
  recentMatches: PublicOrderMatchRecord[];
}

export interface PlaceOrderRequest {
  walletAddress: string;
  pair: TradingPair;
  side: OrderSide;
  price: string;
  amount: string;
  nonce: string;
  expiry: number;
  signature: string;
}

export interface CancelOrderRequest {
  walletAddress: string;
  nonce: string;
  signature: string;
}

export interface PlaceOrderResponse {
  order: PublicOrderRecord;
  matches: PublicOrderMatchRecord[];
}

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const POSITIVE_DECIMAL_REGEX = /^\d+(?:\.\d{1,8})?$/;
const SIGNATURE_REGEX = /^0x[0-9a-fA-F]{130}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isPositiveDecimalString(value: string): boolean {
  const trimmed = value.trim();
  if (!POSITIVE_DECIMAL_REGEX.test(trimmed)) return false;
  return Number(trimmed) > 0;
}

function parseOrderRecord(raw: unknown): PublicOrderRecord {
  if (!isPlainObject(raw)) {
    throw new Error('Malformed order record from server.');
  }

  const {
    id,
    walletAddress,
    pair,
    side,
    price,
    amount,
    remainingAmount,
    status,
    signed,
    createdAt,
  } = raw;
  if (
    typeof id !== 'string' ||
    typeof walletAddress !== 'string' ||
    pair !== 'ETH/USDC' ||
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
    pair,
    side,
    price,
    amount,
    remainingAmount,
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
    buyerAddress,
    sellerAddress,
    settlementStatus,
    settlementTxHash,
    settledAt,
    createdAt,
  } = raw;

  if (
    typeof id !== 'string' ||
    typeof buyOrderId !== 'string' ||
    typeof sellOrderId !== 'string' ||
    pair !== 'ETH/USDC' ||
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
    buyerAddress,
    sellerAddress,
    settlementStatus: validSettlementStatus,
    settlementTxHash: typeof settlementTxHash === 'string' ? settlementTxHash : null,
    settledAt: typeof settledAt === 'string' ? settledAt : null,
    createdAt,
  };
}

export async function fetchOrderBook(
  pair: TradingPair = 'ETH/USDC',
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
    parsed.pair !== 'ETH/USDC' ||
    !Array.isArray(parsed.bids) ||
    !Array.isArray(parsed.asks) ||
    !Array.isArray(parsed.recentMatches)
  ) {
    throw new Error('Malformed order book response payload.');
  }

  return {
    pair: parsed.pair,
    bids: parsed.bids.map(parseOrderRecord),
    asks: parsed.asks.map(parseOrderRecord),
    recentMatches: parsed.recentMatches.map(parseMatchRecord),
  };
}

/**
 * Submits strictly public EIP-712 signed limit order fields to the off-chain
 * matching engine. Never accepts or sends private keys, mnemonics, or passwords.
 */
export async function placeLimitOrder(
  request: PlaceOrderRequest,
  fetchImpl: typeof fetch = fetch
): Promise<PlaceOrderResponse> {
  if (!ETHEREUM_ADDRESS_REGEX.test(request.walletAddress)) {
    throw new Error('A valid active wallet address is required.');
  }
  if (!isPositiveDecimalString(request.price)) {
    throw new Error('Enter a valid positive limit price (up to 8 decimal places).');
  }
  if (!isPositiveDecimalString(request.amount)) {
    throw new Error('Enter a valid positive ETH amount (up to 8 decimal places).');
  }
  if (!SIGNATURE_REGEX.test(request.signature)) {
    throw new Error('A valid EIP-712 order signature is required.');
  }

  const payload = {
    walletAddress: request.walletAddress,
    pair: request.pair,
    side: request.side,
    price: request.price.trim(),
    amount: request.amount.trim(),
    nonce: request.nonce,
    expiry: request.expiry,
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
  if (!ETHEREUM_ADDRESS_REGEX.test(request.walletAddress)) {
    throw new Error('A valid active wallet address is required.');
  }
  if (!SIGNATURE_REGEX.test(request.signature)) {
    throw new Error('A valid EIP-712 cancellation signature is required.');
  }

  const response = await fetchImpl(`/api/orders/${encodeURIComponent(orderId)}`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      walletAddress: request.walletAddress,
      nonce: request.nonce,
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
