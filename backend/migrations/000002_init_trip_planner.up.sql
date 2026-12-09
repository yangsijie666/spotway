DROP TABLE IF EXISTS guide_spots, guides;

CREATE TABLE IF NOT EXISTS users (
    id           UUID PRIMARY KEY,
    email        VARCHAR(255) NOT NULL
                 CHECK (email = lower(email) AND btrim(email) = email AND email <> ''),
    display_name VARCHAR(80) NOT NULL,
    avatar_url   TEXT NOT NULL DEFAULT '',
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_users_email UNIQUE (email)
);

CREATE TABLE IF NOT EXISTS user_identities (
    id               UUID PRIMARY KEY,
    user_id          UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    provider         VARCHAR(32) NOT NULL CHECK (btrim(provider) <> ''),
    provider_user_id VARCHAR(128) NOT NULL CHECK (btrim(provider_user_id) <> ''),
    provider_login   VARCHAR(80) NOT NULL DEFAULT '',
    provider_email   VARCHAR(255) NOT NULL DEFAULT '',
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_user_identities_provider_uid UNIQUE (provider, provider_user_id)
);

CREATE INDEX IF NOT EXISTS idx_user_identities_user_id
    ON user_identities (user_id);

CREATE TABLE IF NOT EXISTS user_sessions (
    id         UUID PRIMARY KEY,
    user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash CHAR(64) NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_user_sessions_token_hash UNIQUE (token_hash)
);

CREATE INDEX IF NOT EXISTS idx_user_sessions_user_active
    ON user_sessions (user_id, expires_at)
    WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at
    ON user_sessions (expires_at);

CREATE TABLE IF NOT EXISTS trips (
    id              UUID PRIMARY KEY,
    owner_user_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title           VARCHAR(120) NOT NULL CHECK (btrim(title) <> ''),
    budget_currency VARCHAR(3) NOT NULL DEFAULT 'JPY'
                    CHECK (budget_currency IN ('JPY', 'CNY', 'USD', 'EUR', 'HKD', 'THB', 'KRW')),
    budget_amount   NUMERIC(14, 2) CHECK (budget_amount IS NULL OR budget_amount > 0),
    start_date      DATE,
    version         INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_trips_owner_user_id UNIQUE (owner_user_id)
);

CREATE TABLE IF NOT EXISTS trip_days (
    id          UUID PRIMARY KEY,
    trip_id     UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    day_number  SMALLINT NOT NULL CHECK (day_number >= 1 AND day_number <= 30),
    theme_title VARCHAR(80) NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_trip_days_trip_day_number UNIQUE (trip_id, day_number) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE IF NOT EXISTS trip_items (
    id                       UUID PRIMARY KEY,
    trip_id                  UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    category                 VARCHAR(16) NOT NULL
                             CHECK (category IN ('shopping', 'food', 'attraction', 'stay', 'transport')),
    name                     VARCHAR(120) NOT NULL CHECK (btrim(name) <> ''),
    day_id                   UUID REFERENCES trip_days(id) ON DELETE RESTRICT,
    checkout_day_id          UUID REFERENCES trip_days(id) ON DELETE RESTRICT,
    main_location            JSONB,
    destination_location     JSONB,
    open_slots               JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(open_slots) = 'array'),
    closed_days              SMALLINT[] NOT NULL DEFAULT '{}',
    policy_check_in_time     VARCHAR(5) NOT NULL DEFAULT '',
    policy_check_out_time    VARCHAR(5) NOT NULL DEFAULT '',
    planned_start_time       VARCHAR(5) NOT NULL DEFAULT '',
    planned_end_time         VARCHAR(5) NOT NULL DEFAULT '',
    suggested_duration_min   INTEGER CHECK (suggested_duration_min IS NULL OR suggested_duration_min > 0),
    rating                   NUMERIC(2, 1) CHECK (rating IS NULL OR (rating >= 0.5 AND rating <= 5.0)),
    per_capita_amount        NUMERIC(12, 2) CHECK (per_capita_amount IS NULL OR per_capita_amount >= 0),
    per_capita_currency      VARCHAR(3)
                             CHECK (per_capita_currency IS NULL OR per_capita_currency IN ('JPY', 'CNY', 'USD', 'EUR', 'HKD', 'THB', 'KRW')),
    estimated_spend_amount   NUMERIC(14, 2) CHECK (estimated_spend_amount IS NULL OR estimated_spend_amount >= 0),
    estimated_spend_currency VARCHAR(3)
                             CHECK (estimated_spend_currency IS NULL OR estimated_spend_currency IN ('JPY', 'CNY', 'USD', 'EUR', 'HKD', 'THB', 'KRW')),
    stay_spend_mode          VARCHAR(12) CHECK (stay_spend_mode IS NULL OR stay_spend_mode IN ('total', 'nightly')),
    stay_nightly_amounts     JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(stay_nightly_amounts) = 'array'),
    backup_locations         JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(backup_locations) = 'array'),
    cover_media_id           UUID,
    content_blocks           JSONB NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(content_blocks) = 'array'),
    version                  INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
    created_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_trip_items_checkout_day CHECK (checkout_day_id IS NULL OR (category = 'stay' AND day_id IS NOT NULL)),
    CONSTRAINT chk_trip_items_dest_loc CHECK (destination_location IS NULL OR category = 'transport'),
    CONSTRAINT chk_trip_items_backup_locs CHECK (category IN ('shopping', 'food') OR backup_locations = '[]'::jsonb),
    CONSTRAINT chk_trip_items_rating_cat CHECK (category IN ('food', 'stay') OR rating IS NULL),
    CONSTRAINT chk_trip_items_per_capita_cat CHECK (category IN ('food', 'attraction') OR (per_capita_amount IS NULL AND per_capita_currency IS NULL)),
    CONSTRAINT chk_trip_items_per_capita_pair CHECK ((per_capita_amount IS NULL) = (per_capita_currency IS NULL)),
    CONSTRAINT chk_trip_items_spend_pair CHECK ((estimated_spend_amount IS NULL) = (estimated_spend_currency IS NULL)),
    CONSTRAINT chk_trip_items_stay_fields CHECK (category = 'stay' OR (stay_spend_mode IS NULL AND stay_nightly_amounts = '[]'::jsonb AND policy_check_in_time = '' AND policy_check_out_time = '')),
    CONSTRAINT chk_trip_items_stay_no_duration CHECK (category <> 'stay' OR suggested_duration_min IS NULL),
    CONSTRAINT chk_trip_items_closed_days_cat CHECK (category IN ('shopping', 'food', 'attraction') OR closed_days = '{}')
);

CREATE INDEX IF NOT EXISTS idx_trip_items_trip_created
    ON trip_items (trip_id, created_at);

CREATE INDEX IF NOT EXISTS idx_trip_items_trip_scheduled
    ON trip_items (trip_id, day_id)
    WHERE day_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS media_assets (
    id            UUID PRIMARY KEY,
    trip_id       UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    owner_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    storage_key   VARCHAR(255) NOT NULL,
    mime_type     VARCHAR(64) NOT NULL,
    size_bytes    INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
    sha256_hex    CHAR(64) NOT NULL,
    status        VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'attached')),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT uq_media_assets_storage_key UNIQUE (storage_key),
    CONSTRAINT uq_media_assets_trip_sha256 UNIQUE (trip_id, sha256_hex)
);

CREATE INDEX IF NOT EXISTS idx_media_assets_pending_created
    ON media_assets (created_at)
    WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS idx_media_assets_trip_id
    ON media_assets (trip_id);

CREATE TABLE IF NOT EXISTS fx_rates (
    quote_currency VARCHAR(3) PRIMARY KEY
                   CHECK (quote_currency IN ('JPY', 'CNY', 'USD', 'EUR', 'HKD', 'THB', 'KRW')),
    rate_to_cny    NUMERIC(18, 8) NOT NULL CHECK (rate_to_cny > 0),
    source         VARCHAR(32) NOT NULL,
    updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNLOGGED TABLE IF NOT EXISTS place_cache (
    cache_key  VARCHAR(200) PRIMARY KEY,
    payload    JSONB NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_place_cache_expires_at
    ON place_cache (expires_at);
