import {
  formatEthBalance,
  fetchSepoliaEthBalance,
  fetchSepoliaEthBalanceNonBlocking,
  getSepoliaRpcUrl,
  SEPOLIA_CHAIN_ID_HEX,
} from './sepoliaRpc';

async function runSepoliaRpcTests() {
  console.log('=== SEPOLIA RPC TESTS ===');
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

  const testAddress = '0x1111111111111111111111111111111111111111';
  const mockRpcUrl = 'https://mock-sepolia.example.test';

  // 1. Decimal formatting
  assert(formatEthBalance('0x0') === '0', 'Formats 0 wei as "0"');
  assert(formatEthBalance('0xde0b6b3a7640000') === '1', 'Formats 1 ETH cleanly without trailing zeros');
  assert(formatEthBalance('0x1158e460913d00000') === '20', 'Formats whole multi-ETH value cleanly');
  assert(formatEthBalance('0x15af1d78b58c4000') === '1.5625', 'Formats fractional ETH cleanly');
  assert(formatEthBalance('0x1') === '< 0.000001', 'Formats dust below 6 decimals as "< 0.000001"');

  let invalidWeiRejected = false;
  try {
    formatEthBalance('12345');
  } catch {
    invalidWeiRejected = true;
  }
  assert(invalidWeiRejected, 'Rejects non-hex wei input');

  // 2. Unconfigured env makes ZERO network calls
  assert(getSepoliaRpcUrl() === null, 'getSepoliaRpcUrl returns null when VITE_SEPOLIA_RPC_URL is unset');

  let fetchCalledWhenUnconfigured = false;
  const spyFetch = (async () => {
    fetchCalledWhenUnconfigured = true;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  const unconfiguredResult = await fetchSepoliaEthBalanceNonBlocking(testAddress, {
    fetchImpl: spyFetch,
  });
  assert(
    unconfiguredResult.status === 'unconfigured' && !fetchCalledWhenUnconfigured,
    'Returns unconfigured without making any network request when RPC URL is unset'
  );

  // 3. Valid Sepolia chain + balance query
  const okFetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { method?: string };
    if (body.method === 'eth_chainId') {
      return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: SEPOLIA_CHAIN_ID_HEX }), {
        status: 200,
      });
    }
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x1bc16d674ec80000' }), {
      status: 200,
    });
  }) as typeof fetch;

  const balance = await fetchSepoliaEthBalance(testAddress, {
    rpcUrl: mockRpcUrl,
    fetchImpl: okFetch,
  });
  assert(
    balance.formattedEth === '2' && balance.chainIdHex === SEPOLIA_CHAIN_ID_HEX,
    'Queries eth_chainId and eth_getBalance and returns formatted Sepolia ETH balance'
  );

  // 4. Rejects wrong chain ID (e.g. Ethereum mainnet 0x1)
  const wrongChainFetch = (async () =>
    new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x1' }), {
      status: 200,
    })) as typeof fetch;

  const wrongChainResult = await fetchSepoliaEthBalanceNonBlocking(testAddress, {
    rpcUrl: mockRpcUrl,
    fetchImpl: wrongChainFetch,
  });
  assert(
    wrongChainResult.status === 'error' && !wrongChainResult.message.includes(mockRpcUrl),
    'Rejects wrong chain ID and does not disclose RPC URL in error message'
  );

  // 5. Handles RPC error object and network failure cleanly
  const rpcErrorFetch = (async () =>
    new Response(
      JSON.stringify({ jsonrpc: '2.0', id: 1, error: { code: -32000, message: 'rate limit' } }),
      { status: 200 }
    )) as typeof fetch;

  const rpcErrResult = await fetchSepoliaEthBalanceNonBlocking(testAddress, {
    rpcUrl: mockRpcUrl,
    fetchImpl: rpcErrorFetch,
  });
  assert(rpcErrResult.status === 'error', 'Handles JSON-RPC error payloads non-blockingly');

  const offlineFetch = (async () => {
    throw new TypeError(`Network error contacting ${mockRpcUrl}?apiKey=SECRET`);
  }) as typeof fetch;

  const offlineResult = await fetchSepoliaEthBalanceNonBlocking(testAddress, {
    rpcUrl: mockRpcUrl,
    fetchImpl: offlineFetch,
  });
  assert(
    offlineResult.status === 'error' &&
      !offlineResult.message.includes('SECRET') &&
      !offlineResult.message.includes(mockRpcUrl),
    'Handles network failures without throwing or leaking RPC URL/API key'
  );

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runSepoliaRpcTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
