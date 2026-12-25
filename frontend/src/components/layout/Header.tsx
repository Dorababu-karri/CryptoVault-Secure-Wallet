import { NAV_ITEMS } from '../../config/navigation';
import type { NavDestination } from '../../config/navigation';

interface HeaderProps {
  activePage: NavDestination;
  onNavigate: (destination: NavDestination) => void;
}

export function Header({ activePage, onNavigate }: HeaderProps) {
  return (
    <header className="w-full py-4 px-4 sm:px-8 border-b border-cv-border bg-cv-base/80 backdrop-blur-md sticky top-0 z-50">
      <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => onNavigate('wallet')}
          aria-label="CryptoVault Home"
          className="flex items-center gap-2 cursor-pointer rounded-lg focus:outline-none focus:ring-2 focus:ring-cv-accent"
        >
          <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-cv-accent to-cv-accent-blue flex items-center justify-center shadow-lg shadow-cv-accent/20">
            <svg className="w-5 h-5 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          </div>
          <span className="text-xl font-bold tracking-tight text-cv-text-primary">
            CryptoVault
          </span>
        </button>

        <nav
          aria-label="Primary navigation"
          className="order-3 md:order-2 w-full md:w-auto flex items-center justify-center gap-2 sm:gap-4 text-sm font-medium"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = activePage === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onNavigate(item.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`px-3 py-1.5 rounded-lg transition-colors inline-flex items-center gap-1.5 focus:outline-none focus:ring-2 focus:ring-cv-accent ${
                  isActive
                    ? 'bg-cv-accent/10 text-cv-accent font-semibold'
                    : item.implemented
                      ? 'text-cv-text-secondary hover:text-cv-text-primary hover:bg-cv-surface-light'
                      : 'text-cv-text-muted hover:text-cv-text-secondary hover:bg-cv-surface-light'
                }`}
              >
                <span>{item.label}</span>
                {!item.implemented && (
                  <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-cv-surface-light text-cv-text-muted border border-cv-border">
                    Soon
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="order-2 md:order-3 flex items-center">
          <div
            aria-label="Active network indicator: Sepolia Testnet"
            className="px-4 py-1.5 rounded-full border border-cv-accent/30 bg-cv-accent/10 text-cv-accent text-xs font-semibold tracking-wide flex items-center gap-2"
          >
            <span className="w-2 h-2 rounded-full bg-cv-accent animate-pulse"></span>
            Sepolia Testnet
          </div>
        </div>
      </div>
    </header>
  );
}
