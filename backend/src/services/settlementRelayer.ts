import { ethers } from 'ethers';
import { SEPOLIA_CHAIN_ID } from '../config/markets';
import { hashContractOrder } from './eip712';
import type { SignableContractOrder } from './eip712';

export const CRYPTOVAULT_SETTLEMENT_ABI = [
  'function DOMAIN_SEPARATOR() view returns (bytes32)',
  'function filledAmount(bytes32 orderDigest) view returns (uint256)',
  'function cancelled(bytes32 orderDigest) view returns (bool)',
  'function hashOrder((address maker, address baseToken, address quoteToken, bool isBuy, uint256 amount, uint256 price, uint256 nonce, uint256 expiry) order) view returns (bytes32)',
  'function settleMatchedOrders((address maker, address baseToken, address quoteToken, bool isBuy, uint256 amount, uint256 price, uint256 nonce, uint256 expiry) buyOrder, bytes buySignature, (address maker, address baseToken, address quoteToken, bool isBuy, uint256 amount, uint256 price, uint256 nonce, uint256 expiry) sellOrder, bytes sellSignature, uint256 fillAmount)',
  'event OrderSettled(bytes32 indexed buyDigest, bytes32 indexed sellDigest, address indexed buyer, address seller, address baseToken, address quoteToken, uint256 fillAmount, uint256 executionPrice, uint256 quoteAmount)',
] as const;

export const SETTLEMENT_INTERFACE = new ethers.Interface(CRYPTOVAULT_SETTLEMENT_ABI);
export const DEFAULT_MIN_TRADE_QUOTE_HUMAN = '10';

export interface ExpectedSettlementMatch {
  settlementContract: string;
  buyOrder: SignableContractOrder;
  sellOrder: SignableContractOrder;
  fillAmountRaw: bigint;
  executionPriceRaw: bigint;
  expectedQuoteAmountRaw: bigint;
}

export interface ReceiptLikeLog {
  address: string;
  topics: readonly string[];
  data: string;
}

export interface ReceiptLike {
  status: number | null;
  to: string | null;
  logs: readonly ReceiptLikeLog[];
  hash?: string;
  blockNumber?: number;
  gasUsed?: bigint | null;
}

export type OnChainVerificationOutcome =
  | {
      verified: true;
      txHash: string;
      blockNumber: number | null;
      gasUsed: string | null;
    }
  | {
      verified: false;
      reverted: boolean;
      reason: string;
    };

export interface SettlementService {
  readonly relayerAddress: string | null;
  getMinSponsoredQuoteHuman(): string;
  getMinSponsoredQuoteRaw(quoteDecimals: number): bigint;
  submitSettlement(
    params: ExpectedSettlementMatch & {
      buySignature: string;
      sellSignature: string;
    }
  ): Promise<{ txHash: string }>;
  verifySettlementTx(
    txHash: string,
    expected: ExpectedSettlementMatch
  ): Promise<OnChainVerificationOutcome>;
}

/**
 * Pure receipt + OrderSettled event log verifier.
 * Guarantees a match is NEVER marked SETTLED unless the blockchain receipt succeeded
 * on the configured CryptoVaultSettlement contract and emitted an exact matching
 * OrderSettled event for both order digests, parties, tokens, fillAmount, and price.
 */
export function verifySettlementReceiptLogs(
  txHash: string,
  receipt: ReceiptLike | null,
  expected: ExpectedSettlementMatch
): OnChainVerificationOutcome {
  if (!receipt) {
    return {
      verified: false,
      reverted: false,
      reason: 'Transaction receipt not found on Sepolia (pending or unknown transaction hash).',
    };
  }

  if (receipt.status !== 1) {
    return {
      verified: false,
      reverted: true,
      reason: 'Settlement transaction reverted on-chain (receipt.status !== 1).',
    };
  }

  const targetContract = expected.settlementContract.toLowerCase();
  if (!receipt.to || receipt.to.toLowerCase() !== targetContract) {
    return {
      verified: false,
      reverted: false,
      reason: 'Transaction target address does not match CryptoVaultSettlement contract.',
    };
  }

  const expectedBuyDigest = hashContractOrder(
    expected.buyOrder,
    expected.settlementContract
  ).toLowerCase();
  const expectedSellDigest = hashContractOrder(
    expected.sellOrder,
    expected.settlementContract
  ).toLowerCase();

  for (const log of receipt.logs) {
    if (!log.address || log.address.toLowerCase() !== targetContract) {
      continue;
    }

    let parsed: ethers.LogDescription | null = null;
    try {
      parsed = SETTLEMENT_INTERFACE.parseLog({
        topics: [...log.topics],
        data: log.data,
      });
    } catch {
      parsed = null;
    }

    if (!parsed || parsed.name !== 'OrderSettled') {
      continue;
    }

    const buyDigest = String(parsed.args.buyDigest).toLowerCase();
    const sellDigest = String(parsed.args.sellDigest).toLowerCase();
    const buyer = String(parsed.args.buyer).toLowerCase();
    const seller = String(parsed.args.seller).toLowerCase();
    const baseToken = String(parsed.args.baseToken).toLowerCase();
    const quoteToken = String(parsed.args.quoteToken).toLowerCase();
    const fillAmount = BigInt(parsed.args.fillAmount);
    const executionPrice = BigInt(parsed.args.executionPrice);
    const quoteAmount = BigInt(parsed.args.quoteAmount);

    if (
      buyDigest === expectedBuyDigest &&
      sellDigest === expectedSellDigest &&
      buyer === expected.buyOrder.maker.toLowerCase() &&
      seller === expected.sellOrder.maker.toLowerCase() &&
      baseToken === expected.buyOrder.baseToken.toLowerCase() &&
      quoteToken === expected.buyOrder.quoteToken.toLowerCase() &&
      fillAmount === expected.fillAmountRaw &&
      executionPrice === expected.executionPriceRaw &&
      quoteAmount === expected.expectedQuoteAmountRaw
    ) {
      return {
        verified: true,
        txHash: txHash.toLowerCase(),
        blockNumber: typeof receipt.blockNumber === 'number' ? receipt.blockNumber : null,
        gasUsed:
          receipt.gasUsed !== undefined && receipt.gasUsed !== null
            ? receipt.gasUsed.toString(10)
            : null,
      };
    }
  }

  return {
    verified: false,
    reverted: false,
    reason: 'Transaction receipt does not contain a matching OrderSettled event for this trade.',
  };
}

function resolveMinTradeHuman(rawEnv?: string): string {
  const candidate = (rawEnv ?? process.env.RELAYER_MIN_TRADE_USDC ?? '').trim();
  if (/^\d+(?:\.\d+)?$/.test(candidate) && Number(candidate) > 0) {
    return candidate;
  }
  return DEFAULT_MIN_TRADE_QUOTE_HUMAN;
}

/**
 * Creates the live Sepolia gas relayer & on-chain settlement verification service.
 * Never logs or exposes `RELAYER_PRIVATE_KEY` or `SEPOLIA_RPC_URL`.
 */
export function createSepoliaSettlementService(options?: {
  rpcUrl?: string;
  relayerPrivateKey?: string;
  minSponsoredQuoteHuman?: string;
}): SettlementService {
  const minHuman = resolveMinTradeHuman(options?.minSponsoredQuoteHuman);
  const rawPk = (options?.relayerPrivateKey ?? process.env.RELAYER_PRIVATE_KEY ?? '').trim();
  const relayerWallet = /^0x[0-9a-fA-F]{64}$/.test(rawPk) ? new ethers.Wallet(rawPk) : null;

  let cachedProvider: ethers.JsonRpcProvider | null = null;
  let verifiedChain = false;
  let submissionQueue: Promise<void> = Promise.resolve();

  const getProvider = async (): Promise<ethers.JsonRpcProvider> => {
    const rpcUrl = (options?.rpcUrl ?? process.env.SEPOLIA_RPC_URL ?? '').trim();
    if (!rpcUrl) {
      throw new Error('Sepolia RPC is not configured on the backend (set SEPOLIA_RPC_URL).');
    }

    if (!cachedProvider) {
      cachedProvider = new ethers.JsonRpcProvider(rpcUrl);
    }

    if (!verifiedChain) {
      const net = await cachedProvider.getNetwork();
      if (Number(net.chainId) !== SEPOLIA_CHAIN_ID) {
        cachedProvider = null;
        throw new Error(
          `Relayer connected to unexpected chain ID (${net.chainId.toString()}); expected Sepolia (${SEPOLIA_CHAIN_ID}).`
        );
      }
      verifiedChain = true;
    }

    return cachedProvider;
  };

  return {
    relayerAddress: relayerWallet ? relayerWallet.address : null,

    getMinSponsoredQuoteHuman() {
      return minHuman;
    },

    getMinSponsoredQuoteRaw(quoteDecimals: number) {
      return ethers.parseUnits(minHuman, quoteDecimals);
    },

    async submitSettlement(params) {
      if (!relayerWallet) {
        throw new Error(
          'Gas relayer wallet is not configured on the server (set RELAYER_PRIVATE_KEY).'
        );
      }

      // Serialize relayer broadcasts so rapid matches never collide on account nonces
      let releaseQueue!: () => void;
      const prev = submissionQueue;
      submissionQueue = new Promise<void>((resolve) => {
        releaseQueue = resolve;
      });
      await prev;

      try {
        const provider = await getProvider();
        const ethBal = await provider.getBalance(relayerWallet.address);
        if (ethBal === 0n) {
          throw new Error(
            `Gas relayer account (${relayerWallet.address}) has 0 Sepolia ETH.`
          );
        }

        const signer = relayerWallet.connect(provider);
        const contract = new ethers.Contract(
          ethers.getAddress(params.settlementContract),
          CRYPTOVAULT_SETTLEMENT_ABI,
          signer
        );

        const buyTuple = {
          maker: ethers.getAddress(params.buyOrder.maker),
          baseToken: ethers.getAddress(params.buyOrder.baseToken),
          quoteToken: ethers.getAddress(params.buyOrder.quoteToken),
          isBuy: true,
          amount: BigInt(params.buyOrder.amount),
          price: BigInt(params.buyOrder.price),
          nonce: BigInt(params.buyOrder.nonce),
          expiry: BigInt(params.buyOrder.expiry),
        };

        const sellTuple = {
          maker: ethers.getAddress(params.sellOrder.maker),
          baseToken: ethers.getAddress(params.sellOrder.baseToken),
          quoteToken: ethers.getAddress(params.sellOrder.quoteToken),
          isBuy: false,
          amount: BigInt(params.sellOrder.amount),
          price: BigInt(params.sellOrder.price),
          nonce: BigInt(params.sellOrder.nonce),
          expiry: BigInt(params.sellOrder.expiry),
        };

        const tx = await contract.settleMatchedOrders(
          buyTuple,
          params.buySignature,
          sellTuple,
          params.sellSignature,
          params.fillAmountRaw
        );

        return { txHash: String(tx.hash).toLowerCase() };
      } finally {
        releaseQueue();
      }
    },

    async verifySettlementTx(txHash, expected) {
      const provider = await getProvider();
      // Wait up to 90s for 1 confirmation if the transaction was just submitted and is still mining
      let receipt = await provider.getTransactionReceipt(txHash);
      if (!receipt) {
        const tx = await provider.getTransaction(txHash);
        if (tx) {
          receipt = await provider.waitForTransaction(txHash, 1, 90_000);
        }
      }
      return verifySettlementReceiptLogs(txHash, receipt, expected);
    },
  };
}
