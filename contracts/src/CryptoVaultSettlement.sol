// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20Minimal {
    function transferFrom(address from, address to, uint256 value) external returns (bool);
}

/**
 * @title CryptoVaultSettlement
 * @notice Non-custodial atomic settlement contract for CryptoVault off-chain matched orders.
 *         Verifies EIP-712 signatures from both buyer and seller and swaps ERC-20 tokens
 *         atomically in a single transaction (no custody held by the contract).
 */
contract CryptoVaultSettlement {
    bytes32 public constant EIP712_DOMAIN_TYPEHASH =
        keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)");

    bytes32 public constant ORDER_TYPEHASH =
        keccak256(
            "Order(address maker,address baseToken,address quoteToken,bool isBuy,uint256 amount,uint256 price,uint256 nonce,uint256 expiry)"
        );

    uint256 private constant SECP256K1_HALF_ORDER =
        0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    uint256 private constant PRICE_SCALE = 1e18;

    bytes32 public immutable DOMAIN_SEPARATOR;

    mapping(bytes32 => uint256) public filledAmount;
    mapping(bytes32 => bool) public cancelled;

    uint256 private _locked = 1;

    struct Order {
        address maker;
        address baseToken;
        address quoteToken;
        bool isBuy;
        uint256 amount;
        uint256 price;
        uint256 nonce;
        uint256 expiry;
    }

    event OrderSettled(
        bytes32 indexed buyDigest,
        bytes32 indexed sellDigest,
        address indexed buyer,
        address seller,
        address baseToken,
        address quoteToken,
        uint256 fillAmount,
        uint256 executionPrice,
        uint256 quoteAmount
    );

    event OrderCancelled(bytes32 indexed orderDigest, address indexed maker);

    modifier nonReentrant() {
        require(_locked == 1, "REENTRANCY_GUARD");
        _locked = 2;
        _;
        _locked = 1;
    }

    constructor() {
        DOMAIN_SEPARATOR = keccak256(
            abi.encode(
                EIP712_DOMAIN_TYPEHASH,
                keccak256(bytes("CryptoVault")),
                keccak256(bytes("1")),
                block.chainid,
                address(this)
            )
        );
    }

    function hashOrder(Order calldata order) public view returns (bytes32) {
        bytes32 structHash = keccak256(
            abi.encode(
                ORDER_TYPEHASH,
                order.maker,
                order.baseToken,
                order.quoteToken,
                order.isBuy,
                order.amount,
                order.price,
                order.nonce,
                order.expiry
            )
        );
        return keccak256(abi.encodePacked("\x19\x01", DOMAIN_SEPARATOR, structHash));
    }

    function recoverSigner(bytes32 digest, bytes calldata signature) public pure returns (address) {
        require(signature.length == 65, "INVALID_SIGNATURE_LENGTH");

        bytes32 r;
        bytes32 s;
        uint8 v;

        assembly {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }

        if (v < 27) {
            v += 27;
        }
        require(v == 27 || v == 28, "INVALID_SIGNATURE_V");
        require(uint256(s) <= SECP256K1_HALF_ORDER, "INVALID_SIGNATURE_S");

        address signer = ecrecover(digest, v, r, s);
        require(signer != address(0), "ZERO_SIGNER");
        return signer;
    }

    /**
     * @notice Atomically settles a matched buy/sell order pair signed via EIP-712.
     *         If either ERC-20 transfer fails, the entire transaction reverts.
     */
    function settleMatchedOrders(
        Order calldata buyOrder,
        bytes calldata buySignature,
        Order calldata sellOrder,
        bytes calldata sellSignature,
        uint256 fillAmount
    ) external nonReentrant {
        require(buyOrder.isBuy && !sellOrder.isBuy, "INVALID_ORDER_SIDES");
        require(buyOrder.baseToken == sellOrder.baseToken, "BASE_TOKEN_MISMATCH");
        require(buyOrder.quoteToken == sellOrder.quoteToken, "QUOTE_TOKEN_MISMATCH");
        require(buyOrder.baseToken != address(0) && buyOrder.quoteToken != address(0), "ZERO_TOKEN");
        require(buyOrder.maker != sellOrder.maker, "SELF_TRADE_NOT_ALLOWED");
        require(buyOrder.price >= sellOrder.price, "PRICES_DO_NOT_CROSS");
        require(block.timestamp <= buyOrder.expiry, "BUY_ORDER_EXPIRED");
        require(block.timestamp <= sellOrder.expiry, "SELL_ORDER_EXPIRED");
        require(fillAmount > 0, "ZERO_FILL_AMOUNT");

        bytes32 buyDigest = hashOrder(buyOrder);
        bytes32 sellDigest = hashOrder(sellOrder);

        require(!cancelled[buyDigest], "BUY_ORDER_CANCELLED");
        require(!cancelled[sellDigest], "SELL_ORDER_CANCELLED");
        require(filledAmount[buyDigest] + fillAmount <= buyOrder.amount, "BUY_OVERFILL");
        require(filledAmount[sellDigest] + fillAmount <= sellOrder.amount, "SELL_OVERFILL");

        require(recoverSigner(buyDigest, buySignature) == buyOrder.maker, "INVALID_BUY_SIGNATURE");
        require(recoverSigner(sellDigest, sellSignature) == sellOrder.maker, "INVALID_SELL_SIGNATURE");

        uint256 executionPrice = sellOrder.price;
        uint256 quoteAmount = (fillAmount * executionPrice) / PRICE_SCALE;
        require(quoteAmount > 0, "ZERO_QUOTE_AMOUNT");

        // Effects before external token transfers
        filledAmount[buyDigest] += fillAmount;
        filledAmount[sellDigest] += fillAmount;

        // Atomic peer-to-peer swaps (contract never holds funds)
        _safeTransferFrom(sellOrder.baseToken, sellOrder.maker, buyOrder.maker, fillAmount);
        _safeTransferFrom(buyOrder.quoteToken, buyOrder.maker, sellOrder.maker, quoteAmount);

        emit OrderSettled(
            buyDigest,
            sellDigest,
            buyOrder.maker,
            sellOrder.maker,
            buyOrder.baseToken,
            buyOrder.quoteToken,
            fillAmount,
            executionPrice,
            quoteAmount
        );
    }

    function cancelOrder(Order calldata order) external {
        require(msg.sender == order.maker, "NOT_ORDER_MAKER");
        bytes32 digest = hashOrder(order);
        require(!cancelled[digest], "ALREADY_CANCELLED");
        cancelled[digest] = true;
        emit OrderCancelled(digest, msg.sender);
    }

    function _safeTransferFrom(address token, address from, address to, uint256 value) private {
        (bool success, bytes memory data) = token.call(
            abi.encodeWithSelector(IERC20Minimal.transferFrom.selector, from, to, value)
        );
        require(success && (data.length == 0 || abi.decode(data, (bool))), "ERC20_TRANSFER_FAILED");
    }
}
