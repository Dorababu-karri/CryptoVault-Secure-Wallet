import { cancelLimitOrder, fetchOrderBook, placeLimitOrder } from './orders';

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
    pair: 'ETH/USDC',
    side: 'BUY',
    price: '2500',
    amount: '0.5',
    remainingAmount: '0.5',
    status: 'OPEN',
    signed: true,
    createdAt: '2026-12-21T12:00:00.000Z',
  };

  // 1. fetchOrderBook parses valid response
  const okBookFetch = (async () =>
    new Response(
      JSON.stringify({
        pair: 'ETH/USDC',
        bids: [sampleOrder],
        asks: [],
        recentMatches: [],
      }),
      { status: 200 }
    )) as typeof fetch;

  const snapshot = await fetchOrderBook('ETH/USDC', okBookFetch);
  assert(
    snapshot.pair === 'ETH/USDC' && snapshot.bids.length === 1 && snapshot.bids[0].signed === true,
    'fetchOrderBook parses valid order book snapshot'
  );

  // 2. fetchOrderBook rejects malformed payload
  const badBookFetch = (async () =>
    new Response(JSON.stringify({ pair: 'ETH/USDC' }), { status: 200 })) as typeof fetch;
  let badBookRejected = false;
  try {
    await fetchOrderBook('ETH/USDC', badBookFetch);
  } catch {
    badBookRejected = true;
  }
  assert(badBookRejected, 'fetchOrderBook rejects malformed response payload');

  // 3. placeLimitOrder sends strictly the 8 signed order fields
  let sentBody = '';
  const okPlaceFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    sentBody = String(init?.body ?? '');
    return new Response(JSON.stringify({ order: sampleOrder, matches: [] }), { status: 201 });
  }) as typeof fetch;

  const placed = await placeLimitOrder(
    {
      walletAddress: sampleAddress,
      pair: 'ETH/USDC',
      side: 'BUY',
      price: '2500',
      amount: '0.5',
      nonce: '0x1234',
      expiry: 9999999999,
      signature: sampleSig,
    },
    okPlaceFetch
  );
  const parsedSent = JSON.parse(sentBody) as Record<string, unknown>;
  assert(
    Object.keys(parsedSent).sort().join(',') ===
      'amount,expiry,nonce,pair,price,side,signature,walletAddress' &&
      placed.order.id === sampleOrder.id,
    'placeLimitOrder sends strictly the 8 EIP-712 fields and parses response'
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
        walletAddress: sampleAddress,
        pair: 'ETH/USDC',
        side: 'BUY',
        price: '-10',
        amount: '1',
        nonce: '0x1234',
        expiry: 9999999999,
        signature: 'bad',
      },
      spyFetch
    );
  } catch {
    badInputRejected = true;
  }
  assert(badInputRejected && !spyCalled, 'Rejects invalid price/signature locally before fetch');

  // 5. cancelLimitOrder sends DELETE with strictly { walletAddress, nonce, signature }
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
    { walletAddress: sampleAddress, nonce: '0xabcd', signature: sampleSig },
    okCancelFetch
  );
  assert(
    cancelMethod === 'DELETE' &&
      Object.keys(JSON.parse(cancelBody)).sort().join(',') === 'nonce,signature,walletAddress' &&
      cancelled.status === 'CANCELLED',
    'cancelLimitOrder sends signed DELETE payload and parses cancelled order'
  );

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runOrdersApiTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
