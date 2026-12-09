package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type PlaceCacheRepository struct {
	pool *pgxpool.Pool
}

func NewPlaceCacheRepository(pool *pgxpool.Pool) *PlaceCacheRepository {
	return &PlaceCacheRepository{pool: pool}
}

func (r *PlaceCacheRepository) Get(ctx context.Context, key string, now time.Time) ([]byte, bool, error) {
	var payload []byte
	err := r.pool.QueryRow(ctx, `
		SELECT payload
		FROM place_cache
		WHERE cache_key = $1 AND expires_at > $2
	`, key, now.UTC()).Scan(&payload)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, fmt.Errorf("get place cache: %w", err)
	}
	return payload, true, nil
}

func (r *PlaceCacheRepository) Set(ctx context.Context, key string, payload []byte, expiresAt time.Time) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO place_cache (cache_key, payload, expires_at)
		VALUES ($1, $2::jsonb, $3)
		ON CONFLICT (cache_key) DO UPDATE
		SET payload    = EXCLUDED.payload,
		    expires_at = EXCLUDED.expires_at
	`, key, string(payload), expiresAt.UTC())
	if err != nil {
		return fmt.Errorf("set place cache: %w", err)
	}
	return nil
}

func (r *PlaceCacheRepository) PurgeExpiredBatch(ctx context.Context, now time.Time, limit int) (int64, error) {
	if limit <= 0 {
		limit = 1000
	}
	tag, err := r.pool.Exec(ctx, `
		DELETE FROM place_cache
		WHERE cache_key IN (
			SELECT cache_key FROM place_cache
			WHERE expires_at <= $1
			ORDER BY expires_at ASC
			LIMIT $2
		)
	`, now.UTC(), limit)
	if err != nil {
		return 0, fmt.Errorf("purge expired place cache: %w", err)
	}
	return tag.RowsAffected(), nil
}
