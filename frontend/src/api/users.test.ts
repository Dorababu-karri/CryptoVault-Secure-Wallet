import {
  parseRegisteredUserResponse,
  registerPublicWalletAddress,
  registerWalletNonBlocking,
} from './users';

async function runFrontendApiTests() {
  console.log('=== FRONTEND USER API TESTS ===');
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

  const sampleWallet = {
    address: '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01',
    privateKey: '0xbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
    mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    password: 'SecretTestPassword!2026',
    ciphertext: 'dummy_ciphertext_payload',
  };

  // 1. Valid payload shape, endpoint, headers, secret exclusion, and response parsing
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;

  const okFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return new Response(
      JSON.stringify({
        id: '00000000-0000-4000-8000-000000000001',
        walletAddress: sampleWallet.address.toLowerCase(),
        createdAt: '2026-12-16T12:00:00.000Z',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const registered = await registerPublicWalletAddress(sampleWallet.address, okFetch);
  const rawBody = String(capturedInit?.body ?? '');
  const parsedSentBody = JSON.parse(rawBody) as Record<string, unknown>;

  assert(
    capturedUrl === '/api/users/register' && capturedInit?.method === 'POST',
    'Sends POST request to same-origin /api/users/register'
  );
  assert(
    Object.keys(parsedSentBody).length === 1 &&
      parsedSentBody.walletAddress === sampleWallet.address,
    'Request payload contains strictly { walletAddress }'
  );
  assert(
    !rawBody.includes(sampleWallet.privateKey) &&
      !rawBody.includes(sampleWallet.mnemonic) &&
      !rawBody.includes(sampleWallet.password) &&
      !rawBody.includes(sampleWallet.ciphertext),
    'Request body never includes privateKey, mnemonic, password, or ciphertext'
  );
  assert(
    registered.id === '00000000-0000-4000-8000-000000000001' &&
      registered.walletAddress === sampleWallet.address.toLowerCase() &&
      registered.createdAt === '2026-12-16T12:00:00.000Z',
    'Parses valid { id, walletAddress, createdAt } response cleanly'
  );

  // 2. Rejects invalid local address without calling fetch
  let fetchCalledForInvalid = false;
  const spyFetch = (async () => {
    fetchCalledForInvalid = true;
    return new Response('{}', { status: 200 });
  }) as typeof fetch;

  let invalidAddrRejected = false;
  try {
    await registerPublicWalletAddress('not-an-address', spyFetch);
  } catch {
    invalidAddrRejected = true;
  }
  assert(
    invalidAddrRejected && !fetchCalledForInvalid,
    'Rejects invalid Ethereum address locally without invoking fetch'
  );

  // 3. Response parsing error cases
  const invalidResponses: unknown[] = [
    null,
    [],
    {},
    { id: '', walletAddress: sampleWallet.address, createdAt: '2026-12-16T00:00:00Z' },
    { id: '123', walletAddress: 'invalid', createdAt: '2026-12-16T00:00:00Z' },
    { id: '123', walletAddress: sampleWallet.address },
  ];

  let allInvalidResponsesRejected = true;
  for (const candidate of invalidResponses) {
    try {
      parseRegisteredUserResponse(candidate);
      allInvalidResponsesRejected = false;
    } catch {
      // Expected rejection
    }
  }
  assert(
    allInvalidResponsesRejected,
    'parseRegisteredUserResponse rejects malformed or incomplete response objects'
  );

  // 4. Rejects non-JSON or HTTP error responses in strict registerPublicWalletAddress
  const httpErrorFetch = (async () =>
    new Response(JSON.stringify({ error: 'Invalid request' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  let httpErrorCaught = false;
  try {
    await registerPublicWalletAddress(sampleWallet.address, httpErrorFetch);
  } catch (err) {
    httpErrorCaught = err instanceof Error && err.message === 'Invalid request';
  }
  assert(httpErrorCaught, 'Propagates backend error message when HTTP response is not OK');

  const malformedJsonFetch = (async () =>
    new Response('not-json', { status: 502 })) as typeof fetch;

  let malformedJsonCaught = false;
  try {
    await registerPublicWalletAddress(sampleWallet.address, malformedJsonFetch);
  } catch {
    malformedJsonCaught = true;
  }
  assert(malformedJsonCaught, 'Rejects non-JSON response body cleanly');

  // 5. Non-blocking failure behavior on network outage or server error
  const offlineFetch = (async () => {
    throw new TypeError('Failed to fetch');
  }) as typeof fetch;

  const offlineResult = await registerWalletNonBlocking(sampleWallet.address, offlineFetch);
  assert(
    offlineResult.status === 'error' && offlineResult.message.includes('remains active locally'),
    'registerWalletNonBlocking handles network failure without throwing'
  );

  const server500Fetch = (async () =>
    new Response(JSON.stringify({ error: 'DB unavailable' }), { status: 500 })) as typeof fetch;

  const serverErrorResult = await registerWalletNonBlocking(sampleWallet.address, server500Fetch);
  assert(
    serverErrorResult.status === 'error',
    'registerWalletNonBlocking handles HTTP 500 failure without throwing'
  );

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runFrontendApiTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
