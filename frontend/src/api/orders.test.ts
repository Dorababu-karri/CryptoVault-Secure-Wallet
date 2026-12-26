import {
  cancelLimitOrder,
  fetchOrderBook,
  fetchWalletReservations,
  placeLimitOrder,
  settleOrderMatchViaRelayer,
  verifyOrderMatchTx,
} from './orders';
import { DEFAULT_SETTLEMENT_CONTRACT_ADDRESS } from '../contracts/settlement';
import { DEFAULT_CVUSDC_ADDRESS, DEFAULT_CVWETH_ADDRESS } from '../contracts/tokens';

async function runOrdersApiTests() {
  console.log('=== FRONTEND ORDERS API TESTS ===');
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

  const sampleAddress = '0x1111111111111111111111111111111111111111';
  const sampleSig = `0x${'a'.repeat(130)}`;
  const sampleOrder = {
    id: '00000000-0000-4000-8000-000000000001',
    walletAddress: sampleAddress,
    maker: sampleAddress,
    pair: 'cvWETH/cvUSDC',
    side: 'BUY',
    isBuy: true,
    baseToken: DEFAULT_CVWETH_ADDRESS.toLowerCase(),
    quoteToken: DEFAULT_CVUSDC_ADDRESS.toLowerCase(),
    verifyingContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS.toLowerCase(),
    price: '2500',
    amount: '0.5',
    remainingAmount: '0.5',
    priceRaw: '2500000000',
    amountRaw: '500000000000000000',
    remainingAmountRaw: '500000000000000000',
    nonce: '12345',
    expiry: 9999999999,
    status: 'OPEN',
    signed: true,
    createdAt: '2026-12-21T12:00:00.000Z',
  };

  // 1. fetchOrderBook parses valid response
  const okBookFetch = (async () =>
    new Response(
      JSON.stringify({
        pair: 'cvWETH/cvUSDC',
        verifyingContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS,
        bids: [sampleOrder],
        asks: [],
        recentMatches: [],
      }),
      { status: 200 }
    )) as typeof fetch;

  const snapshot = await fetchOrderBook('cvWETH/cvUSDC', okBookFetch);
  assert(
    snapshot.pair === 'cvWETH/cvUSDC' &&
      snapshot.bids.length === 1 &&
      snapshot.bids[0].signed === true &&
      snapshot.bids[0].amountRaw === '500000000000000000',
    'fetchOrderBook parses valid cvWETH/cvUSDC order book snapshot'
  );

  // 2. fetchOrderBook rejects malformed payload
  const badBookFetch = (async () =>
    new Response(JSON.stringify({ pair: 'cvWETH/cvUSDC' }), { status: 200 })) as typeof fetch;
  let badBookRejected = false;
  try {
    await fetchOrderBook('cvWETH/cvUSDC', badBookFetch);
  } catch {
    badBookRejected = true;
  }
  assert(badBookRejected, 'fetchOrderBook rejects malformed response payload');

  // 3. placeLimitOrder sends strictly the 10 contract Order fields
  let sentBody = '';
  const okPlaceFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    sentBody = String(init?.body ?? '');
    return new Response(JSON.stringify({ order: sampleOrder, matches: [] }), { status: 201 });
  }) as typeof fetch;

  const placed = await placeLimitOrder(
    {
      maker: sampleAddress,
      baseToken: DEFAULT_CVWETH_ADDRESS.toLowerCase(),
      quoteToken: DEFAULT_CVUSDC_ADDRESS.toLowerCase(),
      isBuy: true,
      price: '2500000000',
      amount: '500000000000000000',
      nonce: '12345',
      expiry: 9999999999,
      verifyingContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS.toLowerCase(),
      signature: sampleSig,
    },
    okPlaceFetch
  );
  const parsedSent = JSON.parse(sentBody) as Record<string, unknown>;
  assert(
    Object.keys(parsedSent).sort().join(',') ===
      'amount,baseToken,expiry,isBuy,maker,nonce,price,quoteToken,signature,verifyingContract' &&
      placed.order.id === sampleOrder.id,
    'placeLimitOrder sends strictly the 10 EIP-712 contract Order fields and parses response'
  );

  // 4. placeLimitOrder rejects bad price/signature locally without calling fetch
  let spyCalled = false;
  const spyFetch = (async () => {
    spyCalled = true;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  let badInputRejected = false;
  try {
    await placeLimitOrder(
      {
        maker: sampleAddress,
        baseToken: DEFAULT_CVWETH_ADDRESS.toLowerCase(),
        quoteToken: DEFAULT_CVUSDC_ADDRESS.toLowerCase(),
        isBuy: true,
        price: '-10',
        amount: '1',
        nonce: '12345',
        expiry: 9999999999,
        verifyingContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS.toLowerCase(),
        signature: 'bad',
      },
      spyFetch
    );
  } catch {
    badInputRejected = true;
  }
  assert(badInputRejected && !spyCalled, 'Rejects invalid price/signature locally before fetch');

  // 5. cancelLimitOrder sends DELETE with strictly { maker, nonce, verifyingContract, signature }
  let cancelMethod = '';
  let cancelBody = '';
  const okCancelFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    cancelMethod = String(init?.method ?? '');
    cancelBody = String(init?.body ?? '');
    return new Response(
      JSON.stringify({ order: { ...sampleOrder, status: 'CANCELLED' } }),
      { status: 200 }
    );
  }) as typeof fetch;

  const cancelled = await cancelLimitOrder(
    sampleOrder.id,
    {
      maker: sampleAddress,
      nonce: '98765',
      verifyingContract: DEFAULT_SETTLEMENT_CONTRACT_ADDRESS.toLowerCase(),
      signature: sampleSig,
    },
    okCancelFetch
  );
  assert(
    cancelMethod === 'DELETE' &&
      Object.keys(JSON.parse(cancelBody)).sort().join(',') ===
        'maker,nonce,signature,verifyingContract' &&
      cancelled.status === 'CANCELLED',
    'cancelLimitOrder sends signed DELETE payload and parses cancelled order'
  );

  // 6. fetchWalletReservations parses per-token reserved amounts
  const okResFetch = (async () =>
    new Response(
      JSON.stringify({
        walletAddress: sampleAddress,
        reservations: {
          cvWETH: {
            symbol: 'cvWETH',
            tokenAddress: DEFAULT_CVWETH_ADDRESS,
            decimals: 18,
            reservedRaw: '500000000000000000',
            formattedReserved: '0.5',
          },
          cvUSDC: {
            symbol: 'cvUSDC',
            tokenAddress: DEFAULT_CVUSDC_ADDRESS,
            decimals: 6,
            reservedRaw: '1250000000',
            formattedReserved: '1250',
          },
        },
      }),
      { status: 200 }
    )) as typeof fetch;

  const reservations = await fetchWalletReservations(sampleAddress, okResFetch);
  assert(
    reservations.cvWETH.formattedReserved === '0.5' &&
      reservations.cvUSDC.formattedReserved === '1250',
    'fetchWalletReservations parses reserved cvWETH and cvUSDC totals'
  );

  // 7. settleOrderMatchViaRelayer & verifyOrderMatchTx
  const sampleMatch = {
    id: '00000000-0000-4000-8000-000000000099',
    buyOrderId: sampleOrder.id,
    sellOrderId: '00000000-0000-4000-8000-000000000002',
    pair: 'cvWETH/cvUSDC',
    price: '2400',
    amount: '0.5',
    quoteAmount: '1200',
    priceRaw: '2400000000',
    amountRaw: '500000000000000000',
    quoteAmountRaw: '1200000000',
    buyerAddress: sampleAddress,
    sellerAddress: '0x2222222222222222222222222222222222222222',
    gasSponsoredEligible: true,
    minSponsoredQuote: '10',
    settlementStatus: 'SETTLED',
    settlementTxHash: `0x${'b'.repeat(64)}`,
    settledAt: '2026-12-26T10:00:00.000Z',
    createdAt: '2026-12-26T09:59:00.000Z',
  };

  const settledResp = await settleOrderMatchViaRelayer(sampleMatch.id, (async () =>
    new Response(
      JSON.stringify({ match: sampleMatch, gasSponsored: true, gasUsed: '145000' }),
      { status: 200 }
    )) as typeof fetch);
  assert(
    settledResp.gasSponsored === true && settledResp.match.settlementStatus === 'SETTLED',
    'settleOrderMatchViaRelayer parses gas-sponsored settled match'
  );

  let badHashRejected = false;
  try {
    await verifyOrderMatchTx(sampleMatch.id, 'not-a-tx-hash');
  } catch {
    badHashRejected = true;
  }
  assert(badHashRejected, 'verifyOrderMatchTx rejects malformed transaction hash locally before fetch');

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runOrdersApiTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
