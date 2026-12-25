ALTER TABLE order_matches
    ADD COLUMN IF NOT EXISTS settlement_tx_hash TEXT,
    ADD COLUMN IF NOT EXISTS settlement_status TEXT NOT NULL DEFAULT 'PENDING',
    ADD COLUMN IF NOT EXISTS settled_at TIMESTAMP WITH TIME ZONE;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM pg_constraint
        WHERE conname = 'order_matches_settlement_status_check'
          AND conrelid = 'order_matches'::regclass
    ) THEN
        ALTER TABLE order_matches
            ADD CONSTRAINT order_matches_settlement_status_check
            CHECK (settlement_status IN ('PENDING', 'SUBMITTED', 'SETTLED', 'FAILED'));
    END IF;
END $$;
