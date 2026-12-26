import { useEffect, useState } from 'react';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import {
  fetchOrderBook,
  settleOrderMatchViaRelayer,
  verifyOrderMatchTx,
} from '../../api/orders';
import type { OrderBookSnapshot } from '../../api/orders';
import type {
  TokenPositionsStatus,
  TokenTxResult,
  WalletTokenPosition,
} from '../../api/erc20Rpc';
import type { SepoliaBalanceStatus } from '../../api/sepoliaRpc';
import type { WalletRegistrationStatus } from '../../api/users';
import {
  formatSettlementStatus,
  getSettlementContractAddress,
} from '../../contracts/settlement';
import { getConfiguredTestTokens } from '../../contracts/tokens';
import type { ConfiguredTestToken } from '../../contracts/tokens';

interface PortfolioViewProps {
  walletAddress: string | null;
  registrationStatus: WalletRegistrationStatus;
  sepoliaBalanceStatus: SepoliaBalanceStatus;
  sepoliaBalanceEth: string | null;
  sepoliaBalanceError: string | null;
  tokenPositionsStatus: TokenPositionsStatus;
  tokenPositions: Record<ConfiguredTestToken['symbol'], WalletTokenPosition> | null;
  tokenPositionsError: string | null;
  onRefreshBalance: () => void;
  onApproveToken: (token: ConfiguredTestToken, humanAmount: string) => Promise<TokenTxResult>;
  onRevokeToken: (token: ConfiguredTestToken) => Promise<TokenTxResult>;
  onMintTestToken: (token: ConfiguredTestToken, humanAmount: string) => Promise<TokenTxResult>;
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
  tokenPositionsStatus,
  tokenPositions,
  tokenPositionsError,
  onRefreshBalance,
  onApproveToken,
  onRevokeToken,
  onMintTestToken,
  onNavigateToWallet,
  onNavigateToExchange,
}: PortfolioViewProps) {
  const [book, setBook] = useState<OrderBookSnapshot | null>(null);
  const [isLoadingActivity, setIsLoadingActivity] = useState(Boolean(walletAddress));
  const [activityError, setActivityError] = useState<string | null>(null);
  const [approveInputs, setApproveInputs] = useState<Record<'cvWETH' | 'cvUSDC', string>>({
    cvWETH: '',
    cvUSDC: '',
  });
  const [busyTokenAction, setBusyTokenAction] = useState<string | null>(null);
  const [settlingMatchId, setSettlingMatchId] = useState<string | null>(null);
  const [verifyHashInputs, setVerifyHashInputs] = useState<Record<string, string>>({});
  const [verifyingMatchId, setVerifyingMatchId] = useState<string | null>(null);
  const [settlementNotice, setSettlementNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [tokenNotice, setTokenNotice] = useState<{
    type: 'success' | 'error';
    text: string;
    explorerUrl?: string;
  } | null>(null);

  const settlementAddress = getSettlementContractAddress();
  const configuredTokens = getConfiguredTestTokens();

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

  const handleApprove = async (token: ConfiguredTestToken) => {
    const raw = approveInputs[token.symbol].trim();
    if (!raw || busyTokenAction) return;
    setTokenNotice(null);
    setBusyTokenAction(`approve-${token.symbol}`);
    try {
      const res = await onApproveToken(token, raw);
      setApproveInputs((prev) => ({ ...prev, [token.symbol]: '' }));
      setTokenNotice({
        type: 'success',
        text: `Approved ${res.formattedAmount} ${token.symbol} for settlement.`,
        explorerUrl: res.explorerUrl,
      });
    } catch (err) {
      setTokenNotice({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to approve ${token.symbol}.`,
      });
    } finally {
      setBusyTokenAction(null);
    }
  };

  const handleRevoke = async (token: ConfiguredTestToken) => {
    if (busyTokenAction) return;
    setTokenNotice(null);
    setBusyTokenAction(`revoke-${token.symbol}`);
    try {
      const res = await onRevokeToken(token);
      setTokenNotice({
        type: 'success',
        text: `Revoked ${token.symbol} allowance to 0.`,
        explorerUrl: res.explorerUrl,
      });
    } catch (err) {
      setTokenNotice({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to revoke ${token.symbol}.`,
      });
    } finally {
      setBusyTokenAction(null);
    }
  };

  const handleMint = async (token: ConfiguredTestToken) => {
    if (busyTokenAction) return;
    const defaultMint = token.symbol === 'cvWETH' ? '5' : '5000';
    setTokenNotice(null);
    setBusyTokenAction(`mint-${token.symbol}`);
    try {
      const res = await onMintTestToken(token, defaultMint);
      setTokenNotice({
        type: 'success',
        text: `Minted ${res.formattedAmount} test ${token.symbol}.`,
        explorerUrl: res.explorerUrl,
      });
    } catch (err) {
      setTokenNotice({
        type: 'error',
        text: err instanceof Error ? err.message : `Failed to mint ${token.symbol}.`,
      });
    } finally {
      setBusyTokenAction(null);
    }
  };

  const refreshBookOnly = async () => {
    const snap = await fetchOrderBook('cvWETH/cvUSDC');
    setBook(snap);
  };

  const handleSponsoredSettle = async (matchId: string) => {
    if (settlingMatchId) return;
    setSettlementNotice(null);
    setSettlingMatchId(matchId);
    try {
      const res = await settleOrderMatchViaRelayer(matchId);
      setSettlementNotice({
        type: 'success',
        text: `Settled on Sepolia via Gas Relayer (tx ${shortenAddress(res.match.settlementTxHash ?? '')}).`,
      });
      await refreshBookOnly();
      onRefreshBalance();
    } catch (err) {
      setSettlementNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Sponsored settlement failed.',
      });
      await refreshBookOnly().catch(() => {});
    } finally {
      setSettlingMatchId(null);
    }
  };

  const handleVerifyTx = async (matchId: string) => {
    const rawHash = (verifyHashInputs[matchId] ?? '').trim();
    if (!rawHash || verifyingMatchId) return;
    setSettlementNotice(null);
    setVerifyingMatchId(matchId);
    try {
      await verifyOrderMatchTx(matchId, rawHash);
      setVerifyHashInputs((prev) => ({ ...prev, [matchId]: '' }));
      setSettlementNotice({
        type: 'success',
        text: 'On-chain receipt and OrderSettled event verified — match marked Settled.',
      });
      await refreshBookOnly();
      onRefreshBalance();
    } catch (err) {
      setSettlementNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'On-chain verification failed.',
      });
      await refreshBookOnly().catch(() => {});
    } finally {
      setVerifyingMatchId(null);
    }
  };

  if (!walletAddress) {
    return (
      <Card className="max-w-lg w-full text-center py-10 animate-in fade-in slide-in-from-bottom-4">
        <h2 className="text-2xl font-bold text-cv-text-primary mb-2">Portfolio</h2>
        <p className="text-sm text-cv-text-secondary mb-6">
          Unlock, create, or import a local wallet to view your Sepolia ETH &amp; ERC-20 balances, approvals, open orders, and settlement status.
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
              disabled={sepoliaBalanceStatus === 'loading' || tokenPositionsStatus === 'loading'}
              className="mt-3 text-xs font-semibold text-cv-accent hover:underline disabled:opacity-50"
            >
              {sepoliaBalanceStatus === 'loading' || tokenPositionsStatus === 'loading'
                ? 'Checking...'
                : 'Refresh All Balances'}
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
          <p className="text-xs font-mono text-emerald-600 break-all">
            {shortenAddress(settlementAddress)} (Configured)
          </p>
          <a
            href={`https://sepolia.etherscan.io/address/${settlementAddress}`}
            target="_blank"
            rel="noreferrer"
            className="inline-block mt-2 text-xs text-cv-accent hover:underline"
          >
            View on Sepolia Etherscan
          </a>
        </Card>
      </div>

      {/* ERC-20 Token Balances & Allowances */}
      <Card className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-widest text-cv-text-muted">
            Sepolia ERC-20 Tokens &amp; Allowances
          </h2>
          {tokenPositionsStatus === 'loading' && (
            <span className="text-xs text-cv-text-muted">Reading Sepolia contracts...</span>
          )}
        </div>

        {tokenPositionsError && <p className="text-xs text-rose-500">{tokenPositionsError}</p>}

        {tokenNotice && (
          <div
            role="status"
            className={`text-xs font-medium flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-lg border ${
              tokenNotice.type === 'success'
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-700'
                : 'bg-rose-50/70 border-rose-200 text-rose-600'
            }`}
          >
            <span>{tokenNotice.text}</span>
            {tokenNotice.explorerUrl && (
              <a
                href={tokenNotice.explorerUrl}
                target="_blank"
                rel="noreferrer"
                className="font-mono underline font-semibold"
              >
                Sepolia Etherscan
              </a>
            )}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {configuredTokens.map((token) => {
            const pos = tokenPositions?.[token.symbol];
            const hasAllowance = BigInt(pos?.allowanceRaw ?? '0') > 0n;

            return (
              <div
                key={token.symbol}
                className="bg-cv-surface-dark border border-cv-border rounded-xl p-4 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-sm font-bold text-cv-text-primary">{token.symbol}</p>
                    <p className="text-[11px] text-cv-text-muted font-mono">
                      {shortenAddress(token.address)} · {token.decimals} decimals
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleMint(token)}
                    disabled={Boolean(busyTokenAction)}
                    className="px-2.5 py-1 rounded-md border border-cv-accent/30 bg-cv-accent/10 hover:bg-cv-accent/20 text-xs font-semibold text-cv-accent disabled:opacity-50"
                  >
                    {busyTokenAction === `mint-${token.symbol}`
                      ? 'Minting...'
                      : `Get Test ${token.symbol}`}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs font-mono bg-cv-surface border border-cv-border rounded-lg p-2.5">
                  <div>
                    <span className="block text-[11px] font-sans text-cv-text-muted">Balance</span>
                    <span className="font-bold text-cv-text-primary">
                      {pos?.formattedBalance ?? '0'} {token.symbol}
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] font-sans text-cv-text-muted">
                      Approved Allowance
                    </span>
                    <span className="font-bold text-cv-text-primary">
                      {pos?.formattedAllowance ?? '0'} {token.symbol}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder={`Limited ${token.symbol}`}
                    value={approveInputs[token.symbol]}
                    disabled={Boolean(busyTokenAction)}
                    onChange={(e) =>
                      setApproveInputs((prev) => ({ ...prev, [token.symbol]: e.target.value }))
                    }
                    className="flex-1 bg-cv-surface border border-cv-border rounded-lg px-2.5 py-1.5 text-xs font-mono text-cv-text-primary focus:outline-none focus:ring-2 focus:ring-cv-accent"
                  />
                  <button
                    type="button"
                    onClick={() => void handleApprove(token)}
                    disabled={Boolean(busyTokenAction) || !approveInputs[token.symbol].trim()}
                    className="px-3 py-1.5 rounded-lg bg-cv-accent text-white text-xs font-semibold hover:bg-cv-accent/90 disabled:opacity-50"
                  >
                    {busyTokenAction === `approve-${token.symbol}` ? '...' : 'Approve'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleRevoke(token)}
                    disabled={Boolean(busyTokenAction) || !hasAllowance}
                    className="px-2.5 py-1.5 rounded-lg border border-rose-300 text-rose-600 hover:bg-rose-50 text-xs font-semibold disabled:opacity-40"
                  >
                    {busyTokenAction === `revoke-${token.symbol}` ? '...' : 'Revoke'}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </Card>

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
                  <div className="text-[10px] text-cv-text-muted mt-0.5">
                    Filled: {order.filledAmount} cvWETH
                  </div>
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
          {settlementNotice && (
            <p
              role="status"
              className={`text-xs font-medium ${
                settlementNotice.type === 'success' ? 'text-emerald-600' : 'text-rose-500'
              }`}
            >
              {settlementNotice.text}
            </p>
          )}
          {isLoadingActivity && <p className="text-xs text-cv-text-muted">Loading matches...</p>}
          {activityError && <p className="text-xs text-rose-500">{activityError}</p>}
          {!isLoadingActivity && !activityError && myMatches.length === 0 && (
            <p className="text-xs text-cv-text-muted py-4">No matched trades yet.</p>
          )}
          <div className="space-y-2.5">
            {myMatches.map((match) => (
              <div
                key={match.id}
                className="space-y-2 bg-cv-surface-dark border border-cv-border rounded-lg px-3 py-2.5 text-xs font-mono"
              >
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-cv-text-primary">
                      {match.amount} cvWETH @ {match.price} cvUSDC ({match.quoteAmount} cvUSDC)
                    </span>
                    <span className="block text-[10px] font-sans text-cv-text-muted mt-0.5">
                      {match.gasSponsoredEligible
                        ? `Gas Sponsored Eligible (≥ ${match.minSponsoredQuote} cvUSDC)`
                        : `Below ${match.minSponsoredQuote} cvUSDC Relayer Min (Self-Settle)`}
                    </span>
                    {match.settlementTxHash && (
                      <a
                        href={`https://sepolia.etherscan.io/tx/${match.settlementTxHash}`}
                        target="_blank"
                        rel="noreferrer"
                        className="block text-[10px] text-cv-accent hover:underline mt-0.5"
                      >
                        tx: {shortenAddress(match.settlementTxHash)}
                      </a>
                    )}
                  </div>
                  <div className="flex flex-col items-end gap-1">
                    <span className="text-[10px] uppercase tracking-wider px-2 py-0.5 rounded bg-cv-surface text-cv-text-secondary border border-cv-border font-sans font-semibold">
                      {formatSettlementStatus(match.settlementStatus)}
                    </span>
                    {(match.settlementStatus === 'PENDING' ||
                      match.settlementStatus === 'FAILED') &&
                      match.gasSponsoredEligible && (
                        <button
                          type="button"
                          onClick={() => void handleSponsoredSettle(match.id)}
                          disabled={settlingMatchId === match.id}
                          className="text-[11px] font-sans font-semibold text-emerald-700 hover:underline disabled:opacity-50"
                        >
                          {settlingMatchId === match.id ? 'Settling...' : 'Settle via Relayer'}
                        </button>
                      )}
                  </div>
                </div>

                {match.settlementStatus !== 'SETTLED' && (
                  <div className="flex items-center gap-1.5 pt-1 border-t border-cv-border/60">
                    <input
                      type="text"
                      placeholder="0x... Sepolia tx hash to verify"
                      value={verifyHashInputs[match.id] ?? ''}
                      disabled={verifyingMatchId === match.id}
                      onChange={(e) =>
                        setVerifyHashInputs((prev) => ({
                          ...prev,
                          [match.id]: e.target.value,
                        }))
                      }
                      className="flex-1 bg-cv-surface border border-cv-border rounded px-2 py-1 text-[11px] text-cv-text-primary focus:outline-none focus:ring-1 focus:ring-cv-accent"
                    />
                    <button
                      type="button"
                      onClick={() => void handleVerifyTx(match.id)}
                      disabled={
                        verifyingMatchId === match.id || !(verifyHashInputs[match.id] ?? '').trim()
                      }
                      className="px-2 py-1 rounded bg-cv-surface border border-cv-border hover:bg-cv-surface-light text-[11px] font-sans font-semibold text-cv-accent disabled:opacity-40"
                    >
                      {verifyingMatchId === match.id ? 'Checking...' : 'Verify On-Chain'}
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
