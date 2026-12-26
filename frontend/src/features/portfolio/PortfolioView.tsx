import { useEffect, useState } from 'react';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { fetchOrderBook } from '../../api/orders';
import type { OrderBookSnapshot } from '../../api/orders';
import type { SepoliaBalanceStatus } from '../../api/sepoliaRpc';
import type { WalletRegistrationStatus } from '../../api/users';
import {
  formatSettlementStatus,
  getSettlementContractAddress,
} from '../../contracts/settlement';

interface PortfolioViewProps {
  walletAddress: string | null;
  registrationStatus: WalletRegistrationStatus;
  sepoliaBalanceStatus: SepoliaBalanceStatus;
  sepoliaBalanceEth: string | null;
  sepoliaBalanceError: string | null;
  onRefreshBalance: () => void;
  onNavigateToWallet: () => void;
  onNavigateToExchange: () => void;
}

function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function PortfolioView({
  walletAddress,
  registrationStatus,
  sepoliaBalanceStatus,
  sepoliaBalanceEth,
  sepoliaBalanceError,
  onRefreshBalance,
  onNavigateToWallet,
  onNavigateToExchange,
}: PortfolioViewProps) {
  const [book, setBook] = useState<OrderBookSnapshot | null>(null);
  const [isLoadingActivity, setIsLoadingActivity] = useState(Boolean(walletAddress));
  const [activityError, setActivityError] = useState<string | null>(null);

  const settlementAddress = getSettlementContractAddress();

  useEffect(() => {
    if (!walletAddress) {
      return;
    }

    let cancelled = false;
    fetchOrderBook('cvWETH/cvUSDC')
      .then((snapshot) => {
        if (!cancelled) {
          setBook(snapshot);
          setActivityError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setActivityError(
            err instanceof Error ? err.message : 'Order book backend unavailable.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingActivity(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [walletAddress]);

  if (!walletAddress) {
    return (
      <Card className="max-w-lg w-full text-center py-10 animate-in fade-in slide-in-from-bottom-4">
        <h2 className="text-2xl font-bold text-cv-text-primary mb-2">Portfolio</h2>
        <p className="text-sm text-cv-text-secondary mb-6">
          Unlock, create, or import a local wallet to view your Sepolia ETH balance, open orders, and settlement status.
        </p>
        <Button onClick={onNavigateToWallet} variant="primary">
          Go to Wallet
        </Button>
      </Card>
    );
  }

  const normalized = walletAddress.toLowerCase();
  const myOpenOrders = book
    ? [...book.bids, ...book.asks].filter((order) => order.walletAddress.toLowerCase() === normalized)
    : [];
  const myMatches = book
    ? book.recentMatches.filter(
        (match) =>
          match.buyerAddress.toLowerCase() === normalized ||
          match.sellerAddress.toLowerCase() === normalized
      )
    : [];

  return (
    <div className="w-full max-w-4xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-cv-text-primary">Portfolio Overview</h1>
          <p className="text-xs text-cv-text-secondary mt-1 font-mono break-all">
            {walletAddress}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button onClick={onNavigateToExchange} variant="secondary">
            Open Exchange
          </Button>
          <Button onClick={onNavigateToWallet} variant="outline">
            Wallet
          </Button>
        </div>
      </div>

      {/* Top Summary Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Card className="p-5">
          <span className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-2">
            Sepolia ETH Balance
          </span>
          {sepoliaBalanceStatus === 'loading' && (
            <p className="text-sm text-cv-text-secondary">Fetching balance...</p>
          )}
          {sepoliaBalanceStatus === 'loaded' && (
            <p className="text-2xl font-bold font-mono text-cv-text-primary">
              {sepoliaBalanceEth ?? '0'} ETH
            </p>
          )}
          {(sepoliaBalanceStatus === 'unconfigured' || sepoliaBalanceStatus === 'error') && (
            <p className="text-xs text-cv-text-secondary">
              {sepoliaBalanceError ?? 'Set VITE_SEPOLIA_RPC_URL to enable balance reads.'}
            </p>
          )}
          {sepoliaBalanceStatus === 'idle' && (
            <p className="text-lg font-mono text-cv-text-muted">—</p>
          )}
          {sepoliaBalanceStatus !== 'unconfigured' && (
            <button
              type="button"
              onClick={onRefreshBalance}
              disabled={sepoliaBalanceStatus === 'loading'}
              className="mt-3 text-xs font-semibold text-cv-accent hover:underline disabled:opacity-50"
            >
              {sepoliaBalanceStatus === 'loading' ? 'Checking...' : 'Refresh Balance'}
            </button>
          )}
        </Card>

        <Card className="p-5">
          <span className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-2">
            Public Registration
          </span>
          <p className="text-sm font-semibold text-cv-text-primary capitalize">
            {registrationStatus === 'registered'
              ? 'Registered (Unverified)'
              : registrationStatus === 'syncing'
                ? 'Syncing...'
                : registrationStatus === 'error'
                  ? 'Offline (Local Only)'
                  : 'Pending'}
          </p>
          <p className="text-xs text-cv-text-muted mt-2">
            Only the public address is shared with the backend.
          </p>
        </Card>

        <Card className="p-5">
          <span className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-2">
            Settlement Contract
          </span>
          {settlementAddress ? (
            <p className="text-xs font-mono text-emerald-600 break-all">
              {shortenAddress(settlementAddress)} (Configured)
            </p>
          ) : (
            <p className="text-xs text-cv-text-secondary">
              Not configured (set VITE_SETTLEMENT_CONTRACT_ADDRESS after Sepolia deployment).
            </p>
          )}
        </Card>
      </div>

      {/* Orders & Matches */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <Card className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-widest text-cv-text-muted">
            My Open Orders ({myOpenOrders.length})
          </h2>
          {isLoadingActivity && <p className="text-xs text-cv-text-muted">Loading orders...</p>}
          {activityError && <p className="text-xs text-rose-500">{activityError}</p>}
          {!isLoadingActivity && !activityError && myOpenOrders.length === 0 && (
            <p className="text-xs text-cv-text-muted py-4">No open orders for this wallet.</p>
          )}
          <div className="space-y-2">
            {myOpenOrders.map((order) => (
              <div
                key={order.id}
                className="flex items-center justify-between gap-2 bg-cv-surface-dark border border-cv-border rounded-lg px-3 py-2 text-xs font-mono"
              >
                <div>
                  <span
                    className={`font-semibold mr-2 ${
                      order.side === 'BUY' ? 'text-emerald-600' : 'text-rose-600'
                    }`}
                  >
                    {order.side}
                  </span>
                  <span>
                    {order.remainingAmount}/{order.amount} cvWETH @ {order.price} cvUSDC
                  </span>
                </div>
                {order.signed && (
                  <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-cv-accent/10 text-cv-accent font-sans font-semibold">
                    EIP-712
                  </span>
                )}
              </div>
            ))}
          </div>
        </Card>

        <Card className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-widest text-cv-text-muted">
            My Matched Trades ({myMatches.length})
          </h2>
          {isLoadingActivity && <p className="text-xs text-cv-text-muted">Loading matches...</p>}
          {activityError && <p className="text-xs text-rose-500">{activityError}</p>}
          {!isLoadingActivity && !activityError && myMatches.length === 0 && (
            <p className="text-xs text-cv-text-muted py-4">No matched trades yet.</p>
          )}
          <div className="space-y-2">
            {myMatches.map((match) => (
              <div
                key={match.id}
                className="flex items-center justify-between gap-2 bg-cv-surface-dark border border-cv-border rounded-lg px-3 py-2 text-xs font-mono"
              >
                <div>
                  <span className="font-semibold text-cv-text-primary">
                    {match.amount} cvWETH @ {match.price} cvUSDC
                  </span>
                  {match.settlementTxHash && (
                    <span className="block text-[10px] text-cv-text-muted mt-0.5">
                      tx: {shortenAddress(match.settlementTxHash)}
                    </span>
                  )}
                </div>
                <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-cv-surface text-cv-text-secondary border border-cv-border font-sans font-semibold">
                  {formatSettlementStatus(match.settlementStatus)}
                </span>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
