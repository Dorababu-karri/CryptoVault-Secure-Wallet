import { ethers } from 'ethers';

export const SEPOLIA_CHAIN_ID = 11155111;
export const PRICE_SCALE = 10n ** 18n;
export const MAX_UINT256 = (1n << 256n) - 1n;

export const DEFAULT_SETTLEMENT_CONTRACT_ADDRESS =
  '0xa9270105EC4604CDEdcac465aa98f1373495F990';
export const DEFAULT_CVWETH_ADDRESS =
  '0x62F4fD4aa813AB16592b71a5F4558eD306E6861F';
export const DEFAULT_CVUSDC_ADDRESS =
  '0xf0A981bBe30cD282bCFfe8deC7cE76Be0A2cC1Ca';

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

export type TradingPair = 'cvWETH/cvUSDC';

export interface TokenDefinition {
  symbol: 'cvWETH' | 'cvUSDC';
  name: string;
  address: string;
  decimals: number;
}

export interface MarketPairDefinition {
  pair: TradingPair;
  baseToken: TokenDefinition;
  quoteToken: TokenDefinition;
}

function resolveAddress(envValue: string | undefined, fallback: string): string {
  const trimmed = envValue?.trim();
  if (trimmed && ETHEREUM_ADDRESS_REGEX.test(trimmed)) {
    return ethers.getAddress(trimmed);
  }
  return ethers.getAddress(fallback);
}

export function getSettlementContractAddress(): string {
  return resolveAddress(
    process.env.SETTLEMENT_CONTRACT_ADDRESS,
    DEFAULT_SETTLEMENT_CONTRACT_ADDRESS
  );
}

export function getSupportedMarkets(): MarketPairDefinition[] {
  const cvWeth: TokenDefinition = {
    symbol: 'cvWETH',
    name: 'CryptoVault Wrapped ETH',
    address: resolveAddress(process.env.CVWETH_CONTRACT_ADDRESS, DEFAULT_CVWETH_ADDRESS),
    decimals: 18,
  };

  const cvUsdc: TokenDefinition = {
    symbol: 'cvUSDC',
    name: 'CryptoVault Test USDC',
    address: resolveAddress(process.env.CVUSDC_CONTRACT_ADDRESS, DEFAULT_CVUSDC_ADDRESS),
    decimals: 6,
  };

  return [
    {
      pair: 'cvWETH/cvUSDC',
      baseToken: cvWeth,
      quoteToken: cvUsdc,
    },
  ];
}

export function getMarketByPair(pair: string): MarketPairDefinition | null {
  return getSupportedMarkets().find((m) => m.pair === pair) ?? null;
}

export function getMarketByTokens(
  baseTokenAddress: string,
  quoteTokenAddress: string
): MarketPairDefinition | null {
  if (
    !ETHEREUM_ADDRESS_REGEX.test(baseTokenAddress) ||
    !ETHEREUM_ADDRESS_REGEX.test(quoteTokenAddress)
  ) {
    return null;
  }
  const baseLower = baseTokenAddress.toLowerCase();
  const quoteLower = quoteTokenAddress.toLowerCase();

  return (
    getSupportedMarkets().find(
      (m) =>
        m.baseToken.address.toLowerCase() === baseLower &&
        m.quoteToken.address.toLowerCase() === quoteLower
    ) ?? null
  );
}

/**
 * Price exponent so `quoteSmallest = (fillAmountBaseSmallest * priceRaw) / 1e18`
 * holds identically to CryptoVaultSettlement.sol for any (baseDecimals, quoteDecimals).
 */
export function getPriceScaleDecimals(market: MarketPairDefinition): number {
  return market.quoteToken.decimals + 18 - market.baseToken.decimals;
}

export function stripTrailingZeros(decimalStr: string): string {
  if (!decimalStr.includes('.')) return decimalStr;
  const trimmed = decimalStr.replace(/0+$/, '').replace(/\.$/, '');
  return trimmed === '' ? '0' : trimmed;
}

export function formatRawAmount(amountRaw: bigint | string, market: MarketPairDefinition): string {
  return stripTrailingZeros(ethers.formatUnits(BigInt(amountRaw), market.baseToken.decimals));
}

export function formatRawPrice(priceRaw: bigint | string, market: MarketPairDefinition): string {
  return stripTrailingZeros(
    ethers.formatUnits(BigInt(priceRaw), getPriceScaleDecimals(market))
  );
}

export function computeQuoteAmountRaw(fillAmountRaw: bigint, priceRaw: bigint): bigint {
  return (fillAmountRaw * priceRaw) / PRICE_SCALE;
}
