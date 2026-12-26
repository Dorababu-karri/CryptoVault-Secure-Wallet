import { ethers } from 'ethers';
import {
  buildEip712Domain,
  CANCEL_ORDER_EIP712_TYPES,
  ORDER_EIP712_TYPES,
  signCancelOrder,
  signLimitOrder,
} from './orderSigning';
import { DEFAULT_SETTLEMENT_CONTRACT_ADDRESS } from '../contracts/settlement';

const LIVE_SEPOLIA_DOMAIN_SEPARATOR =
  '0x34a92635eb2d17ade9183fe3a0293886ae5edfbebb7ebf505c24fe7ee3044c65';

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
  const domain = buildEip712Domain(DEFAULT_SETTLEMENT_CONTRACT_ADDRESS);

  // 0. Domain separator matches deployed Sepolia CryptoVaultSettlement.sol byte-for-byte
  const localDomainHash = ethers.TypedDataEncoder.hashDomain(domain);
  assert(
    localDomainHash === LIVE_SEPOLIA_DOMAIN_SEPARATOR,
    'Frontend EIP-712 domain hash matches live Sepolia CryptoVaultSettlement DOMAIN_SEPARATOR'
  );

  // 1. Valid limit order signing, scaling, and recovery
  const signedOrder = await signLimitOrder(wallet.privateKey, {
    walletAddress: wallet.address,
    pair: 'cvWETH/cvUSDC',
    side: 'BUY',
    price: '2500.50',
    amount: '0.5',
  });

  const recoveredSigner = ethers.verifyTypedData(
    domain,
    ORDER_EIP712_TYPES,
    {
      maker: ethers.getAddress(signedOrder.maker),
      baseToken: ethers.getAddress(signedOrder.baseToken),
      quoteToken: ethers.getAddress(signedOrder.quoteToken),
      isBuy: signedOrder.isBuy,
      amount: BigInt(signedOrder.amount),
      price: BigInt(signedOrder.price),
      nonce: BigInt(signedOrder.nonce),
      expiry: BigInt(signedOrder.expiry),
    },
    signedOrder.signature
  );

  assert(
    /^0x[0-9a-fA-F]{130}$/.test(signedOrder.signature) &&
      recoveredSigner.toLowerCase() === wallet.address.toLowerCase(),
    'signLimitOrder produces verifiable 65-byte EIP-712 contract Order signature matching wallet address'
  );
  assert(
    signedOrder.amount === '500000000000000000' &&
      signedOrder.price === '2500500000' &&
      signedOrder.isBuy === true,
    'signLimitOrder encodes 18-decimal cvWETH amount (5e17) and 6-decimal cvUSDC price (2500.5e6) accurately'
  );
  assert(
    !JSON.stringify(signedOrder).includes(wallet.privateKey),
    'Signed order payload never includes privateKey'
  );
  assert(
    signedOrder.expiry > Math.floor(Date.now() / 1000),
    'Signed order expiry is set in the future'
  );

  // 2. Unique uint256 decimal nonce per signed order
  const signedOrder2 = await signLimitOrder(wallet.privateKey, {
    walletAddress: wallet.address,
    pair: 'cvWETH/cvUSDC',
    side: 'BUY',
    price: '2500.50',
    amount: '0.5',
  });
  assert(
    /^\d+$/.test(signedOrder.nonce) && signedOrder.nonce !== signedOrder2.nonce,
    'Each signed order generates a unique uint256 decimal nonce'
  );

  // 3. Reject mismatched signer/address
  let mismatchRejected = false;
  try {
    await signLimitOrder(wallet.privateKey, {
      walletAddress: otherWallet.address,
      pair: 'cvWETH/cvUSDC',
      side: 'SELL',
      price: '2600',
      amount: '1',
    });
  } catch {
    mismatchRejected = true;
  }
  assert(mismatchRejected, 'Rejects signing when privateKey does not match walletAddress');

  // 4. Reject dust order whose quote value would round to zero on-chain
  let dustRejected = false;
  try {
    await signLimitOrder(wallet.privateKey, {
      walletAddress: wallet.address,
      pair: 'cvWETH/cvUSDC',
      side: 'BUY',
      price: '1',
      amount: '0.0000000000001',
    });
  } catch {
    dustRejected = true;
  }
  assert(dustRejected, 'Rejects dust orders that round to 0 quote units on-chain');

  // 4b. Custom TTL sets exact expiry bound and rejects > 7 days
  const shortOrder = await signLimitOrder(wallet.privateKey, {
    walletAddress: wallet.address,
    pair: 'cvWETH/cvUSDC',
    side: 'SELL',
    price: '2500',
    amount: '1',
    ttlSeconds: 900,
  });
  const ttlDelta = shortOrder.expiry - Math.floor(Date.now() / 1000);
  assert(ttlDelta > 890 && ttlDelta <= 905, 'Custom ttlSeconds sets matching 15-minute expiry');

  let longTtlRejected = false;
  try {
    await signLimitOrder(wallet.privateKey, {
      walletAddress: wallet.address,
      pair: 'cvWETH/cvUSDC',
      side: 'SELL',
      price: '2500',
      amount: '1',
      ttlSeconds: 8 * 86400,
    });
  } catch {
    longTtlRejected = true;
  }
  assert(longTtlRejected, 'Rejects order expiry duration exceeding 7 days');

  // 5. Cancel order signing and verification
  const orderId = '00000000-0000-4000-8000-000000000042';
  const signedCancel = await signCancelOrder(wallet.privateKey, orderId, wallet.address);
  const recoveredCancelSigner = ethers.verifyTypedData(
    domain,
    CANCEL_ORDER_EIP712_TYPES,
    {
      orderId,
      maker: ethers.getAddress(signedCancel.maker),
      nonce: BigInt(signedCancel.nonce),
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
