import { ethers } from 'ethers';

export const ETHEREUM_DERIVATION_PATH = "m/44'/60'/0'/0/0";
export const REQUIRED_MNEMONIC_WORDS = 12;

export type PhraseValidationResult =
  | { valid: true; normalizedPhrase: string }
  | { valid: false; error: string };

export type WordSlotValidationResult =
  | { valid: true; normalizedPhrase: string }
  | { valid: false; invalidPositions: number[]; error: string };

export interface PasteWordsResult {
  words: string[];
  nextFocusIndex: number;
  error: string | null;
}

export interface DerivedImportedWallet {
  address: string;
  privateKey: string;
}

/**
 * Normalizes a single recovery word input (trims surrounding whitespace and lowercases).
 */
export function normalizeRecoveryWord(word: string): string {
  return word.trim().toLowerCase();
}

/**
 * Normalizes whitespace and casing for a BIP-39 recovery phrase.
 */
export function normalizeRecoveryPhrase(input: string): string {
  return input.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Creates 12 empty recovery word slots.
 */
export function createEmptyWordSlots(): string[] {
  return Array.from({ length: REQUIRED_MNEMONIC_WORDS }, () => '');
}

/**
 * Distributes pasted recovery words across the 12 word slots without echoing words in errors.
 */
export function applyRecoveryPhrasePaste(
  currentWords: string[],
  startIndex: number,
  pastedText: string
): PasteWordsResult {
  const safeSlots =
    currentWords.length === REQUIRED_MNEMONIC_WORDS
      ? [...currentWords]
      : createEmptyWordSlots();
  const safeStart = Math.max(0, Math.min(REQUIRED_MNEMONIC_WORDS - 1, startIndex));

  const normalized = normalizeRecoveryPhrase(pastedText);
  if (!normalized) {
    return { words: safeSlots, nextFocusIndex: safeStart, error: null };
  }

  const tokens = normalized.split(' ');

  if (tokens.length > REQUIRED_MNEMONIC_WORDS) {
    return {
      words: safeSlots,
      nextFocusIndex: safeStart,
      error: `Pasted phrase contains ${tokens.length} words; exactly ${REQUIRED_MNEMONIC_WORDS} words are required.`,
    };
  }

  if (tokens.length === REQUIRED_MNEMONIC_WORDS) {
    return {
      words: tokens,
      nextFocusIndex: REQUIRED_MNEMONIC_WORDS - 1,
      error: null,
    };
  }

  if (tokens.length === 1) {
    safeSlots[safeStart] = tokens[0];
    const hasTrailingSpace = /\s$/.test(pastedText);
    const nextFocusIndex =
      hasTrailingSpace && safeStart < REQUIRED_MNEMONIC_WORDS - 1
        ? safeStart + 1
        : safeStart;
    return {
      words: safeSlots,
      nextFocusIndex,
      error: null,
    };
  }

  if (safeStart + tokens.length > REQUIRED_MNEMONIC_WORDS) {
    return {
      words: safeSlots,
      nextFocusIndex: safeStart,
      error: `Cannot paste ${tokens.length} words starting at Word ${safeStart + 1}; only ${
        REQUIRED_MNEMONIC_WORDS - safeStart
      } positions remain.`,
    };
  }

  for (let offset = 0; offset < tokens.length; offset++) {
    safeSlots[safeStart + offset] = tokens[offset];
  }

  return {
    words: safeSlots,
    nextFocusIndex: Math.min(REQUIRED_MNEMONIC_WORDS - 1, safeStart + tokens.length),
    error: null,
  };
}

/**
 * Validates that an input string is a valid 12-word BIP-39 recovery phrase
 * with valid wordlist entries and checksum using ethers.js v6.
 */
export function validateRecoveryPhrase(input: string): PhraseValidationResult {
  const normalizedPhrase = normalizeRecoveryPhrase(input);

  if (!normalizedPhrase) {
    return {
      valid: false,
      error: 'Please enter your 12-word recovery phrase.',
    };
  }

  const words = normalizedPhrase.split(' ');
  if (words.length !== REQUIRED_MNEMONIC_WORDS) {
    return {
      valid: false,
      error: `Recovery phrase must contain exactly ${REQUIRED_MNEMONIC_WORDS} words (found ${words.length}).`,
    };
  }

  try {
    ethers.Mnemonic.fromPhrase(normalizedPhrase);
    return { valid: true, normalizedPhrase };
  } catch (error) {
    const message = error instanceof Error ? error.message.toLowerCase() : '';

    if (message.includes('checksum')) {
      return {
        valid: false,
        error: 'Invalid recovery phrase checksum across Word 1 to Word 12. Check word spelling and order.',
      };
    }

    const indexMatch = message.match(/invalid mnemonic word at index (\d+)/);
    if (indexMatch) {
      const oneBasedPosition = Number(indexMatch[1]) + 1;
      return {
        valid: false,
        error: `Recovery phrase contains an unrecognized BIP-39 word at Word ${oneBasedPosition}.`,
      };
    }

    if (message.includes('invalid mnemonic word')) {
      return {
        valid: false,
        error: 'Recovery phrase contains an unrecognized BIP-39 word.',
      };
    }

    return {
      valid: false,
      error: 'Invalid 12-word BIP-39 recovery phrase.',
    };
  }
}

/**
 * Validates 12 separate recovery word slots and identifies invalid or missing
 * word positions (Word 1..Word 12) without ever echoing secret words.
 */
export function validateRecoveryWordSlots(wordSlots: string[]): WordSlotValidationResult {
  if (wordSlots.length !== REQUIRED_MNEMONIC_WORDS) {
    return {
      valid: false,
      invalidPositions: Array.from({ length: REQUIRED_MNEMONIC_WORDS }, (_, idx) => idx + 1),
      error: `Recovery phrase must contain exactly ${REQUIRED_MNEMONIC_WORDS} words.`,
    };
  }

  const normalizedSlots = wordSlots.map((word) => normalizeRecoveryWord(word));

  const missingPositions: number[] = [];
  const multiWordPositions: number[] = [];
  for (let i = 0; i < normalizedSlots.length; i++) {
    const word = normalizedSlots[i];
    if (!word) {
      missingPositions.push(i + 1);
    } else if (/\s/.test(word)) {
      multiWordPositions.push(i + 1);
    }
  }

  if (missingPositions.length > 0) {
    const labels = missingPositions.map((pos) => `Word ${pos}`).join(', ');
    return {
      valid: false,
      invalidPositions: missingPositions,
      error: `Enter a recovery word for ${labels}.`,
    };
  }

  if (multiWordPositions.length > 0) {
    const labels = multiWordPositions.map((pos) => `Word ${pos}`).join(', ');
    return {
      valid: false,
      invalidPositions: multiWordPositions,
      error: `Enter exactly one word in ${labels}.`,
    };
  }

  const englishWordlist = ethers.LangEn.wordlist();
  const unrecognizedPositions: number[] = [];
  for (let i = 0; i < normalizedSlots.length; i++) {
    if (englishWordlist.getWordIndex(normalizedSlots[i].normalize('NFKD')) < 0) {
      unrecognizedPositions.push(i + 1);
    }
  }

  if (unrecognizedPositions.length > 0) {
    const labels = unrecognizedPositions.map((pos) => `Word ${pos}`).join(', ');
    return {
      valid: false,
      invalidPositions: unrecognizedPositions,
      error: `Unrecognized BIP-39 word at ${labels}.`,
    };
  }

  const phraseResult = validateRecoveryPhrase(normalizedSlots.join(' '));
  if (!phraseResult.valid) {
    return {
      valid: false,
      invalidPositions: Array.from({ length: REQUIRED_MNEMONIC_WORDS }, (_, idx) => idx + 1),
      error: phraseResult.error,
    };
  }

  return {
    valid: true,
    normalizedPhrase: phraseResult.normalizedPhrase,
  };
}

/**
 * Validates a 12-word BIP-39 recovery phrase and derives the Ethereum wallet
 * locally using the standard BIP-44 Ethereum derivation path m/44'/60'/0'/0/0.
 */
export function deriveWalletFromRecoveryPhrase(input: string): DerivedImportedWallet {
  const validation = validateRecoveryPhrase(input);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  const hdWallet = ethers.HDNodeWallet.fromPhrase(
    validation.normalizedPhrase,
    undefined,
    ETHEREUM_DERIVATION_PATH
  );

  return {
    address: hdWallet.address,
    privateKey: hdWallet.privateKey,
  };
}

/**
 * Validates 12 separate recovery word inputs and derives the local Ethereum wallet.
 */
export function deriveWalletFromWordSlots(wordSlots: string[]): DerivedImportedWallet {
  const validation = validateRecoveryWordSlots(wordSlots);
  if (!validation.valid) {
    throw new Error(validation.error);
  }

  return deriveWalletFromRecoveryPhrase(validation.normalizedPhrase);
}
