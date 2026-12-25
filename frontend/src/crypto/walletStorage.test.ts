import { saveEncryptedWallet, loadEncryptedWallet, hasEncryptedWallet, removeEncryptedWallet } from './walletStorage';
import type { EncryptedWallet } from './walletEncryption';

// 1. Mock localStorage for Node.js environment
const store = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => store.get(key) || null,
  setItem: (key: string, value: string) => store.set(key, value),
  removeItem: (key: string) => store.delete(key),
};

async function runStorageTests() {
  console.log("=== STORAGE TESTS ===");
  let passed = 0;
  let total = 0;

  const assert = (condition: boolean, testName: string) => {
    total++;
    if (condition) {
      console.log(`✅ ${testName}`);
      passed++;
    } else {
      console.error(`❌ ${testName}`);
    }
  };

  const validPayload: EncryptedWallet = {
    version: 1,
    algorithm: "AES-256-GCM",
    kdf: "PBKDF2",
    hash: "SHA-256",
    iterations: 600000,
    salt: "dummy_salt",
    iv: "dummy_iv",
    ciphertext: "dummy_ciphertext",
  };

  // Test 1: Initial state
  assert(!hasEncryptedWallet(), "hasEncryptedWallet returns false initially");
  assert(loadEncryptedWallet() === null, "loadEncryptedWallet returns null initially");

  // Test 2: Saving and Loading
  saveEncryptedWallet(validPayload);
  assert(hasEncryptedWallet(), "hasEncryptedWallet returns true after saving");
  const loaded = loadEncryptedWallet();
  assert(loaded !== null && loaded.ciphertext === "dummy_ciphertext", "loadEncryptedWallet returns identical valid payload");

  // Test 3: Removing
  removeEncryptedWallet();
  assert(!hasEncryptedWallet(), "hasEncryptedWallet returns false after removal");

  // Test 4: Malformed JSON
  localStorage.setItem('cryptovault:encrypted-wallet:v1', '{ invalid json ');
  assert(loadEncryptedWallet() === null, "loadEncryptedWallet returns null for malformed JSON");

  // Test 5: Missing fields
  localStorage.setItem('cryptovault:encrypted-wallet:v1', JSON.stringify({ version: 1, salt: "dummy_salt" }));
  assert(loadEncryptedWallet() === null, "loadEncryptedWallet returns null for missing fields");

  // Test 6: Unsupported version
  const unsupportedPayload = { ...validPayload, version: 2 };
  localStorage.setItem('cryptovault:encrypted-wallet:v1', JSON.stringify(unsupportedPayload));
  assert(loadEncryptedWallet() === null, "loadEncryptedWallet returns null for unsupported version");

  // Test 7: Wrong algorithm
  const wrongAlgo = { ...validPayload, algorithm: "AES-128-CBC" };
  localStorage.setItem('cryptovault:encrypted-wallet:v1', JSON.stringify(wrongAlgo));
  assert(loadEncryptedWallet() === null, "loadEncryptedWallet returns null for unsupported algorithm");

  // Test 8: Ensure no plaintext leakage by inspecting raw storage
  saveEncryptedWallet(validPayload);
  const rawData = localStorage.getItem('cryptovault:encrypted-wallet:v1');
  assert(!rawData!.includes('plaintext') && !rawData!.includes('password'), "No plaintext or password leaked in raw storage JSON");

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runStorageTests().catch(console.error);
