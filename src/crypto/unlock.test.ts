import { webcrypto } from 'node:crypto';
(globalThis as any).window = { crypto: webcrypto as any, btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'), atob: (s: string) => Buffer.from(s, 'base64').toString('binary') };

import { encryptWallet, decryptWallet } from './walletEncryption';
import { ethers } from 'ethers';

async function runUnlockTests() {
  console.log("=== UNLOCK TESTS ===");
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

  const password = "secure_password_123";
  const wrongPassword = "wrong_password";
  const originalWallet = ethers.Wallet.createRandom();
  
  // 1. Encrypt
  const encryptedPayload = await encryptWallet(originalWallet.privateKey, password);
  
  // 2. Unlock success
  try {
    const decryptedKey = await decryptWallet(encryptedPayload, password);
    const restoredWallet = new ethers.Wallet(decryptedKey);
    assert(restoredWallet.address === originalWallet.address, "A wallet encrypted with a password can be unlocked and addresses match");
  } catch (e) {
    assert(false, "A wallet encrypted with a password can be unlocked and addresses match");
  }

  // 3. Unlock wrong password
  try {
    await decryptWallet(encryptedPayload, wrongPassword);
    assert(false, "An incorrect password does not unlock the wallet");
  } catch (e) {
    assert(true, "An incorrect password does not unlock the wallet");
  }

  // 4. Corrupted payload
  try {
    const corruptedPayload = { ...encryptedPayload, ciphertext: "corrupted" };
    await decryptWallet(corruptedPayload, password);
    assert(false, "A corrupted payload does not unlock the wallet");
  } catch (e) {
    assert(true, "A corrupted payload does not unlock the wallet");
  }

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runUnlockTests().catch(console.error);
