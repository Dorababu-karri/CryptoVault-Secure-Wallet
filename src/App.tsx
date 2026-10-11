import { useState, useEffect } from 'react';
import { ethers } from 'ethers';
import { Header } from './components/Header';
import { Button } from './components/Button';
import { WalletDisplay } from './components/WalletDisplay';
import { Card } from './components/Card';
import { hasEncryptedWallet, removeEncryptedWallet, loadEncryptedWallet } from './crypto/walletStorage';
import { decryptWallet } from './crypto/walletEncryption';

interface WalletState {
  address: string;
  mnemonic?: string;
  privateKey: string;
}

export default function App() {
  const [wallet, setWallet] = useState<WalletState | null>(null);
  const [hasSavedWallet, setHasSavedWallet] = useState(false);
  const [unlockPassword, setUnlockPassword] = useState('');
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);

  useEffect(() => {
    if (hasEncryptedWallet()) {
      setHasSavedWallet(true);
    }
  }, []);

  const handleUnlock = async () => {
    if (!unlockPassword) return;
    
    setIsUnlocking(true);
    setUnlockError(null);
    
    try {
      const payload = loadEncryptedWallet();
      if (!payload) throw new Error("No saved wallet data found or corrupted.");
      
      const privateKey = await decryptWallet(payload, unlockPassword);
      
      // Reconstruct wallet to derive address
      const restoredWallet = new ethers.Wallet(privateKey);
      
      setWallet({
        address: restoredWallet.address,
        privateKey: privateKey,
        // mnemonic is not recoverable from private key
      });
      setHasSavedWallet(false); // Hide the unlock screen
    } catch (err) {
      console.error(err);
      setUnlockError("Unable to unlock wallet. Check your password or saved wallet data.");
    } finally {
      setIsUnlocking(false);
      setUnlockPassword(''); // Clear password immediately
    }
  };

  const handleLock = () => {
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
  };

  return (
    <div className="min-h-screen bg-cv-base text-cv-text-primary font-sans selection:bg-cv-accent/20 flex flex-col">
      <Header />

      <main className="flex-1 flex flex-col items-center justify-center p-6 relative">
        {/* Subtle background atmosphere: Deep radial gradients */}
        <div className="absolute top-0 left-1/2 -translate-x-1/2 w-[800px] h-[600px] bg-cv-accent/5 rounded-[100%] blur-[120px] pointer-events-none -z-10"></div>
        <div className="absolute bottom-0 right-0 w-[600px] h-[600px] bg-cv-accent-blue/5 rounded-[100%] blur-[120px] pointer-events-none -z-10"></div>

        {hasSavedWallet && !wallet ? (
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
                // For testing purposes during this milestone, we allow clearing it to generate a new one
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
              <Button variant="outline" className="w-full sm:w-auto min-w-[200px]" disabled>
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
          />
        )}
      </main>
    </div>
  );
}
