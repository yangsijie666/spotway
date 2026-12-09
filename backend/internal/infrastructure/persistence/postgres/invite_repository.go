package postgres

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

func (r *AuthRepository) RedeemInviteCode(ctx context.Context, userID uuid.UUID, normalizedCode string) error {
	// Step 1: Lock-free read fast-path filters out missing or unavailable codes with zero write tx and zero locks.
	var available bool
	err := r.pool.QueryRow(ctx, `
		SELECT (revoked_at IS NULL AND (expires_at IS NULL OR expires_at > NOW()) AND used_count < max_uses)
		FROM invite_codes
		WHERE code = $1
	`, normalizedCode).Scan(&available)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.ErrInviteCodeNotFound
	}
	if err != nil {
		return fmt.Errorf("check invite code fast path: %w", err)
	}
	if !available {
		return domain.ErrInviteCodeUnavailable
	}

	// Step 2: Short-lock write transaction with PgBouncer transaction-pooling compatible SET LOCAL lock_timeout.
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin redeem invite tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	if _, err := tx.Exec(ctx, `SET LOCAL lock_timeout = '2s'`); err != nil {
		return fmt.Errorf("set local lock_timeout: %w", err)
	}

	// Fixed lock order: lock users row with FOR NO KEY UPDATE (does not block user_sessions FK FOR KEY SHARE).
	var activatedAt *time.Time
	err = tx.QueryRow(ctx, `
		SELECT activated_at
		FROM users
		WHERE id = $1
		FOR NO KEY UPDATE
	`, userID).Scan(&activatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.ErrUserNotFound
	}
	if err != nil {
		return fmt.Errorf("lock user for invite redeem: %w", err)
	}
	if activatedAt != nil {
		// Already active: idempotent success with zero quota consumption.
		if err := tx.Commit(ctx); err != nil {
			return fmt.Errorf("commit idempotent redeem tx: %w", err)
		}
		return nil
	}

	// Single writable CTE using DB NOW(): atomically increment used_count, insert audit redemption, activate user.
	var activatedCount int
	err = tx.QueryRow(ctx, `
		WITH claimed AS (
			UPDATE invite_codes
			SET used_count = used_count + 1
			WHERE code = $1
			  AND revoked_at IS NULL
			  AND (expires_at IS NULL OR expires_at > NOW())
			  AND used_count < max_uses
			RETURNING id
		),
		redemption AS (
			INSERT INTO invite_redemptions (user_id, invite_code_id, redeemed_at)
			SELECT $2, id, NOW()
			FROM claimed
			RETURNING redeemed_at
		),
		activated AS (
			UPDATE users
			SET activated_at = r.redeemed_at,
			    updated_at   = r.redeemed_at
			FROM redemption r
			WHERE users.id = $2
			  AND users.activated_at IS NULL
			RETURNING users.id
		)
		SELECT count(*) FROM activated
	`, normalizedCode, userID).Scan(&activatedCount)
	if err != nil {
		return fmt.Errorf("execute invite redeem cte: %w", err)
	}
	if activatedCount == 0 {
		return domain.ErrInviteCodeUnavailable
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit redeem invite tx: %w", err)
	}
	return nil
}

type InviteAdminRepository struct {
	pool *pgxpool.Pool
}

func NewInviteAdminRepository(pool *pgxpool.Pool) *InviteAdminRepository {
	return &InviteAdminRepository{pool: pool}
}

func (r *InviteAdminRepository) CreateInviteCodes(ctx context.Context, codes []*domain.InviteCode) error {
	if len(codes) == 0 {
		return nil
	}

	ids := make([]string, len(codes))
	rawCodes := make([]string, len(codes))
	maxUses := make([]int32, len(codes))
	usedCounts := make([]int32, len(codes))
	expiresAts := make([]pgtype.Timestamptz, len(codes))
	revokedAts := make([]pgtype.Timestamptz, len(codes))
	notes := make([]string, len(codes))
	createdAts := make([]pgtype.Timestamptz, len(codes))

	for i, c := range codes {
		ids[i] = c.ID().String()
		rawCodes[i] = c.Code()
		maxUses[i] = int32(c.MaxUses())
		usedCounts[i] = int32(c.UsedCount())
		if exp := c.ExpiresAt(); exp != nil {
			expiresAts[i] = pgtype.Timestamptz{Time: exp.UTC(), Valid: true}
		}
		if rev := c.RevokedAt(); rev != nil {
			revokedAts[i] = pgtype.Timestamptz{Time: rev.UTC(), Valid: true}
		}
		notes[i] = c.Note()
		createdAts[i] = pgtype.Timestamptz{Time: c.CreatedAt().UTC(), Valid: true}
	}

	_, err := r.pool.Exec(ctx, `
		INSERT INTO invite_codes (id, code, max_uses, used_count, expires_at, revoked_at, note, created_at)
		SELECT *
		FROM unnest(
			$1::uuid[],
			$2::varchar[],
			$3::integer[],
			$4::integer[],
			$5::timestamptz[],
			$6::timestamptz[],
			$7::varchar[],
			$8::timestamptz[]
		)
	`, ids, rawCodes, maxUses, usedCounts, expiresAts, revokedAts, notes, createdAts)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			return domain.ErrInviteCodeConflict
		}
		return fmt.Errorf("create invite codes batch: %w", err)
	}
	return nil
}

func (r *InviteAdminRepository) ListInviteCodes(ctx context.Context, filter domain.InviteCodeListFilter) ([]domain.InviteCodeSummary, error) {
	limit := filter.Limit
	if limit <= 0 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}

	status := strings.ToLower(strings.TrimSpace(filter.Status))
	whereClause := "TRUE"
	switch status {
	case "", "all":
		whereClause = "TRUE"
	case string(domain.InviteCodeStatusRevoked):
		whereClause = "ic.revoked_at IS NOT NULL"
	case string(domain.InviteCodeStatusExpired):
		whereClause = "ic.revoked_at IS NULL AND ic.expires_at IS NOT NULL AND ic.expires_at <= NOW()"
	case string(domain.InviteCodeStatusExhausted):
		whereClause = "ic.revoked_at IS NULL AND (ic.expires_at IS NULL OR ic.expires_at > NOW()) AND ic.used_count >= ic.max_uses"
	case string(domain.InviteCodeStatusActive):
		whereClause = "ic.revoked_at IS NULL AND (ic.expires_at IS NULL OR ic.expires_at > NOW()) AND ic.used_count < ic.max_uses"
	default:
		return nil, domain.ErrInviteCodeInvalid
	}

	query := fmt.Sprintf(`
		WITH page AS (
			SELECT ic.id, ic.code, ic.max_uses, ic.used_count, ic.expires_at, ic.revoked_at, ic.note, ic.created_at
			FROM invite_codes ic
			WHERE %s
			ORDER BY ic.id DESC
			LIMIT $1
		)
		SELECT p.id, p.code, p.max_uses, p.used_count, p.expires_at, p.revoked_at, p.note, p.created_at,
		       COALESCE(rr.emails, ARRAY[]::text[])
		FROM page p
		LEFT JOIN LATERAL (
			SELECT array_agg(sub.email ORDER BY sub.redeemed_at DESC) AS emails
			FROM (
				SELECT u.email::text AS email, ir.redeemed_at
				FROM invite_redemptions ir
				JOIN users u ON u.id = ir.user_id
				WHERE ir.invite_code_id = p.id
				ORDER BY ir.redeemed_at DESC
				LIMIT 3
			) sub
		) rr ON TRUE
		ORDER BY p.id DESC
	`, whereClause)

	rows, err := r.pool.Query(ctx, query, limit)
	if err != nil {
		return nil, fmt.Errorf("list invite codes: %w", err)
	}
	defer rows.Close()

	out := make([]domain.InviteCodeSummary, 0)
	for rows.Next() {
		var (
			id              uuid.UUID
			code            string
			maxUses         int
			usedCount       int
			expiresAt       *time.Time
			revokedAt       *time.Time
			note            string
			createdAt       time.Time
			recentRedeemers []string
		)
		if err := rows.Scan(&id, &code, &maxUses, &usedCount, &expiresAt, &revokedAt, &note, &createdAt, &recentRedeemers); err != nil {
			return nil, fmt.Errorf("scan invite code summary: %w", err)
		}
		ic, err := domain.RehydrateInviteCode(id, code, maxUses, usedCount, expiresAt, revokedAt, note, createdAt)
		if err != nil {
			return nil, err
		}
		if recentRedeemers == nil {
			recentRedeemers = []string{}
		}
		out = append(out, domain.InviteCodeSummary{
			Code:            ic,
			RecentRedeemers: recentRedeemers,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate invite codes: %w", err)
	}
	return out, nil
}

func (r *InviteAdminRepository) RevokeInviteCode(ctx context.Context, normalizedCode string) (*domain.InviteCode, error) {
	var (
		id        uuid.UUID
		code      string
		maxUses   int
		usedCount int
		expiresAt *time.Time
		revokedAt *time.Time
		note      string
		createdAt time.Time
	)
	err := r.pool.QueryRow(ctx, `
		UPDATE invite_codes
		SET revoked_at = COALESCE(revoked_at, NOW())
		WHERE code = $1
		RETURNING id, code, max_uses, used_count, expires_at, revoked_at, note, created_at
	`, normalizedCode).Scan(&id, &code, &maxUses, &usedCount, &expiresAt, &revokedAt, &note, &createdAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.ErrInviteCodeNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("revoke invite code: %w", err)
	}
	return domain.RehydrateInviteCode(id, code, maxUses, usedCount, expiresAt, revokedAt, note, createdAt)
}
