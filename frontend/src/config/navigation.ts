export type NavDestination = 'wallet' | 'exchange' | 'pools' | 'portfolio';

export interface NavItem {
  id: NavDestination;
  label: string;
  implemented: boolean;
  title: string;
  description: string;
}

export const NAV_ITEMS: readonly NavItem[] = [
  {
    id: 'wallet',
    label: 'Wallet',
    implemented: true,
    title: 'Non-Custodial Wallet',
    description: 'Create, import, encrypt, and unlock your local Ethereum wallet.',
  },
  {
    id: 'exchange',
    label: 'Exchange',
    implemented: true,
    title: 'Hybrid DEX Exchange',
    description:
      'Off-chain cvWETH/cvUSDC limit order book signed with the on-chain EIP-712 settlement Order format.',
  },
  {
    id: 'pools',
    label: 'Pools',
    implemented: false,
    title: 'Liquidity Pools',
    description:
      'Liquidity pool analytics and management are not implemented in the current wallet foundation.',
  },
  {
    id: 'portfolio',
    label: 'Portfolio',
    implemented: true,
    title: 'Token Portfolio',
    description:
      'View your Sepolia ETH balance, active off-chain orders, and settlement contract status.',
  },
] as const;

export function getNavItem(destination: NavDestination): NavItem {
  return NAV_ITEMS.find((item) => item.id === destination) ?? NAV_ITEMS[0];
}
