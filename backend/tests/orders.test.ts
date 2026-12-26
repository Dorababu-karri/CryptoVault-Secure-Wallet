import type { AddressInfo } from 'net';
import { ethers } from 'ethers';
import { createApp } from '../src/app';
import {
  DEFAULT_CVUSDC_ADDRESS,
  DEFAULT_CVWETH_ADDRESS,
  DEFAULT_SETTLEMENT_CONTRACT_ADDRESS,
} from '../src/config/markets';
import {
  formatScaledDecimal,
  matchOrderAgainstBook,
  parsePositiveDecimal,
} from '../src/services/matchingEngine';
import {
  buildEip712Domain,
  CANCEL_ORDER_EIP712_TYPES,
  ORDER_EIP712_TYPES,
  verifyCancelOrderSignature,
  verifyOrderSignature,
} from '../src/services/eip712';
import { TokenRpcUnavailableError } from '../src/services/sepoliaTokenChecker';
import type { OnChainTokenChecker, TokenPositionSnapshot } from '../src/services/sepoliaTokenChecker';
import type { OrderDbClient } from '../src/routes/orders';

const LIVE_SEPOLIA_DOMAIN_SEPARATOR =
  '0x34a92635eb2d17ade9183fe3a0293886ae5edfbebb7ebf505c24fe7ee3044c65';

interface StoredOrder {
  id: string;
  maker_address: string;
  pair: string;
  side: 'BUY' | 'SELL';
  price: string;
  amount: string;
  remaining_amount: string;
  price_raw: string;
  amount_raw: string;
  remaining_amount_raw: string;
  base_token: string;
  quote_token: string;
  verifying_contract: string;
  status: 'OPEN' | 'PARTIAL' | 'FILLED' | 'CANCELLED';
  signature: string | null;
  order_nonce: string | null;
  order_expiry: number | null;
  created_at: string;
}

interface StoredMatch {
  id: string;
  buy_order_id: string;
  sell_order_id: string;
  pair: string;
  price: string;
  amount: string;
  price_raw: string;
  amount_raw: string;
  buyer_address: string;
  seller_address: string;
  settlement_status: 'PENDING' | 'SUBMITTED' | 'SETTLED' | 'FAILED';
  settlement_tx_hash: string | null;
  settled_at: string | null;
  created_at: string;
}

function createOrderMockDb() {
  const orders = new Map<string, StoredOrder>();
  const matches: StoredMatch[] = [];
  let seq = 1;

  const nextUuid = () => `00000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

  const query = async (text: string, params?: unknown[]) => {
    const normalized = text.replace(/\s+/g, ' ').trim();

    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [] };
    }

    // Duplicate nonce pre-check
    if (normalized.startsWith('SELECT id FROM orders WHERE maker_address = $1 AND order_nonce = $2')) {
      const maker = String(params?.[0]);
      const nonce = String(params?.[1]);
      for (const existing of orders.values()) {
        if (existing.maker_address === maker && existing.order_nonce === nonce) {
          return { rows: [{ id: existing.id }] };
        }
      }
      return { rows: [] };
    }

    // Reservation query 1a: open/partial non-expired SELL orders
    if (
      normalized.startsWith('SELECT remaining_amount_raw FROM orders WHERE maker_address = $1') &&
      normalized.includes("side = 'SELL'")
    ) {
      const maker = String(params?.[0]);
      const tokenLower = String(params?.[1]).toLowerCase();
      const nowUnix = Number(params?.[2]);
      const rows = Array.from(orders.values())
        .filter(
          (o) =>
            o.maker_address === maker &&
            o.side === 'SELL' &&
            o.base_token.toLowerCase() === tokenLower &&
            (o.status === 'OPEN' || o.status === 'PARTIAL') &&
            BigInt(o.remaining_amount_raw) > 0n &&
            (o.order_expiry === null || o.order_expiry > nowUnix)
        )
        .map((o) => ({ remaining_amount_raw: o.remaining_amount_raw }));
      return { rows };
    }

    // Reservation query 1b: open/partial non-expired BUY orders
    if (
      normalized.startsWith(
        'SELECT remaining_amount_raw, price_raw FROM orders WHERE maker_address = $1'
      ) &&
      normalized.includes("side = 'BUY'")
    ) {
      const maker = String(params?.[0]);
      const tokenLower = String(params?.[1]).toLowerCase();
      const nowUnix = Number(params?.[2]);
      const rows = Array.from(orders.values())
        .filter(
          (o) =>
            o.maker_address === maker &&
            o.side === 'BUY' &&
            o.quote_token.toLowerCase() === tokenLower &&
            (o.status === 'OPEN' || o.status === 'PARTIAL') &&
            BigInt(o.remaining_amount_raw) > 0n &&
            (o.order_expiry === null || o.order_expiry > nowUnix)
        )
        .map((o) => ({ remaining_amount_raw: o.remaining_amount_raw, price_raw: o.price_raw }));
      return { rows };
    }

    // Reservation query 2a: pending/submitted matches where maker is seller
    if (
      normalized.startsWith('SELECT om.amount_raw FROM order_matches om JOIN orders so')
    ) {
      const maker = String(params?.[0]);
      const tokenLower = String(params?.[1]).toLowerCase();
      const rows = matches
        .filter((m) => {
          const sellOrd = orders.get(m.sell_order_id);
          return (
            m.seller_address === maker &&
            sellOrd &&
            sellOrd.base_token.toLowerCase() === tokenLower &&
            (m.settlement_status === 'PENDING' || m.settlement_status === 'SUBMITTED')
          );
        })
        .map((m) => ({ amount_raw: m.amount_raw }));
      return { rows };
    }

    // Reservation query 2b: pending/submitted matches where maker is buyer
    if (
      normalized.startsWith('SELECT om.amount_raw, om.price_raw FROM order_matches om JOIN orders bo')
    ) {
      const maker = String(params?.[0]);
      const tokenLower = String(params?.[1]).toLowerCase();
      const rows = matches
        .filter((m) => {
          const buyOrd = orders.get(m.buy_order_id);
          return (
            m.buyer_address === maker &&
            buyOrd &&
            buyOrd.quote_token.toLowerCase() === tokenLower &&
            (m.settlement_status === 'PENDING' || m.settlement_status === 'SUBMITTED')
          );
        })
        .map((m) => ({ amount_raw: m.amount_raw, price_raw: m.price_raw }));
      return { rows };
    }

    if (normalized.startsWith('INSERT INTO orders')) {
      const maker = String(params?.[0]);
      const nonce = String(params?.[6]);
      for (const existing of orders.values()) {
        if (existing.maker_address === maker && existing.order_nonce === nonce) {
          const dupErr = new Error('duplicate key value violates unique constraint') as Error & {
            code: string;
          };
          dupErr.code = '23505';
          throw dupErr;
        }
      }

      const row: StoredOrder = {
        id: nextUuid(),
        maker_address: maker,
        pair: String(params?.[1]),
        side: params?.[2] as 'BUY' | 'SELL',
        price: String(params?.[3]),
        amount: String(params?.[4]),
        remaining_amount: String(params?.[4]),
        status: 'OPEN',
        signature: String(params?.[5]),
        order_nonce: nonce,
        order_expiry: Number(params?.[7]),
        base_token: String(params?.[8]),
        quote_token: String(params?.[9]),
        verifying_contract: String(params?.[10]),
        amount_raw: String(params?.[11]),
        remaining_amount_raw: String(params?.[11]),
        price_raw: String(params?.[12]),
        created_at: new Date(Date.now() + seq * 10).toISOString(),
      };
      orders.set(row.id, row);
      return { rows: [row as unknown as Record<string, unknown>] };
    }

    if (normalized.startsWith('SELECT') && normalized.includes('FROM order_matches')) {
      const pair = String(params?.[0]);
      return {
        rows: matches
          .filter((m) => m.pair === pair)
          .slice()
          .reverse() as unknown as Array<Record<string, unknown>>,
      };
    }

    if (normalized.startsWith('SELECT') && normalized.includes('FROM orders')) {
      if (normalized.includes('FOR UPDATE')) {
        const pair = String(params?.[0]);
        const counterSide = String(params?.[1]);
        const incomingPriceRaw = BigInt(String(params?.[2]));
        const incomingMaker = String(params?.[3]);
        const nowUnix = Number(params?.[4]);
        const isBuyIncoming = counterSide === 'SELL';

        const rows = Array.from(orders.values()).filter((o) => {
          if (o.pair !== pair || o.side !== counterSide) return false;
          if (o.status !== 'OPEN' && o.status !== 'PARTIAL') return false;
          if (BigInt(o.remaining_amount_raw) <= 0n) return false;
          if (o.maker_address === incomingMaker) return false;
          if (o.order_expiry !== null && o.order_expiry <= nowUnix) return false;
          return isBuyIncoming
            ? BigInt(o.price_raw) <= incomingPriceRaw
            : BigInt(o.price_raw) >= incomingPriceRaw;
        });

        return { rows: rows as unknown as Array<Record<string, unknown>> };
      }

      const pair = String(params?.[0]);
      const nowUnix = Number(params?.[1]);
      const side = normalized.includes("side = 'BUY'") ? 'BUY' : 'SELL';
      const rows = Array.from(orders.values())
        .filter(
          (o) =>
            o.pair === pair &&
            o.side === side &&
            (o.status === 'OPEN' || o.status === 'PARTIAL') &&
            BigInt(o.remaining_amount_raw) > 0n &&
            (o.order_expiry === null || o.order_expiry > nowUnix)
        )
        .sort((a, b) => {
          const pa = BigInt(a.price_raw);
          const pb = BigInt(b.price_raw);
          if (pa === pb) return Date.parse(a.created_at) - Date.parse(b.created_at);
          return side === 'BUY' ? (pb > pa ? 1 : -1) : pa > pb ? 1 : -1;
        });
      return { rows: rows as unknown as Array<Record<string, unknown>> };
    }

    if (normalized.startsWith('UPDATE orders SET remaining_amount')) {
      const order = orders.get(String(params?.[3]));
      if (!order) return { rows: [] };
      order.remaining_amount = String(params?.[0]);
      order.remaining_amount_raw = String(params?.[1]);
      order.status = params?.[2] as StoredOrder['status'];
      return { rows: [order as unknown as Record<string, unknown>] };
    }

    if (normalized.startsWith('INSERT INTO order_matches')) {
      const row: StoredMatch = {
        id: nextUuid(),
        buy_order_id: String(params?.[0]),
        sell_order_id: String(params?.[1]),
        pair: String(params?.[2]),
        price: String(params?.[3]),
        amount: String(params?.[4]),
        price_raw: String(params?.[5]),
        amount_raw: String(params?.[6]),
        buyer_address: String(params?.[7]),
        seller_address: String(params?.[8]),
        settlement_status: 'PENDING',
        settlement_tx_hash: null,
        settled_at: null,
        created_at: new Date().toISOString(),
      };
      matches.push(row);
      return { rows: [row as unknown as Record<string, unknown>] };
    }

    if (normalized.startsWith("UPDATE orders SET status = 'CANCELLED'")) {
      const order = orders.get(String(params?.[0]));
      if (
        !order ||
        order.maker_address !== String(params?.[1]) ||
        (order.status !== 'OPEN' && order.status !== 'PARTIAL')
      ) {
        return { rows: [] };
      }
      order.status = 'CANCELLED';
      return { rows: [order as unknown as Record<string, unknown>] };
    }

    if (normalized.startsWith('UPDATE order_matches SET settlement_status')) {
      const match = matches.find((m) => m.id === String(params?.[2]));
      if (!match) return { rows: [] };
      match.settlement_status = params?.[0] as StoredMatch['settlement_status'];
      if (params?.[1]) match.settlement_tx_hash = String(params?.[1]);
      if (match.settlement_status === 'SETTLED') match.settled_at = new Date().toISOString();
      return { rows: [match as unknown as Record<string, unknown>] };
    }

    return { rows: [] };
  };

  const getClient = async (): Promise<OrderDbClient> => {
    const clientObj: OrderDbClient = {
      query(this: unknown, text: string, params?: unknown[]) {
        if (this !== clientObj) {
          throw new TypeError('pg PoolClient.query called with unbound `this` context');
        }
        return query(text, params);
      },
      release: () => {},
    };
    return clientObj;
  };

  return { query, getClient, orders, matches };
}

async function runOrdersBackendTests() {
  console.log('=== BACKEND ORDERS, MATCHING, EIP-712, BALANCE, ALLOWANCE & EXPIRY TESTS ===');
  let passed = 0;
  let total = 0;

  const assert = (condition: boolean, testName: string) => {
    total++;
    if (condition) {
      console.log(`✅ ${testName}`);
      passed++;
    } else {
      console.error(`❌ ${testName}`);
    }
  };

  // --- 1. Exact BigInt fixed-point decimal math ---
  const sum = parsePositiveDecimal('0.1')! + parsePositiveDecimal('0.2')!;
  assert(formatScaledDecimal(sum) === '0.3', 'BigInt fixed-point avoids 0.1 + 0.2 float drift');
  assert(parsePositiveDecimal('0') === null, 'Zero decimal rejected');
  assert(parsePositiveDecimal('-5') === null, 'Negative decimal rejected');
  assert(parsePositiveDecimal('1.123456789') === null, 'More than 8 decimals rejected');

  // --- 2. Pure FIFO matching engine on raw uint256 units (18-dec cvWETH, 6-dec cvUSDC) ---
  const weth = (v: string) => ethers.parseUnits(v, 18).toString(10);
  const usdc = (v: string) => ethers.parseUnits(v, 6).toString(10);

  const engineResult = matchOrderAgainstBook(
    {
      id: 'buy-1',
      makerAddress: '0x2222222222222222222222222222222222222222',
      pair: 'cvWETH/cvUSDC',
      side: 'BUY',
      priceRaw: usdc('2600'),
      amountRaw: weth('1.5'),
    },
    [
      {
        id: 'sell-self',
        makerAddress: '0x2222222222222222222222222222222222222222',
        pair: 'cvWETH/cvUSDC',
        side: 'SELL',
        priceRaw: usdc('2400'),
        amountRaw: weth('1'),
        remainingAmountRaw: weth('1'),
        status: 'OPEN',
        createdAt: '2026-12-21T00:00:00Z',
      },
      {
        id: 'sell-high',
        makerAddress: '0x3333333333333333333333333333333333333333',
        pair: 'cvWETH/cvUSDC',
        side: 'SELL',
        priceRaw: usdc('2550'),
        amountRaw: weth('1'),
        remainingAmountRaw: weth('1'),
        status: 'OPEN',
        createdAt: '2026-12-21T00:01:00Z',
      },
      {
        id: 'sell-low',
        makerAddress: '0x4444444444444444444444444444444444444444',
        pair: 'cvWETH/cvUSDC',
        side: 'SELL',
        priceRaw: usdc('2500'),
        amountRaw: weth('1'),
        remainingAmountRaw: weth('1'),
        status: 'OPEN',
        createdAt: '2026-12-21T00:02:00Z',
      },
    ]
  );

  assert(
    engineResult.incomingStatus === 'FILLED' &&
      engineResult.matches.length === 2 &&
      engineResult.matches[0].sellOrderId === 'sell-low' &&
      engineResult.matches[0].priceRaw === usdc('2500') &&
      engineResult.matches[0].amountRaw === weth('1') &&
      engineResult.matches[1].sellOrderId === 'sell-high' &&
      engineResult.matches[1].amountRaw === weth('0.5') &&
      engineResult.counterUpdates[1].status === 'PARTIAL' &&
      engineResult.counterUpdates[1].remainingAmountRaw === weth('0.5'),
    'FIFO matching skips self-trade, fills lowest price first, and records partial fill in 18-dec raw units'
  );

  const sellerPriceResult = matchOrderAgainstBook(
    {
      id: 'sell-incoming',
      makerAddress: '0x5555555555555555555555555555555555555555',
      pair: 'cvWETH/cvUSDC',
      side: 'SELL',
      priceRaw: usdc('2400'),
      amountRaw: weth('1'),
    },
    [
      {
        id: 'buy-resting',
        makerAddress: '0x6666666666666666666666666666666666666666',
        pair: 'cvWETH/cvUSDC',
        side: 'BUY',
        priceRaw: usdc('2500'),
        amountRaw: weth('1'),
        remainingAmountRaw: weth('1'),
        status: 'OPEN',
        createdAt: '2026-12-21T00:00:00Z',
      },
    ]
  );
  assert(
    sellerPriceResult.matches.length === 1 &&
      sellerPriceResult.matches[0].priceRaw === usdc('2400') &&
      sellerPriceResult.matches[0].buyOrderId === 'buy-resting' &&
      sellerPriceResult.matches[0].sellOrderId === 'sell-incoming',
    "Incoming SELL against resting BUY executes at the SELLER's price (2400), not the buyer's (2500)"
  );

  // --- 3. EIP-712 contract Order verification unit checks ---
  const domain = buildEip712Domain(DEFAULT_SETTLEMENT_CONTRACT_ADDRESS);
  assert(
    ethers.TypedDataEncoder.hashDomain(domain) === LIVE_SEPOLIA_DOMAIN_SEPARATOR,
    'Backend EIP-712 domain hash matches live Sepolia CryptoVaultSettlement DOMAIN_SEPARATOR'
  );

  const buyer = ethers.Wallet.createRandom();
  const seller = ethers.Wallet.createRandom();
  const futureExpiry = Math.floor(Date.now() / 1000) + 3600;

  const signOrder = async (
    signer: ethers.HDNodeWallet,
    isBuy: boolean,
    humanPrice: string,
    humanAmount: string,
    nonce: string,
    expiry = futureExpiry
  ) => {
    const amountRaw = ethers.parseUnits(humanAmount, 18);
    const priceRaw = ethers.parseUnits(humanPrice, 6);
    const signature = await signer.signTypedData(domain, ORDER_EIP712_TYPES, {
      maker: signer.address,
      baseToken: ethers.getAddress(DEFAULT_CVWETH_ADDRESS),
      quoteToken: ethers.getAddress(DEFAULT_CVUSDC_ADDRESS),
      isBuy,
      amount: amountRaw,
      price: priceRaw,
      nonce: BigInt(nonce),
      expiry: BigInt(expiry),
    });
    return {
      maker: signer.address.toLowerCase(),
      baseToken: DEFAULT_CVWETH_ADDRESS.toLowerCase(),
      quoteToken: DEFAULT_CVUSDC_ADDRESS.toLowerCase(),
      isBuy,
      amount: amountRaw.toString(10),
      price: priceRaw.toString(10),
      nonce,
      expiry,
      verifyingContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS.toLowerCase(),
      signature,
    };
  };

  const sampleSigned = await signOrder(seller, false, '2500', '1', '1001');
  assert(
    verifyOrderSignature(sampleSigned, sampleSigned.signature, DEFAULT_SETTLEMENT_CONTRACT_ADDRESS),
    'verifyOrderSignature accepts valid EIP-712 contract Order signature'
  );
  assert(
    !verifyOrderSignature(
      { ...sampleSigned, price: usdc('2499') },
      sampleSigned.signature,
      DEFAULT_SETTLEMENT_CONTRACT_ADDRESS
    ),
    'verifyOrderSignature rejects tampered order price'
  );
  assert(
    !verifyOrderSignature(
      { ...sampleSigned, maker: buyer.address.toLowerCase() },
      sampleSigned.signature,
      DEFAULT_SETTLEMENT_CONTRACT_ADDRESS
    ),
    'verifyOrderSignature rejects spoofed maker address'
  );

  const sampleCancelSig = await seller.signTypedData(domain, CANCEL_ORDER_EIP712_TYPES, {
    orderId: '00000000-0000-4000-8000-000000000001',
    maker: seller.address,
    nonce: 5001n,
  });
  assert(
    verifyCancelOrderSignature(
      {
        orderId: '00000000-0000-4000-8000-000000000001',
        maker: seller.address.toLowerCase(),
        nonce: '5001',
      },
      sampleCancelSig,
      DEFAULT_SETTLEMENT_CONTRACT_ADDRESS
    ) &&
      !verifyCancelOrderSignature(
        {
          orderId: '00000000-0000-4000-8000-000000000002',
          maker: seller.address.toLowerCase(),
          nonce: '5001',
        },
        sampleCancelSig,
        DEFAULT_SETTLEMENT_CONTRACT_ADDRESS
      ),
    'verifyCancelOrderSignature accepts valid cancel and rejects tampered orderId'
  );

  // --- 4. Full HTTP route tests with mock transactional DB + programmable on-chain checker ---
  const mockDb = createOrderMockDb();
  const chainLedger = new Map<string, TokenPositionSnapshot>();
  let simulateRpcOutage = false;

  const ledgerKey = (owner: string, token: string) =>
    `${owner.toLowerCase()}::${token.toLowerCase()}`;

  const setChainPosition = (owner: string, token: string, balanceRaw: bigint, allowanceRaw: bigint) => {
    chainLedger.set(ledgerKey(owner, token), { balanceRaw, allowanceRaw });
  };

  const mockTokenChecker: OnChainTokenChecker = async ({ tokenAddress, ownerAddress }) => {
    if (simulateRpcOutage) {
      throw new TokenRpcUnavailableError('Simulated Sepolia RPC outage');
    }
    return (
      chainLedger.get(ledgerKey(ownerAddress, tokenAddress)) ?? {
        balanceRaw: 0n,
        allowanceRaw: 0n,
      }
    );
  };

  const app = createApp({
    query: mockDb.query as never,
    getClient: mockDb.getClient,
    checkConnection: async () => ({ rows: [] }),
    tokenChecker: mockTokenChecker,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Stage 3a: Rejects order when maker has 0 on-chain balance
    const unbackedSell = await signOrder(seller, false, '2500', '1', '1990');
    const unbackedRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(unbackedSell),
    });
    assert(unbackedRes.status === 400, 'Rejects SELL order when maker lacks on-chain cvWETH balance');

    // Stage 3b: Give seller 1.0 cvWETH balance, but 0 allowance -> rejected
    setChainPosition(seller.address, DEFAULT_CVWETH_ADDRESS, ethers.parseUnits('1', 18), 0n);
    const unapprovedRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(unbackedSell),
    });
    assert(
      unapprovedRes.status === 400,
      'Rejects SELL order when maker has balance but insufficient settlement allowance'
    );

    // Stage 3c: RPC outage fails closed with 503
    setChainPosition(
      seller.address,
      DEFAULT_CVWETH_ADDRESS,
      ethers.parseUnits('1', 18),
      ethers.parseUnits('1', 18)
    );
    simulateRpcOutage = true;
    const outageRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(unbackedSell),
    });
    simulateRpcOutage = false;
    assert(outageRes.status === 503, 'Returns HTTP 503 (fails closed) when Sepolia RPC is unreachable');

    // Place resting SELL order (1.0 cvWETH @ 2500, backed by 1.0 cvWETH balance + allowance)
    const sellPayload = await signOrder(seller, false, '2500', '1', '2001');
    const sellRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sellPayload),
    });
    const sellJson = (await sellRes.json()) as {
      order: { id: string; status: string; signed: boolean; pair: string; amountRaw: string };
    };
    assert(
      sellRes.status === 201 &&
        sellJson.order.status === 'OPEN' &&
        sellJson.order.signed === true &&
        sellJson.order.pair === 'cvWETH/cvUSDC' &&
        sellJson.order.amountRaw === weth('1'),
      'POST /api/orders persists valid signed cvWETH/cvUSDC contract SELL order when balance & allowance suffice'
    );

    // Duplicate nonce rejected with 409 (checked before reservation check!)
    const dupRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sellPayload),
    });
    assert(dupRes.status === 409, 'Duplicate order nonce returns HTTP 409');

    // Stage 3d: Open-order reservation blocks double-spending the same 1.0 cvWETH
    const overReservedSell = await signOrder(seller, false, '2600', '0.1', '200199');
    const overReservedRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(overReservedSell),
    });
    assert(
      overReservedRes.status === 400,
      'Open-order reservation blocks seller from promising more cvWETH than available balance'
    );

    // Expired order rejected with 400
    const expiredPayload = await signOrder(
      seller,
      false,
      '2500',
      '1',
      '2002',
      Math.floor(Date.now() / 1000) - 10
    );
    const expiredRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(expiredPayload),
    });
    assert(expiredRes.status === 400, 'Expired signed order returns HTTP 400');

    // Expiry > 7 days rejected with 400
    const tooLongExpiryPayload = await signOrder(
      seller,
      false,
      '2500',
      '1',
      '200299',
      Math.floor(Date.now() / 1000) + 8 * 86400
    );
    const tooLongExpiryRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(tooLongExpiryPayload),
    });
    assert(tooLongExpiryRes.status === 400, 'Order expiry exceeding 7 days rejected with HTTP 400');

    // Wrong verifyingContract rejected with 400
    const wrongContractRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...sellPayload,
        nonce: '2003',
        verifyingContract: '0x0000000000000000000000000000000000000001',
      }),
    });
    assert(wrongContractRes.status === 400, 'Wrong verifyingContract rejected with HTTP 400');

    // Unlisted token address rejected with 400
    const unlistedTokenRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...sellPayload,
        nonce: '2004',
        baseToken: '0x0000000000000000000000000000000000000099',
      }),
    });
    assert(unlistedTokenRes.status === 400, 'Unlisted token pair rejected with HTTP 400');

    // Spoofed/tampered signature rejected with 401
    const spoofedRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...sellPayload, nonce: '2005', price: usdc('100') }),
    });
    assert(spoofedRes.status === 401, 'Tampered EIP-712 order signature returns HTTP 401');

    // Unexpected secret field rejected with 400
    const secretRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...sellPayload, privateKey: '0xdeadbeef' }),
    });
    assert(secretRes.status === 400, 'Order payload containing privateKey rejected with HTTP 400');

    // Stage 3e: Buyer without cvUSDC allowance rejected with 400
    setChainPosition(buyer.address, DEFAULT_CVUSDC_ADDRESS, ethers.parseUnits('5000', 6), 0n);
    const buyPayload = await signOrder(buyer, true, '2550', '0.6', '3001');
    const unapprovedBuyRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buyPayload),
    });
    assert(
      unapprovedBuyRes.status === 400,
      'Rejects BUY order when buyer lacks cvUSDC settlement allowance'
    );

    // Fund buyer allowance (1530 cvUSDC = 0.6 * 2550) -> crossing BUY matches seller order at seller's price (2500)
    setChainPosition(
      buyer.address,
      DEFAULT_CVUSDC_ADDRESS,
      ethers.parseUnits('5000', 6),
      ethers.parseUnits('1600', 6)
    );
    const buyRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buyPayload),
    });
    const buyJson = (await buyRes.json()) as {
      order: { status: string; filledAmount: string };
      matches: Array<{ id: string; price: string; amount: string; priceRaw: string; amountRaw: string }>;
    };
    assert(
      buyRes.status === 201 &&
        buyJson.order.status === 'FILLED' &&
        buyJson.order.filledAmount === '0.6' &&
        buyJson.matches.length === 1 &&
        buyJson.matches[0].price === '2500' &&
        buyJson.matches[0].amount === '0.6' &&
        buyJson.matches[0].priceRaw === usdc('2500') &&
        buyJson.matches[0].amountRaw === weth('0.6'),
      'Crossing signed BUY matches resting SELL at seller price and exposes filledAmount (0.6)'
    );

    // Stage 3f: Reservations endpoint includes BOTH remaining open 0.4 + unsettled match 0.6 = 1.0 cvWETH
    const resEndpoint = await fetch(
      `${baseUrl}/api/orders/reservations?walletAddress=${seller.address}`
    );
    const resJson = (await resEndpoint.json()) as {
      reservations: { cvWETH: { formattedReserved: string } };
    };
    assert(
      resEndpoint.status === 200 && resJson.reservations.cvWETH.formattedReserved === '1',
      'GET /api/orders/reservations accounts for open remaining (0.4) + pending match (0.6) = 1.0 cvWETH'
    );

    // GET order book reflects remaining partial SELL (with filledAmount 0.6) and recent match
    const bookRes = await fetch(`${baseUrl}/api/orders?pair=cvWETH%2FcvUSDC`);
    const bookJson = (await bookRes.json()) as {
      asks: Array<{ id: string; remainingAmount: string; filledAmount: string; status: string }>;
      recentMatches: Array<{ amount: string }>;
    };
    assert(
      bookRes.status === 200 &&
        bookJson.asks.length === 1 &&
        bookJson.asks[0].remainingAmount === '0.4' &&
        bookJson.asks[0].filledAmount === '0.6' &&
        bookJson.asks[0].status === 'PARTIAL' &&
        bookJson.recentMatches.length === 1,
      'GET /api/orders returns remaining partial ask (0.4), filledAmount (0.6), and recorded match'
    );

    // Stage 3g: If resting seller revokes allowance to 0, incoming buyer does NOT match the revoked ask
    setChainPosition(seller.address, DEFAULT_CVWETH_ADDRESS, ethers.parseUnits('1', 18), 0n);
    setChainPosition(
      buyer.address,
      DEFAULT_CVUSDC_ADDRESS,
      ethers.parseUnits('5000', 6),
      ethers.parseUnits('5000', 6)
    );
    const buyer2 = ethers.Wallet.createRandom();
    setChainPosition(
      buyer2.address,
      DEFAULT_CVUSDC_ADDRESS,
      ethers.parseUnits('2000', 6),
      ethers.parseUnits('2000', 6)
    );
    const buyAgainstRevoked = await signOrder(buyer2, true, '2550', '0.2', '3999');
    const buyAgainstRevokedRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buyAgainstRevoked),
    });
    const buyAgainstRevokedJson = (await buyAgainstRevokedRes.json()) as {
      order: { status: string };
      matches: unknown[];
    };
    assert(
      buyAgainstRevokedRes.status === 201 &&
        buyAgainstRevokedJson.order.status === 'OPEN' &&
        buyAgainstRevokedJson.matches.length === 0,
      'Skips resting counter-order when resting maker subsequently revoked on-chain allowance'
    );

    const badPairRes = await fetch(`${baseUrl}/api/orders?pair=BTC%2FUSD`);
    assert(badPairRes.status === 400, 'GET /api/orders rejects unsupported pair with HTTP 400');

    // DELETE cancel with invalid signature rejected with 401
    const badCancelSig = await buyer.signTypedData(domain, CANCEL_ORDER_EIP712_TYPES, {
      orderId: sellJson.order.id,
      maker: seller.address,
      nonce: 7001n,
    });
    const badCancelRes = await fetch(`${baseUrl}/api/orders/${sellJson.order.id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        maker: seller.address.toLowerCase(),
        nonce: '7001',
        verifyingContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS.toLowerCase(),
        signature: badCancelSig,
      }),
    });
    assert(badCancelRes.status === 401, 'DELETE /api/orders/:id rejects wrong signer with HTTP 401');

    // DELETE cancel with valid signature succeeds and frees the 0.4 open reservation
    const validCancelSig = await seller.signTypedData(domain, CANCEL_ORDER_EIP712_TYPES, {
      orderId: sellJson.order.id,
      maker: seller.address,
      nonce: 7002n,
    });
    const okCancelRes = await fetch(`${baseUrl}/api/orders/${sellJson.order.id}`, {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        maker: seller.address.toLowerCase(),
        nonce: '7002',
        verifyingContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS.toLowerCase(),
        signature: validCancelSig,
      }),
    });
    const okCancelJson = (await okCancelRes.json()) as { order: { status: string } };
    const afterCancelRes = await fetch(
      `${baseUrl}/api/orders/reservations?walletAddress=${seller.address}`
    );
    const afterCancelJson = (await afterCancelRes.json()) as {
      reservations: { cvWETH: { formattedReserved: string } };
    };
    assert(
      okCancelRes.status === 200 &&
        okCancelJson.order.status === 'CANCELLED' &&
        afterCancelJson.reservations.cvWETH.formattedReserved === '0.6',
      'DELETE /api/orders/:id cancels partial order and releases open 0.4 cvWETH reservation (keeping 0.6 pending match)'
    );

    // Stage 3h: Resting order that expires disappears from active book and releases reservation
    const seller3 = ethers.Wallet.createRandom();
    setChainPosition(
      seller3.address,
      DEFAULT_CVWETH_ADDRESS,
      ethers.parseUnits('2', 18),
      ethers.parseUnits('2', 18)
    );
    const shortLivedSell = await signOrder(
      seller3,
      false,
      '2700',
      '1',
      '8001',
      Math.floor(Date.now() / 1000) + 1
    );
    const shortRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(shortLivedSell),
    });
    await new Promise((r) => setTimeout(r, 1500));
    const bookAfterExpiry = await (await fetch(`${baseUrl}/api/orders?pair=cvWETH%2FcvUSDC`)).json() as {
      asks: Array<{ maker: string }>;
    };
    const resAfterExpiry = await (
      await fetch(`${baseUrl}/api/orders/reservations?walletAddress=${seller3.address}`)
    ).json() as { reservations: { cvWETH: { formattedReserved: string } } };
    assert(
      shortRes.status === 201 &&
        bookAfterExpiry.asks.every((a) => a.maker !== seller3.address.toLowerCase()) &&
        resAfterExpiry.reservations.cvWETH.formattedReserved === '0',
      'Order that passes expiry disappears from active order book and releases reserved balance'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runOrdersBackendTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
