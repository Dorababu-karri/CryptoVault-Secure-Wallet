import { expect } from "chai";
import { network } from "hardhat";

const { ethers } = await network.create();

describe("TATToken", function () {
  let tatToken;
  let owner;
  let user1;
  let user2;

  beforeEach(async function () {
    // Get signers
    [owner, user1, user2] = await ethers.getSigners();

    // Deploy the TATToken contract
    const TATToken = await ethers.getContractFactory("TATToken");
    tatToken = await TATToken.deploy();
  });

  describe("Deployment", function () {
    it("Should have the correct name and symbol", async function () {
      expect(await tatToken.name()).to.equal("Tradeable Asset Token");
      expect(await tatToken.symbol()).to.equal("TAT");
    });

    it("Should assign the initial total supply to the deployer", async function () {
      const ownerBalance = await tatToken.balanceOf(owner.address);
      const expectedSupply = ethers.parseUnits("1000000", 18);
      
      expect(await tatToken.totalSupply()).to.equal(expectedSupply);
      expect(ownerBalance).to.equal(expectedSupply);
    });
  });

  describe("Faucet", function () {
    it("Should allow an arbitrary user to claim <= 1,000 TAT via faucet()", async function () {
      const claimAmount = ethers.parseUnits("1000", 18);
      
      // User1 claims from faucet
      await tatToken.connect(user1).faucet(user1.address, claimAmount);
      
      const user1Balance = await tatToken.balanceOf(user1.address);
      expect(user1Balance).to.equal(claimAmount);
    });

    it("Should emit the FaucetClaimed event with correct arguments", async function () {
      const claimAmount = ethers.parseUnits("500", 18);
      
      await expect(tatToken.connect(user2).faucet(user2.address, claimAmount))
        .to.emit(tatToken, "FaucetClaimed")
        .withArgs(user2.address, claimAmount);
    });

    it("Should revert with ExceedsFaucetLimit if a user requests more than 1,000 TAT", async function () {
      const excessiveAmount = ethers.parseUnits("1001", 18);
      
      await expect(
        tatToken.connect(user1).faucet(user1.address, excessiveAmount)
      ).to.be.revertedWithCustomError(tatToken, "ExceedsFaucetLimit");
    });
  });
});
