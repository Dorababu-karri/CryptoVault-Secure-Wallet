import { useRef, useState } from 'react';
import type { ClipboardEvent, KeyboardEvent } from 'react';
import { Card } from '../../components/ui/Card';
import { Button } from '../../components/ui/Button';
import { encryptWallet } from '../../crypto/walletEncryption';
import { saveEncryptedWallet, hasEncryptedWallet } from '../../crypto/walletStorage';
import {
  applyRecoveryPhrasePaste,
  createEmptyWordSlots,
  deriveWalletFromRecoveryPhrase,
  normalizeRecoveryWord,
  REQUIRED_MNEMONIC_WORDS,
  validateRecoveryWordSlots,
} from '../../crypto/walletImport';
import type { DerivedImportedWallet } from '../../crypto/walletImport';

interface ImportWalletProps {
  onImportComplete: (wallet: DerivedImportedWallet) => void;
  onCancel: () => void;
}

type ImportStep = 'phrase' | 'confirm' | 'password';

export function ImportWallet({ onImportComplete, onCancel }: ImportWalletProps) {
  const [step, setStep] = useState<ImportStep>('phrase');
  const [wordSlots, setWordSlots] = useState<string[]>(() => createEmptyWordSlots());
  const [invalidPositions, setInvalidPositions] = useState<number[]>([]);
  const [derivedWallet, setDerivedWallet] = useState<DerivedImportedWallet | null>(null);
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wordInputRefs = useRef<Array<HTMLInputElement | null>>([]);
  const filledWordCount = wordSlots.filter((w) => normalizeRecoveryWord(w).length > 0).length;

  const focusWordInput = (index: number) => {
    const target = wordInputRefs.current[index];
    if (target) {
      target.focus();
    }
  };

  const clearTemporaryState = () => {
    setWordSlots(createEmptyWordSlots());
    setInvalidPositions([]);
    setDerivedWallet(null);
    setOverwriteConfirmed(false);
    setPassword('');
    setConfirmPassword('');
    setError(null);
    setIsSaving(false);
  };

  const handleCancel = () => {
    clearTemporaryState();
    onCancel();
  };

  const handleWordChange = (index: number, rawValue: string) => {
    if (error) setError(null);
    if (invalidPositions.length > 0) {
      setInvalidPositions((prev) => prev.filter((pos) => pos !== index + 1));
    }

    // Support pasting or space/newline-delimited auto-advance from keyboards/autofill
    if (/\s/.test(rawValue)) {
      const trimmedEnd = /\s$/.test(rawValue);
      const nonEmptyTokens = rawValue.trim().split(/\s+/).filter(Boolean);

      if (nonEmptyTokens.length > 1) {
        const pasted = applyRecoveryPhrasePaste(wordSlots, index, rawValue);
        setWordSlots(pasted.words);
        setError(pasted.error);
        setInvalidPositions([]);
        queueMicrotask(() => focusWordInput(pasted.nextFocusIndex));
        return;
      }

      if (trimmedEnd && nonEmptyTokens.length === 1) {
        const cleaned = normalizeRecoveryWord(nonEmptyTokens[0]);
        setWordSlots((prev) => {
          const next = [...prev];
          next[index] = cleaned;
          return next;
        });
        if (index < REQUIRED_MNEMONIC_WORDS - 1) {
          queueMicrotask(() => focusWordInput(index + 1));
        }
        return;
      }
    }

    setWordSlots((prev) => {
      const next = [...prev];
      next[index] = rawValue;
      return next;
    });
  };

  const handleWordKeyDown = (index: number, event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === ' ') {
      const currentValue = normalizeRecoveryWord(wordSlots[index]);
      if (currentValue && index < REQUIRED_MNEMONIC_WORDS - 1) {
        event.preventDefault();
        setWordSlots((prev) => {
          const next = [...prev];
          next[index] = currentValue;
          return next;
        });
        focusWordInput(index + 1);
      }
      return;
    }

    if (event.key === 'Backspace' && wordSlots[index] === '' && index > 0) {
      event.preventDefault();
      focusWordInput(index - 1);
    }
  };

  const handleWordPaste = (index: number, event: ClipboardEvent<HTMLInputElement>) => {
    const pastedText = event.clipboardData.getData('text');
    if (!pastedText) return;

    event.preventDefault();
    const pasted = applyRecoveryPhrasePaste(wordSlots, index, pastedText);
    setWordSlots(pasted.words);
    setInvalidPositions([]);
    setError(pasted.error);
    queueMicrotask(() => focusWordInput(pasted.nextFocusIndex));
  };

  const handleValidateAndDerive = () => {
    setError(null);
    setInvalidPositions([]);

    const validation = validateRecoveryWordSlots(wordSlots);
    if (!validation.valid) {
      setInvalidPositions(validation.invalidPositions);
      setError(validation.error);
      const firstInvalid = validation.invalidPositions[0];
      if (firstInvalid) {
        focusWordInput(firstInvalid - 1);
      }
      return;
    }

    try {
      const derived = deriveWalletFromRecoveryPhrase(validation.normalizedPhrase);
      setDerivedWallet(derived);
      setWordSlots(createEmptyWordSlots());
      setInvalidPositions([]);
      setOverwriteConfirmed(false);
      setStep('confirm');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid 12-word BIP-39 recovery phrase.');
    }
  };

  const handleConfirmAddress = () => {
    setError(null);
    if (hasEncryptedWallet() && !overwriteConfirmed) {
      setError('Please confirm replacing the existing encrypted wallet before continuing.');
      return;
    }
    setStep('password');
  };

  const handleBackToPhrase = () => {
    setDerivedWallet(null);
    setWordSlots(createEmptyWordSlots());
    setInvalidPositions([]);
    setOverwriteConfirmed(false);
    setPassword('');
    setConfirmPassword('');
    setError(null);
    setStep('phrase');
  };

  const handleEncryptAndSave = async () => {
    if (!derivedWallet || isSaving) return;

    setError(null);

    if (!password) {
      setError('Please enter an encryption password.');
      return;
    }

    if (password !== confirmPassword) {
      setError('Passwords do not match. Please re-enter them.');
      return;
    }

    if (hasEncryptedWallet() && !overwriteConfirmed) {
      setError('An encrypted wallet already exists in this browser. Confirm replacement first.');
      return;
    }

    setIsSaving(true);
    try {
      const encrypted = await encryptWallet(derivedWallet.privateKey, password);
      saveEncryptedWallet(encrypted);

      const activeWallet: DerivedImportedWallet = {
        address: derivedWallet.address,
        privateKey: derivedWallet.privateKey,
      };

      clearTemporaryState();
      onImportComplete(activeWallet);
    } catch {
      setError('Failed to encrypt or save the wallet in browser storage.');
      setPassword('');
      setConfirmPassword('');
    } finally {
      setIsSaving(false);
    }
  };

  const existingWalletPresent = hasEncryptedWallet();

  return (
    <Card className="w-full max-w-2xl mx-auto mt-4 animate-in fade-in slide-in-from-bottom-4 duration-300">
      <div className="flex flex-col items-center text-center mb-6">
        <div className="w-12 h-12 rounded-2xl bg-cv-accent/10 flex items-center justify-center mb-4 border border-cv-accent/20">
          <svg className="w-6 h-6 text-cv-accent" fill="none" viewBox="0 0 24 24" stroke="currentColor">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" />
          </svg>
        </div>
        <h2 className="text-2xl font-bold text-cv-text-primary">Import Existing Wallet</h2>
        <p className="text-sm text-cv-text-secondary mt-1">
          {step === 'phrase' && 'Enter your 12 BIP-39 recovery words in order, or paste a 12-word phrase into Word 1.'}
          {step === 'confirm' && 'Verify the derived Ethereum address before encrypting your wallet.'}
          {step === 'password' && 'Create a password to encrypt and store this wallet in your browser.'}
        </p>
      </div>

      {step === 'phrase' && (
        <div className="space-y-4">
          <div>
            <div className="flex items-center justify-between mb-3">
              <span className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest">
                Secret Recovery Phrase (Word 1 – Word 12)
              </span>
              <span className="text-xs font-mono text-cv-text-secondary">
                {filledWordCount} / {REQUIRED_MNEMONIC_WORDS} words
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
              {wordSlots.map((word, index) => {
                const position = index + 1;
                const inputId = `mnemonic-word-${position}`;
                const hasInvalidPosition = invalidPositions.includes(position);

                return (
                  <div key={inputId} className="flex flex-col gap-1">
                    <label
                      htmlFor={inputId}
                      className={`text-[11px] font-semibold uppercase tracking-wider ${
                        hasInvalidPosition ? 'text-rose-600' : 'text-cv-text-muted'
                      }`}
                    >
                      Word {position}
                    </label>
                    <input
                      ref={(el) => {
                        wordInputRefs.current[index] = el;
                      }}
                      id={inputId}
                      type="text"
                      autoComplete="off"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck={false}
                      value={word}
                      aria-invalid={hasInvalidPosition}
                      onChange={(e) => handleWordChange(index, e.target.value)}
                      onKeyDown={(e) => handleWordKeyDown(index, e)}
                      onPaste={(e) => handleWordPaste(index, e)}
                      placeholder={`Word ${position}`}
                      className={`w-full bg-cv-surface border rounded-lg px-3 py-2 font-mono text-sm text-cv-text-primary focus:outline-none focus:ring-2 ${
                        hasInvalidPosition
                          ? 'border-rose-400 focus:ring-rose-500'
                          : 'border-cv-border focus:ring-cv-accent'
                      }`}
                    />
                  </div>
                );
              })}
            </div>

            <p className="text-xs text-cv-text-muted mt-3">
              Press Space or Tab after each word to move to the next box. Your recovery phrase stays strictly in this browser.
            </p>
          </div>

          {error && (
            <p role="alert" className="text-sm font-medium text-rose-500">
              {error}
            </p>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Button onClick={handleCancel} variant="outline" className="sm:flex-1">
              Cancel
            </Button>
            <Button
              onClick={handleValidateAndDerive}
              variant="primary"
              disabled={filledWordCount === 0}
              className="sm:flex-1"
            >
              Continue
            </Button>
          </div>
        </div>
      )}

      {step === 'confirm' && derivedWallet && (
        <div className="space-y-5">
          <div>
            <label className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-2">
              Derived Ethereum Address (m/44&apos;/60&apos;/0&apos;/0/0)
            </label>
            <div className="bg-cv-surface-dark border border-cv-border rounded-xl p-4 font-mono text-sm text-cv-text-primary break-all shadow-inner">
              {derivedWallet.address}
            </div>
            <p className="text-xs text-cv-text-secondary mt-2">
              Confirm that this matches the Ethereum address you expect to restore.
            </p>
          </div>

          {existingWalletPresent && (
            <div className="bg-rose-50 border border-rose-200 rounded-xl p-4">
              <p className="text-xs font-semibold text-rose-700 mb-2">
                An encrypted wallet already exists in this browser.
              </p>
              <label className="flex items-start gap-2.5 text-xs text-rose-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overwriteConfirmed}
                  onChange={(e) => {
                    setOverwriteConfirmed(e.target.checked);
                    if (error) setError(null);
                  }}
                  className="mt-0.5 rounded border-rose-300 text-cv-accent focus:ring-cv-accent"
                />
                <span>
                  I understand importing this wallet will overwrite the previously saved encrypted wallet.
                </span>
              </label>
            </div>
          )}

          {error && (
            <p role="alert" className="text-sm font-medium text-rose-500">
              {error}
            </p>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Button onClick={handleBackToPhrase} variant="outline" className="sm:flex-1">
              Back
            </Button>
            <Button onClick={handleCancel} variant="secondary" className="sm:flex-1">
              Cancel
            </Button>
            <Button
              onClick={handleConfirmAddress}
              variant="primary"
              disabled={existingWalletPresent && !overwriteConfirmed}
              className="sm:flex-1"
            >
              Confirm Wallet
            </Button>
          </div>
        </div>
      )}

      {step === 'password' && derivedWallet && (
        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-2">
              Confirmed Wallet Address
            </label>
            <div className="bg-cv-surface-dark border border-cv-border rounded-xl p-3 font-mono text-xs text-cv-text-secondary break-all">
              {derivedWallet.address}
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="import-password-input"
                className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-1.5"
              >
                Create Encryption Password
              </label>
              <input
                id="import-password-input"
                type="password"
                autoComplete="new-password"
                placeholder="Create Encryption Password"
                value={password}
                disabled={isSaving}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                className="w-full bg-cv-surface border border-cv-border rounded-lg px-4 py-2 text-cv-text-primary focus:outline-none focus:ring-2 focus:ring-cv-accent"
              />
            </div>

            <div>
              <label
                htmlFor="import-confirm-password-input"
                className="block text-xs font-semibold text-cv-text-muted uppercase tracking-widest mb-1.5"
              >
                Confirm Encryption Password
              </label>
              <input
                id="import-confirm-password-input"
                type="password"
                autoComplete="new-password"
                placeholder="Confirm Encryption Password"
                value={confirmPassword}
                disabled={isSaving}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (error) setError(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !isSaving) handleEncryptAndSave();
                }}
                className="w-full bg-cv-surface border border-cv-border rounded-lg px-4 py-2 text-cv-text-primary focus:outline-none focus:ring-2 focus:ring-cv-accent"
              />
            </div>
          </div>

          {error && (
            <p role="alert" className="text-sm font-medium text-rose-500">
              {error}
            </p>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <Button onClick={handleCancel} variant="outline" disabled={isSaving} className="sm:flex-1">
              Cancel
            </Button>
            <Button
              onClick={handleEncryptAndSave}
              variant="primary"
              disabled={isSaving || !password || !confirmPassword}
              className="sm:flex-1"
            >
              {isSaving ? 'Encrypting & Saving...' : 'Encrypt & Import Wallet'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );
}
