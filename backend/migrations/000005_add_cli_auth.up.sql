SET lock_timeout = '3s';

CREATE TABLE IF NOT EXISTS cli_auth_requests (
    id                   UUID PRIMARY KEY,
    request_token_hash   CHAR(64) NOT NULL,
    user_code            VARCHAR(9) NOT NULL CHECK (char_length(user_code) = 9),
    device_name          VARCHAR(64) NOT NULL CHECK (char_length(btrim(device_name)) BETWEEN 1 AND 64),
    callback_url         VARCHAR(128) NOT NULL CHECK (char_length(callback_url) BETWEEN 1 AND 128),
    state                VARCHAR(128) NOT NULL CHECK (char_length(state) BETWEEN 16 AND 128),
    code_challenge       CHAR(43) NOT NULL CHECK (char_length(code_challenge) = 43),
    status               VARCHAR(16) NOT NULL DEFAULT 'pending'
                         CHECK (status IN ('pending', 'approved', 'denied', 'consumed')),
    handled_by_user_id   UUID,
    auth_code_hash       CHAR(64),
    auth_code_expires_at TIMESTAMPTZ,
    expires_at           TIMESTAMPTZ NOT NULL,
    created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_cli_auth_requests_token_hash UNIQUE (request_token_hash),
    CONSTRAINT chk_cli_auth_requests_approved_fields CHECK (
        status <> 'approved' OR (
            handled_by_user_id IS NOT NULL
            AND auth_code_hash IS NOT NULL
            AND auth_code_expires_at IS NOT NULL
        )
    )
);

CREATE INDEX IF NOT EXISTS idx_cli_auth_requests_expires_at
    ON cli_auth_requests (expires_at);

CREATE TABLE IF NOT EXISTS cli_tokens (
    id          UUID PRIMARY KEY,
    user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash  CHAR(64) NOT NULL,
    device_name VARCHAR(64) NOT NULL CHECK (char_length(btrim(device_name)) BETWEEN 1 AND 64),
    last_used_at TIMESTAMPTZ NOT NULL,
    expires_at  TIMESTAMPTZ NOT NULL,
    revoked_at  TIMESTAMPTZ,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_cli_tokens_token_hash UNIQUE (token_hash)
) WITH (fillfactor = 80);

CREATE INDEX IF NOT EXISTS idx_cli_tokens_user_created
    ON cli_tokens (user_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_cli_tokens_expires_at
    ON cli_tokens (expires_at);

CREATE INDEX IF NOT EXISTS idx_cli_tokens_revoked_at
    ON cli_tokens (revoked_at)
    WHERE revoked_at IS NOT NULL;

RESET lock_timeout;
