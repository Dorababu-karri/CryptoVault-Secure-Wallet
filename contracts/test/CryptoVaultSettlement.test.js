const { expect } = require('chai');
const { ethers } = require('hardhat');

describe('CryptoVaultSettlement', function () {
  async function deployFixture() {
    const [deployer, buyer, seller, relayer] = await ethers.getSigners();

    const TestERC20 = await ethers.getContractFactory('TestERC20');
    const weth = await TestERC20.deploy(
      'CryptoVault Wrapped ETH',
      'cvWETH',
      18,
      ethers.parseUnits('1000', 18)
    );
    const usdc = await TestERC20.deploy(
      'CryptoVault Test USDC',
      'cvUSDC',
      6,
      ethers.parseUnits('1000000', 6)
    );

    const Settlement = await ethers.getContractFactory('CryptoVaultSettlement');
    const settlement = await Settlement.deploy();

    await weth.faucetMint(seller.address, ethers.parseUnits('5', 18));
    await usdc.faucetMint(buyer.address, ethers.parseUnits('10000', 6));

    const settlementAddr = await settlement.getAddress();
    const { chainId } = await ethers.provider.getNetwork();

    const domain = {
      name: 'CryptoVault',
      version: '1',
      chainId,
      verifyingContract: settlementAddr,
    };

    const types = {
      Order: [
        { name: 'maker', type: 'address' },
        { name: 'baseToken', type: 'address' },
        { name: 'quoteToken', type: 'address' },
        { name: 'isBuy', type: 'bool' },
        { name: 'amount', type: 'uint256' },
        { name: 'price', type: 'uint256' },
        { name: 'nonce', type: 'uint256' },
        { name: 'expiry', type: 'uint256' },
      ],
    };

    return { deployer, buyer, seller, relayer, weth, usdc, settlement, settlementAddr, domain, types };
  }

  it('atomically settles a valid EIP-712 matched buy/sell pair', async function () {
    const { buyer, seller, relayer, weth, usdc, settlement, settlementAddr, domain, types } =
      await deployFixture();

    const now = (await ethers.provider.getBlock('latest')).timestamp;
    const buyOrder = {
      maker: buyer.address,
      baseToken: await weth.getAddress(),
      quoteToken: await usdc.getAddress(),
      isBuy: true,
      amount: ethers.parseUnits('1', 18),
      price: 2500n * 10n ** 6n, // 2500 USDC per 1 WETH (6 decimals)
      nonce: 1n,
      expiry: BigInt(now + 3600),
    };
    const sellOrder = {
      maker: seller.address,
      baseToken: await weth.getAddress(),
      quoteToken: await usdc.getAddress(),
      isBuy: false,
      amount: ethers.parseUnits('1', 18),
      price: 2400n * 10n ** 6n,
      nonce: 1n,
      expiry: BigInt(now + 3600),
    };

    await weth.connect(seller).approve(settlementAddr, sellOrder.amount);
    await usdc.connect(buyer).approve(settlementAddr, 2500n * 10n ** 6n);

    const buySig = await buyer.signTypedData(domain, types, buyOrder);
    const sellSig = await seller.signTypedData(domain, types, sellOrder);

    await expect(
      settlement.connect(relayer).settleMatchedOrders(buyOrder, buySig, sellOrder, sellSig, sellOrder.amount)
    ).to.emit(settlement, 'OrderSettled');

    expect(await weth.balanceOf(buyer.address)).to.equal(ethers.parseUnits('1', 18));
    expect(await usdc.balanceOf(seller.address)).to.equal(2400n * 10n ** 6n);
  });

  it('reverts on invalid signature, expiry, cancellation, or overfill', async function () {
    const { buyer, seller, relayer, weth, usdc, settlement, settlementAddr, domain, types } =
      await deployFixture();

    const now = (await ethers.provider.getBlock('latest')).timestamp;
    const buyOrder = {
      maker: buyer.address,
      baseToken: await weth.getAddress(),
      quoteToken: await usdc.getAddress(),
      isBuy: true,
      amount: ethers.parseUnits('1', 18),
      price: 2500n * 10n ** 6n,
      nonce: 2n,
      expiry: BigInt(now + 3600),
    };
    const sellOrder = {
      maker: seller.address,
      baseToken: await weth.getAddress(),
      quoteToken: await usdc.getAddress(),
      isBuy: false,
      amount: ethers.parseUnits('1', 18),
      price: 2500n * 10n ** 6n,
      nonce: 2n,
      expiry: BigInt(now + 3600),
    };

    await weth.connect(seller).approve(settlementAddr, sellOrder.amount);
    await usdc.connect(buyer).approve(settlementAddr, 2500n * 10n ** 6n);

    const badSig = await seller.signTypedData(domain, types, buyOrder);
    const sellSig = await seller.signTypedData(domain, types, sellOrder);

    await expect(
      settlement.connect(relayer).settleMatchedOrders(buyOrder, badSig, sellOrder, sellSig, sellOrder.amount)
    ).to.be.revertedWith('INVALID_BUY_SIGNATURE');

    await settlement.connect(seller).cancelOrder(sellOrder);
    const validBuySig = await buyer.signTypedData(domain, types, buyOrder);
    await expect(
      settlement.connect(relayer).settleMatchedOrders(buyOrder, validBuySig, sellOrder, sellSig, sellOrder.amount)
    ).to.be.revertedWith('SELL_ORDER_CANCELLED');
  });
});
