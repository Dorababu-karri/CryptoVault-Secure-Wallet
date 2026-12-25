export const ERC20_MINIMAL_ABI = [
  'function name() view returns (string)',
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address owner) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 value) returns (bool)',
  'function transfer(address to, uint256 value) returns (bool)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
  'event Approval(address indexed owner, address indexed spender, uint256 value)',
] as const;

export interface ConfiguredTestToken {
  symbol: 'cvWETH' | 'cvUSDC';
  name: string;
  decimals: number;
  address: string;
}

const ETHEREUM_ADDRESS_REGEX = /^0x[0-9a-fA-F]{40}$/;

function readAddressEnv(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return ETHEREUM_ADDRESS_REGEX.test(trimmed) ? trimmed : null;
}

/**
 * Returns deployed Sepolia test token configurations from runtime env vars.
 * Never fabricates or hardcodes contract addresses.
 */
export function getConfiguredTestTokens(): ConfiguredTestToken[] {
  const tokens: ConfiguredTestToken[] = [];

  const wethAddress = readAddressEnv(import.meta.env?.VITE_WETH_CONTRACT_ADDRESS);
  if (wethAddress) {
    tokens.push({
      symbol: 'cvWETH',
      name: 'CryptoVault Wrapped ETH',
      decimals: 18,
      address: wethAddress,
    });
  }

  const usdcAddress = readAddressEnv(import.meta.env?.VITE_USDC_CONTRACT_ADDRESS);
  if (usdcAddress) {
    tokens.push({
      symbol: 'cvUSDC',
      name: 'CryptoVault Test USDC',
      decimals: 6,
      address: usdcAddress,
    });
  }

  return tokens;
}
