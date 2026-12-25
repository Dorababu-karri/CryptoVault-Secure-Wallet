import { useState } from 'react';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { encryptWallet, decryptWallet } from '../../crypto/walletEncryption';
import type { EncryptedWallet } from '../../crypto/walletEncryption';
import { saveEncryptedWallet } from '../../crypto/walletStorage';
import type { WalletRegistrationStatus } from '../../api/users';
import type { SepoliaBalanceStatus } from '../../api/sepoliaRpc';

interface WalletDisplayProps {
  address: string;
  mnemonic?: string;
  privateKey: string;
  onWalletSaved: () => void;
  onLock: () => void;
  registrationStatus?: WalletRegistrationStatus;
  registrationMessage?: string | null;
  onRetryRegistration?: () => void;
  sepoliaBalanceStatus?: SepoliaBalanceStatus;
  sepoliaBalanceEth?: string | null;
  sepoliaBalanceError?: string | null;
  onRefreshBalance?: () => void;
}

export function WalletDisplay({
  address,
  mnemonic,
  privateKey,
  onWalletSaved,
  onLock,
  registrationStatus = 'idle',
  registrationMessage = null,
  onRetryRegistration,
  sepoliaBalanceStatus = 'idle',
  sepoliaBalanceEth = null,
  sepoliaBalanceError = null,
  onRefreshBalance,
}: WalletDisplayProps) {
  const words = mnemonic ? mnemonic.split(' ') : [];
  const [password, setPassword] = useState('');
  const [encryptionStatus, setEncryptionStatus] = useState<string | null>(null);
  const [encryptedData, setEncryptedData] = useState<EncryptedWallet | null>(null);

  const handleEncrypt = async () => {
    if (!password) {
      setEncryptionStatus('⚠️ Please enter a password.');
      return;
    }
    
    try {
      setEncryptionStatus('Encrypting wallet... (PBKDF2 600,000 iterations)');
      const encrypted = await encryptWallet(privateKey, password);
      
      saveEncryptedWallet(encrypted);
      
      setEncryptedData(encrypted);
      setEncryptionStatus('✅ Wallet successfully encrypted and saved securely!');
      
      // Notify parent to update state
      onWalletSaved();
    } catch (error) {
      console.error(error);
      setEncryptionStatus('❌ Encryption or storage failed.');
    }
  };

  const handleDecrypt = async () => {
    if (!encryptedData || !password) return;
    
    try {
      setEncryptionStatus('Decrypting wallet...');
      const decryptedPk = await decryptWallet(encryptedData, password);
      
      if (decryptedPk === privateKey) {
        setEncryptionStatus('✅ Decryption successful! Private key matches perfectly.');
      } else {
        setEncryptionStatus('❌ Decryption successful but key mismatch (should never happen).');
      }
    } catch (error) {
      console.error(error);
      setEncryptionStatus('❌ Decryption failed! (Wrong password?)');
    }
  };

  return (
    <Card className="w-full max-w-2xl mx-auto mt-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex flex-col items-center mb-8">
        <div className="w-12 h-12 rounded-full bg-emerald-500/10 flex items-center justify-center mb-4 border border-emerald-500/20">
          <svg className="w-6 h-6 text-emerald-500" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
          </svg>
        </div>
        <h2 className="text-2xl font-bold text-cv-text-primary">
          {mnemonic ? 'Wallet Created' : 'Wallet Unlocked'}
        </h2>
        <p className="text-cv-text-secondary mt-1">
          {mnemonic ? 'Your non-custodial Ethereum wallet is ready.' : 'Your non-custodial Ethereum wallet is active.'}
        </p>
      </div>

      <div className="space-y-6">
        {/* Address Section */}
        <div>
          <label className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-2">
            Ethereum Address
          </label>
          <div className="bg-cv-surface-dark border border-cv-border rounded-xl p-4 font-mono text-sm text-cv-text-primary break-all shadow-inner">
            {address}
          </div>
          {registrationStatus === 'syncing' && (
            <p className="mt-2 text-xs text-cv-text-muted">
              Registering public address with backend...
            </p>
          )}
          {registrationStatus === 'registered' && (
            <p className="mt-2 text-xs text-emerald-600">
              Public address registered (unverified public record).
            </p>
          )}
          {registrationStatus === 'error' && (
            <div className="mt-2 flex items-center justify-between gap-2 text-xs text-cv-text-secondary">
              <span>{registrationMessage ?? 'Backend unavailable — wallet remains active locally.'}</span>
              {onRetryRegistration && (
                <button
                  type="button"
                  onClick={onRetryRegistration}
                  className="font-semibold text-cv-accent hover:underline shrink-0"
                >
                  Retry
                </button>
              )}
            </div>
          )}
        </div>

        {/* Sepolia Read-Only ETH Balance Section */}
        <div className="bg-cv-surface-dark border border-cv-border rounded-xl p-4 flex items-center justify-between gap-4">
          <div>
            <span className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-1">
              Sepolia Testnet Balance
            </span>
            {sepoliaBalanceStatus === 'loading' && (
              <p className="text-sm text-cv-text-secondary">Fetching balance via JSON-RPC...</p>
            )}
            {sepoliaBalanceStatus === 'loaded' && (
              <p className="text-lg font-bold font-mono text-cv-text-primary">
                {sepoliaBalanceEth ?? '0'} ETH
              </p>
            )}
            {sepoliaBalanceStatus === 'unconfigured' && (
              <p className="text-xs text-cv-text-secondary">
                {sepoliaBalanceError ?? 'Balance unavailable — set VITE_SEPOLIA_RPC_URL to enable Sepolia RPC reads.'}
              </p>
            )}
            {sepoliaBalanceStatus === 'error' && (
              <p className="text-xs text-cv-text-secondary">
                {sepoliaBalanceError ?? 'Sepolia RPC unavailable — balance not loaded.'}
              </p>
            )}
            {sepoliaBalanceStatus === 'idle' && (
              <p className="text-sm font-mono text-cv-text-muted">—</p>
            )}
          </div>
          {onRefreshBalance && sepoliaBalanceStatus !== 'unconfigured' && (
            <button
              type="button"
              onClick={onRefreshBalance}
              disabled={sepoliaBalanceStatus === 'loading'}
              className="px-3 py-1.5 rounded-lg border border-cv-border bg-cv-surface hover:bg-cv-surface-light text-xs font-semibold text-cv-accent disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
            >
              {sepoliaBalanceStatus === 'loading'
                ? 'Checking...'
                : sepoliaBalanceStatus === 'error'
                  ? 'Retry'
                  : 'Refresh'}
            </button>
          )}
        </div>

        {/* Security / Recovery Phrase Section */}
        {mnemonic ? (
          <div className="bg-rose-50 border border-rose-200 rounded-xl p-5">
            <div className="flex items-center gap-2 mb-4">
              <svg className="w-5 h-5 text-rose-600" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
              </svg>
              <h3 className="text-sm font-semibold text-rose-700 uppercase tracking-widest">
                Secret Recovery Phrase
              </h3>
            </div>
            
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {words.map((word, index) => (
                <div key={index} className="bg-cv-surface border border-cv-border px-3 py-2.5 rounded-lg flex items-center gap-3 shadow-sm">
                  <span className="text-cv-text-muted text-xs font-mono select-none">
                    {(index + 1).toString().padStart(2, '0')}
                  </span>
                  <span className="font-mono text-cv-text-primary font-medium">
                    {word}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="bg-cv-surface border border-cv-border rounded-xl p-5 flex items-center justify-between">
            <div>
              <h3 className="text-sm font-semibold text-cv-text-primary mb-1">Wallet Unlocked</h3>
              <p className="text-xs text-cv-text-secondary">Your wallet is active for this session.</p>
            </div>
            <Button onClick={onLock} variant="outline" className="text-rose-500 border-rose-500/20 hover:bg-rose-50 hover:border-rose-500/50">
              Lock Wallet
            </Button>
          </div>
        )}

        {/* Encryption Testing UI */}
        {mnemonic && (
          <div className="bg-cv-surface-dark border border-cv-border rounded-xl p-5 mt-6">
            <h3 className="text-sm font-semibold text-cv-text-primary uppercase tracking-widest mb-4">
              Test Wallet Encryption
            </h3>
            <p className="text-xs text-cv-text-secondary mb-4">
              Encrypt your private key locally in the browser. 
              The resulting ciphertext is safely contained entirely within memory.
            </p>

            <div className="flex flex-col sm:flex-row gap-3 mb-4">
              <input 
                type="password" 
                placeholder="Create Encryption Password" 
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="flex-1 bg-cv-surface border border-cv-border rounded-lg px-4 py-2 text-cv-text-primary focus:outline-none focus:ring-2 focus:ring-cv-accent"
              />
              <Button onClick={handleEncrypt} className="sm:w-32">Encrypt</Button>
            </div>

            {encryptionStatus && (
              <p className="text-sm font-medium mb-4 text-cv-accent">{encryptionStatus}</p>
            )}

            {encryptedData && (
              <div className="space-y-4 animate-in fade-in">
                <div>
                  <label className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-1">
                    Encrypted Payload (Preview)
                  </label>
                  <div className="bg-cv-surface border border-cv-border rounded-lg p-3 font-mono text-xs text-cv-text-secondary break-all max-h-32 overflow-y-auto">
                    {JSON.stringify(encryptedData, null, 2)}
                  </div>
                </div>
                <Button onClick={handleDecrypt} variant="secondary" fullWidth>
                  Test Decrypt & Verify
                </Button>
              </div>
            )}
          </div>
        )}
      </div>
    </Card>
  );
}
