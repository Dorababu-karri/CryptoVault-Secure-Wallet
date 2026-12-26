import { ethers } from 'ethers';
import { getSepoliaRpcUrl, SEPOLIA_CHAIN_ID_HEX } from './sepoliaRpc';
import { getSettlementContractAddress, SEPOLIA_CHAIN_ID } from '../contracts/settlement';
import {
  ERC20_MINIMAL_ABI,
  getConfiguredTestTokens,
  stripTrailingZeros,
} from '../contracts/tokens';
import type { ConfiguredTestToken } from '../contracts/tokens';

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;
const MAX_FAUCET_TOKENS = 10_000n;

export interface WalletTokenPosition {
  symbol: ConfiguredTestToken['symbol'];
  name: string;
  tokenAddress: string;
  decimals: number;
  balanceRaw: string;
  formattedBalance: string;
  allowanceRaw: string;
  formattedAllowance: string;
}

export type TokenPositionsStatus = 'idle' | 'loading' | 'loaded' | 'unconfigured' | 'error';

export type NonBlockingTokenPositionsResult =
  | { status: 'loaded'; positions: Record<ConfiguredTestToken['symbol'], WalletTokenPosition> }
  | { status: 'unconfigured'; message: string }
  | { status: 'error'; message: string };

export interface Erc20RpcOptions {
  rpcUrl?: string;
  spenderAddress?: string;
  tokens?: ConfiguredTestToken[];
  provider?: ethers.Provider;
}

export interface TokenTxResult {
  txHash: string;
  explorerUrl: string;
  symbol: ConfiguredTestToken['symbol'];
  amountRaw: string;
  formattedAmount: string;
}

function buildSepoliaTxExplorerUrl(txHash: string): string {
  return `https://sepolia.etherscan.io/tx/${txHash}`;
}

async function resolveVerifiedSepoliaProvider(
  options?: Erc20RpcOptions
): Promise<ethers.Provider> {
  if (options?.provider) {
    const net = await options.provider.getNetwork();
    if (Number(net.chainId) !== SEPOLIA_CHAIN_ID) {
      throw new Error(
        `Unexpected chain ID (0x${net.chainId.toString(16)}); expected Sepolia (${SEPOLIA_CHAIN_ID_HEX}).`
      );
    }
    return options.provider;
  }

  const rpcUrl = options?.rpcUrl?.trim() || getSepoliaRpcUrl();
  if (!rpcUrl) {
    throw new Error('Sepolia RPC URL is not configured (set VITE_SEPOLIA_RPC_URL).');
  }

  const provider = new ethers.JsonRpcProvider(rpcUrl);
  const net = await provider.getNetwork();
  if (Number(net.chainId) !== SEPOLIA_CHAIN_ID) {
    throw new Error(
      `Unexpected chain ID (0x${net.chainId.toString(16)}); expected Sepolia (${SEPOLIA_CHAIN_ID_HEX}).`
    );
  }

  return provider;
}

/**
 * Reads live Sepolia ERC-20 `balanceOf` and `allowance(..., settlementContract)`
 * for all configured tokens without touching private keys or `window.ethereum`.
 */
export async function fetchWalletTokenPositions(
  walletAddress: string,
  options?: Erc20RpcOptions
): Promise<Record<ConfiguredTestToken['symbol'], WalletTokenPosition>> {
  if (!ETHEREUM_ADDRESS_REGEX.test(walletAddress)) {
    throw new Error('Invalid Ethereum address for ERC-20 lookup.');
  }

  const provider = await resolveVerifiedSepoliaProvider(options);
  const owner = ethers.getAddress(walletAddress);
  const spender = ethers.getAddress(options?.spenderAddress ?? getSettlementContractAddress());
  const tokens = options?.tokens ?? getConfiguredTestTokens();

  const entries = await Promise.all(
    tokens.map(async (token) => {
      const contract = new ethers.Contract(
        ethers.getAddress(token.address),
        ERC20_MINIMAL_ABI,
        provider
      );
      const [balanceRaw, allowanceRaw] = await Promise.all([
        contract.balanceOf(owner) as Promise<bigint>,
        contract.allowance(owner, spender) as Promise<bigint>,
      ]);

      const balBig = BigInt(balanceRaw);
      const allowBig = BigInt(allowanceRaw);

      const pos: WalletTokenPosition = {
        symbol: token.symbol,
        name: token.name,
        tokenAddress: ethers.getAddress(token.address),
        decimals: token.decimals,
        balanceRaw: balBig.toString(10),
        formattedBalance: stripTrailingZeros(ethers.formatUnits(balBig, token.decimals)),
        allowanceRaw: allowBig.toString(10),
        formattedAllowance: stripTrailingZeros(ethers.formatUnits(allowBig, token.decimals)),
      };
      return [token.symbol, pos] as const;
    })
  );

  return Object.fromEntries(entries) as Record<ConfiguredTestToken['symbol'], WalletTokenPosition>;
}

/**
 * Non-blocking wrapper for UI balance/allowance refreshes. Makes zero network
 * requests when `VITE_SEPOLIA_RPC_URL` is unconfigured.
 */
export async function fetchWalletTokenPositionsNonBlocking(
  walletAddress: string,
  options?: Erc20RpcOptions
): Promise<NonBlockingTokenPositionsResult> {
  const rpcUrl = options?.rpcUrl?.trim() || getSepoliaRpcUrl();
  if (!options?.provider && !rpcUrl) {
    return {
      status: 'unconfigured',
      message: 'Token balances unavailable — set VITE_SEPOLIA_RPC_URL to enable Sepolia reads.',
    };
  }

  try {
    const positions = await fetchWalletTokenPositions(walletAddress, { ...options, rpcUrl: rpcUrl ?? undefined });
    return { status: 'loaded', positions };
  } catch {
    return {
      status: 'error',
      message: 'Sepolia RPC unavailable — ERC-20 balances and allowances not loaded.',
    };
  }
}

export function parsePositiveTokenUnits(humanAmount: string, token: ConfiguredTestToken): bigint {
  const trimmed = humanAmount.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(`Enter a valid positive ${token.symbol} amount.`);
  }

  let parsed: bigint;
  try {
    parsed = ethers.parseUnits(trimmed, token.decimals);
  } catch {
    throw new Error(`${token.symbol} supports at most ${token.decimals} decimal places.`);
  }

  if (parsed <= 0n) {
    throw new Error(`Enter a ${token.symbol} amount greater than zero.`);
  }

  return parsed;
}

/**
 * Signs and broadcasts a LIMITED ERC-20 `approve(settlementContract, exactAmount)`
 * transaction on Ethereum Sepolia using CryptoVault's built-in non-custodial wallet.
 * Never approves MaxUint256 and never uses `window.ethereum`.
 */
export async function approveTokenAllowance(
  privateKey: string,
  params: {
    walletAddress: string;
    token: ConfiguredTestToken;
    humanAmount: string;
    spenderAddress?: string;
    options?: Erc20RpcOptions;
  }
): Promise<TokenTxResult> {
  const rawWallet = new ethers.Wallet(privateKey);
  if (rawWallet.address.toLowerCase() !== params.walletAddress.toLowerCase()) {
    throw new Error('Active signing key does not match the unlocked wallet address.');
  }

  const amountRaw = parsePositiveTokenUnits(params.humanAmount, params.token);
  const provider = await resolveVerifiedSepoliaProvider(params.options);
  const ethBalance = await provider.getBalance(rawWallet.address);
  if (ethBalance === 0n) {
    throw new Error('Wallet needs Sepolia test ETH to pay gas for on-chain token approval.');
  }

  const signer = rawWallet.connect(provider);
  const spender = ethers.getAddress(params.spenderAddress ?? getSettlementContractAddress());
  const contract = new ethers.Contract(
    ethers.getAddress(params.token.address),
    ERC20_MINIMAL_ABI,
    signer
  );

  const tx = await contract.approve(spender, amountRaw);
  const receipt = await tx.wait(1);
  if (!receipt || receipt.status !== 1) {
    throw new Error(`${params.token.symbol} approval transaction reverted on-chain.`);
  }

  return {
    txHash: String(tx.hash),
    explorerUrl: buildSepoliaTxExplorerUrl(String(tx.hash)),
    symbol: params.token.symbol,
    amountRaw: amountRaw.toString(10),
    formattedAmount: stripTrailingZeros(ethers.formatUnits(amountRaw, params.token.decimals)),
  };
}

/**
 * Revokes settlement contract allowance (`approve(settlementContract, 0)`) on Sepolia
 * using CryptoVault's built-in non-custodial wallet.
 */
export async function revokeTokenAllowance(
  privateKey: string,
  params: {
    walletAddress: string;
    token: ConfiguredTestToken;
    spenderAddress?: string;
    options?: Erc20RpcOptions;
  }
): Promise<TokenTxResult> {
  const rawWallet = new ethers.Wallet(privateKey);
  if (rawWallet.address.toLowerCase() !== params.walletAddress.toLowerCase()) {
    throw new Error('Active signing key does not match the unlocked wallet address.');
  }

  const provider = await resolveVerifiedSepoliaProvider(params.options);
  const ethBalance = await provider.getBalance(rawWallet.address);
  if (ethBalance === 0n) {
    throw new Error('Wallet needs Sepolia test ETH to pay gas for revoking allowance.');
  }

  const signer = rawWallet.connect(provider);
  const spender = ethers.getAddress(params.spenderAddress ?? getSettlementContractAddress());
  const contract = new ethers.Contract(
    ethers.getAddress(params.token.address),
    ERC20_MINIMAL_ABI,
    signer
  );

  const tx = await contract.approve(spender, 0n);
  const receipt = await tx.wait(1);
  if (!receipt || receipt.status !== 1) {
    throw new Error(`${params.token.symbol} revoke transaction reverted on-chain.`);
  }

  return {
    txHash: String(tx.hash),
    explorerUrl: buildSepoliaTxExplorerUrl(String(tx.hash)),
    symbol: params.token.symbol,
    amountRaw: '0',
    formattedAmount: '0',
  };
}

/**
 * Calls `TestERC20.faucetMint(walletAddress, amount)` on Ethereum Sepolia using
 * CryptoVault's built-in non-custodial wallet so test users can obtain test tokens.
 */
export async function mintTestTokens(
  privateKey: string,
  params: {
    walletAddress: string;
    token: ConfiguredTestToken;
    humanAmount: string;
    options?: Erc20RpcOptions;
  }
): Promise<TokenTxResult> {
  const rawWallet = new ethers.Wallet(privateKey);
  if (rawWallet.address.toLowerCase() !== params.walletAddress.toLowerCase()) {
    throw new Error('Active signing key does not match the unlocked wallet address.');
  }

  const amountRaw = parsePositiveTokenUnits(params.humanAmount, params.token);
  const maxMintRaw = MAX_FAUCET_TOKENS * 10n ** BigInt(params.token.decimals);
  if (amountRaw > maxMintRaw) {
    throw new Error(`Test faucet mint is capped at 10,000 ${params.token.symbol} per transaction.`);
  }

  const provider = await resolveVerifiedSepoliaProvider(params.options);
  const ethBalance = await provider.getBalance(rawWallet.address);
  if (ethBalance === 0n) {
    throw new Error('Wallet needs Sepolia test ETH from a faucet to pay gas for minting test tokens.');
  }

  const signer = rawWallet.connect(provider);
  const contract = new ethers.Contract(
    ethers.getAddress(params.token.address),
    ERC20_MINIMAL_ABI,
    signer
  );

  const tx = await contract.faucetMint(rawWallet.address, amountRaw);
  const receipt = await tx.wait(1);
  if (!receipt || receipt.status !== 1) {
    throw new Error(`${params.token.symbol} faucetMint transaction reverted on-chain.`);
  }

  return {
    txHash: String(tx.hash),
    explorerUrl: buildSepoliaTxExplorerUrl(String(tx.hash)),
    symbol: params.token.symbol,
    amountRaw: amountRaw.toString(10),
    formattedAmount: stripTrailingZeros(ethers.formatUnits(amountRaw, params.token.decimals)),
  };
}
