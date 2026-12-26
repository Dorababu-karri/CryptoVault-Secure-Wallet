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

    return { rows: [] };
  };

  const getClient = async (): Promise<OrderDbClient> => ({
    query,
    release: () => {},
  });

  return { query, getClient, orders, matches };
}

async function runOrdersBackendTests() {
  console.log('=== BACKEND ORDERS, MATCHING & EIP-712 TESTS ===');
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

  // Decision: trade price = SELLER's price. Incoming SELL @ 2400 vs resting BUY @ 2500 -> 2400.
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

  // --- 4. Full HTTP route tests with mock transactional DB ---
  const mockDb = createOrderMockDb();
  const app = createApp({
    query: mockDb.query as never,
    getClient: mockDb.getClient,
    checkConnection: async () => ({ rows: [] }),
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    // Place resting SELL order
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
      'POST /api/orders persists valid signed cvWETH/cvUSDC contract SELL order'
    );

    // Duplicate nonce rejected with 409
    const dupRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sellPayload),
    });
    assert(dupRes.status === 409, 'Duplicate order nonce returns HTTP 409');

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

    // Crossing BUY order matches seller order at seller's price
    const buyPayload = await signOrder(buyer, true, '2550', '0.6', '3001');
    const buyRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buyPayload),
    });
    const buyJson = (await buyRes.json()) as {
      order: { status: string };
      matches: Array<{ price: string; amount: string; priceRaw: string; amountRaw: string }>;
    };
    assert(
      buyRes.status === 201 &&
        buyJson.order.status === 'FILLED' &&
        buyJson.matches.length === 1 &&
        buyJson.matches[0].price === '2500' &&
        buyJson.matches[0].amount === '0.6' &&
        buyJson.matches[0].priceRaw === usdc('2500') &&
        buyJson.matches[0].amountRaw === weth('0.6'),
      'Crossing signed BUY matches resting SELL at seller price with exact raw uint256 units'
    );

    // GET order book reflects remaining partial SELL and recent match
    const bookRes = await fetch(`${baseUrl}/api/orders?pair=cvWETH%2FcvUSDC`);
    const bookJson = (await bookRes.json()) as {
      asks: Array<{ id: string; remainingAmount: string; status: string }>;
      recentMatches: Array<{ amount: string }>;
    };
    assert(
      bookRes.status === 200 &&
        bookJson.asks.length === 1 &&
        bookJson.asks[0].remainingAmount === '0.4' &&
        bookJson.asks[0].status === 'PARTIAL' &&
        bookJson.recentMatches.length === 1,
      'GET /api/orders returns remaining partial ask and recorded match'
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

    // DELETE cancel with valid signature succeeds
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
    assert(
      okCancelRes.status === 200 && okCancelJson.order.status === 'CANCELLED',
      'DELETE /api/orders/:id cancels partial order with valid EIP-712 signature'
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
