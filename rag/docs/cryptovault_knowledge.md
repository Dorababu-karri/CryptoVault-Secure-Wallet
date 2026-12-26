# CryptoVault Knowledge Base

CryptoVault is a non-custodial hybrid decentralized exchange (DEX) on the Ethereum Sepolia testnet.
Orders are created, signed and matched off-chain; final token exchange is designed to happen on-chain
through an atomic settlement smart contract. CryptoVault has its own built-in wallet. It does not use
MetaMask or WalletConnect.

This document is the only source the CryptoVault AI assistant answers from. The assistant has no
access to live wallet balances, market prices, transaction status, private keys, recovery phrases or
passwords. It will never ask you for your recovery phrase, private key or password, and you should
never share them with anyone.

## Architecture

- Frontend: React 19, TypeScript, Vite 8, Tailwind CSS v4, ethers.js v6. Contains the wallet,
  exchange, portfolio and AI assistant screens.
- Built-in wallet: runs entirely in the browser. Keys are generated, encrypted and used for signing
  locally.
- Backend: Node.js, Express 5, TypeScript. Stores public wallet addresses and signed orders, verifies
  signatures and runs the matching engine. It never receives private keys, recovery phrases or passwords.
- Database: Neon-hosted PostgreSQL accessed with the native pg driver and parameterized queries.
  Schema changes are applied by numbered SQL migrations (001 to 005).
- Smart contracts: Solidity. CryptoVaultSettlement.sol (atomic settlement) and TestERC20.sol (test tokens).
- Blockchain: Ethereum Sepolia, chain ID 11155111 (hex 0xaa36a7).
- AI assistant: Python FastAPI service using ChromaDB, Ollama, nomic-embed-text and llama3.2. It is
  isolated from the wallet and from trading.

## Wallet

### Creating a wallet
1. Click Create New Wallet. The browser generates secure random entropy.
2. A 12-word BIP-39 recovery phrase is produced.
3. The Ethereum private key is derived with BIP-32/BIP-44 on the path m/44'/60'/0'/0/0.
4. The public key is computed on the secp256k1 curve; the address is the last 20 bytes of its Keccak-256 hash.
5. Write the recovery phrase down offline. It is the only way to restore the wallet.
6. Choose a local password. The private key is encrypted and stored in the browser.

### Importing a wallet
1. Click Import Existing and enter your 12 words, one per box (pasting the full phrase also works).
2. Each word is checked against the BIP-39 English word list, then the checksum is checked.
3. The wallet is derived locally on the same path m/44'/60'/0'/0/0, so the same phrase always gives
   the same address.
4. Confirm the address, set a password, and the wallet is encrypted and saved.
The recovery phrase itself is never saved.

### How the private key is stored
- A random 16-byte salt is generated.
- PBKDF2-HMAC-SHA256 with 600,000 iterations turns your password and the salt into a 256-bit key.
- AES-256-GCM encrypts the private key with a random 12-byte initialization vector (IV).
- Salt, IV and ciphertext are Base64-encoded and saved in browser localStorage under
  cryptovault:encrypted-wallet:v1.
- The password and plaintext private key are never stored.

### Unlocking and locking
- On page load the wallet is always locked. Enter your password to unlock.
- A wrong password fails safely because AES-GCM authentication rejects the decryption.
- Lock Wallet clears the decrypted key from memory; the encrypted copy stays in localStorage.
- If you forget the password, nobody can reset it. Restore the wallet with your recovery phrase.

### Balance
The wallet shows your Sepolia ETH balance using read-only JSON-RPC calls (eth_chainId, then
eth_getBalance). It first checks that the node is Sepolia (0xaa36a7). If the RPC URL is not
configured, the balance shows as unavailable; this is expected and not an error.

## Trading

### Order book
The first live market is `cvWETH/cvUSDC` on Ethereum Sepolia:
- `CryptoVaultSettlement`: `0xa9270105EC4604CDEdcac465aa98f1373495F990`
- `cvWETH` (18 decimals): `0x62F4fD4aa813AB16592b71a5F4558eD306E6861F`
- `cvUSDC` (6 decimals): `0xf0A981bBe30cD282bCFfe8deC7cE76Be0A2cC1Ca`

Buy orders (bids) and sell orders (asks) are shown separately with price, amount and total.

### Placing a limit order
1. Open Exchange, choose Buy or Sell, enter price and amount.
2. Your wallet signs the order locally with EIP-712 using the exact settlement contract `Order` struct (`maker`, `baseToken`, `quoteToken`, `isBuy`, `amount`, `price`, `nonce`, `expiry`) bound to Sepolia `chainId` (`11155111`) and `verifyingContract` (`0xa9270105EC4604CDEdcac465aa98f1373495F990`).
3. Only the public order and the signature are sent to the backend.
4. The backend recovers the signer from the signature. It rejects the order if the signer does not
   match (HTTP 401), if `verifyingContract`, token pair, or expiry is invalid (HTTP 400), or if the nonce was already used (HTTP 409).

### Matching
- Price-time priority: the highest bid and the lowest ask go first; at the same price the earlier order wins.
- A buy matches a sell when the buy price is greater than or equal to the sell price, and executes at the seller's limit price.
- Partial fills are supported; the remaining amount stays open.
- You cannot trade against your own orders (self-trade prevention).
- Amounts and prices use exact `uint256` integer arithmetic (`18` decimals for `cvWETH`, `6` decimals for `cvUSDC`) to avoid rounding errors.

### Matched is not settled
A match only means two orders are compatible. Tokens move only when the settlement contract executes
on-chain and the transaction is confirmed. Settlement status values: pending, submitted, settled, failed.

### Cancelling
Cancelling an order also requires an EIP-712 signature from your wallet, so only the order owner can cancel.

## On-chain settlement (deployed on Ethereum Sepolia)

CryptoVaultSettlement.sol settleMatchedOrders():
1. Checks sides, matching tokens, no self-trade, buy price >= sell price, and expiry.
2. Rebuilds each order's EIP-712 digest using Keccak-256 and a domain bound to the chain ID and the
   contract address.
3. Rejects cancelled orders and overfills (on-chain filledAmount tracking).
4. Recovers both signers with ecrecover, rejecting malleable (high-s) signatures.
5. Updates fill state, then calls ERC-20 transferFrom twice: base token seller to buyer, quote token
   buyer to seller.
6. If either transfer fails, the whole transaction reverts. This is atomic settlement.
7. Emits an OrderSettled event, which is the on-chain record of the trade.
Users must first approve the settlement contract to spend their tokens (ERC-20 allowance). A relayer
paying gas does not give it permission to move your tokens.

## Gas and the relayer (implemented — selective sponsorship)

Gasless does not mean free: the server's gas relayer submits `settleMatchedOrders` on Ethereum Sepolia
and pays the ETH gas. CryptoVault uses selectively sponsored gas: viewing markets, creating signed
orders and off-chain cancellation cost no gas; matched trades whose quote value meets the minimum
threshold (default `10 cvUSDC`, configured via `RELAYER_MIN_TRADE_USDC`) are automatically submitted
by the relayer and marked `SETTLED` strictly after verifying the Sepolia transaction receipt
(`status === 1`, target `CryptoVaultSettlement` address, and matching `OrderSettled` event log).
Trades below the minimum stay `PENDING` without spending relayer gas, and unverified settlement status
updates are blocked (`HTTP 403`).

## Troubleshooting

- Wallet locked after refresh: by design. Unlock with your password.
- Wrong password error: check caps lock and retry, or restore from the recovery phrase.
- Unrecognized word at Word N: check spelling of that word.
- Invalid checksum: all words are valid but the order or one word is wrong.
- Balance unavailable: the Sepolia RPC URL is not configured or the node is unreachable.
- Order rejected with invalid signature: the wallet was locked or changed; unlock and retry.
- Order rejected as expired: orders are valid for 24 hours; create a new one.
- AI assistant unavailable: the local Ollama or RAG service is not running.

## Transaction hash
A transaction hash (0x followed by 64 hex characters) uniquely identifies an on-chain transaction.
You can look it up on a Sepolia block explorer such as sepolia.etherscan.io.

## Implemented vs planned

Implemented: wallet create/import/encrypt/unlock/lock, public wallet registration, Sepolia ETH &
ERC-20 (`cvWETH`, `cvUSDC`) balances, testnet faucet minting (`faucetMint`), limited ERC-20 settlement
approvals and revocations (`approve(0)`), Sepolia deployment of `CryptoVaultSettlement`, `cvWETH`, and
`cvUSDC`, unified EIP-712 contract `Order` signing across frontend/backend/contract, pre-order on-chain
balance/allowance/reservation/expiry enforcement, off-chain order book and seller-price matching engine,
selective server gas relayer (`>= 10 cvUSDC` minimum trade value) and on-chain Sepolia receipt +
`OrderSettled` event verification before marking trades `SETTLED`, portfolio view, local RAG assistant service.

Planned: multi-ERC-20 token registry + pair selector + `cvDCT/cvUSDC` (Stage 5), safe signing
confirmation screen and documentation update (Stage 6).

## Known security limitations
A browser wallet is not equivalent to a hardware wallet. Risks include malicious browser extensions,
cross-site scripting, compromised devices, compromised dependencies, phishing, weak passwords and
browser memory exposure. CryptoVault has not been formally audited.
