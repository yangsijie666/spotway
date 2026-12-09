package postgres

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func openTestConn(t *testing.T) (*pgx.Conn, string) {
	t.Helper()
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	conn, err := pgx.Connect(ctx, dsn)
	if err != nil {
		t.Skipf("postgres unavailable at %s: %v", dsn, err)
	}
	t.Cleanup(func() {
		_ = conn.Close(context.Background())
	})
	return conn, dsn
}

func TestMigration000002_RoundTripAndConstraints(t *testing.T) {
	conn, _ := openTestConn(t)
	ctx := context.Background()

	schemaName := "mig_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := conn.Exec(ctx, "CREATE SCHEMA "+schemaName); err != nil {
		t.Fatalf("create isolated test schema: %v", err)
	}
	t.Cleanup(func() {
		_, _ = conn.Exec(context.Background(), "DROP SCHEMA IF EXISTS "+schemaName+" CASCADE")
	})

	migrationsDir := filepath.Join("..", "..", "..", "..", "migrations")
	upSQL, err := os.ReadFile(filepath.Join(migrationsDir, "000002_init_trip_planner.up.sql"))
	if err != nil {
		t.Fatalf("read up migration: %v", err)
	}
	downSQL, err := os.ReadFile(filepath.Join(migrationsDir, "000002_init_trip_planner.down.sql"))
	if err != nil {
		t.Fatalf("read down migration: %v", err)
	}

	// Execute all isolated-schema DDL and constraint assertions inside a single transaction
	// with SET LOCAL search_path so the test is 100% safe even through PgBouncer transaction pooling.
	tx, err := conn.Begin(ctx)
	if err != nil {
		t.Fatalf("begin migration test tx: %v", err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()

	if _, err := tx.Exec(ctx, "SET LOCAL search_path TO "+schemaName); err != nil {
		t.Fatalf("set local search_path: %v", err)
	}

	if _, err := tx.Exec(ctx, string(upSQL)); err != nil {
		t.Fatalf("execute up migration: %v", err)
	}

	expectConstraintErr := func(label, sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, "SAVEPOINT sp_expect_err"); err != nil {
			t.Fatalf("%s: savepoint: %v", label, err)
		}
		_, execErr := tx.Exec(ctx, sql, args...)
		if execErr == nil {
			t.Fatalf("%s: expected error, got nil", label)
		}
		if _, err := tx.Exec(ctx, "ROLLBACK TO SAVEPOINT sp_expect_err"); err != nil {
			t.Fatalf("%s: rollback savepoint: %v", label, err)
		}
	}

	// 1. Verify place_cache is UNLOGGED ('u')
	var relPersistence string
	err = tx.QueryRow(ctx, `
		SELECT c.relpersistence::text
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = $1 AND c.relname = 'place_cache'
	`, schemaName).Scan(&relPersistence)
	if err != nil {
		t.Fatalf("check place_cache persistence: %v", err)
	}
	if relPersistence != "u" {
		t.Fatalf("expected place_cache to be UNLOGGED ('u'), got %q", relPersistence)
	}

	// 2. Verify users.email lowercase non-empty CHECK
	userID := uuid.New()
	expectConstraintErr("uppercase email", `INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)`, userID, "Upper@Example.com", "Alice")
	expectConstraintErr("empty email", `INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)`, userID, "", "Alice")
	if _, err := tx.Exec(ctx,
		`INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)`,
		userID, "alice@spotway.app", "Alice",
	); err != nil {
		t.Fatalf("insert valid user: %v", err)
	}

	// 3. Verify trips.budget_amount > 0 CHECK
	tripID := uuid.New()
	expectConstraintErr("zero budget", `INSERT INTO trips (id, owner_user_id, title, budget_currency, budget_amount) VALUES ($1, $2, $3, 'JPY', 0)`, tripID, userID, "Kyoto Trip")
	if _, err := tx.Exec(ctx,
		`INSERT INTO trips (id, owner_user_id, title, budget_currency, budget_amount) VALUES ($1, $2, $3, 'JPY', 200000)`,
		tripID, userID, "Kyoto Trip",
	); err != nil {
		t.Fatalf("insert valid trip: %v", err)
	}

	// 4. Insert 3 days and verify DEFERRABLE INITIALLY DEFERRED single-statement renumber
	day1, day2, day3 := uuid.New(), uuid.New(), uuid.New()
	for i, d := range []uuid.UUID{day1, day2, day3} {
		if _, err := tx.Exec(ctx,
			`INSERT INTO trip_days (id, trip_id, day_number) VALUES ($1, $2, $3)`,
			d, tripID, i+1,
		); err != nil {
			t.Fatalf("insert day %d: %v", i+1, err)
		}
	}

	// 5. Verify ON DELETE RESTRICT on trip_items.day_id & checkout_day_id and orphan checkout CHECK
	stayID := uuid.New()
	expectConstraintErr("orphan checkout_day_id", `
		INSERT INTO trip_items (id, trip_id, category, name, day_id, checkout_day_id)
		VALUES ($1, $2, 'stay', 'Orphan Stay', NULL, $3)
	`, stayID, tripID, day3)
	if _, err := tx.Exec(ctx, `
		INSERT INTO trip_items (id, trip_id, category, name, day_id, checkout_day_id)
		VALUES ($1, $2, 'stay', 'Kyoto Hotel', $3, $4)
	`, stayID, tripID, day1, day3); err != nil {
		t.Fatalf("insert valid stay item: %v", err)
	}

	// Deleting day1 while referenced must fail due to ON DELETE RESTRICT
	expectConstraintErr("delete referenced day", `DELETE FROM trip_days WHERE id = $1`, day1)

	// After clearing stay reference, delete day1 and renumber remaining days in single UPDATE without 23505
	if _, err := tx.Exec(ctx, `UPDATE trip_items SET day_id = NULL, checkout_day_id = NULL WHERE id = $1`, stayID); err != nil {
		t.Fatalf("unschedule stay: %v", err)
	}
	if _, err := tx.Exec(ctx, `DELETE FROM trip_days WHERE id = $1`, day1); err != nil {
		t.Fatalf("delete day1: %v", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE trip_days SET day_number = day_number - 1 WHERE trip_id = $1 AND day_number > 1`, tripID); err != nil {
		t.Fatalf("single-statement day_number renumber failed (DEFERRABLE missing?): %v", err)
	}

	// 6. Verify migration 000003 allows transport end-day while keeping non-range categories forbidden
	up003, err := os.ReadFile(filepath.Join(migrationsDir, "000003_allow_transport_end_day.up.sql"))
	if err != nil {
		t.Fatalf("read 000003 up migration: %v", err)
	}
	down003, err := os.ReadFile(filepath.Join(migrationsDir, "000003_allow_transport_end_day.down.sql"))
	if err != nil {
		t.Fatalf("read 000003 down migration: %v", err)
	}
	if _, err := tx.Exec(ctx, string(up003)); err != nil {
		t.Fatalf("execute 000003 up migration: %v", err)
	}
	trID := uuid.New()
	if _, err := tx.Exec(ctx, `
		INSERT INTO trip_items (id, trip_id, category, name, day_id, checkout_day_id)
		VALUES ($1, $2, 'transport', 'Red-eye Flight', $3, $4)
	`, trID, tripID, day2, day3); err != nil {
		t.Fatalf("insert valid multi-day transport after 000003: %v", err)
	}
	expectConstraintErr("food with checkout_day_id after 000003", `
		INSERT INTO trip_items (id, trip_id, category, name, day_id, checkout_day_id)
		VALUES ($1, $2, 'food', 'Bad Multi-Day Food', $3, $4)
	`, uuid.New(), tripID, day2, day3)
	expectConstraintErr("orphan transport checkout_day_id after 000003", `
		INSERT INTO trip_items (id, trip_id, category, name, day_id, checkout_day_id)
		VALUES ($1, $2, 'transport', 'Orphan Flight', NULL, $3)
	`, uuid.New(), tripID, day3)
	if _, err := tx.Exec(ctx, string(down003)); err != nil {
		t.Fatalf("execute 000003 down migration: %v", err)
	}

	// 7. Verify media_assets pending partial index exists
	var idxExists bool
	err = tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM pg_indexes
			WHERE schemaname = $1 AND tablename = 'media_assets' AND indexname = 'idx_media_assets_pending_created'
		)
	`, schemaName).Scan(&idxExists)
	if err != nil || !idxExists {
		t.Fatalf("expected idx_media_assets_pending_created partial index to exist (err=%v)", err)
	}

	// 7. Execute down migration cleanly inside the isolated schema
	if _, err := tx.Exec(ctx, string(downSQL)); err != nil {
		t.Fatalf("execute down migration: %v", err)
	}

	var remaining int
	err = tx.QueryRow(ctx, `
		SELECT count(*) FROM information_schema.tables WHERE table_schema = $1
	`, schemaName).Scan(&remaining)
	if err != nil {
		t.Fatalf("count remaining tables: %v", err)
	}
	if remaining != 0 {
		t.Fatalf("expected 0 tables after down migration, got %d", remaining)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatalf("commit migration test tx: %v", err)
	}
}
