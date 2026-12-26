import { ethers } from 'ethers';

export const ERC20_MINIMAL_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 value) returns (bool)',
  'function transfer(address to, uint256 value) returns (bool)',
  'function faucetMint(address to, uint256 value)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
] as const;

export const DEFAULT_CVWETH_ADDRESS = '0x62F4fD4aa813AB16592b71a5F4558eD306E6861F';
export const DEFAULT_CVUSDC_ADDRESS = '0xf0A981bBe30cD282bCFfe8deC7cE76Be0A2cC1Ca';
export const PRICE_SCALE = 10n ** 18n;

export type TradingPair = 'cvWETH/cvUSDC';

export interface ConfiguredTestToken {
  symbol: 'cvWETH' | 'cvUSDC';
  name: string;
  decimals: number;
  address: string;
}

export interface MarketPairConfig {
  pair: TradingPair;
  baseToken: ConfiguredTestToken;
  quoteToken: ConfiguredTestToken;
}

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

function resolveAddressEnv(value: unknown, fallback: string): string {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (ETHEREUM_ADDRESS_REGEX.test(trimmed)) {
      return ethers.getAddress(trimmed);
    }
  }
  return ethers.getAddress(fallback);
}

/**
 * Returns the deployed Sepolia test token configurations (`cvWETH`, `cvUSDC`),
 * allowing optional runtime `VITE_*` address overrides.
 */
export function getConfiguredTestTokens(): ConfiguredTestToken[] {
  return [
    {
      symbol: 'cvWETH',
      name: 'CryptoVault Wrapped ETH',
      decimals: 18,
      address: resolveAddressEnv(import.meta.env?.VITE_WETH_CONTRACT_ADDRESS, DEFAULT_CVWETH_ADDRESS),
    },
    {
      symbol: 'cvUSDC',
      name: 'CryptoVault Test USDC',
      decimals: 6,
      address: resolveAddressEnv(import.meta.env?.VITE_USDC_CONTRACT_ADDRESS, DEFAULT_CVUSDC_ADDRESS),
    },
  ];
}

export function getSupportedMarkets(): MarketPairConfig[] {
  const [cvWeth, cvUsdc] = getConfiguredTestTokens();
  return [
    {
      pair: 'cvWETH/cvUSDC',
      baseToken: cvWeth,
      quoteToken: cvUsdc,
    },
  ];
}

export function getMarketConfig(pair: TradingPair = 'cvWETH/cvUSDC'): MarketPairConfig {
  return getSupportedMarkets().find((m) => m.pair === pair) ?? getSupportedMarkets()[0];
}

export function getPriceScaleDecimals(market: MarketPairConfig): number {
  return market.quoteToken.decimals + 18 - market.baseToken.decimals;
}

export function stripTrailingZeros(decimalStr: string): string {
  if (!decimalStr.includes('.')) return decimalStr;
  const trimmed = decimalStr.replace(/0+$/, '').replace(/\.$/, '');
  return trimmed === '' ? '0' : trimmed;
}

export function parseOrderAmountRaw(humanAmount: string, market: MarketPairConfig): bigint {
  const trimmed = humanAmount.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(`Enter a valid positive ${market.baseToken.symbol} amount.`);
  }
  let parsed: bigint;
  try {
    parsed = ethers.parseUnits(trimmed, market.baseToken.decimals);
  } catch {
    throw new Error(
      `${market.baseToken.symbol} amount supports at most ${market.baseToken.decimals} decimal places.`
    );
  }
  if (parsed <= 0n) {
    throw new Error(`Enter a positive ${market.baseToken.symbol} amount greater than zero.`);
  }
  return parsed;
}

export function parseOrderPriceRaw(humanPrice: string, market: MarketPairConfig): bigint {
  const trimmed = humanPrice.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) {
    throw new Error(`Enter a valid positive ${market.quoteToken.symbol} limit price.`);
  }
  const priceScaleDecimals = getPriceScaleDecimals(market);
  let parsed: bigint;
  try {
    parsed = ethers.parseUnits(trimmed, priceScaleDecimals);
  } catch {
    throw new Error(
      `Limit price supports at most ${priceScaleDecimals} decimal places for ${market.pair}.`
    );
  }
  if (parsed <= 0n) {
    throw new Error('Enter a positive limit price greater than zero.');
  }
  return parsed;
}

export function computeQuoteAmountRaw(fillAmountRaw: bigint, priceRaw: bigint): bigint {
  return (fillAmountRaw * priceRaw) / PRICE_SCALE;
}

export function formatQuoteAmountHuman(quoteAmountRaw: bigint, market: MarketPairConfig): string {
  return stripTrailingZeros(ethers.formatUnits(quoteAmountRaw, market.quoteToken.decimals));
}
