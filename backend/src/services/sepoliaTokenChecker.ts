import { ethers } from 'ethers';
import { SEPOLIA_CHAIN_ID } from '../config/markets';

const ERC20_READ_ABI = [
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
] as const;

export interface TokenPositionSnapshot {
  balanceRaw: bigint;
  allowanceRaw: bigint;
}

export type OnChainTokenChecker = (params: {
  tokenAddress: string;
  ownerAddress: string;
  spenderAddress: string;
}) => Promise<TokenPositionSnapshot>;

export class TokenRpcUnavailableError extends Error {
  constructor(message = 'Unable to verify on-chain token balance and allowance via Sepolia RPC.') {
    super(message);
    this.name = 'TokenRpcUnavailableError';
  }
}

/**
 * Creates a read-only Sepolia ERC-20 balance and allowance checker.
 * Verifies the RPC endpoint is connected to Ethereum Sepolia (chainId 11155111)
 * and never exposes RPC URLs or API keys in error messages.
 */
export function createSepoliaTokenChecker(rpcUrlInput?: string): OnChainTokenChecker {
  let cachedProvider: ethers.JsonRpcProvider | null = null;
  let verifiedChain = false;

  const getProvider = async (): Promise<ethers.JsonRpcProvider> => {
    const rpcUrl = (rpcUrlInput ?? process.env.SEPOLIA_RPC_URL ?? '').trim();
    if (!rpcUrl) {
      throw new TokenRpcUnavailableError(
        'Sepolia RPC is not configured on the backend (set SEPOLIA_RPC_URL).'
      );
    }

    if (!cachedProvider) {
      cachedProvider = new ethers.JsonRpcProvider(rpcUrl);
    }

    if (!verifiedChain) {
      const network = await cachedProvider.getNetwork();
      if (Number(network.chainId) !== SEPOLIA_CHAIN_ID) {
        cachedProvider = null;
        throw new TokenRpcUnavailableError(
          `Backend RPC connected to unexpected chain ID (${network.chainId.toString()}); expected Sepolia (${SEPOLIA_CHAIN_ID}).`
        );
      }
      verifiedChain = true;
    }

    return cachedProvider;
  };

  return async ({ tokenAddress, ownerAddress, spenderAddress }) => {
    try {
      const provider = await getProvider();
      const contract = new ethers.Contract(
        ethers.getAddress(tokenAddress),
        ERC20_READ_ABI,
        provider
      );
      const owner = ethers.getAddress(ownerAddress);
      const spender = ethers.getAddress(spenderAddress);

      const [balanceRaw, allowanceRaw] = await Promise.all([
        contract.balanceOf(owner) as Promise<bigint>,
        contract.allowance(owner, spender) as Promise<bigint>,
      ]);

      return {
        balanceRaw: BigInt(balanceRaw),
        allowanceRaw: BigInt(allowanceRaw),
      };
    } catch (err) {
      if (err instanceof TokenRpcUnavailableError) {
        throw err;
      }
      throw new TokenRpcUnavailableError();
    }
  };
}
