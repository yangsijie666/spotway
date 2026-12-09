SET lock_timeout = '3s';

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS activated_at TIMESTAMPTZ;

DO $$
BEGIN
    IF to_regclass(format('%I.invite_codes', current_schema())) IS NULL THEN
        UPDATE users
        SET activated_at = COALESCE(created_at, NOW())
        WHERE activated_at IS NULL;
    END IF;
END $$;

CREATE TABLE IF NOT EXISTS invite_codes (
    id         UUID PRIMARY KEY,
    code       VARCHAR(32) NOT NULL
               CHECK (code = upper(code) AND btrim(code) = code AND length(code) >= 4),
    max_uses   INTEGER NOT NULL CHECK (max_uses >= 1),
    used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0 AND used_count <= max_uses),
    expires_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    note       VARCHAR(120) NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_invite_codes_code UNIQUE (code)
) WITH (fillfactor = 70);

CREATE TABLE IF NOT EXISTS invite_redemptions (
    user_id        UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    invite_code_id UUID NOT NULL REFERENCES invite_codes(id) ON DELETE RESTRICT,
    redeemed_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invite_redemptions_code_redeemed
    ON invite_redemptions (invite_code_id, redeemed_at DESC);

RESET lock_timeout;
