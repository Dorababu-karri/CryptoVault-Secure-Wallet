import type { AddressInfo } from 'net';
import { ethers } from 'ethers';
import { createApp } from '../src/app';
import {
  computeQuoteAmountRaw,
  DEFAULT_CVUSDC_ADDRESS,
  DEFAULT_CVWETH_ADDRESS,
  DEFAULT_SETTLEMENT_CONTRACT_ADDRESS,
} from '../src/config/markets';
import {
  buildEip712Domain,
  hashContractOrder,
  ORDER_EIP712_TYPES,
} from '../src/services/eip712';
import type { SignableContractOrder } from '../src/services/eip712';
import {
  SETTLEMENT_INTERFACE,
  verifySettlementReceiptLogs,
} from '../src/services/settlementRelayer';
import type {
  ExpectedSettlementMatch,
  OnChainVerificationOutcome,
  ReceiptLike,
  SettlementService,
} from '../src/services/settlementRelayer';
import type { OnChainTokenChecker } from '../src/services/sepoliaTokenChecker';
import type { OrderDbClient } from '../src/routes/orders';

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

function createSettlementMockDb() {
  const orders = new Map<string, StoredOrder>();
  const matches: StoredMatch[] = [];
  let seq = 1;
  const nextUuid = () => `00000000-0000-4000-9000-${String(seq++).padStart(12, '0')}`;

  const query = async (text: string, params?: unknown[]) => {
    const normalized = text.replace(/\s+/g, ' ').trim();

    if (normalized === 'BEGIN' || normalized === 'COMMIT' || normalized === 'ROLLBACK') {
      return { rows: [] };
    }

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

    if (normalized.startsWith('SELECT remaining_amount_raw')) {
      return { rows: [] };
    }
    if (normalized.startsWith('SELECT om.amount_raw')) {
      return { rows: [] };
    }

    if (normalized.startsWith('INSERT INTO orders')) {
      const row: StoredOrder = {
        id: nextUuid(),
        maker_address: String(params?.[0]),
        pair: String(params?.[1]),
        side: params?.[2] as 'BUY' | 'SELL',
        price: String(params?.[3]),
        amount: String(params?.[4]),
        remaining_amount: String(params?.[4]),
        status: 'OPEN',
        signature: String(params?.[5]),
        order_nonce: String(params?.[6]),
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

    if (normalized.startsWith('SELECT') && normalized.includes('FROM orders WHERE id IN')) {
      const id1 = String(params?.[0]);
      const id2 = String(params?.[1]);
      const rows = [orders.get(id1), orders.get(id2)].filter(Boolean);
      return { rows: rows as unknown as Array<Record<string, unknown>> };
    }

    if (normalized.startsWith('SELECT') && normalized.includes('FROM orders') && normalized.includes('FOR UPDATE')) {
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

    if (normalized.startsWith('UPDATE orders SET remaining_amount')) {
      const ord = orders.get(String(params?.[3]));
      if (!ord) return { rows: [] };
      ord.remaining_amount = String(params?.[0]);
      ord.remaining_amount_raw = String(params?.[1]);
      ord.status = params?.[2] as StoredOrder['status'];
      return { rows: [ord as unknown as Record<string, unknown>] };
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

    if (normalized.startsWith('SELECT id FROM order_matches WHERE LOWER(settlement_tx_hash)')) {
      const hashLower = String(params?.[0]).toLowerCase();
      const excludeId = String(params?.[1]);
      const dup = matches.find(
        (m) => m.settlement_tx_hash?.toLowerCase() === hashLower && m.id !== excludeId
      );
      return { rows: dup ? [{ id: dup.id }] : [] };
    }

    if (normalized.startsWith('SELECT') && normalized.includes('FROM order_matches WHERE id = $1')) {
      const found = matches.find((m) => m.id === String(params?.[0]));
      return { rows: found ? [found as unknown as Record<string, unknown>] : [] };
    }

    if (
      normalized.startsWith("UPDATE order_matches SET settlement_status = 'SUBMITTED'") &&
      normalized.includes("IN ('PENDING', 'FAILED')")
    ) {
      const found = matches.find((m) => m.id === String(params?.[0]));
      if (!found || (found.settlement_status !== 'PENDING' && found.settlement_status !== 'FAILED')) {
        return { rows: [] };
      }
      found.settlement_status = 'SUBMITTED';
      return { rows: [found as unknown as Record<string, unknown>] };
    }

    if (normalized.startsWith('UPDATE order_matches SET settlement_tx_hash = $1 WHERE id = $2')) {
      const found = matches.find((m) => m.id === String(params?.[1]));
      if (found) found.settlement_tx_hash = String(params?.[0]);
      return { rows: [] };
    }

    if (normalized.startsWith("UPDATE order_matches SET settlement_status = 'SETTLED'")) {
      const found = matches.find((m) => m.id === String(params?.[1]));
      if (!found) return { rows: [] };
      found.settlement_status = 'SETTLED';
      found.settlement_tx_hash = String(params?.[0]);
      found.settled_at = new Date().toISOString();
      return { rows: [found as unknown as Record<string, unknown>] };
    }

    if (normalized.startsWith("UPDATE order_matches SET settlement_status = 'FAILED'")) {
      const id = params?.length === 2 ? String(params[1]) : String(params?.[0]);
      const found = matches.find((m) => m.id === id);
      if (!found) return { rows: [] };
      found.settlement_status = 'FAILED';
      if (params?.length === 2 && params[0]) {
        found.settlement_tx_hash = String(params[0]);
      }
      return { rows: [found as unknown as Record<string, unknown>] };
    }

    return { rows: [] };
  };

  const getClient = async (): Promise<OrderDbClient> => {
    const clientObj: OrderDbClient = {
      query(this: unknown, text: string, params?: unknown[]) {
        if (this !== clientObj) {
          throw new TypeError('Unbound pg PoolClient.query');
        }
        return query(text, params);
      },
      release: () => {},
    };
    return clientObj;
  };

  return { query, getClient, orders, matches };
}

function makeOrderSettledReceipt(expected: ExpectedSettlementMatch, status = 1): ReceiptLike {
  const buyDigest = hashContractOrder(expected.buyOrder, expected.settlementContract);
  const sellDigest = hashContractOrder(expected.sellOrder, expected.settlementContract);
  const encoded = SETTLEMENT_INTERFACE.encodeEventLog('OrderSettled', [
    buyDigest,
    sellDigest,
    ethers.getAddress(expected.buyOrder.maker),
    ethers.getAddress(expected.sellOrder.maker),
    ethers.getAddress(expected.buyOrder.baseToken),
    ethers.getAddress(expected.buyOrder.quoteToken),
    expected.fillAmountRaw,
    expected.executionPriceRaw,
    expected.expectedQuoteAmountRaw,
  ]);

  return {
    status,
    to: expected.settlementContract,
    blockNumber: 7_500_123,
    gasUsed: 142_800n,
    logs: [
      {
        address: expected.settlementContract,
        topics: encoded.topics,
        data: encoded.data,
      },
    ],
  };
}

async function runSettlementTests() {
  console.log('=== STAGE 4 GAS RELAYER & ON-CHAIN RECEIPT VERIFICATION TESTS ===');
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

  const buyer = ethers.Wallet.createRandom();
  const seller = ethers.Wallet.createRandom();
  const relayerWallet = ethers.Wallet.createRandom();
  const domain = buildEip712Domain(DEFAULT_SETTLEMENT_CONTRACT_ADDRESS);
  const futureExpiry = Math.floor(Date.now() / 1000) + 3600;

  const sampleBuyOrder: SignableContractOrder = {
    maker: buyer.address.toLowerCase(),
    baseToken: DEFAULT_CVWETH_ADDRESS.toLowerCase(),
    quoteToken: DEFAULT_CVUSDC_ADDRESS.toLowerCase(),
    isBuy: true,
    amount: ethers.parseUnits('0.1', 18).toString(10),
    price: ethers.parseUnits('2500', 6).toString(10),
    nonce: '101',
    expiry: futureExpiry,
  };
  const sampleSellOrder: SignableContractOrder = {
    maker: seller.address.toLowerCase(),
    baseToken: DEFAULT_CVWETH_ADDRESS.toLowerCase(),
    quoteToken: DEFAULT_CVUSDC_ADDRESS.toLowerCase(),
    isBuy: false,
    amount: ethers.parseUnits('0.1', 18).toString(10),
    price: ethers.parseUnits('2400', 6).toString(10),
    nonce: '102',
    expiry: futureExpiry,
  };
  const sampleExpected: ExpectedSettlementMatch = {
    settlementContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS,
    buyOrder: sampleBuyOrder,
    sellOrder: sampleSellOrder,
    fillAmountRaw: ethers.parseUnits('0.1', 18),
    executionPriceRaw: ethers.parseUnits('2400', 6),
    expectedQuoteAmountRaw: computeQuoteAmountRaw(
      ethers.parseUnits('0.1', 18),
      ethers.parseUnits('2400', 6)
    ),
  };

  const sampleTxHash = `0x${'1'.repeat(64)}`;

  // --- 1. Pure Receipt & OrderSettled Log Verifier Unit Tests ---
  const nullOutcome = verifySettlementReceiptLogs(sampleTxHash, null, sampleExpected);
  assert(
    !nullOutcome.verified && !nullOutcome.reverted,
    'Rejects unknown/unmined transaction hash when receipt is null'
  );

  const revertedOutcome = verifySettlementReceiptLogs(
    sampleTxHash,
    makeOrderSettledReceipt(sampleExpected, 0),
    sampleExpected
  );
  assert(
    !revertedOutcome.verified && revertedOutcome.reverted === true,
    'Marks reverted transaction receipt (status 0) as reverted and NOT verified'
  );

  const wrongContractOutcome = verifySettlementReceiptLogs(
    sampleTxHash,
    {
      ...makeOrderSettledReceipt(sampleExpected, 1),
      to: '0x000000000000000000000000000000000000dead',
    },
    sampleExpected
  );
  assert(!wrongContractOutcome.verified, 'Rejects receipt sent to wrong target contract');

  const noEventOutcome = verifySettlementReceiptLogs(
    sampleTxHash,
    {
      status: 1,
      to: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS,
      logs: [],
    },
    sampleExpected
  );
  assert(!noEventOutcome.verified, 'Rejects receipt that lacks an OrderSettled event log');

  const wrongAmountOutcome = verifySettlementReceiptLogs(
    sampleTxHash,
    makeOrderSettledReceipt({
      ...sampleExpected,
      fillAmountRaw: ethers.parseUnits('0.05', 18),
    }),
    sampleExpected
  );
  assert(
    !wrongAmountOutcome.verified,
    'Rejects OrderSettled event when fillAmount does not match the recorded match'
  );

  const validOutcome = verifySettlementReceiptLogs(
    sampleTxHash,
    makeOrderSettledReceipt(sampleExpected, 1),
    sampleExpected
  );
  assert(
    validOutcome.verified === true && validOutcome.gasUsed === '142800',
    'Accepts receipt with status=1, matching settlement contract, and exact OrderSettled event'
  );

  // --- 2. HTTP Route Tests: Min Trade Threshold, Relayer Auto-Settle, & Forgery Protection ---
  const mockDb = createSettlementMockDb();
  const generousChecker: OnChainTokenChecker = async () => ({
    balanceRaw: ethers.parseUnits('100000', 18),
    allowanceRaw: ethers.parseUnits('100000', 18),
  });

  let relayerSubmissions = 0;
  const mockReceipts = new Map<string, OnChainVerificationOutcome>();

  const mockSettlementService: SettlementService = {
    relayerAddress: relayerWallet.address,
    getMinSponsoredQuoteHuman: () => '10',
    getMinSponsoredQuoteRaw: (quoteDecimals: number) => ethers.parseUnits('10', quoteDecimals),
    async submitSettlement(params) {
      relayerSubmissions++;
      const txHash = `0x${String(relayerSubmissions).padStart(64, 'a')}`;
      mockReceipts.set(
        txHash,
        verifySettlementReceiptLogs(txHash, makeOrderSettledReceipt(params, 1), params)
      );
      return { txHash };
    },
    async verifySettlementTx(txHash, expected) {
      const preset = mockReceipts.get(txHash.toLowerCase());
      if (preset) return preset;
      return verifySettlementReceiptLogs(txHash, null, expected);
    },
  };

  const app = createApp({
    query: mockDb.query as never,
    getClient: mockDb.getClient,
    checkConnection: async () => ({ rows: [] }),
    tokenChecker: generousChecker,
    settlementService: mockSettlementService,
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const signOrder = async (
    signer: ethers.HDNodeWallet,
    isBuy: boolean,
    humanPrice: string,
    humanAmount: string,
    nonce: string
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
      expiry: BigInt(futureExpiry),
    });
    return {
      maker: signer.address.toLowerCase(),
      baseToken: DEFAULT_CVWETH_ADDRESS.toLowerCase(),
      quoteToken: DEFAULT_CVUSDC_ADDRESS.toLowerCase(),
      isBuy,
      amount: amountRaw.toString(10),
      price: priceRaw.toString(10),
      nonce,
      expiry: futureExpiry,
      verifyingContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS.toLowerCase(),
      signature,
    };
  };

  try {
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    // A) Small trade below 10 cvUSDC minimum (0.002 cvWETH @ 2500 = 5 cvUSDC) -> NOT sponsored!
    const smallSell = await signOrder(seller, false, '2500', '0.002', '9001');
    const smallBuy = await signOrder(buyer, true, '2500', '0.002', '9002');
    await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(smallSell),
    });
    const smallMatchRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(smallBuy),
    });
    const smallMatchJson = (await smallMatchRes.json()) as {
      matches: Array<{
        id: string;
        quoteAmount: string;
        gasSponsoredEligible: boolean;
        settlementStatus: string;
      }>;
    };
    const smallMatch = smallMatchJson.matches[0];
    assert(
      smallMatchRes.status === 201 &&
        smallMatch.quoteAmount === '5' &&
        smallMatch.gasSponsoredEligible === false &&
        smallMatch.settlementStatus === 'PENDING' &&
        relayerSubmissions === 0,
      'Trade below 10 cvUSDC minimum (5 cvUSDC) is NOT sponsored by gas relayer and stays PENDING'
    );

    // Explicit POST /matches/:id/settle on the 5 cvUSDC match also rejects sponsorship with 400
    const manualSmallSettle = await fetch(
      `${baseUrl}/api/orders/matches/${smallMatch.id}/settle`,
      { method: 'POST' }
    );
    assert(
      manualSmallSettle.status === 400 && relayerSubmissions === 0,
      'POST /api/orders/matches/:id/settle rejects trade below 10 cvUSDC minimum with HTTP 400'
    );

    // B) Unsafe legacy PATCH /matches/:id/settlement is blocked with 403
    const unsafePatchRes = await fetch(
      `${baseUrl}/api/orders/matches/${smallMatch.id}/settlement`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          settlementStatus: 'SETTLED',
          settlementTxHash: `0x${'f'.repeat(64)}`,
        }),
      }
    );
    assert(
      unsafePatchRes.status === 403 &&
        mockDb.matches.find((m) => m.id === smallMatch.id)?.settlement_status === 'PENDING',
      'Blocks unverified PATCH /matches/:id/settlement forgery attempt with HTTP 403'
    );

    // C) POST /matches/:id/verify rejects fake txHash when receipt is missing on Sepolia
    const fakeVerifyRes = await fetch(
      `${baseUrl}/api/orders/matches/${smallMatch.id}/verify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash: `0x${'e'.repeat(64)}` }),
      }
    );
    assert(
      fakeVerifyRes.status === 400 &&
        mockDb.matches.find((m) => m.id === smallMatch.id)?.settlement_status === 'PENDING',
      'POST /matches/:id/verify rejects unknown transaction hash and keeps match PENDING'
    );

    // D) Eligible trade >= 10 cvUSDC (0.01 cvWETH @ 2400 = 24 cvUSDC) auto-settles via Gas Relayer!
    const eligibleSell = await signOrder(seller, false, '2400', '0.01', '9010');
    const eligibleBuy = await signOrder(buyer, true, '2500', '0.01', '9011');
    await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(eligibleSell),
    });
    const eligibleRes = await fetch(`${baseUrl}/api/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(eligibleBuy),
    });
    const eligibleJson = (await eligibleRes.json()) as {
      matches: Array<{
        id: string;
        quoteAmount: string;
        gasSponsoredEligible: boolean;
        settlementStatus: string;
        settlementTxHash: string | null;
      }>;
    };
    const settledMatch = eligibleJson.matches[0];
    assert(
      eligibleRes.status === 201 &&
        settledMatch.quoteAmount === '24' &&
        settledMatch.gasSponsoredEligible === true &&
        settledMatch.settlementStatus === 'SETTLED' &&
        settledMatch.settlementTxHash !== null &&
        relayerSubmissions === 1,
      'Trade >= 10 cvUSDC (24 cvUSDC) is sponsored by gas relayer, verified on-chain, and marked SETTLED'
    );

    // E) Replaying the settled txHash onto the still-PENDING smallMatch is blocked with 409
    const replayHashRes = await fetch(
      `${baseUrl}/api/orders/matches/${smallMatch.id}/verify`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ txHash: settledMatch.settlementTxHash }),
      }
    );
    assert(
      replayHashRes.status === 409,
      'Prevents replaying an already-recorded settlement transaction hash onto another match (HTTP 409)'
    );

    // F) Re-settling an already SETTLED match returns 409 without spending gas again
    const doubleSettleRes = await fetch(
      `${baseUrl}/api/orders/matches/${settledMatch.id}/settle`,
      { method: 'POST' }
    );
    assert(
      doubleSettleRes.status === 409 && relayerSubmissions === 1,
      'Prevents duplicate relayer submission on an already SETTLED match (HTTP 409)'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runSettlementTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
