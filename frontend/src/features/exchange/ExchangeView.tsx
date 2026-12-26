import { useCallback, useEffect, useState } from 'react';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { cancelLimitOrder, fetchOrderBook, placeLimitOrder } from '../../api/orders';
import type { OrderBookSnapshot, OrderSide } from '../../api/orders';
import { getSettlementContractAddress } from '../../contracts/settlement';
import {
  computeQuoteAmountRaw,
  formatQuoteAmountHuman,
  getMarketConfig,
  parseOrderAmountRaw,
  parseOrderPriceRaw,
} from '../../contracts/tokens';
import type { TradingPair } from '../../contracts/tokens';
import type {
  SignedCancelOrderPayload,
  SignedLimitOrderPayload,
} from '../../crypto/orderSigning';

interface ExchangeViewProps {
  walletAddress: string | null;
  onNavigateToWallet: () => void;
  onSignLimitOrder: (params: {
    pair: TradingPair;
    side: OrderSide;
    price: string;
    amount: string;
  }) => Promise<SignedLimitOrderPayload>;
  onSignCancelOrder: (orderId: string) => Promise<SignedCancelOrderPayload>;
}

function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

export function ExchangeView({
  walletAddress,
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
  const [isLoadingBook, setIsLoadingBook] = useState(true);
  const [bookError, setBookError] = useState<string | null>(null);

  const [side, setSide] = useState<OrderSide>('BUY');
  const [price, setPrice] = useState('');
  const [amount, setAmount] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [cancellingId, setCancellingId] = useState<string | null>(null);
  const [orderNotice, setOrderNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(
    null
  );

  const loadBook = useCallback(async () => {
    setIsLoadingBook(true);
    setBookError(null);
    try {
      const snapshot = await fetchOrderBook(activePair);
      setBook(snapshot);
    } catch (err) {
      setBookError(
        err instanceof Error
          ? err.message
          : 'Order book backend unavailable. Start the API server and verify PostgreSQL migrations.'
      );
    } finally {
      setIsLoadingBook(false);
    }
  }, [activePair]);

  useEffect(() => {
    let cancelled = false;

    fetchOrderBook(activePair)
      .then((snapshot) => {
        if (!cancelled) {
          setBook(snapshot);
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
  }, [activePair]);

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
      });

      const result = await placeLimitOrder(signedOrder);

      const matchCount = result.matches.length;
      const summary =
        matchCount > 0
          ? `Signed contract Order ${result.order.status.toLowerCase()} with ${matchCount} off-chain match${
              matchCount > 1 ? 'es' : ''
            } (seller's price).`
          : `Signed limit ${result.order.side} Order placed in off-chain order book.`;

      setOrderNotice({ type: 'success', text: summary });
      setPrice('');
      setAmount('');
      await loadBook();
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
        text: 'Order cancelled off-chain with EIP-712 signature (zero gas).',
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

  const normalizedWallet = walletAddress?.toLowerCase() ?? null;
  const myOpenOrders = normalizedWallet
    ? [...book.bids, ...book.asks].filter((order) => order.walletAddress.toLowerCase() === normalizedWallet)
    : [];

  const bestAsk = book.asks[0]?.price ?? null;
  const bestBid = book.bids[0]?.price ?? null;

  let estimatedTotal = '0';
  try {
    if (price.trim() && amount.trim()) {
      const amountRaw = parseOrderAmountRaw(amount, market);
      const priceRaw = parseOrderPriceRaw(price, market);
      const quoteRaw = computeQuoteAmountRaw(amountRaw, priceRaw);
      estimatedTotal = formatQuoteAmountHuman(quoteRaw, market);
    }
  } catch {
    estimatedTotal = '0';
  }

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
          </div>
          <p className="text-xs text-cv-text-secondary mt-1 font-mono">
            Settlement: {shortenAddress(settlementAddress)} · {market.baseToken.symbol}:{' '}
            {shortenAddress(market.baseToken.address)} · {market.quoteToken.symbol}:{' '}
            {shortenAddress(market.quoteToken.address)}
          </p>
        </div>

        <Button
          onClick={() => void loadBook()}
          variant="secondary"
          disabled={isLoadingBook}
        >
          {isLoadingBook ? 'Refreshing...' : 'Refresh Book'}
        </Button>
      </div>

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
              Recent Off-Chain Matches (Seller&apos;s Price)
            </h3>
            <div className="bg-cv-surface-dark border border-cv-border rounded-xl p-3 space-y-1.5 max-h-40 overflow-y-auto">
              {book.recentMatches.length === 0 ? (
                <p className="text-xs text-cv-text-muted text-center py-4">
                  No off-chain matches executed yet.
                </p>
              ) : (
                book.recentMatches.map((match) => (
                  <div
                    key={match.id}
                    className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono py-1 px-2 rounded bg-cv-surface border border-cv-border/60"
                  >
                    <span className="font-semibold text-cv-accent">
                      {match.price} {market.quoteToken.symbol}
                    </span>
                    <span>
                      {match.amount} {market.baseToken.symbol}
                    </span>
                    <span className="text-cv-text-muted">
                      {shortenAddress(match.buyerAddress)} ⇄ {shortenAddress(match.sellerAddress)}
                    </span>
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

              <div className="flex items-center justify-between text-xs text-cv-text-secondary bg-cv-surface-dark border border-cv-border rounded-lg px-3 py-2 font-mono">
                <span>Est. Total</span>
                <span>
                  {estimatedTotal} {market.quoteToken.symbol}
                </span>
              </div>

              {orderNotice && (
                <p
                  role="status"
                  className={`text-xs font-medium ${
                    orderNotice.type === 'success' ? 'text-emerald-600' : 'text-rose-500'
                  }`}
                >
                  {orderNotice.text}
                </p>
              )}

              <Button
                onClick={() => void handleSubmitOrder()}
                variant="primary"
                disabled={isSubmitting || !price.trim() || !amount.trim()}
                fullWidth
              >
                {isSubmitting
                  ? 'Signing & Matching...'
                  : side === 'BUY'
                    ? `Sign & Place Buy ${market.baseToken.symbol}`
                    : `Sign & Place Sell ${market.baseToken.symbol}`}
              </Button>

              <p className="text-[11px] text-cv-text-muted">
                Signed locally using the exact Sepolia settlement contract EIP-712 Order struct. Private keys never leave your device.
              </p>

              {/* Active Maker Open Orders */}
              <div className="border-t border-cv-border pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-widest text-cv-text-muted mb-2">
                  My Open Orders ({myOpenOrders.length})
                </h3>
                {myOpenOrders.length === 0 ? (
                  <p className="text-xs text-cv-text-muted">No open orders for this address.</p>
                ) : (
                  <div className="space-y-2 max-h-40 overflow-y-auto">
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
                            {order.remainingAmount}/{order.amount} @ {order.price}
                          </span>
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
