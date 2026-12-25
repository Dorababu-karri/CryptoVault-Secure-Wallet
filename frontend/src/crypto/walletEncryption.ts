export interface EncryptedWallet {
  version: number;
  algorithm: string;
  kdf: string;
  hash: string;
  iterations: number;
  salt: string; // Base64
  iv: string;   // Base64
  ciphertext: string; // Base64
}

// OWASP Recommended iteration count for PBKDF2-HMAC-SHA256 as of 2023 is 600,000
const PBKDF2_ITERATIONS = 600000;
const SALT_LENGTH = 16;
const IV_LENGTH = 12; // 96 bits is standard for AES-GCM

// --- Utility Functions ---

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  let binary = '';
  const bytes = new Uint8Array(buffer);
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return window.btoa(binary);
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary_string = window.atob(base64);
  const len = binary_string.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary_string.charCodeAt(i);
  }
  return bytes.buffer;
}

// --- Key Derivation ---

async function getPasswordKey(password: string): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return await window.crypto.subtle.importKey(
    "raw",
    enc.encode(password),
    { name: "PBKDF2" },
    false,
    ["deriveKey"]
  );
}

async function deriveAesKey(passwordKey: CryptoKey, salt: Uint8Array): Promise<CryptoKey> {
  return await window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt as BufferSource,
      iterations: PBKDF2_ITERATIONS,
      hash: "SHA-256",
    },
    passwordKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

// --- Main Encryption/Decryption ---

export async function encryptWallet(privateKey: string, password: string): Promise<EncryptedWallet> {
  // 1. Generate unique random salt and IV
  const salt = window.crypto.getRandomValues(new Uint8Array(SALT_LENGTH));
  const iv = window.crypto.getRandomValues(new Uint8Array(IV_LENGTH));

  // 2. Derive 256-bit AES key using PBKDF2
  const passwordKey = await getPasswordKey(password);
  const aesKey = await deriveAesKey(passwordKey, salt);

  // 3. Encrypt the private key using AES-256-GCM
  const enc = new TextEncoder();
  const encodedPrivateKey = enc.encode(privateKey);
  
  const ciphertextBuffer = await window.crypto.subtle.encrypt(
    {
      name: "AES-GCM",
      iv: iv,
    },
    aesKey,
    encodedPrivateKey
  );

  // 4. Return serialized format
  return {
    version: 1,
    algorithm: "AES-256-GCM",
    kdf: "PBKDF2",
    hash: "SHA-256",
    iterations: PBKDF2_ITERATIONS,
    salt: arrayBufferToBase64(salt.buffer),
    iv: arrayBufferToBase64(iv.buffer),
    ciphertext: arrayBufferToBase64(ciphertextBuffer),
  };
}

export async function decryptWallet(encryptedWallet: EncryptedWallet, password: string): Promise<string> {
  // 1. Parse parameters
  const salt = new Uint8Array(base64ToArrayBuffer(encryptedWallet.salt));
  const iv = new Uint8Array(base64ToArrayBuffer(encryptedWallet.iv));
  const ciphertext = base64ToArrayBuffer(encryptedWallet.ciphertext);

  // 2. Derive the exact same AES key
  const passwordKey = await getPasswordKey(password);
  const aesKey = await window.crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: salt,
      iterations: encryptedWallet.iterations,
      hash: encryptedWallet.hash,
    },
    passwordKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"]
  );

  // 3. Decrypt
  // If the password is wrong, or the ciphertext is tampered with, this will throw an OperationError
  const decryptedBuffer = await window.crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: iv,
    },
    aesKey,
    ciphertext
  );

  // 4. Decode plaintext
  const dec = new TextDecoder();
  return dec.decode(decryptedBuffer);
}
