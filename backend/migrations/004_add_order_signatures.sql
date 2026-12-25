ALTER TABLE orders
    ADD COLUMN IF NOT EXISTS signature TEXT,
    ADD COLUMN IF NOT EXISTS order_nonce TEXT,
    ADD COLUMN IF NOT EXISTS order_expiry BIGINT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_orders_maker_nonce_unique
    ON orders (maker_address, order_nonce)
    WHERE order_nonce IS NOT NULL;
