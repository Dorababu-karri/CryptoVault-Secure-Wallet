import { useCallback, useEffect, useState } from 'react';
import { ethers } from 'ethers';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import {
  cancelLimitOrder,
  fetchOrderBook,
  fetchWalletReservations,
  placeLimitOrder,
  settleOrderMatchViaRelayer,
} from '../../api/orders';
import type {
  OrderBookSnapshot,
  OrderSide,
  TokenReservationInfo,
} from '../../api/orders';
import type {
  TokenPositionsStatus,
  TokenTxResult,
  WalletTokenPosition,
} from '../../api/erc20Rpc';
import {
  formatSettlementStatus,
  getSettlementContractAddress,
} from '../../contracts/settlement';
import {
  computeQuoteAmountRaw,
  formatQuoteAmountHuman,
  getMarketConfig,
  parseOrderAmountRaw,
  parseOrderPriceRaw,
  stripTrailingZeros,
} from '../../contracts/tokens';
import type { ConfiguredTestToken, TradingPair } from '../../contracts/tokens';
import type {
  SignedCancelOrderPayload,
  SignedLimitOrderPayload,
} from '../../crypto/orderSigning';

interface ExchangeViewProps {
  walletAddress: string | null;
  sepoliaBalanceEth: string | null;
  tokenPositionsStatus: TokenPositionsStatus;
  tokenPositions: Record<ConfiguredTestToken['symbol'], WalletTokenPosition> | null;
  tokenPositionsError: string | null;
  onRefreshBalances: () => void;
  onApproveToken: (token: ConfiguredTestToken, humanAmount: string) => Promise<TokenTxResult>;
  onRevokeToken: (token: ConfiguredTestToken) => Promise<TokenTxResult>;
  onMintTestToken: (token: ConfiguredTestToken, humanAmount: string) => Promise<TokenTxResult>;
  onNavigateToWallet: () => void;
  onSignLimitOrder: (params: {
    pair: TradingPair;
    side: OrderSide;
    price: string;
    amount: string;
    ttlSeconds?: number;
  }) => Promise<SignedLimitOrderPayload>;
  onSignCancelOrder: (orderId: string) => Promise<SignedCancelOrderPayload>;
}

const EXPIRY_OPTIONS = [
  { label: '15m', seconds: 900 },
  { label: '1h', seconds: 3600 },
  { label: '24h', seconds: 86400 },
  { label: '7d', seconds: 604800 },
] as const;

function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

function formatExpiryRemaining(expiryUnix: number): string {
  if (!expiryUnix) return '—';
  const diff = expiryUnix - Math.floor(Date.now() / 1000);
  if (diff <= 0) return 'Expired';
  if (diff < 3600) return `${Math.ceil(diff / 60)}m left`;
  if (diff < 86400) return `${Math.floor(diff / 3600)}h ${Math.floor((diff % 3600) / 60)}m left`;
  return `${Math.floor(diff / 86400)}d ${Math.floor((diff % 86400) / 3600)}h left`;
}

function computeAvailableFormatted(
  totalRawStr: string | undefined,
  reservedRawStr: string | undefined,
  decimals: number
): { raw: bigint; formatted: string } {
  const total = BigInt(totalRawStr ?? '0');
  const reserved = BigInt(reservedRawStr ?? '0');
  const avail = total > reserved ? total - reserved : 0n;
  return {
    raw: avail,
    formatted: stripTrailingZeros(ethers.formatUnits(avail, decimals)),
  };
}

export function ExchangeView({
  walletAddress,
  sepoliaBalanceEth,
  tokenPositionsStatus,
  tokenPositions,
  tokenPositionsError,
  onRefreshBalances,
  onApproveToken,
  onRevokeToken,
  onMintTestToken,
  onNavigateToWallet,
  onSignLimitOrder,
  onSignCancelOrder,
}: ExchangeViewProps) {
  const activePair: TradingPair = 'cvWETH/cvUSDC';
  const market = getMarketConfig(activePair);
  const settlementAddress = getSettlementContractAddress();

  const [book, setBook] = useState<OrderBookSnapshot>({
    pair: activePair,
    bids: [],
    asks: [],
    recentMatches: [],
  });
  const [reservations, setReservations] = useState<Record<
    'cvWETH' | 'cvUSDC',
    TokenReservationInfo
  > | null>(null);
  const [isLoadingBook, setIsLoadingBook] = useState(true);
  const [bookError, setBookError] = useState<string | null>(null);

  const [side, setSide] = useState<OrderSide>('BUY');
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [ttlSeconds, setTtlSeconds] = useState<number>(86400);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [settlingMatchId, setSettlingMatchId] = useState<string | null>(null);
  const [orderNotice, setOrderNotice] = useState<{
    type: 'success' | 'error';
    text: string;
    txHash?: string | null;
  } | null>(null);

  const [approveInputs, setApproveInputs] = useState<Record<'cvWETH' | 'cvUSDC', string>>({
    cvWETH: '',
    cvUSDC: '',
  });
  const [busyTokenAction, setBusyTokenAction] = useState<string | null>(null);
  const [tokenNotice, setTokenNotice] = useState<{
    type: 'success' | 'error';
    text: string;
    explorerUrl?: string;
  } | null>(null);

  const loadBook = useCallback(async () => {
    setIsLoadingBook(true);
    setBookError(null);
    try {
      const [snapshot, resSnap] = await Promise.all([
        fetchOrderBook(activePair),
        walletAddress ? fetchWalletReservations(walletAddress).catch(() => null) : Promise.resolve(null),
      ]);
      setBook(snapshot);
      if (resSnap) {
        setReservations(resSnap);
      }
    } catch (err) {
      setBookError(
        err instanceof Error
          ? err.message
          : 'Order book backend unavailable. Start the API server and verify PostgreSQL migrations.'
      );
    } finally {
      setIsLoadingBook(false);
    }
  }, [activePair, walletAddress]);

  useEffect(() => {
    let cancelled = false;

    Promise.all([
      fetchOrderBook(activePair),
      walletAddress ? fetchWalletReservations(walletAddress).catch(() => null) : Promise.resolve(null),
    ])
      .then(([snapshot, resSnap]) => {
        if (!cancelled) {
          setBook(snapshot);
          setReservations(resSnap);
          setBookError(null);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setBookError(
            err instanceof Error
              ? err.message
              : 'Order book backend unavailable. Start the API server and verify PostgreSQL migrations.'
          );
        }
      })
      .finally(() => {
        if (!cancelled) {
          setIsLoadingBook(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activePair, walletAddress]);

  const handleTokenApprove = async (token: ConfiguredTestToken, customAmount?: string) => {
    if (!walletAddress || busyTokenAction) return;
    const rawAmount = (customAmount ?? approveInputs[token.symbol]).trim();
    if (!rawAmount) {
      setTokenNotice({ type: 'error', text: `Enter a limited ${token.symbol} amount to approve.` });
      return;
    }

    setTokenNotice(null);
    setBusyTokenAction(`approve-${token.symbol}`);
    try {
      const txResult = await onApproveToken(token, rawAmount);
      setApproveInputs((prev) => ({ ...prev, [token.symbol]: '' }));
      setTokenNotice({
        type: 'success',
        text: `Approved ${txResult.formattedAmount} ${token.symbol} for settlement contract.`,
        explorerUrl: txResult.explorerUrl,
      });
    } catch (err) {
      setTokenNotice({
        type: 'error',
        text: err instanceof Error ? err.message : `Unable to approve ${token.symbol}.`,
      });
    } finally {
      setBusyTokenAction(null);
    }
  };

  const handleTokenRevoke = async (token: ConfiguredTestToken) => {
    if (!walletAddress || busyTokenAction) return;

    setTokenNotice(null);
    setBusyTokenAction(`revoke-${token.symbol}`);
    try {
      const txResult = await onRevokeToken(token);
      setTokenNotice({
        type: 'success',
        text: `Revoked ${token.symbol} allowance back to 0 on Sepolia.`,
        explorerUrl: txResult.explorerUrl,
      });
    } catch (err) {
      setTokenNotice({
        type: 'error',
        text: err instanceof Error ? err.message : `Unable to revoke ${token.symbol} allowance.`,
      });
    } finally {
      setBusyTokenAction(null);
    }
  };

  const handleTokenMint = async (token: ConfiguredTestToken) => {
    if (!walletAddress || busyTokenAction) return;
    const defaultMint = token.symbol === 'cvWETH' ? '5' : '5000';

    setTokenNotice(null);
    setBusyTokenAction(`mint-${token.symbol}`);
    try {
      const txResult = await onMintTestToken(token, defaultMint);
      setTokenNotice({
        type: 'success',
        text: `Minted ${txResult.formattedAmount} test ${token.symbol} on Sepolia.`,
        explorerUrl: txResult.explorerUrl,
      });
    } catch (err) {
      setTokenNotice({
        type: 'error',
        text: err instanceof Error ? err.message : `Unable to mint test ${token.symbol}.`,
      });
    } finally {
      setBusyTokenAction(null);
    }
  };

  const handleSubmitOrder = async () => {
    if (!walletAddress || isSubmitting) return;

    setOrderNotice(null);
    setIsSubmitting(true);
    try {
      const signedOrder = await onSignLimitOrder({
        pair: activePair,
        side,
        price: price.trim(),
        amount: amount.trim(),
        ttlSeconds,
      });

      const result = await placeLimitOrder(signedOrder);

      const matchCount = result.matches.length;
      const settledMatch = result.matches.find((m) => m.settlementStatus === 'SETTLED');
      const unsponsoredMatch = result.matches.find(
        (m) => !m.gasSponsoredEligible && m.settlementStatus === 'PENDING'
      );

      let summary: string;
      if (settledMatch) {
        summary = `Matched & Settled On-Chain (Gas Sponsored by Relayer): ${settledMatch.amount} ${market.baseToken.symbol} @ ${settledMatch.price} ${market.quoteToken.symbol}.`;
      } else if (unsponsoredMatch) {
        summary = `Matched off-chain (${unsponsoredMatch.quoteAmount} ${market.quoteToken.symbol}) — below ${unsponsoredMatch.minSponsoredQuote} ${market.quoteToken.symbol} relayer minimum, left Pending.`;
      } else if (matchCount > 0) {
        summary = `Order ${result.order.status.toLowerCase()} with ${matchCount} match${
          matchCount > 1 ? 'es' : ''
        }.`;
      } else {
        summary = `Signed limit ${result.order.side} Order placed in off-chain order book.`;
      }

      setOrderNotice({
        type: 'success',
        text: summary,
        txHash: settledMatch?.settlementTxHash ?? null,
      });
      setPrice('');
      setAmount('');
      await loadBook();
      onRefreshBalances();
    } catch (err) {
      setOrderNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to sign or place limit order.',
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    if (!walletAddress || cancellingId) return;

    setOrderNotice(null);
    setCancellingId(orderId);
    try {
      const signedCancel = await onSignCancelOrder(orderId);
      await cancelLimitOrder(orderId, signedCancel);
      setOrderNotice({
        type: 'success',
        text: 'Order cancelled off-chain with EIP-712 signature (reserved balance released).',
      });
      await loadBook();
    } catch (err) {
      setOrderNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to sign or cancel order.',
      });
    } finally {
      setCancellingId(null);
    }
  };

  const handleSettleMatch = async (matchId: string) => {
    if (settlingMatchId) return;
    setOrderNotice(null);
    setSettlingMatchId(matchId);
    try {
      const settled = await settleOrderMatchViaRelayer(matchId);
      setOrderNotice({
        type: 'success',
        text: `Relayer settled trade on Sepolia (${settled.match.amount} ${market.baseToken.symbol} @ ${settled.match.price} ${market.quoteToken.symbol}).`,
        txHash: settled.match.settlementTxHash,
      });
      await loadBook();
      onRefreshBalances();
    } catch (err) {
      setOrderNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Relayer settlement failed.',
      });
      await loadBook();
    } finally {
      setSettlingMatchId(null);
    }
  };

  const normalizedWallet = walletAddress?.toLowerCase() ?? null;
  const myOpenOrders = normalizedWallet
    ? [...book.bids, ...book.asks].filter((order) => order.walletAddress.toLowerCase() === normalizedWallet)
    : [];

  const bestAsk = book.asks[0]?.price ?? null;
  const bestBid = book.bids[0]?.price ?? null;

  let estimatedTotal = '0';
  let parsedOrderRequiredRaw: bigint | null = null;
  try {
    if (price.trim() && amount.trim()) {
      const amountRaw = parseOrderAmountRaw(amount, market);
      const priceRaw = parseOrderPriceRaw(price, market);
      const quoteRaw = computeQuoteAmountRaw(amountRaw, priceRaw);
      estimatedTotal = formatQuoteAmountHuman(quoteRaw, market);
      parsedOrderRequiredRaw = side === 'BUY' ? quoteRaw : amountRaw;
    }
  } catch {
    estimatedTotal = '0';
    parsedOrderRequiredRaw = null;
  }

  const spendToken = side === 'BUY' ? market.quoteToken : market.baseToken;
  const spendPos = tokenPositions?.[spendToken.symbol];
  const spendReservedRawStr = reservations?.[spendToken.symbol]?.reservedRaw ?? '0';
  const availBalance = computeAvailableFormatted(
    spendPos?.balanceRaw,
    spendReservedRawStr,
    spendToken.decimals
  );
  const availAllowance = computeAvailableFormatted(
    spendPos?.allowanceRaw,
    spendReservedRawStr,
    spendToken.decimals
  );

  const needsMoreBalance =
    tokenPositionsStatus === 'loaded' &&
    parsedOrderRequiredRaw !== null &&
    parsedOrderRequiredRaw > 0n &&
    availBalance.raw < parsedOrderRequiredRaw;

  const needsMoreAllowance =
    tokenPositionsStatus === 'loaded' &&
    parsedOrderRequiredRaw !== null &&
    parsedOrderRequiredRaw > 0n &&
    !needsMoreBalance &&
    availAllowance.raw < parsedOrderRequiredRaw;

  const exactApprovalTargetHuman =
    parsedOrderRequiredRaw !== null
      ? stripTrailingZeros(
          ethers.formatUnits(
            BigInt(spendReservedRawStr) + parsedOrderRequiredRaw,
            spendToken.decimals
          )
        )
      : '0';

  return (
    <div className="w-full max-w-5xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold text-cv-text-primary">
              {market.baseToken.symbol} / {market.quoteToken.symbol} Order Book
            </h1>
            <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold border border-cv-accent/30 bg-cv-accent/10 text-cv-accent">
              EIP-712 On-Chain Format · Sepolia
            </span>
            {book.relayer?.enabled && (
              <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold border border-emerald-500/30 bg-emerald-500/10 text-emerald-700">
                Gas Relayer Active · Min {book.relayer.minSponsoredQuote} {market.quoteToken.symbol}
              </span>
            )}
          </div>
          <p className="text-xs text-cv-text-secondary mt-1 font-mono">
            Settlement: {shortenAddress(settlementAddress)} · {market.baseToken.symbol}:{' '}
            {shortenAddress(market.baseToken.address)} · {market.quoteToken.symbol}:{' '}
            {shortenAddress(market.quoteToken.address)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {walletAddress && (
            <Button onClick={onRefreshBalances} variant="outline" disabled={tokenPositionsStatus === 'loading'}>
              {tokenPositionsStatus === 'loading' ? 'Syncing Chain...' : 'Refresh Balances'}
            </Button>
          )}
          <Button
            onClick={() => void loadBook()}
            variant="secondary"
            disabled={isLoadingBook}
          >
            {isLoadingBook ? 'Refreshing...' : 'Refresh Book'}
          </Button>
        </div>
      </div>

      {/* Sepolia ERC-20 Balances, Reservations & Limited Approvals */}
      {walletAddress && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-cv-border pb-2.5">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-widest text-cv-text-muted">
                Sepolia Token Balances, Reservations &amp; Limited Approvals
              </h2>
              <p className="text-[11px] text-cv-text-secondary mt-0.5">
                Tokens remain in your wallet. Approve only the limited amount you plan to trade (Gas ETH:{' '}
                <span className="font-mono font-semibold">{sepoliaBalanceEth ?? '0'} ETH</span>).
              </p>
            </div>
          </div>

          {tokenPositionsError && (
            <p className="text-xs text-rose-500">{tokenPositionsError}</p>
          )}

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
                  View on Sepolia Etherscan
                </a>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {[market.baseToken, market.quoteToken].map((token) => {
              const pos = tokenPositions?.[token.symbol];
              const resInfo = reservations?.[token.symbol];
              const avail = computeAvailableFormatted(
                pos?.balanceRaw,
                resInfo?.reservedRaw,
                token.decimals
              );
              const hasAllowance = BigInt(pos?.allowanceRaw ?? '0') > 0n;

              return (
                <div
                  key={token.symbol}
                  className="bg-cv-surface-dark border border-cv-border rounded-xl p-3.5 space-y-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-sm font-bold text-cv-text-primary">{token.symbol}</span>
                      <span className="text-[11px] text-cv-text-muted ml-2 font-mono">
                        {shortenAddress(token.address)}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleTokenMint(token)}
                      disabled={Boolean(busyTokenAction)}
                      className="px-2.5 py-1 rounded-md border border-cv-accent/30 bg-cv-accent/10 hover:bg-cv-accent/20 text-[11px] font-semibold text-cv-accent disabled:opacity-50"
                    >
                      {busyTokenAction === `mint-${token.symbol}`
                        ? 'Minting...'
                        : `Get Test ${token.symbol}`}
                    </button>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-[11px] font-mono bg-cv-surface border border-cv-border/70 rounded-lg p-2">
                    <div>
                      <span className="block text-cv-text-muted font-sans">On-Chain</span>
                      <span className="font-semibold text-cv-text-primary">
                        {pos?.formattedBalance ?? '0'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-cv-text-muted font-sans">Reserved</span>
                      <span className="font-semibold text-amber-600">
                        {resInfo?.formattedReserved ?? '0'}
                      </span>
                    </div>
                    <div>
                      <span className="block text-cv-text-muted font-sans">Available</span>
                      <span className="font-semibold text-emerald-600">{avail.formatted}</span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono">
                    <span className="text-cv-text-secondary font-sans">Approved Allowance:</span>
                    <span className="font-semibold text-cv-text-primary">
                      {pos?.formattedAllowance ?? '0'} {token.symbol}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={`Approve ${token.symbol} amount`}
                      placeholder={`Limited ${token.symbol} amount`}
                      value={approveInputs[token.symbol]}
                      disabled={Boolean(busyTokenAction)}
                      onChange={(e) =>
                        setApproveInputs((prev) => ({
                          ...prev,
                          [token.symbol]: e.target.value,
                        }))
                      }
                      className="flex-1 bg-cv-surface border border-cv-border rounded-lg px-2.5 py-1.5 text-xs font-mono text-cv-text-primary focus:outline-none focus:ring-2 focus:ring-cv-accent"
                    />
                    <button
                      type="button"
                      onClick={() => void handleTokenApprove(token)}
                      disabled={Boolean(busyTokenAction) || !approveInputs[token.symbol].trim()}
                      className="px-3 py-1.5 rounded-lg bg-cv-accent text-white text-xs font-semibold hover:bg-cv-accent/90 disabled:opacity-50"
                    >
                      {busyTokenAction === `approve-${token.symbol}` ? 'Approving...' : 'Approve'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleTokenRevoke(token)}
                      disabled={Boolean(busyTokenAction) || !hasAllowance}
                      className="px-2.5 py-1.5 rounded-lg border border-rose-300 text-rose-600 hover:bg-rose-50 text-xs font-semibold disabled:opacity-40"
                    >
                      {busyTokenAction === `revoke-${token.symbol}` ? 'Revoking...' : 'Revoke'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {bookError && (
        <Card className="p-4 border-rose-200 bg-rose-50/70">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-rose-700">
              {bookError}
            </p>
            <Button onClick={() => void loadBook()} variant="outline">
              Retry
            </Button>
          </div>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Order Book & Recent Matches */}
        <Card className="lg:col-span-7 space-y-6">
          <div className="flex items-center justify-between border-b border-cv-border pb-3">
            <h2 className="text-sm font-semibold uppercase tracking-widest text-cv-text-muted">
              Live Order Book
            </h2>
            <span className="text-xs font-mono text-cv-text-secondary">
              {bestBid && bestAsk ? `Bid ${bestBid} / Ask ${bestAsk}` : 'No active spread'}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Asks (Sell) */}
            <div>
              <div className="flex items-center justify-between text-xs font-semibold text-rose-600 uppercase tracking-wider mb-2">
                <span>Asks (Sell)</span>
                <span>Price / Rem.</span>
              </div>
              <div className="space-y-1.5 min-h-[140px] bg-cv-surface-dark border border-cv-border rounded-xl p-3">
                {book.asks.length === 0 ? (
                  <p className="text-xs text-cv-text-muted text-center py-8">No open sell orders</p>
                ) : (
                  book.asks.slice(0, 8).map((ask) => (
                    <div
                      key={ask.id}
                      className="flex items-center justify-between text-xs font-mono py-1 px-2 rounded bg-rose-50/60 text-cv-text-primary"
                    >
                      <span className="text-rose-600 font-semibold">{ask.price}</span>
                      <span>
                        {ask.remainingAmount} {market.baseToken.symbol}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Bids (Buy) */}
            <div>
              <div className="flex items-center justify-between text-xs font-semibold text-emerald-600 uppercase tracking-wider mb-2">
                <span>Bids (Buy)</span>
                <span>Price / Rem.</span>
              </div>
              <div className="space-y-1.5 min-h-[140px] bg-cv-surface-dark border border-cv-border rounded-xl p-3">
                {book.bids.length === 0 ? (
                  <p className="text-xs text-cv-text-muted text-center py-8">No open buy orders</p>
                ) : (
                  book.bids.slice(0, 8).map((bid) => (
                    <div
                      key={bid.id}
                      className="flex items-center justify-between text-xs font-mono py-1 px-2 rounded bg-emerald-50/60 text-cv-text-primary"
                    >
                      <span className="text-emerald-600 font-semibold">{bid.price}</span>
                      <span>
                        {bid.remainingAmount} {market.baseToken.symbol}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Recent Matches */}
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-widest text-cv-text-muted mb-2">
              Recent Matches &amp; On-Chain Settlement
            </h3>
            <div className="bg-cv-surface-dark border border-cv-border rounded-xl p-3 space-y-2 max-h-52 overflow-y-auto">
              {book.recentMatches.length === 0 ? (
                <p className="text-xs text-cv-text-muted text-center py-4">
                  No matches executed yet.
                </p>
              ) : (
                book.recentMatches.map((match) => (
                  <div
                    key={match.id}
                    className="space-y-1 text-xs font-mono py-2 px-2.5 rounded-lg bg-cv-surface border border-cv-border/60"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-cv-accent">
                        {match.amount} {market.baseToken.symbol} @ {match.price}{' '}
                        {market.quoteToken.symbol} ({match.quoteAmount} {market.quoteToken.symbol})
                      </span>
                      <span
                        className={`text-[10px] font-sans font-semibold px-2 py-0.5 rounded border ${
                          match.settlementStatus === 'SETTLED'
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                            : match.settlementStatus === 'FAILED'
                              ? 'bg-rose-50 text-rose-600 border-rose-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {formatSettlementStatus(match.settlementStatus)}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-cv-text-muted">
                      <span>
                        {shortenAddress(match.buyerAddress)} ⇄ {shortenAddress(match.sellerAddress)}{' '}
                        ·{' '}
                        {match.gasSponsoredEligible
                          ? 'Gas Sponsored'
                          : `< ${match.minSponsoredQuote} ${market.quoteToken.symbol} Min`}
                      </span>
                      <div className="flex items-center gap-2">
                        {match.settlementTxHash && (
                          <a
                            href={`https://sepolia.etherscan.io/tx/${match.settlementTxHash}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-cv-accent hover:underline font-semibold"
                          >
                            tx: {shortenAddress(match.settlementTxHash)}
                          </a>
                        )}
                        {(match.settlementStatus === 'PENDING' ||
                          match.settlementStatus === 'FAILED') &&
                          match.gasSponsoredEligible && (
                            <button
                              type="button"
                              onClick={() => void handleSettleMatch(match.id)}
                              disabled={settlingMatchId === match.id}
                              className="font-sans font-semibold text-emerald-700 hover:underline disabled:opacity-50"
                            >
                              {settlingMatchId === match.id ? 'Settling...' : 'Settle Now'}
                            </button>
                          )}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </Card>

        {/* Place Limit Order & My Open Orders */}
        <Card className="lg:col-span-5 space-y-5">
          <div className="border-b border-cv-border pb-3">
            <h2 className="text-sm font-semibold uppercase tracking-widest text-cv-text-muted">
              Place Limit Order
            </h2>
          </div>

          {!walletAddress ? (
            <div className="bg-cv-surface-dark border border-cv-border rounded-xl p-5 text-center space-y-4">
              <p className="text-sm text-cv-text-secondary">
                Unlock, create, or import a local wallet to submit or cancel off-chain orders.
              </p>
              <Button onClick={onNavigateToWallet} variant="primary" fullWidth>
                Go to Wallet
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="text-xs text-cv-text-muted font-mono">
                Active maker: <span className="text-cv-text-primary">{shortenAddress(walletAddress)}</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setSide('BUY');
                    setOrderNotice(null);
                  }}
                  className={`py-2 rounded-lg text-sm font-semibold border transition-colors ${
                    side === 'BUY'
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-cv-surface text-cv-text-secondary border-cv-border hover:bg-cv-surface-light'
                  }`}
                >
                  Buy {market.baseToken.symbol}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSide('SELL');
                    setOrderNotice(null);
                  }}
                  className={`py-2 rounded-lg text-sm font-semibold border transition-colors ${
                    side === 'SELL'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-cv-surface text-cv-text-secondary border-cv-border hover:bg-cv-surface-light'
                  }`}
                >
                  Sell {market.baseToken.symbol}
                </button>
              </div>

              <div>
                <label
                  htmlFor="order-price-input"
                  className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-1.5"
                >
                  Limit Price ({market.quoteToken.symbol})
                </label>
                <input
                  id="order-price-input"
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 2500.00"
                  value={price}
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setPrice(e.target.value);
                    if (orderNotice) setOrderNotice(null);
                  }}
                  className="w-full bg-cv-surface border border-cv-border rounded-lg px-3 py-2 font-mono text-sm text-cv-text-primary focus:outline-none focus:ring-2 focus:ring-cv-accent"
                />
              </div>

              <div>
                <label
                  htmlFor="order-amount-input"
                  className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-1.5"
                >
                  Amount ({market.baseToken.symbol})
                </label>
                <input
                  id="order-amount-input"
                  type="text"
                  inputMode="decimal"
                  placeholder="e.g. 0.5"
                  value={amount}
                  disabled={isSubmitting}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    if (orderNotice) setOrderNotice(null);
                  }}
                  className="w-full bg-cv-surface border border-cv-border rounded-lg px-3 py-2 font-mono text-sm text-cv-text-primary focus:outline-none focus:ring-2 focus:ring-cv-accent"
                />
              </div>

              {/* Order Expiry Selector */}
              <div>
                <span className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-1.5">
                  Order Expiry
                </span>
                <div className="grid grid-cols-4 gap-1.5">
                  {EXPIRY_OPTIONS.map((opt) => (
                    <button
                      key={opt.seconds}
                      type="button"
                      onClick={() => setTtlSeconds(opt.seconds)}
                      disabled={isSubmitting}
                      className={`py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                        ttlSeconds === opt.seconds
                          ? 'bg-cv-accent text-white border-cv-accent'
                          : 'bg-cv-surface text-cv-text-secondary border-cv-border hover:bg-cv-surface-light'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1 text-xs text-cv-text-secondary bg-cv-surface-dark border border-cv-border rounded-lg px-3 py-2 font-mono">
                <div className="flex items-center justify-between">
                  <span>Est. Total</span>
                  <span>
                    {estimatedTotal} {market.quoteToken.symbol}
                  </span>
                </div>
                {tokenPositionsStatus === 'loaded' && (
                  <>
                    <div className="flex items-center justify-between text-[11px] text-cv-text-muted">
                      <span>Available {spendToken.symbol}</span>
                      <span>{availBalance.formatted}</span>
                    </div>
                    <div className="flex items-center justify-between text-[11px] text-cv-text-muted">
                      <span>Available Allowance</span>
                      <span>{availAllowance.formatted}</span>
                    </div>
                  </>
                )}
              </div>

              {needsMoreBalance && (
                <p className="text-xs text-rose-500">
                  Insufficient available {spendToken.symbol} balance for this order (mint or free reserved orders first).
                </p>
              )}

              {needsMoreAllowance && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-2.5 space-y-2">
                  <p className="text-xs text-amber-800">
                    Limited settlement approval needed: approve at least{' '}
                    <span className="font-mono font-semibold">
                      {exactApprovalTargetHuman} {spendToken.symbol}
                    </span>{' '}
                    before placing this order.
                  </p>
                  <Button
                    onClick={() => void handleTokenApprove(spendToken, exactApprovalTargetHuman)}
                    variant="secondary"
                    disabled={Boolean(busyTokenAction)}
                    fullWidth
                  >
                    {busyTokenAction === `approve-${spendToken.symbol}`
                      ? `Approving ${spendToken.symbol}...`
                      : `Approve Exact ${exactApprovalTargetHuman} ${spendToken.symbol}`}
                  </Button>
                </div>
              )}

              {orderNotice && (
                <div
                  role="status"
                  className={`text-xs font-medium space-y-1 ${
                    orderNotice.type === 'success' ? 'text-emerald-600' : 'text-rose-500'
                  }`}
                >
                  <p>{orderNotice.text}</p>
                  {orderNotice.txHash && (
                    <a
                      href={`https://sepolia.etherscan.io/tx/${orderNotice.txHash}`}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-block font-mono underline font-semibold"
                    >
                      Verify Settlement Tx on Sepolia Etherscan ({shortenAddress(orderNotice.txHash)})
                    </a>
                  )}
                </div>
              )}

              <Button
                onClick={() => void handleSubmitOrder()}
                variant="primary"
                disabled={
                  isSubmitting ||
                  !price.trim() ||
                  !amount.trim() ||
                  needsMoreBalance ||
                  needsMoreAllowance
                }
                fullWidth
              >
                {isSubmitting
                  ? 'Verifying & Matching...'
                  : side === 'BUY'
                    ? `Sign & Place Buy ${market.baseToken.symbol}`
                    : `Sign & Place Sell ${market.baseToken.symbol}`}
              </Button>

              <p className="text-[11px] text-cv-text-muted">
                Backend verifies your Sepolia ERC-20 balance, settlement allowance, open-order reservations, and expiry before accepting any order.
              </p>

              {/* Active Maker Open Orders */}
              <div className="border-t border-cv-border pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-widest text-cv-text-muted mb-2">
                  My Open Orders ({myOpenOrders.length})
                </h3>
                {myOpenOrders.length === 0 ? (
                  <p className="text-xs text-cv-text-muted">No open orders for this address.</p>
                ) : (
                  <div className="space-y-2 max-h-44 overflow-y-auto">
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
                              {order.remainingAmount}/{order.amount} @ {order.price}
                            </span>
                          </div>
                          <div className="text-[10px] text-cv-text-muted mt-0.5">
                            Filled: {order.filledAmount} {market.baseToken.symbol} ·{' '}
                            {formatExpiryRemaining(order.expiry)}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleCancelOrder(order.id)}
                          disabled={cancellingId === order.id}
                          className="text-rose-600 hover:underline font-sans font-semibold disabled:opacity-50"
                        >
                          {cancellingId === order.id ? 'Cancelling...' : 'Cancel'}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
