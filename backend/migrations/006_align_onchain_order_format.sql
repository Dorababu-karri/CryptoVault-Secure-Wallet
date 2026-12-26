-- Clear pre-Stage-2 incompatible ETH/USDC rows (signed with legacy non-contract EIP-712 format)
DELETE FROM order_matches WHERE pair = 'ETH/USDC';
DELETE FROM orders WHERE pair = 'ETH/USDC';

-- Widen human-readable decimal columns to support 18-decimal ERC-20 tokens
ALTER TABLE orders
    ALTER COLUMN price TYPE NUMERIC(38, 18),
    ALTER COLUMN amount TYPE NUMERIC(38, 18),
    ALTER COLUMN remaining_amount TYPE NUMERIC(38, 18);

ALTER TABLE order_matches
    ALTER COLUMN price TYPE NUMERIC(38, 18),
    ALTER COLUMN amount TYPE NUMERIC(38, 18);

-- Add exact on-chain CryptoVaultSettlement.Order struct columns (uint256 = NUMERIC(78, 0))
ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS base_token TEXT,
    ADD COLUMN IF NOT EXISTS quote_token TEXT,
    ADD COLUMN IF NOT EXISTS verifying_contract TEXT,
    ADD COLUMN IF NOT EXISTS amount_raw NUMERIC(78, 0),
    ADD COLUMN IF NOT EXISTS remaining_amount_raw NUMERIC(78, 0),
    ADD COLUMN IF NOT EXISTS price_raw NUMERIC(78, 0);

ALTER TABLE order_matches
    ADD COLUMN IF NOT EXISTS amount_raw NUMERIC(78, 0),
    ADD COLUMN IF NOT EXISTS price_raw NUMERIC(78, 0);

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'orders_raw_positive_check'
          AND conrelid = 'orders'::regclass
    ) THEN
        ALTER TABLE orders
            ADD CONSTRAINT orders_raw_positive_check
            CHECK (
                (amount_raw IS NULL OR amount_raw > 0)
                AND (price_raw IS NULL OR price_raw > 0)
                AND (remaining_amount_raw IS NULL OR remaining_amount_raw >= 0)
            );
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_orders_book_raw_lookup
    ON orders (pair, status, side, price_raw, created_at);
