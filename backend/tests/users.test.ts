import type { AddressInfo } from 'net';
import { createApp } from '../src/app';
import type { DbQueryResultRow } from '../src/routes/users';

interface MockUserRecord {
  id: string;
  wallet_address: string;
  created_at: string;
  updated_at: string;
}

function createMockDb(options?: { shouldThrow?: boolean }) {
  const usersByAddress = new Map<string, MockUserRecord>();
  const recordedQueries: Array<{ text: string; params: unknown[] | undefined }> = [];
  let idCounter = 1;

  const query = async (text: string, params?: unknown[]): Promise<{ rows: DbQueryResultRow[] }> => {
    recordedQueries.push({ text, params });

    if (options?.shouldThrow) {
      throw new Error('Simulated PostgreSQL failure: internal connection details');
    }

    const address = String(params?.[0] ?? '');
    const existing = usersByAddress.get(address);
    const now = new Date().toISOString();

    if (existing) {
      existing.updated_at = now;
      return {
        rows: [
          {
            id: existing.id,
            wallet_address: existing.wallet_address,
            created_at: existing.created_at,
          },
        ],
      };
    }

    const created: MockUserRecord = {
      id: `00000000-0000-4000-8000-00000000000${idCounter++}`,
      wallet_address: address,
      created_at: now,
      updated_at: now,
    };
    usersByAddress.set(address, created);

    return {
      rows: [
        {
          id: created.id,
          wallet_address: created.wallet_address,
          created_at: created.created_at,
        },
      ],
    };
  };

  return { query, usersByAddress, recordedQueries };
}

async function runRouteTests() {
  console.log('=== USER REGISTRATION ROUTE TESTS ===');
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

  // Capture console logs/errors to verify secrets are never logged
  const loggedMessages: string[] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => {
    loggedMessages.push(args.map((a) => String(a)).join(' '));
  };

  const mockDb = createMockDb();
  const app = createApp({
    query: mockDb.query,
    checkConnection: async () => ({ rows: [{ now: new Date().toISOString() }] }),
  });

  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;
    const mixedCaseAddress = '0xAbCdEf0123456789aBcDeF0123456789AbCdEf01';
    const expectedLower = mixedCaseAddress.toLowerCase();

    // 1. Valid address + lowercase normalization + strict response shape
    const validRes = await fetch(`${baseUrl}/api/users/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ walletAddress: mixedCaseAddress }),
    });
    const validJson = (await validRes.json()) as Record<string, unknown>;
    const validKeys = Object.keys(validJson).sort();

    assert(validRes.status === 200, 'Valid Ethereum address returns HTTP 200');
    assert(
      validKeys.join(',') === 'createdAt,id,walletAddress' &&
        validJson.walletAddress === expectedLower &&
        typeof validJson.id === 'string' &&
        typeof validJson.createdAt === 'string',
      'Normalizes address to lowercase and returns strictly { id, walletAddress, createdAt }'
    );
    assert(
      mockDb.recordedQueries.length === 1 &&
        mockDb.recordedQueries[0].text.includes('$1') &&
        mockDb.recordedQueries[0].params?.[0] === expectedLower,
      'Executes parameterized query with lowercase wallet_address'
    );

    // 2. Idempotent repeat registration (same address in lowercase returns same user id & createdAt)
    const repeatRes = await fetch(`${baseUrl}/api/users/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ walletAddress: expectedLower }),
    });
    const repeatJson = (await repeatRes.json()) as Record<string, unknown>;

    assert(
      repeatRes.status === 200 &&
        repeatJson.id === validJson.id &&
        repeatJson.walletAddress === validJson.walletAddress &&
        repeatJson.createdAt === validJson.createdAt &&
        mockDb.usersByAddress.size === 1,
      'Repeat registration is idempotent and keeps a single user record'
    );

    // 3. Malformed inputs (never reach DB)
    const queryCountBeforeInvalid = mockDb.recordedQueries.length;
    const malformedCases: Array<{ label: string; rawBody: string }> = [
      { label: 'malformed JSON', rawBody: '{ invalid json' },
      { label: 'empty object', rawBody: JSON.stringify({}) },
      { label: 'array payload', rawBody: JSON.stringify([expectedLower]) },
      { label: 'non-string walletAddress', rawBody: JSON.stringify({ walletAddress: 12345 }) },
      { label: 'missing 0x prefix', rawBody: JSON.stringify({ walletAddress: expectedLower.slice(2) }) },
      { label: 'wrong hex length', rawBody: JSON.stringify({ walletAddress: '0x1234' }) },
      { label: 'non-hex characters', rawBody: JSON.stringify({ walletAddress: `0x${'g'.repeat(40)}` }) },
      { label: 'whitespace around address', rawBody: JSON.stringify({ walletAddress: ` ${expectedLower} ` }) },
    ];

    for (const testCase of malformedCases) {
      const res = await fetch(`${baseUrl}/api/users/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: testCase.rawBody,
      });
      assert(res.status === 400, `Rejects ${testCase.label} with HTTP 400`);
    }

    // 4. Unexpected secret/extra fields rejected with 400 and never logged or echoed
    const secretKeySentinel = '0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
    const mnemonicSentinel = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
    const passwordSentinel = 'SuperSecretPassword!999';

    const secretPayloads = [
      { walletAddress: expectedLower, privateKey: secretKeySentinel },
      { walletAddress: expectedLower, mnemonic: mnemonicSentinel },
      { walletAddress: expectedLower, password: passwordSentinel },
      { walletAddress: expectedLower, extraField: 'unexpected' },
    ];

    let anySecretEchoed = false;
    for (const payload of secretPayloads) {
      const res = await fetch(`${baseUrl}/api/users/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const text = await res.text();
      if (
        text.includes(secretKeySentinel) ||
        text.includes(mnemonicSentinel) ||
        text.includes(passwordSentinel)
      ) {
        anySecretEchoed = true;
      }
      assert(
        res.status === 400,
        `Rejects unexpected field (${Object.keys(payload).join(', ')}) with HTTP 400`
      );
    }

    assert(!anySecretEchoed, 'Response bodies never echo rejected secret fields');
    assert(
      mockDb.recordedQueries.length === queryCountBeforeInvalid,
      'Malformed and unexpected-field requests never invoke database queries'
    );
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // 5. Database failure handling without leaking internal DB errors
  const failingDb = createMockDb({ shouldThrow: true });
  const failingApp = createApp({
    query: failingDb.query,
    checkConnection: async () => ({ rows: [] }),
  });

  const failingServer = await new Promise<ReturnType<typeof failingApp.listen>>((resolve) => {
    const s = failingApp.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const { port } = failingServer.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}/api/users/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ walletAddress: '0x1111111111111111111111111111111111111111' }),
    });
    const text = await res.text();

    assert(
      res.status === 500 && !text.includes('internal connection details'),
      'Database failure returns HTTP 500 with safe generic error message'
    );
  } finally {
    await new Promise<void>((resolve) => failingServer.close(() => resolve()));
    console.error = origError;
  }

  const combinedLogs = loggedMessages.join('\n');
  assert(
    !combinedLogs.includes('aaaaaaaaaaaaaaaa') &&
      !combinedLogs.includes('SuperSecretPassword') &&
      !combinedLogs.includes('abandon abandon') &&
      !combinedLogs.includes('internal connection details'),
    'Server logs never expose secret fields or raw DB failure details'
  );

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runRouteTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
