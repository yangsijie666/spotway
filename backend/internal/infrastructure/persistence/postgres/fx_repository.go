package postgres

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

const fxSyncAdvisoryLockKey int64 = 7283910421

type FxRepository struct {
	pool *pgxpool.Pool
}

func NewFxRepository(pool *pgxpool.Pool) *FxRepository {
	return &FxRepository{pool: pool}
}

// UpsertSnapshotWithXactLock acquires a PgBouncer transaction-pool safe advisory xact lock
// and overwrites the fixed 7-row fx_rates snapshot table.
func (r *FxRepository) UpsertSnapshotWithXactLock(ctx context.Context, rates map[string]float64, source string, now time.Time) (bool, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return false, fmt.Errorf("begin fx upsert tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var locked bool
	if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock($1)`, fxSyncAdvisoryLockKey).Scan(&locked); err != nil {
		return false, fmt.Errorf("acquire fx advisory xact lock: %w", err)
	}
	if !locked {
		return false, nil
	}

	for cur, rate := range rates {
		if rate <= 0 {
			continue
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO fx_rates (quote_currency, rate_to_cny, source, updated_at)
			VALUES ($1, $2, $3, $4)
			ON CONFLICT (quote_currency) DO UPDATE
			SET rate_to_cny = EXCLUDED.rate_to_cny,
			    source      = EXCLUDED.source,
			    updated_at  = EXCLUDED.updated_at
		`, cur, rate, source, now.UTC()); err != nil {
			return false, fmt.Errorf("upsert fx rate %s: %w", cur, err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return false, fmt.Errorf("commit fx upsert tx: %w", err)
	}
	return true, nil
}

func (r *FxRepository) LoadSnapshot(ctx context.Context) (map[string]float64, time.Time, error) {
	rows, err := r.pool.Query(ctx, `SELECT quote_currency, rate_to_cny, updated_at FROM fx_rates`)
	if err != nil {
		return nil, time.Time{}, fmt.Errorf("load fx snapshot: %w", err)
	}
	defer rows.Close()

	rates := make(map[string]float64, 7)
	var latest time.Time
	for rows.Next() {
		var cur string
		var rate float64
		var upd time.Time
		if err := rows.Scan(&cur, &rate, &upd); err != nil {
			return nil, time.Time{}, fmt.Errorf("scan fx rate: %w", err)
		}
		if rate > 0 {
			rates[cur] = rate
		}
		if upd.After(latest) {
			latest = upd
		}
	}
	if err := rows.Err(); err != nil {
		return nil, time.Time{}, err
	}
	return rates, latest, nil
}
