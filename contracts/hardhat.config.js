require('dotenv').config();
require('@nomicfoundation/hardhat-toolbox');

const sepoliaUrl = process.env.SEPOLIA_RPC_URL || '';
const deployerKey = process.env.DEPLOYER_PRIVATE_KEY || '';

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: '0.8.20',
    settings: {
      // viaIR fixes "Stack too deep" in settleMatchedOrders (many struct fields + event args)
      viaIR: true,
      optimizer: {
        enabled: true,
        runs: 200,
      },
    },
  },
  paths: {
    sources: './src',
    tests: './test',
    cache: './cache',
    artifacts: './artifacts',
  },
  networks:
    sepoliaUrl && deployerKey
      ? {
          sepolia: {
            url: sepoliaUrl,
            accounts: [deployerKey],
            chainId: 11155111,
          },
        }
      : {},
};
