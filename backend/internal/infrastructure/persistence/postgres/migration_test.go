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

func TestMigration000004_RoundTripAndConstraints(t *testing.T) {
	conn, _ := openTestConn(t)
	ctx := context.Background()

	schemaName := "mig004_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := conn.Exec(ctx, "CREATE SCHEMA "+schemaName); err != nil {
		t.Fatalf("create isolated test schema: %v", err)
	}
	t.Cleanup(func() {
		_, _ = conn.Exec(context.Background(), "DROP SCHEMA IF EXISTS "+schemaName+" CASCADE")
	})

	migrationsDir := filepath.Join("..", "..", "..", "..", "migrations")
	up002, err := os.ReadFile(filepath.Join(migrationsDir, "000002_init_trip_planner.up.sql"))
	if err != nil {
		t.Fatalf("read 000002 up migration: %v", err)
	}
	up003, err := os.ReadFile(filepath.Join(migrationsDir, "000003_allow_transport_end_day.up.sql"))
	if err != nil {
		t.Fatalf("read 000003 up migration: %v", err)
	}
	up004, err := os.ReadFile(filepath.Join(migrationsDir, "000004_add_invite_codes_and_user_access.up.sql"))
	if err != nil {
		t.Fatalf("read 000004 up migration: %v", err)
	}
	down004, err := os.ReadFile(filepath.Join(migrationsDir, "000004_add_invite_codes_and_user_access.down.sql"))
	if err != nil {
		t.Fatalf("read 000004 down migration: %v", err)
	}

	tx, err := conn.Begin(ctx)
	if err != nil {
		t.Fatalf("begin migration test tx: %v", err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()

	if _, err := tx.Exec(ctx, "SET LOCAL search_path TO "+schemaName); err != nil {
		t.Fatalf("set local search_path: %v", err)
	}
	if _, err := tx.Exec(ctx, string(up002)); err != nil {
		t.Fatalf("execute 000002 up: %v", err)
	}
	if _, err := tx.Exec(ctx, string(up003)); err != nil {
		t.Fatalf("execute 000003 up: %v", err)
	}

	// Pre-seed a legacy user before 000004 runs
	legacyUserID := uuid.New()
	legacyCreatedAt := time.Date(2026, 11, 1, 10, 0, 0, 0, time.UTC)
	if _, err := tx.Exec(ctx,
		`INSERT INTO users (id, email, display_name, created_at, updated_at) VALUES ($1, $2, $3, $4, $4)`,
		legacyUserID, "legacy@spotway.app", "Legacy User", legacyCreatedAt,
	); err != nil {
		t.Fatalf("insert legacy user: %v", err)
	}

	// First run of 000004.up.sql: backfills legacy users
	if _, err := tx.Exec(ctx, string(up004)); err != nil {
		t.Fatalf("execute 000004 up (first run): %v", err)
	}

	var legacyActivatedAt *time.Time
	if err := tx.QueryRow(ctx, `SELECT activated_at FROM users WHERE id = $1`, legacyUserID).Scan(&legacyActivatedAt); err != nil {
		t.Fatalf("query legacy activated_at: %v", err)
	}
	if legacyActivatedAt == nil || !legacyActivatedAt.Equal(legacyCreatedAt) {
		t.Fatalf("expected legacy user activated_at=%v, got %v", legacyCreatedAt, legacyActivatedAt)
	}

	// Insert a new waitlisted user (activated_at IS NULL) and re-run 000004.up.sql
	waitlistedUserID := uuid.New()
	if _, err := tx.Exec(ctx,
		`INSERT INTO users (id, email, display_name) VALUES ($1, $2, $3)`,
		waitlistedUserID, "waitlist@spotway.app", "Waitlisted User",
	); err != nil {
		t.Fatalf("insert waitlisted user: %v", err)
	}
	if _, err := tx.Exec(ctx, string(up004)); err != nil {
		t.Fatalf("execute 000004 up (second run): %v", err)
	}

	var waitlistedActivatedAt *time.Time
	if err := tx.QueryRow(ctx, `SELECT activated_at FROM users WHERE id = $1`, waitlistedUserID).Scan(&waitlistedActivatedAt); err != nil {
		t.Fatalf("query waitlisted activated_at: %v", err)
	}
	if waitlistedActivatedAt != nil {
		t.Fatalf("expected second run of 000004 NOT to activate new waitlisted user, got %v", waitlistedActivatedAt)
	}

	// Verify schema hygiene: no users.access_status, no invite_codes.updated_at, fillfactor=70, expected indexes
	var hasAccessStatusCol bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM information_schema.columns
			WHERE table_schema = $1 AND table_name = 'users' AND column_name = 'access_status'
		)
	`, schemaName).Scan(&hasAccessStatusCol); err != nil || hasAccessStatusCol {
		t.Fatalf("users.access_status must not exist (exists=%v, err=%v)", hasAccessStatusCol, err)
	}

	var hasUpdatedAtCol bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM information_schema.columns
			WHERE table_schema = $1 AND table_name = 'invite_codes' AND column_name = 'updated_at'
		)
	`, schemaName).Scan(&hasUpdatedAtCol); err != nil || hasUpdatedAtCol {
		t.Fatalf("invite_codes.updated_at must not exist (exists=%v, err=%v)", hasUpdatedAtCol, err)
	}

	var relOptions []string
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE(c.reloptions, '{}')
		FROM pg_class c
		JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = $1 AND c.relname = 'invite_codes'
	`, schemaName).Scan(&relOptions); err != nil {
		t.Fatalf("query invite_codes reloptions: %v", err)
	}
	hasFillfactor70 := false
	for _, opt := range relOptions {
		if opt == "fillfactor=70" {
			hasFillfactor70 = true
		}
	}
	if !hasFillfactor70 {
		t.Fatalf("expected invite_codes fillfactor=70, got %v", relOptions)
	}

	var idxRedemptionsExists bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM pg_indexes
			WHERE schemaname = $1 AND tablename = 'invite_redemptions' AND indexname = 'idx_invite_redemptions_code_redeemed'
		)
	`, schemaName).Scan(&idxRedemptionsExists); err != nil || !idxRedemptionsExists {
		t.Fatalf("expected idx_invite_redemptions_code_redeemed to exist (err=%v)", err)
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

	// Verify invite_codes CHECK and UNIQUE constraints
	codeID := uuid.New()
	expectConstraintErr("lowercase invite code", `INSERT INTO invite_codes (id, code, max_uses) VALUES ($1, 'spot-abcd', 1)`, uuid.New())
	expectConstraintErr("untrimmed invite code", `INSERT INTO invite_codes (id, code, max_uses) VALUES ($1, ' SPOT-ABCD ', 1)`, uuid.New())
	expectConstraintErr("short invite code", `INSERT INTO invite_codes (id, code, max_uses) VALUES ($1, 'ABC', 1)`, uuid.New())
	expectConstraintErr("zero max_uses", `INSERT INTO invite_codes (id, code, max_uses) VALUES ($1, 'SPOT-ZERO', 0)`, uuid.New())
	expectConstraintErr("used_count exceeds max_uses", `INSERT INTO invite_codes (id, code, max_uses, used_count) VALUES ($1, 'SPOT-OVER', 1, 2)`, uuid.New())

	if _, err := tx.Exec(ctx,
		`INSERT INTO invite_codes (id, code, max_uses) VALUES ($1, 'SPOT-7K9M-2PXQ', 2)`,
		codeID,
	); err != nil {
		t.Fatalf("insert valid invite_code: %v", err)
	}
	expectConstraintErr("duplicate invite code", `INSERT INTO invite_codes (id, code, max_uses) VALUES ($1, 'SPOT-7K9M-2PXQ', 1)`, uuid.New())

	// Verify invite_redemptions PK(user_id), ON DELETE RESTRICT on invite_code_id, ON DELETE CASCADE on user_id
	if _, err := tx.Exec(ctx,
		`INSERT INTO invite_redemptions (user_id, invite_code_id) VALUES ($1, $2)`,
		waitlistedUserID, codeID,
	); err != nil {
		t.Fatalf("insert valid invite_redemption: %v", err)
	}
	expectConstraintErr("duplicate user_id in invite_redemptions",
		`INSERT INTO invite_redemptions (user_id, invite_code_id) VALUES ($1, $2)`,
		waitlistedUserID, codeID,
	)
	expectConstraintErr("delete invite_code referenced by invite_redemptions",
		`DELETE FROM invite_codes WHERE id = $1`,
		codeID,
	)

	// Deleting user cascades to invite_redemptions
	if _, err := tx.Exec(ctx, `DELETE FROM users WHERE id = $1`, waitlistedUserID); err != nil {
		t.Fatalf("delete user should cascade invite_redemptions: %v", err)
	}
	var redemptionCount int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM invite_redemptions WHERE user_id = $1`, waitlistedUserID).Scan(&redemptionCount); err != nil {
		t.Fatalf("count redemptions after user delete: %v", err)
	}
	if redemptionCount != 0 {
		t.Fatalf("expected 0 redemptions after user cascade delete, got %d", redemptionCount)
	}

	// Execute 000004.down.sql and verify clean rollback
	if _, err := tx.Exec(ctx, string(down004)); err != nil {
		t.Fatalf("execute 000004 down: %v", err)
	}
	var remainingInviteTables int
	if err := tx.QueryRow(ctx, `
		SELECT count(*) FROM information_schema.tables
		WHERE table_schema = $1 AND table_name IN ('invite_codes', 'invite_redemptions')
	`, schemaName).Scan(&remainingInviteTables); err != nil {
		t.Fatalf("count invite tables after down: %v", err)
	}
	if remainingInviteTables != 0 {
		t.Fatalf("expected 0 invite tables after down, got %d", remainingInviteTables)
	}
	var hasActivatedAtCol bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM information_schema.columns
			WHERE table_schema = $1 AND table_name = 'users' AND column_name = 'activated_at'
		)
	`, schemaName).Scan(&hasActivatedAtCol); err != nil || hasActivatedAtCol {
		t.Fatalf("expected users.activated_at dropped after down (exists=%v, err=%v)", hasActivatedAtCol, err)
	}

	if err := tx.Commit(ctx); err != nil {
		t.Fatalf("commit migration 000004 test tx: %v", err)
	}
}

func TestMigration000005_RoundTripAndConstraints(t *testing.T) {
	conn, _ := openTestConn(t)
	ctx := context.Background()

	schemaName := "mig005_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := conn.Exec(ctx, "CREATE SCHEMA "+schemaName); err != nil {
		t.Fatalf("create isolated test schema: %v", err)
	}
	t.Cleanup(func() {
		_, _ = conn.Exec(context.Background(), "DROP SCHEMA IF EXISTS "+schemaName+" CASCADE")
	})

	migrationsDir := filepath.Join("..", "..", "..", "..", "migrations")
	readMig := func(name string) string {
		t.Helper()
		b, err := os.ReadFile(filepath.Join(migrationsDir, name))
		if err != nil {
			t.Fatalf("read %s: %v", name, err)
		}
		return string(b)
	}
	up002 := readMig("000002_init_trip_planner.up.sql")
	up004 := readMig("000004_add_invite_codes_and_user_access.up.sql")
	up005 := readMig("000005_add_cli_auth.up.sql")
	down005 := readMig("000005_add_cli_auth.down.sql")

	tx, err := conn.Begin(ctx)
	if err != nil {
		t.Fatalf("begin tx: %v", err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()

	if _, err := tx.Exec(ctx, "SET LOCAL search_path TO "+schemaName); err != nil {
		t.Fatalf("set search_path: %v", err)
	}
	for _, sqlStr := range []string{up002, up004, up005, up005} {
		if _, err := tx.Exec(ctx, sqlStr); err != nil {
			t.Fatalf("execute migration: %v", err)
		}
	}

	// Verify cli_auth_requests column count (13) and absence of consumed_at / updated_at
	var reqColCount int
	if err := tx.QueryRow(ctx, `
		SELECT count(*) FROM information_schema.columns
		WHERE table_schema = $1 AND table_name = 'cli_auth_requests'
	`, schemaName).Scan(&reqColCount); err != nil || reqColCount != 13 {
		t.Fatalf("expected cli_auth_requests to have 13 columns, got %d (err=%v)", reqColCount, err)
	}
	var forbiddenCols int
	if err := tx.QueryRow(ctx, `
		SELECT count(*) FROM information_schema.columns
		WHERE table_schema = $1 AND table_name = 'cli_auth_requests'
		  AND column_name IN ('consumed_at', 'updated_at')
	`, schemaName).Scan(&forbiddenCols); err != nil || forbiddenCols != 0 {
		t.Fatalf("cli_auth_requests must not have consumed_at or updated_at (count=%d, err=%v)", forbiddenCols, err)
	}

	// Verify cli_auth_requests has NO foreign keys (eliminates DELETE users Seq Scan)
	var reqFKCount int
	if err := tx.QueryRow(ctx, `
		SELECT count(*) FROM information_schema.table_constraints
		WHERE table_schema = $1 AND table_name = 'cli_auth_requests' AND constraint_type = 'FOREIGN KEY'
	`, schemaName).Scan(&reqFKCount); err != nil || reqFKCount != 0 {
		t.Fatalf("cli_auth_requests must have 0 FKs, got %d (err=%v)", reqFKCount, err)
	}

	// Verify cli_auth_requests indexes: PK + uq_cli_auth_requests_token_hash + idx_cli_auth_requests_expires_at (no auth_code_hash index)
	var reqIdxCount int
	if err := tx.QueryRow(ctx, `
		SELECT count(*) FROM pg_indexes
		WHERE schemaname = $1 AND tablename = 'cli_auth_requests'
	`, schemaName).Scan(&reqIdxCount); err != nil || reqIdxCount != 3 {
		t.Fatalf("expected 3 indexes (PK + 2 secondary) on cli_auth_requests, got %d (err=%v)", reqIdxCount, err)
	}

	// Verify cli_tokens fillfactor=80 and non-partial idx_cli_tokens_user_created
	var relOpts []string
	if err := tx.QueryRow(ctx, `
		SELECT COALESCE(c.reloptions, '{}')
		FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
		WHERE n.nspname = $1 AND c.relname = 'cli_tokens'
	`, schemaName).Scan(&relOpts); err != nil {
		t.Fatalf("query cli_tokens reloptions: %v", err)
	}
	hasFF80 := false
	for _, o := range relOpts {
		if o == "fillfactor=80" {
			hasFF80 = true
		}
	}
	if !hasFF80 {
		t.Fatalf("expected cli_tokens fillfactor=80, got %v", relOpts)
	}

	var isUserCreatedNonPartial bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM pg_index i
			JOIN pg_class ic ON ic.oid = i.indexrelid
			JOIN pg_namespace n ON n.oid = ic.relnamespace
			WHERE n.nspname = $1
			  AND ic.relname = 'idx_cli_tokens_user_created'
			  AND i.indpred IS NULL
		)
	`, schemaName).Scan(&isUserCreatedNonPartial); err != nil || !isUserCreatedNonPartial {
		t.Fatalf("expected non-partial idx_cli_tokens_user_created (exists=%v, err=%v)", isUserCreatedNonPartial, err)
	}

	var isRevokedPartial bool
	if err := tx.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1
			FROM pg_index i
			JOIN pg_class ic ON ic.oid = i.indexrelid
			JOIN pg_namespace n ON n.oid = ic.relnamespace
			WHERE n.nspname = $1
			  AND ic.relname = 'idx_cli_tokens_revoked_at'
			  AND i.indpred IS NOT NULL
		)
	`, schemaName).Scan(&isRevokedPartial); err != nil || !isRevokedPartial {
		t.Fatalf("expected partial idx_cli_tokens_revoked_at (exists=%v, err=%v)", isRevokedPartial, err)
	}

	expectConstraintErr := func(label, sql string, args ...any) {
		t.Helper()
		if _, err := tx.Exec(ctx, "SAVEPOINT sp_cli"); err != nil {
			t.Fatalf("%s savepoint: %v", label, err)
		}
		_, execErr := tx.Exec(ctx, sql, args...)
		if execErr == nil {
			t.Fatalf("%s: expected constraint error, got nil", label)
		}
		if _, err := tx.Exec(ctx, "ROLLBACK TO SAVEPOINT sp_cli"); err != nil {
			t.Fatalf("%s rollback savepoint: %v", label, err)
		}
	}

	now := time.Now().UTC()
	hash1 := strings.Repeat("a", 64)
	chal := "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	state := "q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM"

	// Invalid status and approved with NULL fields must fail CHECK
	expectConstraintErr("invalid status", `
		INSERT INTO cli_auth_requests (id, request_token_hash, user_code, device_name, callback_url, state, code_challenge, status, expires_at)
		VALUES ($1, $2, 'K7M2-P9QX', 'Mac', 'http://127.0.0.1:54321/callback', $3, $4, 'expired', $5)
	`, uuid.New(), hash1, state, chal, now.Add(10*time.Minute))

	expectConstraintErr("approved without auth_code_hash", `
		INSERT INTO cli_auth_requests (id, request_token_hash, user_code, device_name, callback_url, state, code_challenge, status, handled_by_user_id, expires_at)
		VALUES ($1, $2, 'K7M2-P9QX', 'Mac', 'http://127.0.0.1:54321/callback', $3, $4, 'approved', $5, $6)
	`, uuid.New(), hash1, state, chal, uuid.New(), now.Add(10*time.Minute))

	// Valid insert + duplicate request_token_hash check
	if _, err := tx.Exec(ctx, `
		INSERT INTO cli_auth_requests (id, request_token_hash, user_code, device_name, callback_url, state, code_challenge, expires_at)
		VALUES ($1, $2, 'K7M2-P9QX', 'Mac', 'http://127.0.0.1:54321/callback', $3, $4, $5)
	`, uuid.New(), hash1, state, chal, now.Add(10*time.Minute)); err != nil {
		t.Fatalf("insert valid cli_auth_request: %v", err)
	}
	expectConstraintErr("duplicate request_token_hash", `
		INSERT INTO cli_auth_requests (id, request_token_hash, user_code, device_name, callback_url, state, code_challenge, expires_at)
		VALUES ($1, $2, 'K7M2-P9QY', 'Mac', 'http://127.0.0.1:54321/callback', $3, $4, $5)
	`, uuid.New(), hash1, state, chal, now.Add(10*time.Minute))

	// Insert user + cli_token -> verify unique token_hash and ON DELETE CASCADE
	userID := uuid.New()
	if _, err := tx.Exec(ctx, `INSERT INTO users (id, email, display_name, activated_at) VALUES ($1, 'cli@spotway.app', 'CLI', $2)`, userID, now); err != nil {
		t.Fatalf("insert user: %v", err)
	}
	tokHash := strings.Repeat("b", 64)
	if _, err := tx.Exec(ctx, `
		INSERT INTO cli_tokens (id, user_id, token_hash, device_name, last_used_at, expires_at)
		VALUES ($1, $2, $3, 'MacBook', $4, $5)
	`, uuid.New(), userID, tokHash, now, now.Add(90*24*time.Hour)); err != nil {
		t.Fatalf("insert cli_token: %v", err)
	}
	expectConstraintErr("duplicate cli_tokens.token_hash", `
		INSERT INTO cli_tokens (id, user_id, token_hash, device_name, last_used_at, expires_at)
		VALUES ($1, $2, $3, 'MacBook2', $4, $5)
	`, uuid.New(), userID, tokHash, now, now.Add(90*24*time.Hour))

	if _, err := tx.Exec(ctx, `DELETE FROM users WHERE id = $1`, userID); err != nil {
		t.Fatalf("delete user cascade: %v", err)
	}
	var remainingToks int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM cli_tokens WHERE user_id = $1`, userID).Scan(&remainingToks); err != nil || remainingToks != 0 {
		t.Fatalf("expected 0 cli_tokens after user delete, got %d (err=%v)", remainingToks, err)
	}

	// Execute down migration and verify clean removal
	if _, err := tx.Exec(ctx, down005); err != nil {
		t.Fatalf("execute 000005 down: %v", err)
	}
	var remainingTables int
	if err := tx.QueryRow(ctx, `
		SELECT count(*) FROM information_schema.tables
		WHERE table_schema = $1 AND table_name IN ('cli_auth_requests', 'cli_tokens')
	`, schemaName).Scan(&remainingTables); err != nil || remainingTables != 0 {
		t.Fatalf("expected 0 cli tables after down, got %d (err=%v)", remainingTables, err)
	}

	if err := tx.Commit(ctx); err != nil {
		t.Fatalf("commit migration 000005 test tx: %v", err)
	}
}
