import { ethers } from 'ethers';
import {
  CANCEL_ORDER_EIP712_TYPES,
  CRYPTOVAULT_EIP712_DOMAIN,
  ORDER_EIP712_TYPES,
  signCancelOrder,
  signLimitOrder,
} from './orderSigning';

async function runOrderSigningTests() {
  console.log('=== EIP-712 ORDER SIGNING TESTS ===');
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

  const wallet = ethers.Wallet.createRandom();
  const otherWallet = ethers.Wallet.createRandom();

  // 1. Valid limit order signing and recovery
  const signedOrder = await signLimitOrder(wallet.privateKey, {
    walletAddress: wallet.address,
    pair: 'ETH/USDC',
    side: 'BUY',
    price: '2500.50',
    amount: '0.5',
  });

  const recoveredSigner = ethers.verifyTypedData(
    CRYPTOVAULT_EIP712_DOMAIN,
    ORDER_EIP712_TYPES,
    {
      walletAddress: signedOrder.walletAddress,
      pair: signedOrder.pair,
      side: signedOrder.side,
      price: signedOrder.price,
      amount: signedOrder.amount,
      nonce: signedOrder.nonce,
      expiry: signedOrder.expiry,
    },
    signedOrder.signature
  );

  assert(
    /^0x[0-9a-fA-F]{130}$/.test(signedOrder.signature) &&
      recoveredSigner.toLowerCase() === wallet.address.toLowerCase(),
    'signLimitOrder produces verifiable 65-byte EIP-712 signature matching wallet address'
  );
  assert(
    !JSON.stringify(signedOrder).includes(wallet.privateKey),
    'Signed order payload never includes privateKey'
  );
  assert(
    signedOrder.expiry > Math.floor(Date.now() / 1000),
    'Signed order expiry is set in the future'
  );

  // 2. Unique nonce per signed order
  const signedOrder2 = await signLimitOrder(wallet.privateKey, {
    walletAddress: wallet.address,
    pair: 'ETH/USDC',
    side: 'BUY',
    price: '2500.50',
    amount: '0.5',
  });
  assert(signedOrder.nonce !== signedOrder2.nonce, 'Each signed order generates a unique nonce');

  // 3. Reject mismatched signer/address
  let mismatchRejected = false;
  try {
    await signLimitOrder(wallet.privateKey, {
      walletAddress: otherWallet.address,
      pair: 'ETH/USDC',
      side: 'SELL',
      price: '2600',
      amount: '1',
    });
  } catch {
    mismatchRejected = true;
  }
  assert(mismatchRejected, 'Rejects signing when privateKey does not match walletAddress');

  // 4. Cancel order signing and verification
  const orderId = '00000000-0000-4000-8000-000000000042';
  const signedCancel = await signCancelOrder(wallet.privateKey, orderId, wallet.address);
  const recoveredCancelSigner = ethers.verifyTypedData(
    CRYPTOVAULT_EIP712_DOMAIN,
    CANCEL_ORDER_EIP712_TYPES,
    {
      orderId,
      walletAddress: signedCancel.walletAddress,
      nonce: signedCancel.nonce,
    },
    signedCancel.signature
  );
  assert(
    recoveredCancelSigner.toLowerCase() === wallet.address.toLowerCase() &&
      !JSON.stringify(signedCancel).includes(wallet.privateKey),
    'signCancelOrder produces verifiable EIP-712 signature without exposing privateKey'
  );

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runOrderSigningTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
