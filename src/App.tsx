import { useState } from 'react';
import { ethers } from 'ethers';
import { Header } from './components/Header';
import { Button } from './components/Button';
import { WalletDisplay } from './components/WalletDisplay';

interface WalletState {
  address: string;
  mnemonic: string;
  privateKey: string;
}

export default function App() {
  const [wallet, setWallet] = useState<WalletState | null>(null);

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

        {!wallet ? (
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
              {/* Abstract structural elements representing technical foundation */}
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
          <WalletDisplay address={wallet.address} mnemonic={wallet.mnemonic} privateKey={wallet.privateKey} />
        )}
      </main>
    </div>
  );
}
