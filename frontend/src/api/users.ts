export interface RegisteredUserRecord {
  id: string;
  walletAddress: string;
  createdAt: string;
}

export type WalletRegistrationStatus = 'idle' | 'syncing' | 'registered' | 'error';

export type NonBlockingRegistrationResult =
  | { status: 'registered'; record: RegisteredUserRecord }
  | { status: 'error'; message: string };

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const REGISTER_USER_ENDPOINT = '/api/users/register';

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validates that the backend response matches `{ id, walletAddress, createdAt }`.
 */
export function parseRegisteredUserResponse(data: unknown): RegisteredUserRecord {
  if (!isPlainObject(data)) {
    throw new Error('Invalid registration response format.');
  }

  const { id, walletAddress, createdAt } = data;
  if (
    typeof id !== 'string' ||
    id.length === 0 ||
    typeof walletAddress !== 'string' ||
    !ETHEREUM_ADDRESS_REGEX.test(walletAddress) ||
    typeof createdAt !== 'string' ||
    createdAt.length === 0
  ) {
    throw new Error('Registration response missing required fields.');
  }

  return { id, walletAddress, createdAt };
}

/**
 * Sends strictly `{ walletAddress }` to same-origin `/api/users/register`.
 * Note: This records an unverified public Ethereum address only—never pass
 * private keys, mnemonics, passwords, or encrypted wallet payloads.
 */
export async function registerPublicWalletAddress(
  walletAddress: string,
  fetchImpl: typeof fetch = fetch
): Promise<RegisteredUserRecord> {
  if (typeof walletAddress !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(walletAddress)) {
    throw new Error('Invalid Ethereum address.');
  }

  const payload = { walletAddress };

  const response = await fetchImpl(REGISTER_USER_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  let parsedBody: unknown;
  try {
    parsedBody = await response.json();
  } catch {
    throw new Error(`Invalid registration response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    const serverMessage =
      isPlainObject(parsedBody) && typeof parsedBody.error === 'string'
        ? parsedBody.error
        : `Public address sync failed (HTTP ${response.status}).`;
    throw new Error(serverMessage);
  }

  return parseRegisteredUserResponse(parsedBody);
}

/**
 * Non-blocking wrapper around public address registration so network or server
 * failures never prevent local wallet creation, import, or unlocking.
 */
export async function registerWalletNonBlocking(
  walletAddress: string,
  fetchImpl: typeof fetch = fetch
): Promise<NonBlockingRegistrationResult> {
  try {
    const record = await registerPublicWalletAddress(walletAddress, fetchImpl);
    return { status: 'registered', record };
  } catch {
    return {
      status: 'error',
      message: 'Backend unavailable — wallet remains active locally.',
    };
  }
}
