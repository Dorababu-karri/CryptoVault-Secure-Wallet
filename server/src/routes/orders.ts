import { Router } from 'express';
import type { Request, Response } from 'express';
import {
  formatScaledDecimal,
  matchOrderAgainstBook,
  parsePositiveDecimal,
} from '../orders/matchingEngine';
import type {
  BookOrderCandidate,
  OrderSide,
  OrderStatus,
} from '../orders/matchingEngine';

export const SUPPORTED_PAIRS = ['ETH/USDC'] as const;
export type TradingPair = (typeof SUPPORTED_PAIRS)[number];

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface OrderDbRow {
  id: string;
  maker_address: string;
  pair: string;
  side: OrderSide;
  price: string;
  amount: string;
  remaining_amount: string;
  status: OrderStatus;
  created_at: Date | string;
}

export interface OrderMatchDbRow {
  id: string;
  buy_order_id: string;
  sell_order_id: string;
  pair: string;
  price: string;
  amount: string;
  buyer_address: string;
  seller_address: string;
  created_at: Date | string;
}

export type GenericDbQueryFn = (
  text: string,
  params?: unknown[]
) => Promise<{ rows: Array<Record<string, unknown>> }>;

export interface OrderDbClient {
  query: GenericDbQueryFn;
  release: () => void;
}

export interface PublicOrderRecord {
  id: string;
  walletAddress: string;
  pair: TradingPair;
  side: OrderSide;
  price: string;
  amount: string;
  remainingAmount: string;
  status: OrderStatus;
  createdAt: string;
}

export interface PublicOrderMatchRecord {
  id: string;
  buyOrderId: string;
  sellOrderId: string;
  pair: TradingPair;
  price: string;
  amount: string;
  buyerAddress: string;
  sellerAddress: string;
  createdAt: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function trimNumericString(value: unknown): string {
  const raw = String(value);
  const parsed = parsePositiveDecimal(raw);
  if (parsed !== null) {
    return formatScaledDecimal(parsed);
  }
  if (/^0(?:\.0+)?$/.test(raw.trim())) {
    return '0';
  }
  return raw;
}

function mapOrderRow(row: OrderDbRow): PublicOrderRecord {
  return {
    id: String(row.id),
    walletAddress: String(row.maker_address).toLowerCase(),
    pair: (row.pair as TradingPair) ?? 'ETH/USDC',
    side: row.side,
    price: trimNumericString(row.price),
    amount: trimNumericString(row.amount),
    remainingAmount: trimNumericString(row.remaining_amount),
    status: row.status,
    createdAt: toIsoString(row.created_at),
  };
}

function mapMatchRow(row: OrderMatchDbRow): PublicOrderMatchRecord {
  return {
    id: String(row.id),
    buyOrderId: String(row.buy_order_id),
    sellOrderId: String(row.sell_order_id),
    pair: (row.pair as TradingPair) ?? 'ETH/USDC',
    price: trimNumericString(row.price),
    amount: trimNumericString(row.amount),
    buyerAddress: String(row.buyer_address).toLowerCase(),
    sellerAddress: String(row.seller_address).toLowerCase(),
    createdAt: toIsoString(row.created_at),
  };
}

function mapRowToCandidate(row: OrderDbRow): BookOrderCandidate {
  return {
    id: String(row.id),
    makerAddress: String(row.maker_address).toLowerCase(),
    pair: String(row.pair),
    side: row.side,
    price: trimNumericString(row.price),
    amount: trimNumericString(row.amount),
    remainingAmount: trimNumericString(row.remaining_amount),
    status: row.status,
    createdAt: toIsoString(row.created_at),
  };
}

export function parseCreateOrderPayload(body: unknown):
  | {
      ok: true;
      walletAddress: string;
      pair: TradingPair;
      side: OrderSide;
      price: string;
      amount: string;
    }
  | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const allowedKeys = ['amount', 'pair', 'price', 'side', 'walletAddress'];
  const keys = Object.keys(body).sort();
  if (
    keys.length !== allowedKeys.length ||
    keys.some((key, index) => key !== allowedKeys[index])
  ) {
    return {
      ok: false,
      error: 'Request body must contain only walletAddress, pair, side, price, and amount.',
    };
  }

  const { walletAddress, pair, side, price, amount } = body;

  if (typeof walletAddress !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(walletAddress)) {
    return {
      ok: false,
      error: 'walletAddress must be a valid Ethereum address (0x followed by 40 hexadecimal characters).',
    };
  }

  if (pair !== 'ETH/USDC') {
    return { ok: false, error: 'Unsupported trading pair. Supported pair: ETH/USDC.' };
  }

  if (side !== 'BUY' && side !== 'SELL') {
    return { ok: false, error: 'side must be BUY or SELL.' };
  }

  const parsedPrice = typeof price === 'string' ? parsePositiveDecimal(price) : null;
  if (parsedPrice === null) {
    return {
      ok: false,
      error: 'price must be a positive decimal string with up to 8 decimal places.',
    };
  }

  const parsedAmount = typeof amount === 'string' ? parsePositiveDecimal(amount) : null;
  if (parsedAmount === null) {
    return {
      ok: false,
      error: 'amount must be a positive decimal string with up to 8 decimal places.',
    };
  }

  return {
    ok: true,
    walletAddress: walletAddress.toLowerCase(),
    pair,
    side,
    price: formatScaledDecimal(parsedPrice),
    amount: formatScaledDecimal(parsedAmount),
  };
}

export function parseCancelOrderPayload(body: unknown):
  | { ok: true; walletAddress: string }
  | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const keys = Object.keys(body);
  if (keys.length !== 1 || keys[0] !== 'walletAddress') {
    return { ok: false, error: 'Request body must contain only walletAddress.' };
  }

  if (typeof body.walletAddress !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(body.walletAddress)) {
    return {
      ok: false,
      error: 'walletAddress must be a valid Ethereum address (0x followed by 40 hexadecimal characters).',
    };
  }

  return { ok: true, walletAddress: body.walletAddress.toLowerCase() };
}

/**
 * Creates the `/api/orders` router for off-chain limit order book & matching.
 *
 * Security notice:
 * Orders recorded here are off-chain limit orders matched in PostgreSQL with zero
 * gas fees and zero on-chain settlement yet. Cryptographic EIP-712 order signing
 * and on-chain smart contract settlement will be enforced in subsequent milestones.
 * Private keys, mnemonics, and passwords are never accepted, logged, or stored.
 */
export function createOrdersRouter(
  dbQuery: GenericDbQueryFn,
  getClient?: () => Promise<OrderDbClient>
): Router {
  const router = Router();

  router.get('/', async (req: Request, res: Response) => {
    const requestedPair = typeof req.query.pair === 'string' ? req.query.pair : 'ETH/USDC';
    if (requestedPair !== 'ETH/USDC') {
      res.status(400).json({ error: 'Unsupported trading pair. Supported pair: ETH/USDC.' });
      return;
    }

    try {
      const bidsRes = await dbQuery(
        `SELECT id, maker_address, pair, side, price, amount, remaining_amount, status, created_at
         FROM orders
         WHERE pair = $1 AND side = 'BUY' AND status IN ('OPEN', 'PARTIAL') AND remaining_amount > 0
         ORDER BY price DESC, created_at ASC
         LIMIT 50`,
        [requestedPair]
      );

      const asksRes = await dbQuery(
        `SELECT id, maker_address, pair, side, price, amount, remaining_amount, status, created_at
         FROM orders
         WHERE pair = $1 AND side = 'SELL' AND status IN ('OPEN', 'PARTIAL') AND remaining_amount > 0
         ORDER BY price ASC, created_at ASC
         LIMIT 50`,
        [requestedPair]
      );

      const matchesRes = await dbQuery(
        `SELECT id, buy_order_id, sell_order_id, pair, price, amount, buyer_address, seller_address, created_at
         FROM order_matches
         WHERE pair = $1
         ORDER BY created_at DESC
         LIMIT 20`,
        [requestedPair]
      );

      res.json({
        pair: requestedPair,
        bids: (bidsRes.rows as unknown as OrderDbRow[]).map(mapOrderRow),
        asks: (asksRes.rows as unknown as OrderDbRow[]).map(mapOrderRow),
        recentMatches: (matchesRes.rows as unknown as OrderMatchDbRow[]).map(mapMatchRow),
      });
    } catch {
      console.error('Database error while fetching off-chain order book.');
      res.status(500).json({ error: 'Failed to load order book.' });
    }
  });

  router.post('/', async (req: Request, res: Response) => {
    const parsed = parseCreateOrderPayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    if (!getClient) {
      res.status(503).json({ error: 'Transactional database client is unavailable.' });
      return;
    }

    const client = await getClient();
    try {
      await client.query('BEGIN');

      const insertOrderRes = await client.query(
        `INSERT INTO orders (maker_address, pair, side, price, amount, remaining_amount, status)
         VALUES ($1, $2, $3, $4, $5, $5, 'OPEN')
         RETURNING id, maker_address, pair, side, price, amount, remaining_amount, status, created_at`,
        [parsed.walletAddress, parsed.pair, parsed.side, parsed.price, parsed.amount]
      );

      const insertedRow = insertOrderRes.rows[0] as unknown as OrderDbRow | undefined;
      if (!insertedRow) {
        throw new Error('Failed to insert limit order.');
      }

      const counterSide: OrderSide = parsed.side === 'BUY' ? 'SELL' : 'BUY';
      const priceOperator = parsed.side === 'BUY' ? '<=' : '>=';
      const priceSort = parsed.side === 'BUY' ? 'ASC' : 'DESC';

      const counterRes = await client.query(
        `SELECT id, maker_address, pair, side, price, amount, remaining_amount, status, created_at
         FROM orders
         WHERE pair = $1
           AND side = $2
           AND status IN ('OPEN', 'PARTIAL')
           AND remaining_amount > 0
           AND price ${priceOperator} $3
           AND maker_address <> $4
         ORDER BY price ${priceSort}, created_at ASC
         FOR UPDATE`,
        [parsed.pair, counterSide, parsed.price, parsed.walletAddress]
      );

      const restingOrders = (counterRes.rows as unknown as OrderDbRow[]).map(mapRowToCandidate);
      const matchOutcome = matchOrderAgainstBook(
        {
          id: String(insertedRow.id),
          makerAddress: parsed.walletAddress,
          pair: parsed.pair,
          side: parsed.side,
          price: parsed.price,
          amount: parsed.amount,
        },
        restingOrders
      );

      for (const update of matchOutcome.counterUpdates) {
        await client.query(
          `UPDATE orders
           SET remaining_amount = $1, status = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $3`,
          [update.remainingAmount, update.status, update.id]
        );
      }

      const recordedMatches: PublicOrderMatchRecord[] = [];
      for (const execMatch of matchOutcome.matches) {
        const matchInsertRes = await client.query(
          `INSERT INTO order_matches (
             buy_order_id, sell_order_id, pair, price, amount, buyer_address, seller_address
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7)
           RETURNING id, buy_order_id, sell_order_id, pair, price, amount, buyer_address, seller_address, created_at`,
          [
            execMatch.buyOrderId,
            execMatch.sellOrderId,
            execMatch.pair,
            execMatch.price,
            execMatch.amount,
            execMatch.buyerAddress,
            execMatch.sellerAddress,
          ]
        );

        const matchRow = matchInsertRes.rows[0] as unknown as OrderMatchDbRow | undefined;
        if (matchRow) {
          recordedMatches.push(mapMatchRow(matchRow));
        }
      }

      let finalOrderRow = insertedRow;
      if (matchOutcome.matches.length > 0) {
        const updateIncomingRes = await client.query(
          `UPDATE orders
           SET remaining_amount = $1, status = $2, updated_at = CURRENT_TIMESTAMP
           WHERE id = $3
           RETURNING id, maker_address, pair, side, price, amount, remaining_amount, status, created_at`,
          [matchOutcome.incomingRemainingAmount, matchOutcome.incomingStatus, insertedRow.id]
        );
        if (updateIncomingRes.rows[0]) {
          finalOrderRow = updateIncomingRes.rows[0] as unknown as OrderDbRow;
        }
      }

      await client.query('COMMIT');

      res.status(201).json({
        order: mapOrderRow(finalOrderRow),
        matches: recordedMatches,
      });
    } catch {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure and return safe 500
      }
      console.error('Database error while placing or matching off-chain order.');
      res.status(500).json({ error: 'Failed to place limit order.' });
    } finally {
      client.release();
    }
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const orderId = String(req.params.id ?? '');
    if (!UUID_REGEX.test(orderId)) {
      res.status(400).json({ error: 'Invalid order ID format.' });
      return;
    }

    const parsed = parseCancelOrderPayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    try {
      const cancelRes = await dbQuery(
        `UPDATE orders
         SET status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND maker_address = $2 AND status IN ('OPEN', 'PARTIAL')
         RETURNING id, maker_address, pair, side, price, amount, remaining_amount, status, created_at`,
        [orderId, parsed.walletAddress]
      );

      const cancelledRow = cancelRes.rows[0] as unknown as OrderDbRow | undefined;
      if (!cancelledRow) {
        res.status(404).json({ error: 'Open order not found for this wallet address.' });
        return;
      }

      res.json({ order: mapOrderRow(cancelledRow) });
    } catch {
      console.error('Database error while cancelling off-chain order.');
      res.status(500).json({ error: 'Failed to cancel order.' });
    }
  });

  return router;
}
