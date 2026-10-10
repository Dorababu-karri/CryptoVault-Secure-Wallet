import { webcrypto } from 'node:crypto';

// Polyfill window.crypto for the test script
(globalThis as any).window = { crypto: webcrypto as any, btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'), atob: (s: string) => Buffer.from(s, 'base64').toString('binary') };

import { encryptWallet, decryptWallet } from './walletEncryption';

async function runTests() {
  const privateKey = "0x1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcdef";
  const passwordA = "mySecurePassword123";
  const passwordB = "wrongPassword456";

  console.log("=== CRYPTO TESTS ===");

  // Test 1: Round Trip
  const enc1 = await encryptWallet(privateKey, passwordA);
  const dec1 = await decryptWallet(enc1, passwordA);
  console.log(`Test 1 (Round Trip): ${dec1 === privateKey ? 'PASSED' : 'FAILED'}`);

  // Test 2: Wrong Password
  try {
    await decryptWallet(enc1, passwordB);
    console.log(`Test 2 (Wrong Password): FAILED (Did not throw)`);
  } catch (e) {
    console.log(`Test 2 (Wrong Password): PASSED (Threw correctly)`);
  }

  // Test 3 & 4: Unique Salt and IV
  const enc2 = await encryptWallet(privateKey, passwordA);
  console.log(`Test 3 (Unique Salt): ${enc1.salt !== enc2.salt ? 'PASSED' : 'FAILED'} (Salt 1: ${enc1.salt}, Salt 2: ${enc2.salt})`);
  console.log(`Test 4 (Unique IV): ${enc1.iv !== enc2.iv ? 'PASSED' : 'FAILED'} (IV 1: ${enc1.iv}, IV 2: ${enc2.iv})`);

  // Test 5: No plaintext leakage
  const jsonStr = JSON.stringify(enc1);
  console.log(`Test 5 (No Plaintext Leakage): ${!jsonStr.includes("1234567890abcdef") ? 'PASSED' : 'FAILED'}`);
}

runTests().catch(console.error);
