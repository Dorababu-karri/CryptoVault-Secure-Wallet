import { useRef, useState } from 'react';
import { ethers } from 'ethers';
import { Header } from './components/layout/Header';
import { Button } from './components/ui/Button';
import { WalletDisplay } from './features/wallet/WalletDisplay';
import { ImportWallet } from './features/wallet/ImportWallet';
import { ExchangeView } from './features/exchange/ExchangeView';
import { PortfolioView } from './features/portfolio/PortfolioView';
import { AiAssistant } from './features/assistant/AiAssistant';
import { Card } from './components/ui/Card';
import { hasEncryptedWallet, removeEncryptedWallet, loadEncryptedWallet } from './crypto/walletStorage';
import { decryptWallet } from './crypto/walletEncryption';
import type { DerivedImportedWallet } from './crypto/walletImport';
import { registerWalletNonBlocking } from './api/users';
import type { WalletRegistrationStatus } from './api/users';
import { fetchSepoliaEthBalanceNonBlocking } from './api/sepoliaRpc';
import type { SepoliaBalanceStatus } from './api/sepoliaRpc';
import {
  approveTokenAllowance,
  fetchWalletTokenPositionsNonBlocking,
  mintTestTokens,
  revokeTokenAllowance,
} from './api/erc20Rpc';
import type {
  TokenPositionsStatus,
  TokenTxResult,
  WalletTokenPosition,
} from './api/erc20Rpc';
import { getNavItem } from './config/navigation';
import type { NavDestination } from './config/navigation';
import type { ConfiguredTestToken, TradingPair } from './contracts/tokens';
import { signCancelOrder, signLimitOrder } from './crypto/orderSigning';

interface WalletState {
  address: string;
  mnemonic?: string;
  privateKey: string;
}

export default function App() {
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [hasSavedWallet, setHasSavedWallet] = useState(() => hasEncryptedWallet());
  const [activePage, setActivePage] = useState<NavDestination>('wallet');
  const [isImporting, setIsImporting] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [registrationStatus, setRegistrationStatus] = useState<WalletRegistrationStatus>('idle');
  const [registrationMessage, setRegistrationMessage] = useState<string | null>(null);
  const [sepoliaBalanceStatus, setSepoliaBalanceStatus] = useState<SepoliaBalanceStatus>('idle');
  const [sepoliaBalanceEth, setSepoliaBalanceEth] = useState<string | null>(null);
  const [sepoliaBalanceError, setSepoliaBalanceError] = useState<string | null>(null);
  const [tokenPositionsStatus, setTokenPositionsStatus] = useState<TokenPositionsStatus>('idle');
  const [tokenPositions, setTokenPositions] = useState<Record<
    ConfiguredTestToken['symbol'],
    WalletTokenPosition
  > | null>(null);
  const [tokenPositionsError, setTokenPositionsError] = useState<string | null>(null);

  const registrationRequestIdRef = useRef(0);
  const balanceRequestIdRef = useRef(0);
  const tokenRequestIdRef = useRef(0);
  const activeAddressRef = useRef<string | null>(null);

  const syncPublicWalletRegistration = async (address: string) => {
    const requestId = ++registrationRequestIdRef.current;
    activeAddressRef.current = address;
    setRegistrationStatus('syncing');
    setRegistrationMessage(null);

    const result = await registerWalletNonBlocking(address);

    if (
      registrationRequestIdRef.current !== requestId ||
      activeAddressRef.current !== address
    ) {
      return;
    }

    if (result.status === 'registered') {
      setRegistrationStatus('registered');
      setRegistrationMessage(null);
    } else {
      setRegistrationStatus('error');
      setRegistrationMessage(result.message);
    }
  };

  const syncSepoliaBalance = async (address: string) => {
    const requestId = ++balanceRequestIdRef.current;
    activeAddressRef.current = address;
    setSepoliaBalanceStatus('loading');
    setSepoliaBalanceError(null);

    const result = await fetchSepoliaEthBalanceNonBlocking(address);

    if (
      balanceRequestIdRef.current !== requestId ||
      activeAddressRef.current !== address
    ) {
      return;
    }

    if (result.status === 'loaded') {
      setSepoliaBalanceStatus('loaded');
      setSepoliaBalanceEth(result.balance.formattedEth);
      setSepoliaBalanceError(null);
    } else if (result.status === 'unconfigured') {
      setSepoliaBalanceStatus('unconfigured');
      setSepoliaBalanceEth(null);
      setSepoliaBalanceError(result.message);
    } else {
      setSepoliaBalanceStatus('error');
      setSepoliaBalanceEth(null);
      setSepoliaBalanceError(result.message);
    }
  };

  const syncTokenPositions = async (address: string) => {
    const requestId = ++tokenRequestIdRef.current;
    activeAddressRef.current = address;
    setTokenPositionsStatus('loading');
    setTokenPositionsError(null);

    const result = await fetchWalletTokenPositionsNonBlocking(address);

    if (
      tokenRequestIdRef.current !== requestId ||
      activeAddressRef.current !== address
    ) {
      return;
    }

    if (result.status === 'loaded') {
      setTokenPositionsStatus('loaded');
      setTokenPositions(result.positions);
      setTokenPositionsError(null);
    } else if (result.status === 'unconfigured') {
      setTokenPositionsStatus('unconfigured');
      setTokenPositions(null);
      setTokenPositionsError(result.message);
    } else {
      setTokenPositionsStatus('error');
      setTokenPositions(null);
      setTokenPositionsError(result.message);
    }
  };

  const handleRetryRegistration = () => {
    if (!wallet || registrationStatus === 'syncing') return;
    void syncPublicWalletRegistration(wallet.address);
  };

  const handleRefreshBalance = () => {
    if (!wallet) return;
    if (sepoliaBalanceStatus !== 'loading') {
      void syncSepoliaBalance(wallet.address);
    }
    if (tokenPositionsStatus !== 'loading') {
      void syncTokenPositions(wallet.address);
    }
  };

  const handleUnlock = async () => {
    if (!unlockPassword) return;
    
    setIsUnlocking(true);
    setUnlockError(null);
    
    try {
      const payload = loadEncryptedWallet();
      if (!payload) throw new Error("No saved wallet data found or corrupted.");
      
      const privateKey = await decryptWallet(payload, unlockPassword);
      const restoredWallet = new ethers.Wallet(privateKey);
      
      setWallet({
        address: restoredWallet.address,
        privateKey: privateKey,
      });
      setHasSavedWallet(false);
      void syncPublicWalletRegistration(restoredWallet.address);
      void syncSepoliaBalance(restoredWallet.address);
      void syncTokenPositions(restoredWallet.address);
    } catch (err) {
      console.error(err);
      setUnlockError("Unable to unlock wallet. Check your password or saved wallet data.");
    } finally {
      setIsUnlocking(false);
      setUnlockPassword('');
    }
  };

  const handleLock = () => {
    registrationRequestIdRef.current += 1;
    balanceRequestIdRef.current += 1;
    tokenRequestIdRef.current += 1;
    activeAddressRef.current = null;
    setRegistrationStatus('idle');
    setRegistrationMessage(null);
    setSepoliaBalanceStatus('idle');
    setSepoliaBalanceEth(null);
    setSepoliaBalanceError(null);
    setTokenPositionsStatus('idle');
    setTokenPositions(null);
    setTokenPositionsError(null);
    setWallet(null);
    if (hasEncryptedWallet()) {
      setHasSavedWallet(true);
    }
  };

  const createWallet = () => {
    const newWallet = ethers.Wallet.createRandom();
    
    setWallet({
      address: newWallet.address,
      mnemonic: newWallet.mnemonic!.phrase,
      privateKey: newWallet.privateKey
    });
    void syncPublicWalletRegistration(newWallet.address);
    void syncSepoliaBalance(newWallet.address);
    void syncTokenPositions(newWallet.address);
  };

  const handleImportComplete = (importedWallet: DerivedImportedWallet) => {
    setWallet({
      address: importedWallet.address,
      privateKey: importedWallet.privateKey,
    });
    setHasSavedWallet(false);
    setIsImporting(false);
    setActivePage('wallet');
    void syncPublicWalletRegistration(importedWallet.address);
    void syncSepoliaBalance(importedWallet.address);
    void syncTokenPositions(importedWallet.address);
  };

  const handleNavigate = (destination: NavDestination) => {
    setActivePage(destination);
    if (destination === 'wallet' && isImporting) {
      setIsImporting(false);
    }
  };

  const handleSignLimitOrder = async (params: {
    pair: TradingPair;
    side: 'BUY' | 'SELL';
    price: string;
    amount: string;
    ttlSeconds?: number;
  }) => {
    if (!wallet) {
      throw new Error('Unlock a wallet before signing an order.');
    }
    return signLimitOrder(wallet.privateKey, {
      walletAddress: wallet.address,
      ...params,
    });
  };

  const handleSignCancelOrder = async (orderId: string) => {
    if (!wallet) {
      throw new Error('Unlock a wallet before signing a cancellation.');
    }
    return signCancelOrder(wallet.privateKey, orderId, wallet.address);
  };

  const handleApproveToken = async (
    token: ConfiguredTestToken,
    humanAmount: string
  ): Promise<TokenTxResult> => {
    if (!wallet) {
      throw new Error('Unlock a wallet before approving token allowance.');
    }
    const result = await approveTokenAllowance(wallet.privateKey, {
      walletAddress: wallet.address,
      token,
      humanAmount,
    });
    void syncSepoliaBalance(wallet.address);
    void syncTokenPositions(wallet.address);
    return result;
  };

  const handleRevokeToken = async (token: ConfiguredTestToken): Promise<TokenTxResult> => {
    if (!wallet) {
      throw new Error('Unlock a wallet before revoking token allowance.');
    }
    const result = await revokeTokenAllowance(wallet.privateKey, {
      walletAddress: wallet.address,
      token,
    });
    void syncSepoliaBalance(wallet.address);
    void syncTokenPositions(wallet.address);
    return result;
  };

  const handleMintTestToken = async (
    token: ConfiguredTestToken,
    humanAmount: string
  ): Promise<TokenTxResult> => {
    if (!wallet) {
      throw new Error('Unlock a wallet before minting test tokens.');
    }
    const result = await mintTestTokens(wallet.privateKey, {
      walletAddress: wallet.address,
      token,
      humanAmount,
    });
    void syncSepoliaBalance(wallet.address);
    void syncTokenPositions(wallet.address);
    return result;
  };

  const activeNavItem = getNavItem(activePage);

  return (
    <div className="min-h-screen bg-cv-base text-cv-text-primary font-sans selection:bg-cv-accent/20 flex flex-col">
      <Header activePage={activePage} onNavigate={handleNavigate} />

      <main className="flex-1 flex flex-col items-center justify-center p-6 relative">
        {/* Subtle background atmosphere: Deep radial gradients */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[800px] h-[600px] bg-cv-accent/5 rounded-[100%] blur-[120px] pointer-events-none -z-10"></div>
        <div className="absolute bottom-0 right-0 w-[600px] h-[600px] bg-cv-accent-blue/5 rounded-[100%] blur-[120px] pointer-events-none -z-10"></div>

        {activePage === 'exchange' ? (
          <ExchangeView
            walletAddress={wallet?.address ?? null}
            sepoliaBalanceEth={sepoliaBalanceEth}
            tokenPositionsStatus={tokenPositionsStatus}
            tokenPositions={tokenPositions}
            tokenPositionsError={tokenPositionsError}
            onRefreshBalances={handleRefreshBalance}
            onApproveToken={handleApproveToken}
            onRevokeToken={handleRevokeToken}
            onMintTestToken={handleMintTestToken}
            onNavigateToWallet={() => handleNavigate('wallet')}
            onSignLimitOrder={handleSignLimitOrder}
            onSignCancelOrder={handleSignCancelOrder}
          />
        ) : activePage === 'portfolio' ? (
          <PortfolioView
            walletAddress={wallet?.address ?? null}
            registrationStatus={registrationStatus}
            sepoliaBalanceStatus={sepoliaBalanceStatus}
            sepoliaBalanceEth={sepoliaBalanceEth}
            sepoliaBalanceError={sepoliaBalanceError}
            tokenPositionsStatus={tokenPositionsStatus}
            tokenPositions={tokenPositions}
            tokenPositionsError={tokenPositionsError}
            onRefreshBalance={handleRefreshBalance}
            onApproveToken={handleApproveToken}
            onRevokeToken={handleRevokeToken}
            onMintTestToken={handleMintTestToken}
            onNavigateToWallet={() => handleNavigate('wallet')}
            onNavigateToExchange={() => handleNavigate('exchange')}
          />
        ) : activePage !== 'wallet' ? (
          <Card className="max-w-lg w-full text-center py-10 animate-in fade-in slide-in-from-bottom-4">
            <span className="inline-block px-3 py-1 rounded-full border border-cv-accent/30 bg-cv-accent/10 text-cv-accent text-xs font-semibold uppercase tracking-widest mb-4">
              Coming Soon
            </span>
            <h2 className="text-2xl font-bold text-cv-text-primary mb-2">{activeNavItem.title}</h2>
            <p className="text-sm text-cv-text-secondary mb-6">{activeNavItem.description}</p>
            {wallet && (
              <p className="text-xs text-cv-text-muted mb-6 font-mono break-all">
                Active wallet preserved in memory: {wallet.address}
              </p>
            )}
            <Button onClick={() => handleNavigate('wallet')} variant="primary">
              Back to Wallet
            </Button>
          </Card>
        ) : isImporting && !wallet ? (
          <ImportWallet
            onImportComplete={handleImportComplete}
            onCancel={() => setIsImporting(false)}
          />
        ) : hasSavedWallet && !wallet ? (
          <Card className="max-w-md w-full text-center py-10 animate-in fade-in slide-in-from-bottom-4">
            <div className="w-16 h-16 mx-auto bg-cv-accent/10 rounded-2xl flex items-center justify-center mb-6 border border-cv-accent/20">
              <svg className="w-8 h-8 text-cv-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
              </svg>
            </div>
            <h2 className="text-2xl font-bold text-cv-text-primary mb-2">Encrypted Wallet Found</h2>
            <p className="text-cv-text-secondary mb-6 text-sm">
              An encrypted wallet is stored safely in this browser.
            </p>

            <div className="flex flex-col gap-3 mb-2">
              <input 
                type="password" 
                placeholder="Enter Password" 
                value={unlockPassword}
                onChange={(e) => setUnlockPassword(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && !isUnlocking) handleUnlock(); }}
                disabled={isUnlocking}
                className="bg-cv-surface border border-cv-border rounded-lg px-4 py-2 text-cv-text-primary focus:outline-none focus:ring-2 focus:ring-cv-accent"
              />
              <Button onClick={handleUnlock} variant="primary" disabled={isUnlocking || !unlockPassword} fullWidth>
                {isUnlocking ? 'Unlocking...' : 'Unlock Wallet'}
              </Button>
            </div>

            {unlockError && (
              <p className="text-sm font-medium text-rose-500 mt-2">{unlockError}</p>
            )}

            <button 
              className="mt-6 text-sm text-cv-text-muted hover:text-rose-600 transition-colors"
              onClick={() => {
                if (confirm('Are you sure you want to remove the saved wallet? You will lose access to it.')) {
                  removeEncryptedWallet();
                  setHasSavedWallet(false);
                }
              }}
            >
              Remove Saved Wallet
            </button>
          </Card>
        ) : !wallet ? (
          <div className="max-w-3xl w-full text-center mt-[-10vh]">
            <h1 className="text-5xl md:text-7xl font-extrabold tracking-tight text-cv-text-primary mb-6 leading-tight">
              Your Assets.<br />
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-cv-accent to-cv-accent-blue">
                Your Keys.<br />
                Your Control.
              </span>
            </h1>
            
            <p className="text-xl md:text-2xl text-cv-text-secondary mb-12 max-w-2xl mx-auto font-light">
              The premium non-custodial hybrid DEX. 
              Trade on Ethereum with uncompromising security and professional performance.
            </p>

            <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
              <Button onClick={createWallet} variant="primary" className="w-full sm:w-auto min-w-[200px]">
                Create New Wallet
              </Button>
              <Button
                onClick={() => setIsImporting(true)}
                variant="outline"
                className="w-full sm:w-auto min-w-[200px]"
              >
                Import Existing
              </Button>
            </div>
            
            <div className="mt-16 flex items-center justify-center gap-8 opacity-60 grayscale">
              <div className="flex flex-col items-center gap-2">
                <div className="w-12 h-1 bg-cv-text-muted rounded-full"></div>
                <span className="text-xs font-semibold tracking-widest uppercase text-cv-text-secondary">Decentralized</span>
              </div>
              <div className="flex flex-col items-center gap-2">
                <div className="w-12 h-1 bg-cv-text-muted rounded-full"></div>
                <span className="text-xs font-semibold tracking-widest uppercase text-cv-text-secondary">Non-Custodial</span>
              </div>
              <div className="flex flex-col items-center gap-2">
                <div className="w-12 h-1 bg-cv-text-muted rounded-full"></div>
                <span className="text-xs font-semibold tracking-widest uppercase text-cv-text-secondary">Performant</span>
              </div>
            </div>
          </div>
        ) : (
          <WalletDisplay 
            address={wallet.address} 
            mnemonic={wallet.mnemonic} 
            privateKey={wallet.privateKey} 
            onWalletSaved={() => setHasSavedWallet(true)}
            onLock={handleLock}
            registrationStatus={registrationStatus}
            registrationMessage={registrationMessage}
            onRetryRegistration={handleRetryRegistration}
            sepoliaBalanceStatus={sepoliaBalanceStatus}
            sepoliaBalanceEth={sepoliaBalanceEth}
            sepoliaBalanceError={sepoliaBalanceError}
            onRefreshBalance={handleRefreshBalance}
          />
        )}
      </main>
      <AiAssistant />
    </div>
  );
}
