export type OrderSide = 'BUY' | 'SELL';
export type OrderStatus = 'OPEN' | 'PARTIAL' | 'FILLED' | 'CANCELLED';

export const DECIMAL_SCALE = 8;
const SCALE_FACTOR = 100_000_000n;
const POSITIVE_DECIMAL_REGEX = /^\d+(?:\.\d{1,8})?$/;
const UINT256_REGEX = /^\d+$/;
const MAX_UINT256 = (1n << 256n) - 1n;

export interface BookOrderCandidate {
  id: string;
  makerAddress: string;
  pair: string;
  side: OrderSide;
  priceRaw: string;
  amountRaw: string;
  remainingAmountRaw: string;
  status: OrderStatus;
  createdAt: string;
}

export interface IncomingLimitOrder {
  id: string;
  makerAddress: string;
  pair: string;
  side: OrderSide;
  priceRaw: string;
  amountRaw: string;
}

export interface CounterOrderUpdate {
  id: string;
  remainingAmountRaw: string;
  status: 'PARTIAL' | 'FILLED';
}

export interface OrderMatchExecution {
  buyOrderId: string;
  sellOrderId: string;
  pair: string;
  priceRaw: string;
  amountRaw: string;
  buyerAddress: string;
  sellerAddress: string;
}

export interface MatchResult {
  incomingRemainingAmountRaw: string;
  incomingStatus: 'OPEN' | 'PARTIAL' | 'FILLED';
  counterUpdates: CounterOrderUpdate[];
  matches: OrderMatchExecution[];
}

/**
 * Parses a positive uint256 decimal integer string (`1` .. `2^256 - 1`).
 */
export function parsePositiveUint256(raw: string): bigint | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!UINT256_REGEX.test(trimmed)) return null;
  const value = BigInt(trimmed);
  if (value <= 0n || value > MAX_UINT256) return null;
  return value;
}

/**
 * Parses a non-negative uint256 decimal integer string (`0` .. `2^256 - 1`).
 */
export function parseUint256(raw: string): bigint | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!UINT256_REGEX.test(trimmed)) return null;
  const value = BigInt(trimmed);
  if (value < 0n || value > MAX_UINT256) return null;
  return value;
}

/**
 * Parses a positive decimal string with up to 8 fractional digits into exact
 * fixed-point BigInt micro-units (`10^-8`), avoiding IEEE-754 float drift.
 */
export function parsePositiveDecimal(raw: string): bigint | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!POSITIVE_DECIMAL_REGEX.test(trimmed)) return null;

  const [whole, fraction = ''] = trimmed.split('.');
  const scaled = BigInt(whole) * SCALE_FACTOR + BigInt(fraction.padEnd(DECIMAL_SCALE, '0'));
  return scaled > 0n ? scaled : null;
}

/**
 * Formats exact BigInt micro-units (`10^-8`) back into a clean decimal string.
 */
export function formatScaledDecimal(units: bigint): string {
  const whole = units / SCALE_FACTOR;
  const remainder = units % SCALE_FACTOR;
  if (remainder === 0n) {
    return whole.toString();
  }
  const fracStr = remainder.toString().padStart(DECIMAL_SCALE, '0').replace(/0+$/, '');
  return `${whole.toString()}.${fracStr}`;
}

/**
 * Deterministic price-time priority (FIFO) limit-order matching engine operating on
 * exact on-chain uint256 raw units (supports 6, 8, 18, or any ERC-20 token decimals).
 * - BUY orders match resting SELL orders with sellPriceRaw <= buyPriceRaw (lowest price first, then oldest).
 * - SELL orders match resting BUY orders with buyPriceRaw >= sellPriceRaw (highest price first, then oldest).
 * - Skips self-trades (`makerAddress === counter.makerAddress`).
 * - Execution price is always the SELLER's limit price (same rule as CryptoVaultSettlement.sol).
 */
export function matchOrderAgainstBook(
  incoming: IncomingLimitOrder,
  restingOrders: BookOrderCandidate[]
): MatchResult {
  const incomingPrice = parsePositiveUint256(incoming.priceRaw);
  const incomingTotal = parsePositiveUint256(incoming.amountRaw);
  if (incomingPrice === null || incomingTotal === null) {
    throw new Error('Invalid order priceRaw or amountRaw.');
  }

  const eligibleCounters = restingOrders
    .filter((candidate) => {
      if (candidate.pair !== incoming.pair) return false;
      if (candidate.side === incoming.side) return false;
      if (candidate.makerAddress.toLowerCase() === incoming.makerAddress.toLowerCase()) return false;
      if (candidate.status !== 'OPEN' && candidate.status !== 'PARTIAL') return false;

      const candidatePrice = parsePositiveUint256(candidate.priceRaw);
      const candidateRemaining = parsePositiveUint256(candidate.remainingAmountRaw);
      if (candidatePrice === null || candidateRemaining === null) return false;

      return incoming.side === 'BUY'
        ? candidatePrice <= incomingPrice
        : candidatePrice >= incomingPrice;
    })
    .sort((a, b) => {
      const priceA = parsePositiveUint256(a.priceRaw)!;
      const priceB = parsePositiveUint256(b.priceRaw)!;
      if (priceA !== priceB) {
        return incoming.side === 'BUY'
          ? priceA < priceB
            ? -1
            : 1
          : priceA > priceB
            ? -1
            : 1;
      }
      return Date.parse(a.createdAt) - Date.parse(b.createdAt);
    });

  let remainingIncoming = incomingTotal;
  const counterUpdates: CounterOrderUpdate[] = [];
  const matches: OrderMatchExecution[] = [];

  for (const counter of eligibleCounters) {
    if (remainingIncoming === 0n) break;

    const counterRemaining = parsePositiveUint256(counter.remainingAmountRaw)!;
    const fillAmount = remainingIncoming < counterRemaining ? remainingIncoming : counterRemaining;
    if (fillAmount <= 0n) continue;

    remainingIncoming -= fillAmount;
    const nextCounterRemaining = counterRemaining - fillAmount;

    counterUpdates.push({
      id: counter.id,
      remainingAmountRaw: nextCounterRemaining.toString(10),
      status: nextCounterRemaining === 0n ? 'FILLED' : 'PARTIAL',
    });

    const isIncomingBuyer = incoming.side === 'BUY';
    const sellerPrice = isIncomingBuyer ? parsePositiveUint256(counter.priceRaw)! : incomingPrice;
    matches.push({
      buyOrderId: isIncomingBuyer ? incoming.id : counter.id,
      sellOrderId: isIncomingBuyer ? counter.id : incoming.id,
      pair: incoming.pair,
      priceRaw: sellerPrice.toString(10),
      amountRaw: fillAmount.toString(10),
      buyerAddress: isIncomingBuyer
        ? incoming.makerAddress.toLowerCase()
        : counter.makerAddress.toLowerCase(),
      sellerAddress: isIncomingBuyer
        ? counter.makerAddress.toLowerCase()
        : incoming.makerAddress.toLowerCase(),
    });
  }

  let incomingStatus: 'OPEN' | 'PARTIAL' | 'FILLED' = 'OPEN';
  if (remainingIncoming === 0n) {
    incomingStatus = 'FILLED';
  } else if (remainingIncoming < incomingTotal) {
    incomingStatus = 'PARTIAL';
  }

  return {
    incomingRemainingAmountRaw: remainingIncoming.toString(10),
    incomingStatus,
    counterUpdates,
    matches,
  };
}
