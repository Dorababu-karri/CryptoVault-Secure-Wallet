export type OrderSide = 'BUY' | 'SELL';
export type OrderStatus = 'OPEN' | 'PARTIAL' | 'FILLED' | 'CANCELLED';

export const DECIMAL_SCALE = 8;
const SCALE_FACTOR = 100_000_000n;
const POSITIVE_DECIMAL_REGEX = /^\d+(?:\.\d{1,8})?$/;

export interface BookOrderCandidate {
  id: string;
  makerAddress: string;
  pair: string;
  side: OrderSide;
  price: string;
  amount: string;
  remainingAmount: string;
  status: OrderStatus;
  createdAt: string;
}

export interface IncomingLimitOrder {
  id: string;
  makerAddress: string;
  pair: string;
  side: OrderSide;
  price: string;
  amount: string;
}

export interface CounterOrderUpdate {
  id: string;
  remainingAmount: string;
  status: 'PARTIAL' | 'FILLED';
}

export interface OrderMatchExecution {
  buyOrderId: string;
  sellOrderId: string;
  pair: string;
  price: string;
  amount: string;
  buyerAddress: string;
  sellerAddress: string;
}

export interface MatchResult {
  incomingRemainingAmount: string;
  incomingStatus: 'OPEN' | 'PARTIAL' | 'FILLED';
  counterUpdates: CounterOrderUpdate[];
  matches: OrderMatchExecution[];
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
 * Deterministic price-time priority (FIFO) limit-order matching engine.
 * - BUY orders match resting SELL orders with sellPrice <= buyPrice (lowest price first, then oldest).
 * - SELL orders match resting BUY orders with buyPrice >= sellPrice (highest price first, then oldest).
 * - Skips self-trades (`makerAddress === counter.makerAddress`).
 * - Execution price is always the SELLER's limit price (same rule as CryptoVaultSettlement.sol).
 */
export function matchOrderAgainstBook(
  incoming: IncomingLimitOrder,
  restingOrders: BookOrderCandidate[]
): MatchResult {
  const incomingPrice = parsePositiveDecimal(incoming.price);
  const incomingTotal = parsePositiveDecimal(incoming.amount);
  if (incomingPrice === null || incomingTotal === null) {
    throw new Error('Invalid order price or amount.');
  }

  const eligibleCounters = restingOrders
    .filter((candidate) => {
      if (candidate.pair !== incoming.pair) return false;
      if (candidate.side === incoming.side) return false;
      if (candidate.makerAddress.toLowerCase() === incoming.makerAddress.toLowerCase()) return false;
      if (candidate.status !== 'OPEN' && candidate.status !== 'PARTIAL') return false;

      const candidatePrice = parsePositiveDecimal(candidate.price);
      const candidateRemaining = parsePositiveDecimal(candidate.remainingAmount);
      if (candidatePrice === null || candidateRemaining === null) return false;

      return incoming.side === 'BUY'
        ? candidatePrice <= incomingPrice
        : candidatePrice >= incomingPrice;
    })
    .sort((a, b) => {
      const priceA = parsePositiveDecimal(a.price)!;
      const priceB = parsePositiveDecimal(b.price)!;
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

    const counterRemaining = parsePositiveDecimal(counter.remainingAmount)!;
    const fillAmount = remainingIncoming < counterRemaining ? remainingIncoming : counterRemaining;
    if (fillAmount <= 0n) continue;

    remainingIncoming -= fillAmount;
    const nextCounterRemaining = counterRemaining - fillAmount;

    counterUpdates.push({
      id: counter.id,
      remainingAmount: formatScaledDecimal(nextCounterRemaining),
      status: nextCounterRemaining === 0n ? 'FILLED' : 'PARTIAL',
    });

    const isIncomingBuyer = incoming.side === 'BUY';
    const sellerPrice = isIncomingBuyer ? parsePositiveDecimal(counter.price)! : incomingPrice;
    matches.push({
      buyOrderId: isIncomingBuyer ? incoming.id : counter.id,
      sellOrderId: isIncomingBuyer ? counter.id : incoming.id,
      pair: incoming.pair,
      price: formatScaledDecimal(sellerPrice),
      amount: formatScaledDecimal(fillAmount),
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
    incomingRemainingAmount: formatScaledDecimal(remainingIncoming),
    incomingStatus,
    counterUpdates,
    matches,
  };
}
