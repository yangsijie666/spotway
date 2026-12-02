CREATE TABLE IF NOT EXISTS guides (
    id          UUID PRIMARY KEY,
    title       VARCHAR(120) NOT NULL,
    destination VARCHAR(100) NOT NULL,
    summary     TEXT NOT NULL DEFAULT '',
    days_count  INTEGER NOT NULL CHECK (days_count >= 1 AND days_count <= 60),
    visibility  VARCHAR(16) NOT NULL DEFAULT 'private' CHECK (visibility IN ('private', 'public')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS guide_spots (
    id          UUID PRIMARY KEY,
    guide_id    UUID NOT NULL REFERENCES guides(id) ON DELETE CASCADE,
    day_index   INTEGER NOT NULL CHECK (day_index >= 1),
    order_index INTEGER NOT NULL CHECK (order_index >= 1),
    name        VARCHAR(120) NOT NULL,
    category    VARCHAR(24) NOT NULL DEFAULT 'attraction'
                CHECK (category IN ('attraction', 'food', 'stay', 'transport', 'other')),
    address     VARCHAR(255) NOT NULL DEFAULT '',
    latitude    DOUBLE PRECISION,
    longitude   DOUBLE PRECISION,
    notes       TEXT NOT NULL DEFAULT '',
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_guides_created_at ON guides (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_guide_spots_guide_day_order
    ON guide_spots (guide_id, day_index, order_index);
