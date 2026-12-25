import type { EncryptedWallet } from './walletEncryption';

const STORAGE_KEY = 'cryptovault:encrypted-wallet:v1';

/**
 * Saves the encrypted wallet payload to localStorage.
 */
export function saveEncryptedWallet(payload: EncryptedWallet): void {
  try {
    const serialized = JSON.stringify(payload);
    localStorage.setItem(STORAGE_KEY, serialized);
  } catch (error) {
    console.error('Failed to save encrypted wallet to localStorage', error);
    throw new Error('Storage failed');
  }
}

/**
 * Checks if a saved encrypted wallet exists in localStorage.
 */
export function hasEncryptedWallet(): boolean {
  return localStorage.getItem(STORAGE_KEY) !== null;
}

/**
 * Removes the saved encrypted wallet from localStorage.
 */
export function removeEncryptedWallet(): void {
  localStorage.removeItem(STORAGE_KEY);
}

/**
 * Loads and validates the encrypted wallet payload from localStorage.
 * Returns null if the payload is missing, malformed, or invalid.
 */
export function loadEncryptedWallet(): EncryptedWallet | null {
  const item = localStorage.getItem(STORAGE_KEY);
  if (!item) return null;

  try {
    const parsed = JSON.parse(item);

    if (!isValidEncryptedWallet(parsed)) {
      console.warn('Saved encrypted wallet is malformed or unsupported version');
      return null;
    }

    return parsed as EncryptedWallet;
  } catch (error) {
    console.error('Failed to parse saved encrypted wallet', error);
    return null;
  }
}

/**
 * Type guard to validate the structure of an EncryptedWallet payload.
 */
function isValidEncryptedWallet(data: any): data is EncryptedWallet {
  if (typeof data !== 'object' || data === null) return false;

  return (
    data.version === 1 &&
    data.algorithm === 'AES-256-GCM' &&
    data.kdf === 'PBKDF2' &&
    data.hash === 'SHA-256' &&
    typeof data.iterations === 'number' &&
    typeof data.salt === 'string' &&
    typeof data.iv === 'string' &&
    typeof data.ciphertext === 'string'
  );
}
