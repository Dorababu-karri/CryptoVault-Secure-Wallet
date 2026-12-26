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

  it('reverts on an invalid signature and on a cancelled order', async function () {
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

  // ---------- Helpers for edge-case tests ----------
  async function makeOrders(f, overrides = {}) {
    const now = (await ethers.provider.getBlock('latest')).timestamp;
    const base = {
      baseToken: await f.weth.getAddress(),
      quoteToken: await f.usdc.getAddress(),
      amount: ethers.parseUnits('1', 18),
      price: 2500n * 10n ** 6n,
      expiry: BigInt(now + 3600),
    };
    const buyOrder = { ...base, maker: f.buyer.address, isBuy: true, nonce: 10n, ...overrides.buy };
    const sellOrder = { ...base, maker: f.seller.address, isBuy: false, nonce: 10n, ...overrides.sell };
    const buySig = await f.buyer.signTypedData(f.domain, f.types, buyOrder);
    const sellSig = await f.seller.signTypedData(f.domain, f.types, sellOrder);
    return { buyOrder, sellOrder, buySig, sellSig };
  }

  async function approveAll(f) {
    await f.weth.connect(f.seller).approve(f.settlementAddr, ethers.MaxUint256);
    await f.usdc.connect(f.buyer).approve(f.settlementAddr, ethers.MaxUint256);
  }

  it('rejects an expired order', async function () {
    const f = await deployFixture();
    await approveAll(f);
    const now = (await ethers.provider.getBlock('latest')).timestamp;
    const o = await makeOrders(f, { sell: { expiry: BigInt(now + 10) } });
    await ethers.provider.send('evm_increaseTime', [60]);
    await ethers.provider.send('evm_mine', []);
    await expect(
      f.settlement.connect(f.relayer).settleMatchedOrders(o.buyOrder, o.buySig, o.sellOrder, o.sellSig, o.sellOrder.amount)
    ).to.be.revertedWith('SELL_ORDER_EXPIRED');
  });

  it('supports partial fills and blocks replay / overfill', async function () {
    const f = await deployFixture();
    await approveAll(f);
    const o = await makeOrders(f);
    const half = ethers.parseUnits('0.5', 18);

    await f.settlement.connect(f.relayer).settleMatchedOrders(o.buyOrder, o.buySig, o.sellOrder, o.sellSig, half);
    await f.settlement.connect(f.relayer).settleMatchedOrders(o.buyOrder, o.buySig, o.sellOrder, o.sellSig, half);
    expect(await f.weth.balanceOf(f.buyer.address)).to.equal(ethers.parseUnits('1', 18));
    expect(await f.usdc.balanceOf(f.seller.address)).to.equal(2500n * 10n ** 6n);

    // Third submission of the same signatures = replay -> overfill
    await expect(
      f.settlement.connect(f.relayer).settleMatchedOrders(o.buyOrder, o.buySig, o.sellOrder, o.sellSig, 1n)
    ).to.be.revertedWith('BUY_OVERFILL');
  });

  it('executes at the seller price and refunds nothing extra to the buyer', async function () {
    const f = await deployFixture();
    await approveAll(f);
    const o = await makeOrders(f, { sell: { price: 2400n * 10n ** 6n } });
    await f.settlement.connect(f.relayer).settleMatchedOrders(o.buyOrder, o.buySig, o.sellOrder, o.sellSig, o.sellOrder.amount);
    expect(await f.usdc.balanceOf(f.seller.address)).to.equal(2400n * 10n ** 6n);
    expect(await f.usdc.balanceOf(f.buyer.address)).to.equal(10000n * 10n ** 6n - 2400n * 10n ** 6n);
  });

  it('reverts atomically when the buyer gave no allowance (no tokens move)', async function () {
    const f = await deployFixture();
    await f.weth.connect(f.seller).approve(f.settlementAddr, ethers.MaxUint256); // seller only
    const o = await makeOrders(f);
    await expect(
      f.settlement.connect(f.relayer).settleMatchedOrders(o.buyOrder, o.buySig, o.sellOrder, o.sellSig, o.sellOrder.amount)
    ).to.be.revertedWith('ERC20_TRANSFER_FAILED');
    // Atomic: seller's WETH did not move even though the WETH leg would have succeeded
    expect(await f.weth.balanceOf(f.seller.address)).to.equal(ethers.parseUnits('5', 18));
    expect(await f.weth.balanceOf(f.buyer.address)).to.equal(0n);
  });

  it('reverts when the seller does not own enough tokens', async function () {
    const f = await deployFixture();
    await approveAll(f);
    const big = ethers.parseUnits('6', 18); // seller only has 5
    const o = await makeOrders(f, { buy: { amount: big }, sell: { amount: big } });
    await expect(
      f.settlement.connect(f.relayer).settleMatchedOrders(o.buyOrder, o.buySig, o.sellOrder, o.sellSig, big)
    ).to.be.revertedWith('ERC20_TRANSFER_FAILED');
  });

  it('rejects prices that do not cross and self-trades', async function () {
    const f = await deployFixture();
    await approveAll(f);
    const noCross = await makeOrders(f, { buy: { price: 2000n * 10n ** 6n } });
    await expect(
      f.settlement.connect(f.relayer).settleMatchedOrders(noCross.buyOrder, noCross.buySig, noCross.sellOrder, noCross.sellSig, 1n)
    ).to.be.revertedWith('PRICES_DO_NOT_CROSS');

    const selfBuy = { ...noCross.sellOrder, isBuy: true, price: 2500n * 10n ** 6n, nonce: 99n };
    const selfSig = await f.seller.signTypedData(f.domain, f.types, selfBuy);
    await expect(
      f.settlement.connect(f.relayer).settleMatchedOrders(selfBuy, selfSig, noCross.sellOrder, noCross.sellSig, 1n)
    ).to.be.revertedWith('SELF_TRADE_NOT_ALLOWED');
  });

  it('only the maker can cancel their own order', async function () {
    const f = await deployFixture();
    const o = await makeOrders(f);
    await expect(f.settlement.connect(f.relayer).cancelOrder(o.sellOrder)).to.be.revertedWith('NOT_ORDER_MAKER');
  });
});
