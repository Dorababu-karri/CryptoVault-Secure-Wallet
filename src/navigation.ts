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
      'Off-chain ETH/USDC limit order book and deterministic FIFO matching engine with zero gas fees.',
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
    implemented: false,
    title: 'Token Portfolio',
    description:
      'Live Sepolia token balances and historical trade activity will be added in an upcoming milestone.',
  },
] as const;

export function getNavItem(destination: NavDestination): NavItem {
  return NAV_ITEMS.find((item) => item.id === destination) ?? NAV_ITEMS[0];
}
