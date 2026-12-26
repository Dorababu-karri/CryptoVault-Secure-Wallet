const fs = require('fs');
const path = require('path');
const hre = require('hardhat');

async function main() {
  const signers = await hre.ethers.getSigners();
  if (signers.length === 0) {
    throw new Error('No deployer account configured. Check SEPOLIA_RPC_URL and DEPLOYER_PRIVATE_KEY in contracts/.env.');
  }

  const [deployer] = signers;
  const network = await hre.ethers.provider.getNetwork();
  const balanceWei = await hre.ethers.provider.getBalance(deployer.address);

  console.log(`Network: ${hre.network.name} (chainId ${network.chainId.toString()})`);
  console.log(`Deployer: ${deployer.address}`);
  console.log(`Deployer ETH balance: ${hre.ethers.formatEther(balanceWei)} ETH`);

  if (balanceWei === 0n) {
    throw new Error(`Deployer ${deployer.address} has 0 ETH on ${hre.network.name}. Fund it with Sepolia test ETH first.`);
  }

  const TestERC20 = await hre.ethers.getContractFactory('TestERC20');
  const weth = await TestERC20.deploy(
    'CryptoVault Wrapped ETH',
    'cvWETH',
    18,
    hre.ethers.parseUnits('1000', 18)
  );
  await weth.waitForDeployment();
  const wethAddress = await weth.getAddress();
  const wethTxHash = weth.deploymentTransaction()?.hash ?? null;

  const usdc = await TestERC20.deploy(
    'CryptoVault Test USDC',
    'cvUSDC',
    6,
    hre.ethers.parseUnits('1000000', 6)
  );
  await usdc.waitForDeployment();
  const usdcAddress = await usdc.getAddress();
  const usdcTxHash = usdc.deploymentTransaction()?.hash ?? null;

  const Settlement = await hre.ethers.getContractFactory('CryptoVaultSettlement');
  const settlement = await Settlement.deploy();
  await settlement.waitForDeployment();
  const settlementAddress = await settlement.getAddress();
  const settlementTxHash = settlement.deploymentTransaction()?.hash ?? null;

  console.log('cvWETH deployed to:', wethAddress, 'tx:', wethTxHash);
  console.log('cvUSDC deployed to:', usdcAddress, 'tx:', usdcTxHash);
  console.log('CryptoVaultSettlement deployed to:', settlementAddress, 'tx:', settlementTxHash);

  if (hre.network.name !== 'hardhat') {
    const outDir = path.join(__dirname, '..', 'deployments');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, `${hre.network.name}.json`);
    const manifest = {
      network: hre.network.name,
      chainId: Number(network.chainId),
      deployer: deployer.address,
      settlementContract: settlementAddress,
      settlementTxHash,
      tokens: {
        cvWETH: {
          symbol: 'cvWETH',
          name: 'CryptoVault Wrapped ETH',
          decimals: 18,
          address: wethAddress,
          deployTxHash: wethTxHash,
        },
        cvUSDC: {
          symbol: 'cvUSDC',
          name: 'CryptoVault Test USDC',
          decimals: 6,
          address: usdcAddress,
          deployTxHash: usdcTxHash,
        },
      },
      deployedAt: new Date().toISOString(),
    };
    fs.writeFileSync(outFile, `${JSON.stringify(manifest, null, 2)}\n`);
    console.log(`Saved deployment manifest to: ${outFile}`);
  }
}

main().catch((error) => {
  console.error(error.message || error);
  process.exitCode = 1;
});
