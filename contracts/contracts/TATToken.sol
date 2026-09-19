// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;       

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title Tradeable Asset Token (TAT)
 * @notice A standard ERC20 token with a built-in public faucet for testing on the CryptoVault platform.
 * @dev Inherits from OpenZeppelin's ERC20 and Ownable implementations.
 */
contract TATToken is ERC20, Ownable {
    /// @notice Custom error thrown when a faucet request exceeds the maximum allowed limit.
    error ExceedsFaucetLimit();

    /// @notice Custom error thrown when trying to mint to the zero address via faucet.
    error InvalidRecipient();

    /// @notice Event emitted when tokens are successfully claimed from the faucet.
    /// @param recipient The address receiving the tokens.
    /// @param amount The number of tokens minted.
    event FaucetClaimed(address indexed recipient, uint256 amount);

    /**
     * @notice Constructor that mints the initial supply to the deployer.
     * @dev Mints 1,000,000 TAT tokens (with 18 decimals) to msg.sender.
     */
    constructor() ERC20("Tradeable Asset Token", "TAT") Ownable(msg.sender) {
        _mint(msg.sender, 1_000_000 * 10 ** decimals());
    }

    /**
     * @notice Public faucet allowing anyone to mint a limited number of test tokens.
     * @dev Mints up to 1,000 TAT per call. Reverts if the requested amount exceeds the limit.
     * @param recipient The address to receive the minted tokens.
     * @param amount The amount of tokens to mint (in wei).
     */
    function faucet(address recipient, uint256 amount) external {
        if (amount > 1000 * 10 ** decimals()) {
            revert ExceedsFaucetLimit();
        }
        if (recipient == address(0)) {
            revert InvalidRecipient();
        }

        _mint(recipient, amount);
        emit FaucetClaimed(recipient, amount);
    }
}
