import { ethers } from 'ethers';

export const SEPOLIA_CHAIN_ID_HEX = '0xaa36a7';

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const HEX_QUANTITY_REGEX = /^0x[0-9a-fA-F]+$/;

export interface SepoliaBalanceInfo {
  address: string;
  weiHex: string;
  formattedEth: string;
  chainIdHex: string;
}

export type SepoliaBalanceStatus = 'idle' | 'loading' | 'loaded' | 'unconfigured' | 'error';

export type NonBlockingSepoliaBalanceResult =
  | { status: 'loaded'; balance: SepoliaBalanceInfo }
  | { status: 'unconfigured'; message: string }
  | { status: 'error'; message: string };

export interface SepoliaRpcOptions {
  rpcUrl?: string;
  fetchImpl?: typeof fetch;
}

interface JsonRpcResponse {
  jsonrpc?: unknown;
  id?: unknown;
  result?: unknown;
  error?: { code?: unknown; message?: unknown };
}

/**
 * Returns the explicitly configured Sepolia RPC URL from `VITE_SEPOLIA_RPC_URL`,
 * or `null` when no RPC endpoint is configured. Never defaults to a third-party provider.
 */
export function getSepoliaRpcUrl(): string | null {
  const configured = import.meta.env?.VITE_SEPOLIA_RPC_URL;
  if (typeof configured !== 'string') {
    return null;
  }

  const trimmed = configured.trim();
  if (!trimmed) {
    return null;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

/**
 * Converts a hexadecimal wei string into a clean human-readable ETH string
 * using ethers.formatEther without floating-point precision loss.
 */
export function formatEthBalance(weiHex: string, maxDecimals = 6): string {
  if (typeof weiHex !== 'string' || !HEX_QUANTITY_REGEX.test(weiHex)) {
    throw new Error('Invalid wei hex balance returned by RPC.');
  }

  const fullEth = ethers.formatEther(BigInt(weiHex));
  const [whole, fraction = ''] = fullEth.split('.');

  if (!fraction || /^0+$/.test(fraction)) {
    return whole;
  }

  const truncated = fraction.slice(0, maxDecimals);
  const trimmedFraction = truncated.replace(/0+$/, '');

  if (!trimmedFraction) {
    return whole === '0' ? `< 0.${'0'.repeat(Math.max(0, maxDecimals - 1))}1` : whole;
  }

  return `${whole}.${trimmedFraction}`;
}

async function sendReadOnlyJsonRpc(
  method: 'eth_chainId' | 'eth_getBalance',
  params: unknown[],
  rpcUrl: string,
  fetchImpl: typeof fetch
): Promise<string> {
  const response = await fetchImpl(rpcUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params,
    }),
  });

  let parsed: JsonRpcResponse;
  try {
    parsed = (await response.json()) as JsonRpcResponse;
  } catch {
    throw new Error(`Invalid JSON-RPC response (HTTP ${response.status}).`);
  }

  if (!response.ok) {
    throw new Error(`RPC request failed (HTTP ${response.status}).`);
  }

  if (parsed && typeof parsed === 'object' && parsed.error) {
    const rpcMessage =
      typeof parsed.error.message === 'string' ? parsed.error.message : 'RPC node returned an error.';
    throw new Error(rpcMessage);
  }

  if (typeof parsed?.result !== 'string' || !HEX_QUANTITY_REGEX.test(parsed.result)) {
    throw new Error(`Malformed ${method} result from RPC.`);
  }

  return parsed.result;
}

/**
 * Performs strictly read-only JSON-RPC calls (`eth_chainId` and `eth_getBalance`)
 * for a public Ethereum address on Sepolia using an explicitly configured RPC URL.
 * Never accepts private keys, sends transactions, or uses a hardcoded third-party RPC.
 */
export async function fetchSepoliaEthBalance(
  address: string,
  options?: SepoliaRpcOptions
): Promise<SepoliaBalanceInfo> {
  if (typeof address !== 'string' || !ETHEREUM_ADDRESS_REGEX.test(address)) {
    throw new Error('Invalid Ethereum address for balance lookup.');
  }

  const rpcUrl = options?.rpcUrl?.trim() || getSepoliaRpcUrl();
  if (!rpcUrl) {
    throw new Error('Sepolia RPC URL is not configured (set VITE_SEPOLIA_RPC_URL).');
  }

  const fetchImpl = options?.fetchImpl ?? fetch;

  const chainIdHex = await sendReadOnlyJsonRpc('eth_chainId', [], rpcUrl, fetchImpl);
  if (chainIdHex.toLowerCase() !== SEPOLIA_CHAIN_ID_HEX) {
    throw new Error(`Unexpected chain ID (${chainIdHex}); expected Sepolia (${SEPOLIA_CHAIN_ID_HEX}).`);
  }

  const weiHex = await sendReadOnlyJsonRpc('eth_getBalance', [address, 'latest'], rpcUrl, fetchImpl);
  return {
    address,
    weiHex,
    formattedEth: formatEthBalance(weiHex),
    chainIdHex: SEPOLIA_CHAIN_ID_HEX,
  };
}

/**
 * Non-blocking balance query wrapper. When no `VITE_SEPOLIA_RPC_URL` is configured,
 * returns `'unconfigured'` immediately without issuing any network request.
 */
export async function fetchSepoliaEthBalanceNonBlocking(
  address: string,
  options?: SepoliaRpcOptions
): Promise<NonBlockingSepoliaBalanceResult> {
  const rpcUrl = options?.rpcUrl?.trim() || getSepoliaRpcUrl();
  if (!rpcUrl) {
    return {
      status: 'unconfigured',
      message: 'Balance unavailable — set VITE_SEPOLIA_RPC_URL to enable Sepolia RPC reads.',
    };
  }

  try {
    const balance = await fetchSepoliaEthBalance(address, { ...options, rpcUrl });
    return { status: 'loaded', balance };
  } catch {
    return {
      status: 'error',
      message: 'Sepolia RPC unavailable — balance not loaded.',
    };
  }
}
