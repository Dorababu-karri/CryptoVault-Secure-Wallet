import { ethers } from 'ethers';
import {
  approveTokenAllowance,
  fetchWalletTokenPositions,
  fetchWalletTokenPositionsNonBlocking,
  mintTestTokens,
  parsePositiveTokenUnits,
  revokeTokenAllowance,
} from './erc20Rpc';
import { getConfiguredTestTokens } from '../contracts/tokens';

async function runErc20RpcTests() {
  console.log('=== ERC-20 RPC, FAUCET & LIMITED APPROVAL TESTS ===');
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

  const [weth, usdc] = getConfiguredTestTokens();
  const wallet = ethers.Wallet.createRandom();
  const otherWallet = ethers.Wallet.createRandom();

  // 1. Exact decimal parsing per token
  assert(
    parsePositiveTokenUnits('1.5', weth) === 1500000000000000000n &&
      parsePositiveTokenUnits('2500.25', usdc) === 2500250000n,
    'parsePositiveTokenUnits scales 18-dec cvWETH and 6-dec cvUSDC without float drift'
  );

  let badDecimalsRejected = false;
  try {
    parsePositiveTokenUnits('1.1234567', usdc); // 7 decimals on 6-dec token
  } catch {
    badDecimalsRejected = true;
  }
  assert(badDecimalsRejected, 'parsePositiveTokenUnits rejects excess decimals beyond token precision');

  let zeroRejected = false;
  try {
    parsePositiveTokenUnits('0', weth);
  } catch {
    zeroRejected = true;
  }
  assert(zeroRejected, 'parsePositiveTokenUnits rejects zero approval amount');

  // 2. Non-blocking behavior when VITE_SEPOLIA_RPC_URL is unconfigured
  const unconf = await fetchWalletTokenPositionsNonBlocking(wallet.address);
  assert(
    unconf.status === 'unconfigured',
    'fetchWalletTokenPositionsNonBlocking returns unconfigured with zero network requests when RPC URL unset'
  );

  // 3. Rejects invalid wallet address
  let badAddrRejected = false;
  try {
    await fetchWalletTokenPositions('not-an-address');
  } catch {
    badAddrRejected = true;
  }
  assert(badAddrRejected, 'fetchWalletTokenPositions rejects malformed Ethereum address');

  // 4. Rejects wrong chain ID provider (e.g. Mainnet 1 instead of Sepolia 11155111)
  const wrongChainProvider = {
    getNetwork: async () => ({ chainId: 1n }),
  } as unknown as ethers.Provider;

  let wrongChainRejected = false;
  try {
    await fetchWalletTokenPositions(wallet.address, { provider: wrongChainProvider });
  } catch {
    wrongChainRejected = true;
  }
  assert(wrongChainRejected, 'Rejects provider connected to non-Sepolia chain ID');

  // 5. Key/address mismatch guards on approve, revoke, and faucetMint
  let approveMismatch = false;
  try {
    await approveTokenAllowance(wallet.privateKey, {
      walletAddress: otherWallet.address,
      token: weth,
      humanAmount: '1',
    });
  } catch {
    approveMismatch = true;
  }

  let revokeMismatch = false;
  try {
    await revokeTokenAllowance(wallet.privateKey, {
      walletAddress: otherWallet.address,
      token: weth,
    });
  } catch {
    revokeMismatch = true;
  }

  let mintMismatch = false;
  try {
    await mintTestTokens(wallet.privateKey, {
      walletAddress: otherWallet.address,
      token: usdc,
      humanAmount: '100',
    });
  } catch {
    mintMismatch = true;
  }
  assert(
    approveMismatch && revokeMismatch && mintMismatch,
    'approve, revoke, and mintTestTokens reject mismatched privateKey/walletAddress locally'
  );

  // 6. Faucet cap (> 10,000 tokens) rejected before RPC call
  let faucetCapRejected = false;
  try {
    await mintTestTokens(wallet.privateKey, {
      walletAddress: wallet.address,
      token: usdc,
      humanAmount: '10001',
    });
  } catch {
    faucetCapRejected = true;
  }
  assert(faucetCapRejected, 'mintTestTokens enforces 10,000 token faucet cap before RPC broadcast');

  // 7. Zero ETH gas balance rejected cleanly with user-friendly error
  const zeroEthSepoliaProvider = {
    getNetwork: async () => ({ chainId: 11155111n }),
    getBalance: async () => 0n,
  } as unknown as ethers.Provider;

  let zeroGasApproveRejected = false;
  try {
    await approveTokenAllowance(wallet.privateKey, {
      walletAddress: wallet.address,
      token: usdc,
      humanAmount: '500',
      options: { provider: zeroEthSepoliaProvider },
    });
  } catch (err) {
    zeroGasApproveRejected = err instanceof Error && err.message.includes('Sepolia test ETH');
  }
  assert(
    zeroGasApproveRejected,
    'approveTokenAllowance fails cleanly with helpful gas message when wallet has 0 Sepolia ETH'
  );

  console.log(`\nResults: ${passed}/${total} passed.`);
  if (passed !== total) process.exit(1);
}

runErc20RpcTests().catch((error) => {
  console.error(error);
  process.exit(1);
});
