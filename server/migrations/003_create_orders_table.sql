CREATE TABLE IF NOT EXISTS orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    maker_address TEXT NOT NULL,
    pair TEXT NOT NULL,
    side TEXT NOT NULL CHECK (side IN ('BUY', 'SELL')),
    price NUMERIC(24, 8) NOT NULL CHECK (price > 0),
    amount NUMERIC(24, 8) NOT NULL CHECK (amount > 0),
    remaining_amount NUMERIC(24, 8) NOT NULL CHECK (remaining_amount >= 0),
    status TEXT NOT NULL CHECK (status IN ('OPEN', 'PARTIAL', 'FILLED', 'CANCELLED')),
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_orders_book_lookup
    ON orders (pair, status, side, price, created_at);

CREATE TABLE IF NOT EXISTS order_matches (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    buy_order_id UUID NOT NULL REFERENCES orders(id),
    sell_order_id UUID NOT NULL REFERENCES orders(id),
    pair TEXT NOT NULL,
    price NUMERIC(24, 8) NOT NULL CHECK (price > 0),
    amount NUMERIC(24, 8) NOT NULL CHECK (amount > 0),
    buyer_address TEXT NOT NULL,
    seller_address TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);
