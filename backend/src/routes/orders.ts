import { Router } from 'express';
import type { Request, Response } from 'express';
import {
  formatScaledDecimal,
  matchOrderAgainstBook,
  parsePositiveDecimal,
} from '../services/matchingEngine';
import type {
  BookOrderCandidate,
  OrderSide,
  OrderStatus,
} from '../services/matchingEngine';
import {
  verifyCancelOrderSignature,
  verifyOrderSignature,
} from '../services/eip712';

export const SUPPORTED_PAIRS = ['ETH/USDC'] as const;
export type TradingPair = (typeof SUPPORTED_PAIRS)[number];

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNATURE_REGEX = /^0x[0-9a-fA-F]{130}$/;
const NONCE_REGEX = /^[0-9a-zA-Z_-]{1,128}$/;

export interface OrderDbRow {
  id: string;
  maker_address: string;
  pair: string;
  side: OrderSide;
  price: string;
  amount: string;
  remaining_amount: string;
  status: OrderStatus;
  signature?: string | null;
  order_nonce?: string | null;
  order_expiry?: string | number | null;
  created_at: Date | string;
}

export type SettlementStatus = 'PENDING' | 'SUBMITTED' | 'SETTLED' | 'FAILED';

export interface OrderMatchDbRow {
  id: string;
  buy_order_id: string;
  sell_order_id: string;
  pair: string;
  price: string;
  amount: string;
  buyer_address: string;
  seller_address: string;
  settlement_status?: SettlementStatus | null;
  settlement_tx_hash?: string | null;
  settled_at?: Date | string | null;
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
  signed: boolean;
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
  settlementStatus: SettlementStatus;
  settlementTxHash: string | null;
  settledAt: string | null;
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
    signed: typeof row.signature === 'string' && row.signature.length > 0,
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
    settlementStatus: row.settlement_status ?? 'PENDING',
    settlementTxHash: typeof row.settlement_tx_hash === 'string' ? row.settlement_tx_hash : null,
    settledAt: row.settled_at ? toIsoString(row.settled_at) : null,
    createdAt: toIsoString(row.created_at),
  };
}

const TX_HASH_REGEX = /^0x[0-9a-fA-F]{64}$/;

export function parseSettlementUpdatePayload(body: unknown):
  | { ok: true; settlementStatus: Exclude<SettlementStatus, 'PENDING'>; settlementTxHash: string | null }
  | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const keys = Object.keys(body);
  if (keys.some((key) => key !== 'settlementStatus' && key !== 'settlementTxHash')) {
    return {
      ok: false,
      error: 'Request body may contain only settlementStatus and optional settlementTxHash.',
    };
  }

  const { settlementStatus, settlementTxHash } = body;
  if (
    settlementStatus !== 'SUBMITTED' &&
    settlementStatus !== 'SETTLED' &&
    settlementStatus !== 'FAILED'
  ) {
    return { ok: false, error: 'settlementStatus must be SUBMITTED, SETTLED, or FAILED.' };
  }

  if (settlementStatus === 'SUBMITTED' || settlementStatus === 'SETTLED') {
    if (typeof settlementTxHash !== 'string' || !TX_HASH_REGEX.test(settlementTxHash)) {
      return {
        ok: false,
        error: 'settlementTxHash must be a valid 32-byte transaction hash (0x + 64 hex chars).',
      };
    }
    return { ok: true, settlementStatus, settlementTxHash: settlementTxHash.toLowerCase() };
  }

  if (settlementTxHash !== undefined && settlementTxHash !== null) {
    if (typeof settlementTxHash !== 'string' || !TX_HASH_REGEX.test(settlementTxHash)) {
      return {
        ok: false,
        error: 'settlementTxHash must be a valid 32-byte transaction hash (0x + 64 hex chars).',
      };
    }
    return { ok: true, settlementStatus, settlementTxHash: settlementTxHash.toLowerCase() };
  }

  return { ok: true, settlementStatus, settlementTxHash: null };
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
      nonce: string;
      expiry: number;
      signature: string;
    }
  | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const allowedKeys = [
    'amount',
    'expiry',
    'nonce',
    'pair',
    'price',
    'side',
    'signature',
    'walletAddress',
  ];
  const keys = Object.keys(body).sort();
  if (
    keys.length !== allowedKeys.length ||
    keys.some((key, index) => key !== allowedKeys[index])
  ) {
    return {
      ok: false,
      error:
        'Request body must contain only walletAddress, pair, side, price, amount, nonce, expiry, and signature.',
    };
  }

  const { walletAddress, pair, side, price, amount, nonce, expiry, signature } = body;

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

  if (typeof nonce !== 'string' || !NONCE_REGEX.test(nonce)) {
    return { ok: false, error: 'nonce must be a non-empty alphanumeric/hex string.' };
  }

  if (typeof expiry !== 'number' || !Number.isSafeInteger(expiry)) {
    return { ok: false, error: 'expiry must be an integer Unix timestamp in seconds.' };
  }

  if (expiry <= Math.floor(Date.now() / 1000)) {
    return { ok: false, error: 'Order signature has expired.' };
  }

  if (typeof signature !== 'string' || !SIGNATURE_REGEX.test(signature)) {
    return { ok: false, error: 'signature must be a valid 65-byte hex EIP-712 signature.' };
  }

  return {
    ok: true,
    walletAddress: walletAddress.toLowerCase(),
    pair,
    side,
    price: formatScaledDecimal(parsedPrice),
    amount: formatScaledDecimal(parsedAmount),
    nonce,
    expiry,
    signature,
  };
}

export function parseCancelOrderPayload(body: unknown):
  | { ok: true; walletAddress: string; nonce: string; signature: string }
  | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const allowedKeys = ['nonce', 'signature', 'walletAddress'];
  const keys = Object.keys(body).sort();
  if (
    keys.length !== allowedKeys.length ||
    keys.some((key, index) => key !== allowedKeys[index])
  ) {
    return {
      ok: false,
      error: 'Request body must contain only walletAddress, nonce, and signature.',
    };
  }

  if (typeof body.walletAddress !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(body.walletAddress)) {
    return {
      ok: false,
      error: 'walletAddress must be a valid Ethereum address (0x followed by 40 hexadecimal characters).',
    };
  }

  if (typeof body.nonce !== 'string' || !NONCE_REGEX.test(body.nonce)) {
    return { ok: false, error: 'nonce must be a non-empty alphanumeric/hex string.' };
  }

  if (typeof body.signature !== 'string' || !SIGNATURE_REGEX.test(body.signature)) {
    return { ok: false, error: 'signature must be a valid 65-byte hex EIP-712 signature.' };
  }

  return {
    ok: true,
    walletAddress: body.walletAddress.toLowerCase(),
    nonce: body.nonce,
    signature: body.signature,
  };
}

/**
 * Creates the `/api/orders` router for EIP-712 signed off-chain limit order book & matching.
 *
 * Security notice:
 * Every order placement and cancellation verifies an EIP-712 typed-data signature
 * against the claimed `walletAddress` before touching PostgreSQL, preventing address
 * spoofing. Private keys, mnemonics, and passwords are never accepted, logged, or stored.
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
        `SELECT id, maker_address, pair, side, price, amount, remaining_amount, status, signature, created_at
         FROM orders
         WHERE pair = $1 AND side = 'BUY' AND status IN ('OPEN', 'PARTIAL') AND remaining_amount > 0
         ORDER BY price DESC, created_at ASC
         LIMIT 50`,
        [requestedPair]
      );

      const asksRes = await dbQuery(
        `SELECT id, maker_address, pair, side, price, amount, remaining_amount, status, signature, created_at
         FROM orders
         WHERE pair = $1 AND side = 'SELL' AND status IN ('OPEN', 'PARTIAL') AND remaining_amount > 0
         ORDER BY price ASC, created_at ASC
         LIMIT 50`,
        [requestedPair]
      );

      const matchesRes = await dbQuery(
        `SELECT id, buy_order_id, sell_order_id, pair, price, amount, buyer_address, seller_address,
                settlement_status, settlement_tx_hash, settled_at, created_at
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

    // Verify EIP-712 signature using the exact signed decimal strings from req.body
    const rawBody = req.body as Record<string, unknown>;
    const isValidSig = verifyOrderSignature(
      {
        walletAddress: parsed.walletAddress,
        pair: parsed.pair,
        side: parsed.side,
        price: String(rawBody.price).trim(),
        amount: String(rawBody.amount).trim(),
        nonce: parsed.nonce,
        expiry: parsed.expiry,
      },
      parsed.signature
    );

    if (!isValidSig) {
      res.status(401).json({ error: 'Invalid EIP-712 order signature.' });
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
        `INSERT INTO orders (
           maker_address, pair, side, price, amount, remaining_amount, status,
           signature, order_nonce, order_expiry
         )
         VALUES ($1, $2, $3, $4, $5, $5, 'OPEN', $6, $7, $8)
         RETURNING id, maker_address, pair, side, price, amount, remaining_amount, status, signature, created_at`,
        [
          parsed.walletAddress,
          parsed.pair,
          parsed.side,
          parsed.price,
          parsed.amount,
          parsed.signature,
          parsed.nonce,
          parsed.expiry,
        ]
      );

      const insertedRow = insertOrderRes.rows[0] as unknown as OrderDbRow | undefined;
      if (!insertedRow) {
        throw new Error('Failed to insert limit order.');
      }

      const counterSide: OrderSide = parsed.side === 'BUY' ? 'SELL' : 'BUY';
      const priceOperator = parsed.side === 'BUY' ? '<=' : '>=';
      const priceSort = parsed.side === 'BUY' ? 'ASC' : 'DESC';

      const counterRes = await client.query(
        `SELECT id, maker_address, pair, side, price, amount, remaining_amount, status, signature, created_at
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
           RETURNING id, maker_address, pair, side, price, amount, remaining_amount, status, signature, created_at`,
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
    } catch (error) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Ignore rollback failure and return safe error
      }
      const pgCode =
        typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
      if (pgCode === '23505') {
        res.status(409).json({ error: 'Duplicate order nonce. Please re-sign the order.' });
        return;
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

    const isValidSig = verifyCancelOrderSignature(
      {
        orderId,
        walletAddress: parsed.walletAddress,
        nonce: parsed.nonce,
      },
      parsed.signature
    );

    if (!isValidSig) {
      res.status(401).json({ error: 'Invalid EIP-712 cancellation signature.' });
      return;
    }

    try {
      const cancelRes = await dbQuery(
        `UPDATE orders
         SET status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP
         WHERE id = $1 AND maker_address = $2 AND status IN ('OPEN', 'PARTIAL')
         RETURNING id, maker_address, pair, side, price, amount, remaining_amount, status, signature, created_at`,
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

  router.patch('/matches/:id/settlement', async (req: Request, res: Response) => {
    const matchId = String(req.params.id ?? '');
    if (!UUID_REGEX.test(matchId)) {
      res.status(400).json({ error: 'Invalid match ID format.' });
      return;
    }

    const parsed = parseSettlementUpdatePayload(req.body);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    try {
      const settledAtExpr =
        parsed.settlementStatus === 'SETTLED' ? 'CURRENT_TIMESTAMP' : 'settled_at';
      const updateRes = await dbQuery(
        `UPDATE order_matches
         SET settlement_status = $1,
             settlement_tx_hash = COALESCE($2, settlement_tx_hash),
             settled_at = ${settledAtExpr}
         WHERE id = $3
         RETURNING id, buy_order_id, sell_order_id, pair, price, amount, buyer_address, seller_address,
                   settlement_status, settlement_tx_hash, settled_at, created_at`,
        [parsed.settlementStatus, parsed.settlementTxHash, matchId]
      );

      const updatedRow = updateRes.rows[0] as unknown as OrderMatchDbRow | undefined;
      if (!updatedRow) {
        res.status(404).json({ error: 'Order match not found.' });
        return;
      }

      res.json({ match: mapMatchRow(updatedRow) });
    } catch {
      console.error('Database error while updating match settlement status.');
      res.status(500).json({ error: 'Failed to update settlement status.' });
    }
  });

  return router;
}
