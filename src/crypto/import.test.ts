import { webcrypto } from 'node:crypto';
import { ethers } from 'ethers';

// Polyfill browser globals needed by walletEncryption and walletStorage in Node.js
(globalThis as Record<string, unknown>).window = {
  crypto: webcrypto,
  btoa: (s: string) => Buffer.from(s, 'binary').toString('base64'),
  atob: (s: string) => Buffer.from(s, 'base64').toString('binary'),
};

const store = new Map<string, string>();
(globalThis as Record<string, unknown>).localStorage = {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => store.set(key, value),
  removeItem: (key: string) => store.delete(key),
};

import {
  ETHEREUM_DERIVATION_PATH,
  applyRecoveryPhrasePaste,
  createEmptyWordSlots,
  deriveWalletFromRecoveryPhrase,
  deriveWalletFromWordSlots,
  normalizeRecoveryPhrase,
  validateRecoveryPhrase,
  validateRecoveryWordSlots,
} from './walletImport';
import { encryptWallet, decryptWallet } from './walletEncryption';
import {
  saveEncryptedWallet,
  loadEncryptedWallet,
  hasEncryptedWallet,
  removeEncryptedWallet,
} from './walletStorage';

async function runImportTests() {
  console.log('=== IMPORT TESTS ===');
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

  const originalWallet = ethers.Wallet.createRandom();
  const validPhrase = originalWallet.mnemonic!.phrase;
  const words = validPhrase.split(' ');
  const password = 'StrongImportPassword!2026';
  const wrongPassword = 'WrongPassword!999';

  // 1. Valid 12-word mnemonic
  const validResult = validateRecoveryPhrase(validPhrase);
  assert(
    validResult.valid && validResult.normalizedPhrase === validPhrase,
    'Valid 12-word BIP-39 mnemonic passes validation'
  );

  // 2. Invalid word counts (empty, 11 words, 13 words, 24 words)
  const emptyResult = validateRecoveryPhrase('   ');
  assert(!emptyResult.valid, 'Empty recovery phrase is rejected');

  const elevenWordsResult = validateRecoveryPhrase(words.slice(0, 11).join(' '));
  assert(!elevenWordsResult.valid, '11-word phrase is rejected (invalid word count)');

  const thirteenWordsResult = validateRecoveryPhrase(`${validPhrase} abandon`);
  assert(!thirteenWordsResult.valid, '13-word phrase is rejected (invalid word count)');

  const twentyFourPhrase = ethers.Mnemonic.fromEntropy(ethers.randomBytes(32)).phrase;
  const twentyFourWordsResult = validateRecoveryPhrase(twentyFourPhrase);
  assert(!twentyFourWordsResult.valid, '24-word phrase is rejected because exactly 12 words are required');

  // 3. Invalid checksum (pick a valid BIP-39 word guaranteed to fail checksum)
  const badLastWord = ['abandon', 'ability'].find(
    (w) => w !== words[11] && !ethers.Mnemonic.isValidMnemonic([...words.slice(0, 11), w].join(' '))
  )!;
  const invalidChecksumPhrase = [...words.slice(0, 11), badLastWord].join(' ');
  const checksumResult = validateRecoveryPhrase(invalidChecksumPhrase);
  assert(!checksumResult.valid, 'Invalid BIP-39 checksum is rejected');

  // 4. Unrecognized word
  const unknownWordPhrase = [...words.slice(0, 11), 'notabipword'].join(' ');
  const unknownWordResult = validateRecoveryPhrase(unknownWordPhrase);
  assert(!unknownWordResult.valid, 'Unrecognized non-BIP-39 word is rejected');

  // 5. Whitespace and case normalization
  const messyPhrase = `  ${words[0].toUpperCase()}   ${words[1]}\n${words[2]}\t${words.slice(3).join('   ')}  `;
  assert(
    normalizeRecoveryPhrase(messyPhrase) === validPhrase,
    'Whitespace and casing normalize cleanly to canonical single-spaced lowercase phrase'
  );
  const derivedFromMessy = deriveWalletFromRecoveryPhrase(messyPhrase);
  assert(
    derivedFromMessy.address === originalWallet.address &&
      derivedFromMessy.privateKey === originalWallet.privateKey,
    "Normalized messy phrase derives matching wallet at m/44'/60'/0'/0/0"
  );

  // 6. Explicit derivation path verification
  const explicitHdWallet = ethers.HDNodeWallet.fromPhrase(
    validPhrase,
    undefined,
    ETHEREUM_DERIVATION_PATH
  );
  assert(
    derivedFromMessy.address === explicitHdWallet.address,
    `Derived address matches explicit ${ETHEREUM_DERIVATION_PATH} derivation`
  );

  // 7. Encryption, persistence, and unlock flow
  removeEncryptedWallet();
  const encrypted = await encryptWallet(derivedFromMessy.privateKey, password);
  saveEncryptedWallet(encrypted);
  assert(hasEncryptedWallet(), 'Encrypted imported wallet is persisted in storage');

  const loadedPayload = loadEncryptedWallet();
  assert(loadedPayload !== null, 'Persisted imported wallet payload loads and validates');

  const decryptedPrivateKey = await decryptWallet(loadedPayload!, password);
  const unlockedWallet = new ethers.Wallet(decryptedPrivateKey);
  assert(
    unlockedWallet.address === originalWallet.address &&
      decryptedPrivateKey === originalWallet.privateKey,
    'Existing unlock flow decrypts imported wallet and restores exact address'
  );

  // 8. Wrong password rejection
  let rejectedWrongPassword = false;
  try {
    await decryptWallet(loadedPayload!, wrongPassword);
  } catch {
    rejectedWrongPassword = true;
  }
  assert(rejectedWrongPassword, 'Wrong password is rejected when unlocking imported wallet');

  // 9. No plaintext mnemonic, private key, or password in persisted storage
  const rawStored = localStorage.getItem('cryptovault:encrypted-wallet:v1') ?? '';
  const hasSecretLeak =
    rawStored.includes(validPhrase) ||
    rawStored.includes(originalWallet.privateKey) ||
    rawStored.includes(originalWallet.privateKey.slice(2)) ||
    rawStored.includes(password);
  assert(!hasSecretLeak, 'No plaintext mnemonic, private key, or password exists in persisted storage');

  removeEncryptedWallet();

  // 10. 12-word slot parsing, paste distribution, auto-focus index, and position-based validation
  const emptySlots = createEmptyWordSlots();
  assert(emptySlots.length === 12 && emptySlots.every((w) => w === ''), 'createEmptyWordSlots creates 12 empty inputs');

  const fullPaste = applyRecoveryPhrasePaste(emptySlots, 3, `  ${words.join('   ').toUpperCase()}  `);
  assert(
    fullPaste.error === null &&
      fullPaste.words.join(' ') === validPhrase &&
      fullPaste.nextFocusIndex === 11,
    'Pasting a full 12-word phrase distributes all 12 words in order across Word 1..Word 12'
  );

  const partialPaste = applyRecoveryPhrasePaste(emptySlots, 2, `${words[2]} ${words[3]} ${words[4]}`);
  assert(
    partialPaste.error === null &&
      partialPaste.words[2] === words[2] &&
      partialPaste.words[3] === words[3] &&
      partialPaste.words[4] === words[4] &&
      partialPaste.nextFocusIndex === 5,
    'Partial paste fills starting at target index and advances focus index'
  );

  const singleTrailingSpace = applyRecoveryPhrasePaste(emptySlots, 0, `${words[0]} `);
  assert(
    singleTrailingSpace.error === null &&
      singleTrailingSpace.words[0] === words[0] &&
      singleTrailingSpace.nextFocusIndex === 1,
    'Single word with trailing whitespace advances next focus index to Word 2'
  );

  const tooManyPasted = applyRecoveryPhrasePaste(emptySlots, 0, `${validPhrase} extra`);
  assert(
    tooManyPasted.error !== null && tooManyPasted.words.every((w) => w === ''),
    'Pasting more than 12 words is rejected without overwriting slots'
  );

  const missingSlots = [...words];
  missingSlots[1] = '';
  missingSlots[9] = '   ';
  const missingValidation = validateRecoveryWordSlots(missingSlots);
  assert(
    !missingValidation.valid &&
      missingValidation.invalidPositions.join(',') === '2,10' &&
      missingValidation.error.includes('Word 2') &&
      missingValidation.error.includes('Word 10'),
    'Missing word slots identify exact Word positions'
  );

  const unknownWordSlots = [...words];
  unknownWordSlots[2] = 'notbipwordx';
  unknownWordSlots[7] = 'notbipwordy';
  const unknownSlotValidation = validateRecoveryWordSlots(unknownWordSlots);
  assert(
    !unknownSlotValidation.valid &&
      unknownSlotValidation.invalidPositions.join(',') === '3,8' &&
      unknownSlotValidation.error.includes('Word 3') &&
      unknownSlotValidation.error.includes('Word 8') &&
      !unknownSlotValidation.error.includes('notbipwordx') &&
      !unknownSlotValidation.error.includes('notbipwordy'),
    'Invalid BIP-39 word slots identify exact Word positions without echoing words'
  );

  const badSlotChecksum = [...words.slice(0, 11), badLastWord];
  const badSlotChecksumResult = validateRecoveryWordSlots(badSlotChecksum);
  assert(
    !badSlotChecksumResult.valid && badSlotChecksumResult.error.includes('checksum'),
    'Invalid 12-word slot checksum is rejected cleanly'
  );

  const derivedFromSlots = deriveWalletFromWordSlots(
    words.map((w, idx) => (idx % 2 === 0 ? ` ${w.toUpperCase()} ` : w))
  );
  assert(
    derivedFromSlots.address === originalWallet.address &&
      derivedFromSlots.privateKey === originalWallet.privateKey,
    'deriveWalletFromWordSlots derives exact matching wallet from 12 individual slots'
  );

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runImportTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
