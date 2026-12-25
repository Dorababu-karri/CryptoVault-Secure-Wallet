const hre = require('hardhat');

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log('Deploying CryptoVault contracts with:', deployer.address);

  const TestERC20 = await hre.ethers.getContractFactory('TestERC20');
  const weth = await TestERC20.deploy(
    'CryptoVault Wrapped ETH',
    'cvWETH',
    18,
    hre.ethers.parseUnits('1000', 18)
  );
  await weth.waitForDeployment();

  const usdc = await TestERC20.deploy(
    'CryptoVault Test USDC',
    'cvUSDC',
    6,
    hre.ethers.parseUnits('1000000', 6)
  );
  await usdc.waitForDeployment();

  const Settlement = await hre.ethers.getContractFactory('CryptoVaultSettlement');
  const settlement = await Settlement.deploy();
  await settlement.waitForDeployment();

  console.log('cvWETH deployed to:', await weth.getAddress());
  console.log('cvUSDC deployed to:', await usdc.getAddress());
  console.log('CryptoVaultSettlement deployed to:', await settlement.getAddress());
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
