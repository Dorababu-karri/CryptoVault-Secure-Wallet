import { ethers } from 'ethers';
import { Router } from 'express';
import type { Request, Response } from 'express';
import {
  computeQuoteAmountRaw,
  formatRawAmount,
  formatRawPrice,
  getMarketByPair,
  getMarketByTokens,
  getSettlementContractAddress,
  getSupportedMarkets,
  SEPOLIA_CHAIN_ID,
  stripTrailingZeros,
} from '../config/markets';
import type { MarketPairDefinition, TokenDefinition, TradingPair } from '../config/markets';
import {
  matchOrderAgainstBook,
  parsePositiveUint256,
  parseUint256,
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
import { TokenRpcUnavailableError } from '../services/sepoliaTokenChecker';
import type { OnChainTokenChecker } from '../services/sepoliaTokenChecker';

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIGNATURE_REGEX = /^0x[0-9a-fA-F]{130}$/;
const TX_HASH_REGEX = /^0x[0-9a-fA-F]{64}$/;

export const MAX_ORDER_TTL_SECONDS = 7 * 86400; // 7 days max signature lifetime

export interface OrderDbRow {
  id: string;
  maker_address: string;
  pair: string;
  side: OrderSide;
  price: string;
  amount: string;
  remaining_amount: string;
  price_raw: string;
  amount_raw: string;
  remaining_amount_raw: string;
  base_token: string;
  quote_token: string;
  verifying_contract: string;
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
  price_raw?: string | null;
  amount_raw?: string | null;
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

export interface PublicOrderMatchRecord {
  id: string;
  buyOrderId: string;
  sellOrderId: string;
  pair: TradingPair;
  price: string;
  amount: string;
  priceRaw: string;
  amountRaw: string;
  buyerAddress: string;
  sellerAddress: string;
  settlementStatus: SettlementStatus;
  settlementTxHash: string | null;
  settledAt: string | null;
  createdAt: string;
}

export interface TokenReservationSummary {
  symbol: TokenDefinition['symbol'];
  tokenAddress: string;
  decimals: number;
  reservedRaw: string;
  formattedReserved: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toIsoString(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

function formatTokenRaw(raw: bigint, token: TokenDefinition): string {
  return stripTrailingZeros(ethers.formatUnits(raw, token.decimals));
}

function mapOrderRow(row: OrderDbRow, market: MarketPairDefinition): PublicOrderRecord {
  const makerLower = String(row.maker_address).toLowerCase();
  const priceRaw = String(row.price_raw ?? '0');
  const amountRaw = String(row.amount_raw ?? '0');
  const remainingAmountRaw = String(row.remaining_amount_raw ?? '0');
  const amountBig = BigInt(amountRaw);
  const remainingBig = BigInt(remainingAmountRaw);
  const filledBig = amountBig > remainingBig ? amountBig - remainingBig : 0n;
  const filledAmountRaw = filledBig.toString(10);

  return {
    id: String(row.id),
    walletAddress: makerLower,
    maker: makerLower,
    pair: market.pair,
    side: row.side,
    isBuy: row.side === 'BUY',
    baseToken: String(row.base_token ?? market.baseToken.address).toLowerCase(),
    quoteToken: String(row.quote_token ?? market.quoteToken.address).toLowerCase(),
    verifyingContract: String(
      row.verifying_contract ?? getSettlementContractAddress()
    ).toLowerCase(),
    price: row.price_raw ? formatRawPrice(priceRaw, market) : stripTrailingZeros(String(row.price)),
    amount: row.amount_raw
      ? formatRawAmount(amountRaw, market)
      : stripTrailingZeros(String(row.amount)),
    remainingAmount:
      row.remaining_amount_raw !== undefined && row.remaining_amount_raw !== null
        ? formatRawAmount(remainingAmountRaw, market)
        : stripTrailingZeros(String(row.remaining_amount)),
    filledAmount: formatRawAmount(filledAmountRaw, market),
    priceRaw,
    amountRaw,
    remainingAmountRaw,
    filledAmountRaw,
    nonce: String(row.order_nonce ?? '0'),
    expiry: Number(row.order_expiry ?? 0),
    status: row.status,
    signed: typeof row.signature === 'string' && row.signature.length > 0,
    createdAt: toIsoString(row.created_at),
  };
}

function mapMatchRow(row: OrderMatchDbRow, market: MarketPairDefinition): PublicOrderMatchRecord {
  const priceRaw = String(row.price_raw ?? '0');
  const amountRaw = String(row.amount_raw ?? '0');

  return {
    id: String(row.id),
    buyOrderId: String(row.buy_order_id),
    sellOrderId: String(row.sell_order_id),
    pair: market.pair,
    price: row.price_raw ? formatRawPrice(priceRaw, market) : stripTrailingZeros(String(row.price)),
    amount: row.amount_raw
      ? formatRawAmount(amountRaw, market)
      : stripTrailingZeros(String(row.amount)),
    priceRaw,
    amountRaw,
    buyerAddress: String(row.buyer_address).toLowerCase(),
    sellerAddress: String(row.seller_address).toLowerCase(),
    settlementStatus: row.settlement_status ?? 'PENDING',
    settlementTxHash: typeof row.settlement_tx_hash === 'string' ? row.settlement_tx_hash : null,
    settledAt: row.settled_at ? toIsoString(row.settled_at) : null,
    createdAt: toIsoString(row.created_at),
  };
}

/**
 * Computes total raw token units currently promised by `makerLower` for `tokenLower` across:
 *   1) Non-expired OPEN / PARTIAL orders (remaining_amount_raw for SELL baseToken, quote equivalent for BUY quoteToken)
 *   2) Unsettled (PENDING / SUBMITTED) order_matches where the on-chain transfer has not settled yet.
 */
export async function computeMakerTokenReservation(
  dbExec: GenericDbQueryFn,
  makerLower: string,
  tokenLower: string,
  nowUnix: number
): Promise<bigint> {
  let reserved = 0n;

  // 1a. Open/partial non-expired SELL orders where tokenLower is base_token
  const openSellRes = await dbExec(
    `SELECT remaining_amount_raw
     FROM orders
     WHERE maker_address = $1
       AND side = 'SELL'
       AND LOWER(base_token) = $2
       AND status IN ('OPEN', 'PARTIAL')
       AND remaining_amount_raw > 0
       AND (order_expiry IS NULL OR order_expiry > $3)`,
    [makerLower, tokenLower, nowUnix]
  );
  for (const row of openSellRes.rows) {
    if (row.remaining_amount_raw !== undefined && row.remaining_amount_raw !== null) {
      reserved += BigInt(String(row.remaining_amount_raw));
    }
  }

  // 1b. Open/partial non-expired BUY orders where tokenLower is quote_token
  const openBuyRes = await dbExec(
    `SELECT remaining_amount_raw, price_raw
     FROM orders
     WHERE maker_address = $1
       AND side = 'BUY'
       AND LOWER(quote_token) = $2
       AND status IN ('OPEN', 'PARTIAL')
       AND remaining_amount_raw > 0
       AND (order_expiry IS NULL OR order_expiry > $3)`,
    [makerLower, tokenLower, nowUnix]
  );
  for (const row of openBuyRes.rows) {
    if (
      row.remaining_amount_raw !== undefined &&
      row.remaining_amount_raw !== null &&
      row.price_raw !== undefined &&
      row.price_raw !== null
    ) {
      reserved += computeQuoteAmountRaw(
        BigInt(String(row.remaining_amount_raw)),
        BigInt(String(row.price_raw))
      );
    }
  }

  // 2a. Unsettled matches where makerLower is seller of base_token = tokenLower
  const pendingSellMatchesRes = await dbExec(
    `SELECT om.amount_raw
     FROM order_matches om
     JOIN orders so ON so.id = om.sell_order_id
     WHERE om.seller_address = $1
       AND LOWER(so.base_token) = $2
       AND COALESCE(om.settlement_status, 'PENDING') IN ('PENDING', 'SUBMITTED')`,
    [makerLower, tokenLower]
  );
  for (const row of pendingSellMatchesRes.rows) {
    if (row.amount_raw !== undefined && row.amount_raw !== null) {
      reserved += BigInt(String(row.amount_raw));
    }
  }

  // 2b. Unsettled matches where makerLower is buyer of quote_token = tokenLower
  const pendingBuyMatchesRes = await dbExec(
    `SELECT om.amount_raw, om.price_raw
     FROM order_matches om
     JOIN orders bo ON bo.id = om.buy_order_id
     WHERE om.buyer_address = $1
       AND LOWER(bo.quote_token) = $2
       AND COALESCE(om.settlement_status, 'PENDING') IN ('PENDING', 'SUBMITTED')`,
    [makerLower, tokenLower]
  );
  for (const row of pendingBuyMatchesRes.rows) {
    if (
      row.amount_raw !== undefined &&
      row.amount_raw !== null &&
      row.price_raw !== undefined &&
      row.price_raw !== null
    ) {
      reserved += computeQuoteAmountRaw(
        BigInt(String(row.amount_raw)),
        BigInt(String(row.price_raw))
      );
    }
  }

  return reserved;
}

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
    priceRaw: String(row.price_raw),
    amountRaw: String(row.amount_raw),
    remainingAmountRaw: String(row.remaining_amount_raw),
    status: row.status,
    createdAt: toIsoString(row.created_at),
  };
}

export interface ParsedCreateOrderPayload {
  maker: string;
  baseToken: string;
  quoteToken: string;
  isBuy: boolean;
  side: OrderSide;
  amountRaw: string;
  priceRaw: string;
  nonce: string;
  expiry: number;
  verifyingContract: string;
  signature: string;
  market: MarketPairDefinition;
}

export function parseCreateOrderPayload(
  body: unknown,
  expectedVerifyingContract: string = getSettlementContractAddress()
): { ok: true; data: ParsedCreateOrderPayload } | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const allowedKeys = [
    'amount',
    'baseToken',
    'expiry',
    'isBuy',
    'maker',
    'nonce',
    'price',
    'quoteToken',
    'signature',
    'verifyingContract',
  ];
  const keys = Object.keys(body).sort();
  if (
    keys.length !== allowedKeys.length ||
    keys.some((key, index) => key !== allowedKeys[index])
  ) {
    return {
      ok: false,
      error:
        'Request body must contain strictly maker, baseToken, quoteToken, isBuy, amount, price, nonce, expiry, verifyingContract, and signature.',
    };
  }

  const {
    maker,
    baseToken,
    quoteToken,
    isBuy,
    amount,
    price,
    nonce,
    expiry,
    verifyingContract,
    signature,
  } = body;

  if (typeof maker !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(maker)) {
    return {
      ok: false,
      error: 'maker must be a valid Ethereum address (0x followed by 40 hexadecimal characters).',
    };
  }

  if (typeof baseToken !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(baseToken)) {
    return { ok: false, error: 'baseToken must be a valid Ethereum contract address.' };
  }

  if (typeof quoteToken !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(quoteToken)) {
    return { ok: false, error: 'quoteToken must be a valid Ethereum contract address.' };
  }

  if (
    typeof verifyingContract !== 'string' ||
    !ETHEREUM_ADDRESS_REGEX.test(verifyingContract) ||
    verifyingContract.toLowerCase() !== expectedVerifyingContract.toLowerCase()
  ) {
    return {
      ok: false,
      error: `verifyingContract does not match configured settlement contract (${expectedVerifyingContract}).`,
    };
  }

  const market = getMarketByTokens(baseToken, quoteToken);
  if (!market) {
    return {
      ok: false,
      error: 'Unsupported token pair. Supported market: cvWETH/cvUSDC.',
    };
  }

  if (typeof isBuy !== 'boolean') {
    return { ok: false, error: 'isBuy must be a boolean.' };
  }

  const parsedAmount = typeof amount === 'string' ? parsePositiveUint256(amount) : null;
  if (parsedAmount === null) {
    return {
      ok: false,
      error: 'amount must be a positive uint256 decimal integer string in base token smallest units.',
    };
  }

  const parsedPrice = typeof price === 'string' ? parsePositiveUint256(price) : null;
  if (parsedPrice === null) {
    return {
      ok: false,
      error: 'price must be a positive uint256 decimal integer string.',
    };
  }

  if (computeQuoteAmountRaw(parsedAmount, parsedPrice) <= 0n) {
    return {
      ok: false,
      error: 'Order value rounds to zero quote token units on-chain (ZERO_QUOTE_AMOUNT). Increase amount or price.',
    };
  }

  const parsedNonce = typeof nonce === 'string' ? parseUint256(nonce) : null;
  if (parsedNonce === null) {
    return { ok: false, error: 'nonce must be a valid uint256 decimal integer string.' };
  }

  if (typeof expiry !== 'number' || !Number.isSafeInteger(expiry) || expiry <= 0) {
    return { ok: false, error: 'expiry must be a positive integer Unix timestamp in seconds.' };
  }

  const nowUnix = Math.floor(Date.now() / 1000);
  if (expiry <= nowUnix) {
    return { ok: false, error: 'Order signature has expired.' };
  }

  if (expiry > nowUnix + MAX_ORDER_TTL_SECONDS) {
    return { ok: false, error: 'Order expiry cannot exceed 7 days.' };
  }

  if (typeof signature !== 'string' || !SIGNATURE_REGEX.test(signature)) {
    return { ok: false, error: 'signature must be a valid 65-byte hex EIP-712 signature.' };
  }

  return {
    ok: true,
    data: {
      maker: maker.toLowerCase(),
      baseToken: market.baseToken.address.toLowerCase(),
      quoteToken: market.quoteToken.address.toLowerCase(),
      isBuy,
      side: isBuy ? 'BUY' : 'SELL',
      amountRaw: parsedAmount.toString(10),
      priceRaw: parsedPrice.toString(10),
      nonce: parsedNonce.toString(10),
      expiry,
      verifyingContract: expectedVerifyingContract.toLowerCase(),
      signature,
      market,
    },
  };
}

export function parseCancelOrderPayload(
  body: unknown,
  expectedVerifyingContract: string = getSettlementContractAddress()
):
  | { ok: true; maker: string; nonce: string; verifyingContract: string; signature: string }
  | { ok: false; error: string } {
  if (!isPlainObject(body)) {
    return { ok: false, error: 'Request body must be a JSON object.' };
  }

  const allowedKeys = ['maker', 'nonce', 'signature', 'verifyingContract'];
  const keys = Object.keys(body).sort();
  if (
    keys.length !== allowedKeys.length ||
    keys.some((key, index) => key !== allowedKeys[index])
  ) {
    return {
      ok: false,
      error: 'Request body must contain strictly maker, nonce, verifyingContract, and signature.',
    };
  }

  if (typeof body.maker !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(body.maker)) {
    return {
      ok: false,
      error: 'maker must be a valid Ethereum address (0x followed by 40 hexadecimal characters).',
    };
  }

  const parsedNonce = typeof body.nonce === 'string' ? parseUint256(body.nonce) : null;
  if (parsedNonce === null) {
    return { ok: false, error: 'nonce must be a valid uint256 decimal integer string.' };
  }

  if (
    typeof body.verifyingContract !== 'string' ||
    !ETHEREUM_ADDRESS_REGEX.test(body.verifyingContract) ||
    body.verifyingContract.toLowerCase() !== expectedVerifyingContract.toLowerCase()
  ) {
    return {
      ok: false,
      error: `verifyingContract does not match configured settlement contract (${expectedVerifyingContract}).`,
    };
  }

  if (typeof body.signature !== 'string' || !SIGNATURE_REGEX.test(body.signature)) {
    return { ok: false, error: 'signature must be a valid 65-byte hex EIP-712 signature.' };
  }

  return {
    ok: true,
    maker: body.maker.toLowerCase(),
    nonce: parsedNonce.toString(10),
    verifyingContract: expectedVerifyingContract.toLowerCase(),
    signature: body.signature,
  };
}

/**
 * Creates the `/api/orders` router using the single CryptoVaultSettlement.sol EIP-712
 * Order format across frontend, backend, and Sepolia smart contract, with on-chain
 * balance, allowance, open-order reservation, and expiry enforcement.
 */
export function createOrdersRouter(
  dbQuery: GenericDbQueryFn,
  getClient?: () => Promise<OrderDbClient>,
  tokenChecker?: OnChainTokenChecker
): Router {
  const router = Router();

  router.get('/markets', (_req: Request, res: Response) => {
    res.json({
      chainId: SEPOLIA_CHAIN_ID,
      settlementContract: getSettlementContractAddress(),
      markets: getSupportedMarkets(),
    });
  });

  router.get('/reservations', async (req: Request, res: Response) => {
    const rawWallet = typeof req.query.walletAddress === 'string' ? req.query.walletAddress.trim() : '';
    if (!ETHEREUM_ADDRESS_REGEX.test(rawWallet)) {
      res.status(400).json({
        error: 'walletAddress query parameter must be a valid Ethereum address.',
      });
      return;
    }

    const makerLower = rawWallet.toLowerCase();
    const nowUnix = Math.floor(Date.now() / 1000);
    const uniqueTokens = new Map<string, TokenDefinition>();
    for (const m of getSupportedMarkets()) {
      uniqueTokens.set(m.baseToken.address.toLowerCase(), m.baseToken);
      uniqueTokens.set(m.quoteToken.address.toLowerCase(), m.quoteToken);
    }

    try {
      const reservations: Record<string, TokenReservationSummary> = {};
      for (const [tokenLower, tokenDef] of uniqueTokens.entries()) {
        const reservedRaw = await computeMakerTokenReservation(
          dbQuery,
          makerLower,
          tokenLower,
          nowUnix
        );
        reservations[tokenDef.symbol] = {
          symbol: tokenDef.symbol,
          tokenAddress: tokenDef.address,
          decimals: tokenDef.decimals,
          reservedRaw: reservedRaw.toString(10),
          formattedReserved: formatTokenRaw(reservedRaw, tokenDef),
        };
      }

      res.json({
        walletAddress: makerLower,
        reservations,
      });
    } catch {
      console.error('Database error while computing token reservations.');
      res.status(500).json({ error: 'Failed to load token reservations.' });
    }
  });

  router.get('/', async (req: Request, res: Response) => {
    const requestedPair =
      typeof req.query.pair === 'string' && req.query.pair.trim() !== ''
        ? req.query.pair.trim()
        : 'cvWETH/cvUSDC';
    const market = getMarketByPair(requestedPair);
    if (!market) {
      res.status(400).json({ error: 'Unsupported trading pair. Supported pair: cvWETH/cvUSDC.' });
      return;
    }

    const nowUnix = Math.floor(Date.now() / 1000);

    try {
      const bidsRes = await dbQuery(
        `SELECT id, maker_address, pair, side, price, amount, remaining_amount,
                price_raw, amount_raw, remaining_amount_raw, base_token, quote_token,
                verifying_contract, status, signature, order_nonce, order_expiry, created_at
         FROM orders
         WHERE pair = $1
           AND side = 'BUY'
           AND status IN ('OPEN', 'PARTIAL')
           AND remaining_amount_raw > 0
           AND (order_expiry IS NULL OR order_expiry > $2)
         ORDER BY price_raw DESC, created_at ASC
         LIMIT 50`,
        [market.pair, nowUnix]
      );

      const asksRes = await dbQuery(
        `SELECT id, maker_address, pair, side, price, amount, remaining_amount,
                price_raw, amount_raw, remaining_amount_raw, base_token, quote_token,
                verifying_contract, status, signature, order_nonce, order_expiry, created_at
         FROM orders
         WHERE pair = $1
           AND side = 'SELL'
           AND status IN ('OPEN', 'PARTIAL')
           AND remaining_amount_raw > 0
           AND (order_expiry IS NULL OR order_expiry > $2)
         ORDER BY price_raw ASC, created_at ASC
         LIMIT 50`,
        [market.pair, nowUnix]
      );

      const matchesRes = await dbQuery(
        `SELECT id, buy_order_id, sell_order_id, pair, price, amount, price_raw, amount_raw,
                buyer_address, seller_address, settlement_status, settlement_tx_hash, settled_at, created_at
         FROM order_matches
         WHERE pair = $1
         ORDER BY created_at DESC
         LIMIT 20`,
        [market.pair]
      );

      res.json({
        pair: market.pair,
        verifyingContract: getSettlementContractAddress(),
        baseToken: market.baseToken,
        quoteToken: market.quoteToken,
        bids: (bidsRes.rows as unknown as OrderDbRow[]).map((row) => mapOrderRow(row, market)),
        asks: (asksRes.rows as unknown as OrderDbRow[]).map((row) => mapOrderRow(row, market)),
        recentMatches: (matchesRes.rows as unknown as OrderMatchDbRow[]).map((row) =>
          mapMatchRow(row, market)
        ),
      });
    } catch {
      console.error('Database error while fetching off-chain order book.');
      res.status(500).json({ error: 'Failed to load order book.' });
    }
  });

  router.post('/', async (req: Request, res: Response) => {
    const settlementContract = getSettlementContractAddress();
    const parsed = parseCreateOrderPayload(req.body, settlementContract);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const orderData = parsed.data;

    const isValidSig = verifyOrderSignature(
      {
        maker: orderData.maker,
        baseToken: orderData.baseToken,
        quoteToken: orderData.quoteToken,
        isBuy: orderData.isBuy,
        amount: orderData.amountRaw,
        price: orderData.priceRaw,
        nonce: orderData.nonce,
        expiry: orderData.expiry,
      },
      orderData.signature,
      settlementContract
    );

    if (!isValidSig) {
      res.status(401).json({ error: 'Invalid EIP-712 contract order signature.' });
      return;
    }

    if (!getClient) {
      res.status(503).json({ error: 'Transactional database client is unavailable.' });
      return;
    }

    const humanPrice = formatRawPrice(orderData.priceRaw, orderData.market);
    const humanAmount = formatRawAmount(orderData.amountRaw, orderData.market);
    const nowUnix = Math.floor(Date.now() / 1000);

    const spendToken: TokenDefinition = orderData.isBuy
      ? orderData.market.quoteToken
      : orderData.market.baseToken;
    const requiredNewRaw: bigint = orderData.isBuy
      ? computeQuoteAmountRaw(BigInt(orderData.amountRaw), BigInt(orderData.priceRaw))
      : BigInt(orderData.amountRaw);

    const client = await getClient();
    try {
      await client.query('BEGIN');

      // 1. Pre-check duplicate nonce so replay attempts return 409 immediately
      const existingNonceRes = await client.query(
        `SELECT id FROM orders WHERE maker_address = $1 AND order_nonce = $2 LIMIT 1`,
        [orderData.maker, orderData.nonce]
      );
      if (existingNonceRes.rows.length > 0) {
        await client.query('ROLLBACK');
        res.status(409).json({ error: 'Duplicate order nonce. Please re-sign the order.' });
        return;
      }

      // 2. Enforce on-chain ERC-20 balance, settlement allowance, and open-order reservations
      if (tokenChecker) {
        const reservedRaw = await computeMakerTokenReservation(
          client.query.bind(client),
          orderData.maker,
          spendToken.address.toLowerCase(),
          nowUnix
        );

        let balanceRaw: bigint;
        let allowanceRaw: bigint;
        try {
          const snapshot = await tokenChecker({
            tokenAddress: spendToken.address,
            ownerAddress: orderData.maker,
            spenderAddress: settlementContract,
          });
          balanceRaw = snapshot.balanceRaw;
          allowanceRaw = snapshot.allowanceRaw;
        } catch (rpcErr) {
          await client.query('ROLLBACK');
          const msg =
            rpcErr instanceof TokenRpcUnavailableError
              ? rpcErr.message
              : 'Unable to verify on-chain token balance and allowance via Sepolia RPC.';
          res.status(503).json({ error: msg });
          return;
        }

        if (balanceRaw < requiredNewRaw) {
          await client.query('ROLLBACK');
          res.status(400).json({
            error: `Insufficient on-chain ${spendToken.symbol} balance (have ${formatTokenRaw(
              balanceRaw,
              spendToken
            )} ${spendToken.symbol}, need ${formatTokenRaw(requiredNewRaw, spendToken)} ${
              spendToken.symbol
            }).`,
          });
          return;
        }

        if (balanceRaw < reservedRaw + requiredNewRaw) {
          await client.query('ROLLBACK');
          res.status(400).json({
            error: `Insufficient available ${spendToken.symbol} balance after open-order reservations (on-chain ${formatTokenRaw(
              balanceRaw,
              spendToken
            )}, reserved ${formatTokenRaw(reservedRaw, spendToken)}, need ${formatTokenRaw(
              requiredNewRaw,
              spendToken
            )} ${spendToken.symbol}).`,
          });
          return;
        }

        if (allowanceRaw < requiredNewRaw) {
          await client.query('ROLLBACK');
          res.status(400).json({
            error: `Insufficient ${spendToken.symbol} allowance approved for settlement contract (approved ${formatTokenRaw(
              allowanceRaw,
              spendToken
            )} ${spendToken.symbol}, need ${formatTokenRaw(requiredNewRaw, spendToken)} ${
              spendToken.symbol
            }). Approve ${spendToken.symbol} first.`,
          });
          return;
        }

        if (allowanceRaw < reservedRaw + requiredNewRaw) {
          await client.query('ROLLBACK');
          res.status(400).json({
            error: `Insufficient available ${spendToken.symbol} allowance after open-order reservations (approved ${formatTokenRaw(
              allowanceRaw,
              spendToken
            )}, reserved ${formatTokenRaw(reservedRaw, spendToken)}, need ${formatTokenRaw(
              requiredNewRaw,
              spendToken
            )} ${spendToken.symbol}). Increase approval first.`,
          });
          return;
        }
      }

      const insertOrderRes = await client.query(
        `INSERT INTO orders (
           maker_address, pair, side, price, amount, remaining_amount, status,
           signature, order_nonce, order_expiry, base_token, quote_token,
           verifying_contract, amount_raw, remaining_amount_raw, price_raw
         )
         VALUES ($1, $2, $3, $4, $5, $5, 'OPEN', $6, $7, $8, $9, $10, $11, $12, $12, $13)
         RETURNING id, maker_address, pair, side, price, amount, remaining_amount,
                   price_raw, amount_raw, remaining_amount_raw, base_token, quote_token,
                   verifying_contract, status, signature, order_nonce, order_expiry, created_at`,
        [
          orderData.maker,
          orderData.market.pair,
          orderData.side,
          humanPrice,
          humanAmount,
          orderData.signature,
          orderData.nonce,
          orderData.expiry,
          orderData.baseToken,
          orderData.quoteToken,
          orderData.verifyingContract,
          orderData.amountRaw,
          orderData.priceRaw,
        ]
      );

      const insertedRow = insertOrderRes.rows[0] as unknown as OrderDbRow | undefined;
      if (!insertedRow) {
        throw new Error('Failed to insert limit order.');
      }

      const counterSide: OrderSide = orderData.side === 'BUY' ? 'SELL' : 'BUY';
      const priceOperator = orderData.side === 'BUY' ? '<=' : '>=';
      const priceSort = orderData.side === 'BUY' ? 'ASC' : 'DESC';

      const counterRes = await client.query(
        `SELECT id, maker_address, pair, side, price, amount, remaining_amount,
                price_raw, amount_raw, remaining_amount_raw, base_token, quote_token,
                verifying_contract, status, signature, order_nonce, order_expiry, created_at
         FROM orders
         WHERE pair = $1
           AND side = $2
           AND status IN ('OPEN', 'PARTIAL')
           AND remaining_amount_raw > 0
           AND price_raw ${priceOperator} $3
           AND maker_address <> $4
           AND (order_expiry IS NULL OR order_expiry > $5)
         ORDER BY price_raw ${priceSort}, created_at ASC
         FOR UPDATE`,
        [orderData.market.pair, counterSide, orderData.priceRaw, orderData.maker, nowUnix]
      );

      let restingOrders = (counterRes.rows as unknown as OrderDbRow[]).map(mapRowToCandidate);

      // Filter out any resting counter-order whose maker later revoked allowance or moved tokens
      if (tokenChecker && restingOrders.length > 0) {
        const counterSpendToken =
          counterSide === 'SELL' ? orderData.market.baseToken : orderData.market.quoteToken;
        const backedCandidates: BookOrderCandidate[] = [];
        for (const candidate of restingOrders) {
          const candidateRequiredRaw =
            candidate.side === 'SELL'
              ? BigInt(candidate.remainingAmountRaw)
              : computeQuoteAmountRaw(
                  BigInt(candidate.remainingAmountRaw),
                  BigInt(candidate.priceRaw)
                );
          try {
            const snap = await tokenChecker({
              tokenAddress: counterSpendToken.address,
              ownerAddress: candidate.makerAddress,
              spenderAddress: settlementContract,
            });
            if (snap.balanceRaw >= candidateRequiredRaw && snap.allowanceRaw >= candidateRequiredRaw) {
              backedCandidates.push(candidate);
            }
          } catch {
            // Skip unverifiable counter-order rather than creating an unbacked match
          }
        }
        restingOrders = backedCandidates;
      }

      const matchOutcome = matchOrderAgainstBook(
        {
          id: String(insertedRow.id),
          makerAddress: orderData.maker,
          pair: orderData.market.pair,
          side: orderData.side,
          priceRaw: orderData.priceRaw,
          amountRaw: orderData.amountRaw,
        },
        restingOrders
      );

      for (const update of matchOutcome.counterUpdates) {
        const humanRemaining = formatRawAmount(update.remainingAmountRaw, orderData.market);
        await client.query(
          `UPDATE orders
           SET remaining_amount = $1,
               remaining_amount_raw = $2,
               status = $3,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $4`,
          [humanRemaining, update.remainingAmountRaw, update.status, update.id]
        );
      }

      const recordedMatches: PublicOrderMatchRecord[] = [];
      for (const execMatch of matchOutcome.matches) {
        const matchHumanPrice = formatRawPrice(execMatch.priceRaw, orderData.market);
        const matchHumanAmount = formatRawAmount(execMatch.amountRaw, orderData.market);
        const matchInsertRes = await client.query(
          `INSERT INTO order_matches (
             buy_order_id, sell_order_id, pair, price, amount, price_raw, amount_raw,
             buyer_address, seller_address
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           RETURNING id, buy_order_id, sell_order_id, pair, price, amount, price_raw, amount_raw,
                     buyer_address, seller_address, settlement_status, settlement_tx_hash, settled_at, created_at`,
          [
            execMatch.buyOrderId,
            execMatch.sellOrderId,
            execMatch.pair,
            matchHumanPrice,
            matchHumanAmount,
            execMatch.priceRaw,
            execMatch.amountRaw,
            execMatch.buyerAddress,
            execMatch.sellerAddress,
          ]
        );

        const matchRow = matchInsertRes.rows[0] as unknown as OrderMatchDbRow | undefined;
        if (matchRow) {
          recordedMatches.push(mapMatchRow(matchRow, orderData.market));
        }
      }

      let finalOrderRow = insertedRow;
      if (matchOutcome.matches.length > 0) {
        const incomingHumanRemaining = formatRawAmount(
          matchOutcome.incomingRemainingAmountRaw,
          orderData.market
        );
        const updateIncomingRes = await client.query(
          `UPDATE orders
           SET remaining_amount = $1,
               remaining_amount_raw = $2,
               status = $3,
               updated_at = CURRENT_TIMESTAMP
           WHERE id = $4
           RETURNING id, maker_address, pair, side, price, amount, remaining_amount,
                     price_raw, amount_raw, remaining_amount_raw, base_token, quote_token,
                     verifying_contract, status, signature, order_nonce, order_expiry, created_at`,
          [
            incomingHumanRemaining,
            matchOutcome.incomingRemainingAmountRaw,
            matchOutcome.incomingStatus,
            insertedRow.id,
          ]
        );
        if (updateIncomingRes.rows[0]) {
          finalOrderRow = updateIncomingRes.rows[0] as unknown as OrderDbRow;
        }
      }

      await client.query('COMMIT');

      res.status(201).json({
        order: mapOrderRow(finalOrderRow, orderData.market),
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

    const settlementContract = getSettlementContractAddress();
    const parsed = parseCancelOrderPayload(req.body, settlementContract);
    if (!parsed.ok) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    const isValidSig = verifyCancelOrderSignature(
      {
        orderId,
        maker: parsed.maker,
        nonce: parsed.nonce,
      },
      parsed.signature,
      settlementContract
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
         RETURNING id, maker_address, pair, side, price, amount, remaining_amount,
                   price_raw, amount_raw, remaining_amount_raw, base_token, quote_token,
                   verifying_contract, status, signature, order_nonce, order_expiry, created_at`,
        [orderId, parsed.maker]
      );

      const cancelledRow = cancelRes.rows[0] as unknown as OrderDbRow | undefined;
      if (!cancelledRow) {
        res.status(404).json({ error: 'Open order not found for this wallet address.' });
        return;
      }

      const market = getMarketByPair(String(cancelledRow.pair)) ?? getSupportedMarkets()[0];
      res.json({ order: mapOrderRow(cancelledRow, market) });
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
         RETURNING id, buy_order_id, sell_order_id, pair, price, amount, price_raw, amount_raw,
                   buyer_address, seller_address, settlement_status, settlement_tx_hash, settled_at, created_at`,
        [parsed.settlementStatus, parsed.settlementTxHash, matchId]
      );

      const updatedRow = updateRes.rows[0] as unknown as OrderMatchDbRow | undefined;
      if (!updatedRow) {
        res.status(404).json({ error: 'Order match not found.' });
        return;
      }

      const market = getMarketByPair(String(updatedRow.pair)) ?? getSupportedMarkets()[0];
      res.json({ match: mapMatchRow(updatedRow, market) });
    } catch {
      console.error('Database error while updating match settlement status.');
      res.status(500).json({ error: 'Failed to update settlement status.' });
    }
  });

  return router;
}
