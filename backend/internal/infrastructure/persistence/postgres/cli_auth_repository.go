package postgres

import (
	"context"
	"crypto/subtle"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

const (
	cliAuthRequestsPurgeLockKey int64 = 0x535057434C495251
	cliTokensPurgeLockKey       int64 = 0x535057434C49544B
)

var _ domain.CLIAuthRepository = (*CLIAuthRepository)(nil)

type CLIAuthRepository struct {
	pool *pgxpool.Pool
}

func NewCLIAuthRepository(pool *pgxpool.Pool) *CLIAuthRepository {
	return &CLIAuthRepository{pool: pool}
}

func (r *CLIAuthRepository) CreateCLIAuthRequest(ctx context.Context, req *domain.CLIAuthRequest) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO cli_auth_requests (
			id, request_token_hash, user_code, device_name, callback_url,
			state, code_challenge, status, expires_at, created_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
	`,
		req.ID(), req.RequestTokenHash(), req.UserCode(), req.DeviceName(), req.CallbackURL(),
		req.State(), req.CodeChallenge(), string(req.PersistedStatus()), req.ExpiresAt(), req.CreatedAt(),
	)
	if err != nil {
		return fmt.Errorf("create cli auth request: %w", err)
	}
	return nil
}

func (r *CLIAuthRepository) FindCLIAuthRequestByTokenHash(ctx context.Context, tokenHash string) (*domain.CLIAuthRequest, error) {
	var (
		uid                                                     uuid.UUID
		statusStr                                               string
		reqHash, userCode, deviceName, callbackURL, state, chal string
		handledBy                                               *uuid.UUID
		authCodeHash                                            *string
		authCodeExpiresAt                                       *time.Time
		expiresAt, createdAt                                    time.Time
	)
	err := r.pool.QueryRow(ctx, `
		SELECT id, request_token_hash, user_code, device_name, callback_url,
		       state, code_challenge, status, handled_by_user_id,
		       auth_code_hash, auth_code_expires_at, expires_at, created_at
		FROM cli_auth_requests
		WHERE request_token_hash = $1
	`, tokenHash).Scan(
		&uid, &reqHash, &userCode, &deviceName, &callbackURL,
		&state, &chal, &statusStr, &handledBy,
		&authCodeHash, &authCodeExpiresAt, &expiresAt, &createdAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.ErrCLIAuthRequestNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find cli auth request: %w", err)
	}
	codeHashStr := ""
	if authCodeHash != nil {
		codeHashStr = *authCodeHash
	}
	return domain.RehydrateCLIAuthRequest(
		uid, reqHash, userCode, deviceName, callbackURL, state, chal,
		domain.CLIAuthRequestStatus(statusStr), handledBy, codeHashStr, authCodeExpiresAt,
		expiresAt, createdAt,
	)
}

func (r *CLIAuthRepository) ApproveCLIAuthRequest(
	ctx context.Context,
	requestTokenHash string,
	userID uuid.UUID,
	authCodeHash string,
	authCodeExpiresAt, now time.Time,
) (domain.CLIAuthApprovalTarget, error) {
	utcNow := now.UTC()
	var (
		updated      bool
		curStatus    string
		curExpiresAt *time.Time
		callbackURL  string
		state        string
	)
	err := r.pool.QueryRow(ctx, `
		WITH cur AS (
			SELECT id, status, expires_at
			FROM cli_auth_requests
			WHERE request_token_hash = $1
		),
		upd AS (
			UPDATE cli_auth_requests
			SET status = 'approved',
			    handled_by_user_id = $2,
			    auth_code_hash = $3,
			    auth_code_expires_at = $4
			WHERE id = (SELECT id FROM cur WHERE status = 'pending' AND expires_at > $5)
			  AND status = 'pending'
			  AND expires_at > $5
			RETURNING callback_url, state
		)
		SELECT
			EXISTS(SELECT 1 FROM upd),
			COALESCE((SELECT status FROM cur), ''),
			(SELECT expires_at FROM cur),
			COALESCE((SELECT callback_url FROM upd), ''),
			COALESCE((SELECT state FROM upd), '')
	`, requestTokenHash, userID, authCodeHash, authCodeExpiresAt.UTC(), utcNow).Scan(
		&updated, &curStatus, &curExpiresAt, &callbackURL, &state,
	)
	if err != nil {
		return domain.CLIAuthApprovalTarget{}, fmt.Errorf("approve cli auth request: %w", err)
	}
	if updated {
		return domain.CLIAuthApprovalTarget{CallbackURL: callbackURL, State: state}, nil
	}
	if curStatus == "" {
		return domain.CLIAuthApprovalTarget{}, domain.ErrCLIAuthRequestNotFound
	}
	if curStatus == string(domain.CLIAuthRequestStatusPending) && curExpiresAt != nil && !utcNow.Before(*curExpiresAt) {
		return domain.CLIAuthApprovalTarget{}, domain.ErrCLIAuthRequestExpired
	}
	return domain.CLIAuthApprovalTarget{}, domain.ErrCLIAuthRequestAlreadyHandled
}

func (r *CLIAuthRepository) DenyCLIAuthRequest(
	ctx context.Context,
	requestTokenHash string,
	userID uuid.UUID,
	now time.Time,
) error {
	utcNow := now.UTC()
	var (
		updated      bool
		curStatus    string
		curExpiresAt *time.Time
	)
	err := r.pool.QueryRow(ctx, `
		WITH cur AS (
			SELECT id, status, expires_at
			FROM cli_auth_requests
			WHERE request_token_hash = $1
		),
		upd AS (
			UPDATE cli_auth_requests
			SET status = 'denied',
			    handled_by_user_id = $2
			WHERE id = (SELECT id FROM cur WHERE status = 'pending' AND expires_at > $3)
			  AND status = 'pending'
			  AND expires_at > $3
			RETURNING id
		)
		SELECT
			EXISTS(SELECT 1 FROM upd),
			COALESCE((SELECT status FROM cur), ''),
			(SELECT expires_at FROM cur)
	`, requestTokenHash, userID, utcNow).Scan(&updated, &curStatus, &curExpiresAt)
	if err != nil {
		return fmt.Errorf("deny cli auth request: %w", err)
	}
	if updated {
		return nil
	}
	if curStatus == "" {
		return domain.ErrCLIAuthRequestNotFound
	}
	if curStatus == string(domain.CLIAuthRequestStatusDenied) {
		return nil
	}
	if curStatus == string(domain.CLIAuthRequestStatusPending) && curExpiresAt != nil && !utcNow.Before(*curExpiresAt) {
		return nil
	}
	if curStatus == string(domain.CLIAuthRequestStatusPending) {
		return r.resolveDenyRace(ctx, requestTokenHash)
	}
	return domain.ErrCLIAuthRequestAlreadyHandled
}

func (r *CLIAuthRepository) resolveDenyRace(ctx context.Context, requestTokenHash string) error {
	var latest string
	err := r.pool.QueryRow(ctx, `SELECT status FROM cli_auth_requests WHERE request_token_hash = $1`, requestTokenHash).Scan(&latest)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.ErrCLIAuthRequestNotFound
	}
	if err != nil {
		return fmt.Errorf("resolve deny race: %w", err)
	}
	if latest == string(domain.CLIAuthRequestStatusDenied) {
		return nil
	}
	return domain.ErrCLIAuthRequestAlreadyHandled
}

func (r *CLIAuthRepository) ConsumeAuthCodeAndCreateToken(
	ctx context.Context,
	params domain.ConsumeCLIAuthCodeParams,
) (*domain.CLIToken, *domain.User, error) {
	if err := r.precheckCLIGrant(ctx, params); err != nil {
		return nil, nil, err
	}
	return r.consumeAndInsertCLIToken(ctx, params)
}

func (r *CLIAuthRepository) precheckCLIGrant(ctx context.Context, params domain.ConsumeCLIAuthCodeParams) error {
	var (
		status            string
		authCodeHash      *string
		codeChallenge     string
		authCodeExpiresAt *time.Time
		activatedAt       *time.Time
	)
	err := r.pool.QueryRow(ctx, `
		SELECT r.status, r.auth_code_hash, r.code_challenge, r.auth_code_expires_at, u.activated_at
		FROM cli_auth_requests r
		JOIN users u ON u.id = r.handled_by_user_id
		WHERE r.request_token_hash = $1
	`, params.RequestTokenHash).Scan(&status, &authCodeHash, &codeChallenge, &authCodeExpiresAt, &activatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.ErrCLIAuthGrantInvalid
	}
	if err != nil {
		return fmt.Errorf("precheck cli auth grant: %w", err)
	}
	if status != string(domain.CLIAuthRequestStatusApproved) || activatedAt == nil || authCodeHash == nil || authCodeExpiresAt == nil {
		return domain.ErrCLIAuthGrantInvalid
	}
	if !params.Now.UTC().Before(*authCodeExpiresAt) {
		return domain.ErrCLIAuthGrantInvalid
	}
	if subtle.ConstantTimeCompare([]byte(*authCodeHash), []byte(params.AuthCodeHash)) != 1 {
		return domain.ErrCLIAuthGrantInvalid
	}
	if subtle.ConstantTimeCompare([]byte(codeChallenge), []byte(params.ExpectedCodeChallenge)) != 1 {
		return domain.ErrCLIAuthGrantInvalid
	}
	return nil
}

func (r *CLIAuthRepository) consumeAndInsertCLIToken(
	ctx context.Context,
	params domain.ConsumeCLIAuthCodeParams,
) (*domain.CLIToken, *domain.User, error) {
	utcNow := params.Now.UTC()
	var (
		tID, uID                           uuid.UUID
		tHash, deviceName                  string
		lastUsedAt, expiresAt, tCreatedAt  time.Time
		revokedAt                          *time.Time
		email, displayName, avatarURL      string
		uCreatedAt, uUpdatedAt             time.Time
		uActivatedAt                       *time.Time
	)
	err := r.pool.QueryRow(ctx, `
		WITH consumed AS (
			UPDATE cli_auth_requests r
			SET status = 'consumed'
			FROM users u
			WHERE r.request_token_hash = $1
			  AND r.status = 'approved'
			  AND r.auth_code_hash = $2
			  AND r.code_challenge = $3
			  AND r.auth_code_expires_at > $4
			  AND u.id = r.handled_by_user_id
			  AND u.activated_at IS NOT NULL
			RETURNING r.handled_by_user_id AS user_id, r.device_name,
			          u.email, u.display_name, u.avatar_url,
			          u.created_at AS u_created_at, u.updated_at AS u_updated_at, u.activated_at
		),
		inserted AS (
			INSERT INTO cli_tokens (id, user_id, token_hash, device_name, last_used_at, expires_at, created_at)
			SELECT $5, c.user_id, $6, c.device_name, $4, $7, $4
			FROM consumed c
			RETURNING id, user_id, token_hash, device_name, last_used_at, expires_at, revoked_at, created_at
		)
		SELECT i.id, i.user_id, i.token_hash, i.device_name, i.last_used_at, i.expires_at, i.revoked_at, i.created_at,
		       c.email, c.display_name, c.avatar_url, c.u_created_at, c.u_updated_at, c.activated_at
		FROM inserted i
		JOIN consumed c ON c.user_id = i.user_id
	`,
		params.RequestTokenHash, params.AuthCodeHash, params.ExpectedCodeChallenge,
		utcNow, params.NewTokenID, params.NewTokenHash, params.ExpiresAt.UTC(),
	).Scan(
		&tID, &uID, &tHash, &deviceName, &lastUsedAt, &expiresAt, &revokedAt, &tCreatedAt,
		&email, &displayName, &avatarURL, &uCreatedAt, &uUpdatedAt, &uActivatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, domain.ErrCLIAuthGrantInvalid
	}
	if err != nil {
		return nil, nil, fmt.Errorf("consume cli auth code and create token: %w", err)
	}
	tok, err := domain.RehydrateCLIToken(tID, uID, tHash, deviceName, lastUsedAt, expiresAt, revokedAt, tCreatedAt)
	if err != nil {
		return nil, nil, err
	}
	user, err := domain.RehydrateUser(uID, email, displayName, avatarURL, uCreatedAt, uUpdatedAt, uActivatedAt)
	if err != nil {
		return nil, nil, err
	}
	return tok, user, nil
}

func (r *CLIAuthRepository) EvictExcessCLITokens(ctx context.Context, userID uuid.UUID, maxActive int, now time.Time) (int64, error) {
	if maxActive <= 0 {
		maxActive = domain.MaxActiveCLITokensPerUser
	}
	utcNow := now.UTC()
	tag, err := r.pool.Exec(ctx, `
		UPDATE cli_tokens
		SET revoked_at = $3
		WHERE id IN (
			SELECT id
			FROM cli_tokens
			WHERE user_id = $1
			  AND revoked_at IS NULL
			  AND expires_at > $3
			ORDER BY last_used_at DESC, created_at DESC, id DESC
			OFFSET $2
			FOR NO KEY UPDATE SKIP LOCKED
		)
	`, userID, maxActive, utcNow)
	if err != nil {
		return 0, fmt.Errorf("evict excess cli tokens: %w", err)
	}
	return tag.RowsAffected(), nil
}

func (r *CLIAuthRepository) FindActiveCLITokenByHash(
	ctx context.Context,
	tokenHash string,
	now time.Time,
) (*domain.CLIToken, *domain.User, error) {
	var (
		tID, uID                          uuid.UUID
		tHash, deviceName                 string
		lastUsedAt, expiresAt, tCreatedAt time.Time
		revokedAt                         *time.Time
		email, displayName, avatarURL     string
		uCreatedAt, uUpdatedAt            time.Time
		uActivatedAt                      *time.Time
	)
	err := r.pool.QueryRow(ctx, `
		SELECT t.id, t.user_id, t.token_hash, t.device_name, t.last_used_at, t.expires_at, t.revoked_at, t.created_at,
		       u.email, u.display_name, u.avatar_url, u.created_at, u.updated_at, u.activated_at
		FROM cli_tokens t
		JOIN users u ON u.id = t.user_id
		WHERE t.token_hash = $1
		  AND t.revoked_at IS NULL
		  AND t.expires_at > $2
	`, tokenHash, now.UTC()).Scan(
		&tID, &uID, &tHash, &deviceName, &lastUsedAt, &expiresAt, &revokedAt, &tCreatedAt,
		&email, &displayName, &avatarURL, &uCreatedAt, &uUpdatedAt, &uActivatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, domain.ErrUnauthorized
	}
	if err != nil {
		return nil, nil, fmt.Errorf("find active cli token: %w", err)
	}
	tok, err := domain.RehydrateCLIToken(tID, uID, tHash, deviceName, lastUsedAt, expiresAt, revokedAt, tCreatedAt)
	if err != nil {
		return nil, nil, err
	}
	user, err := domain.RehydrateUser(uID, email, displayName, avatarURL, uCreatedAt, uUpdatedAt, uActivatedAt)
	if err != nil {
		return nil, nil, err
	}
	return tok, user, nil
}

func (r *CLIAuthRepository) TouchCLIToken(ctx context.Context, tokenID uuid.UUID, lastUsedAt time.Time, newExpiresAt *time.Time) error {
	utcNow := lastUsedAt.UTC()
	if newExpiresAt == nil {
		_, err := r.pool.Exec(ctx, `
			UPDATE cli_tokens
			SET last_used_at = $2
			WHERE id IN (
				SELECT id
				FROM cli_tokens
				WHERE id = $1 AND revoked_at IS NULL AND last_used_at < $2
				FOR NO KEY UPDATE SKIP LOCKED
			)
		`, tokenID, utcNow)
		if err != nil {
			return fmt.Errorf("touch cli token last_used_at: %w", err)
		}
		return nil
	}
	_, err := r.pool.Exec(ctx, `
		UPDATE cli_tokens
		SET last_used_at = $2,
		    expires_at = GREATEST(expires_at, $3)
		WHERE id IN (
			SELECT id
			FROM cli_tokens
			WHERE id = $1 AND revoked_at IS NULL
			FOR NO KEY UPDATE SKIP LOCKED
		)
	`, tokenID, utcNow, newExpiresAt.UTC())
	if err != nil {
		return fmt.Errorf("touch cli token with expiry slide: %w", err)
	}
	return nil
}

func (r *CLIAuthRepository) ListActiveCLITokensByUser(
	ctx context.Context,
	userID uuid.UUID,
	now time.Time,
	limit int,
) ([]*domain.CLIToken, error) {
	if limit <= 0 || limit > domain.MaxActiveCLITokensPerUser {
		limit = domain.MaxActiveCLITokensPerUser
	}
	rows, err := r.pool.Query(ctx, `
		SELECT id, user_id, token_hash, device_name, last_used_at, expires_at, revoked_at, created_at
		FROM cli_tokens
		WHERE user_id = $1
		  AND revoked_at IS NULL
		  AND expires_at > $2
		ORDER BY created_at DESC
		LIMIT $3
	`, userID, now.UTC(), limit)
	if err != nil {
		return nil, fmt.Errorf("list active cli tokens: %w", err)
	}
	defer rows.Close()

	out := make([]*domain.CLIToken, 0)
	for rows.Next() {
		var (
			id, uID                          uuid.UUID
			tHash, deviceName                string
			lastUsedAt, expiresAt, createdAt time.Time
			revokedAt                        *time.Time
		)
		if err := rows.Scan(&id, &uID, &tHash, &deviceName, &lastUsedAt, &expiresAt, &revokedAt, &createdAt); err != nil {
			return nil, fmt.Errorf("scan cli token: %w", err)
		}
		tok, err := domain.RehydrateCLIToken(id, uID, tHash, deviceName, lastUsedAt, expiresAt, revokedAt, createdAt)
		if err != nil {
			return nil, err
		}
		out = append(out, tok)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate cli tokens: %w", err)
	}
	return out, nil
}

func (r *CLIAuthRepository) RevokeCLIToken(ctx context.Context, userID, tokenID uuid.UUID, revokedAt time.Time) error {
	var found bool
	err := r.pool.QueryRow(ctx, `
		WITH cur AS (
			SELECT id, revoked_at
			FROM cli_tokens
			WHERE id = $1 AND user_id = $2
		),
		upd AS (
			UPDATE cli_tokens
			SET revoked_at = $3
			WHERE id = (SELECT id FROM cur WHERE revoked_at IS NULL)
			  AND revoked_at IS NULL
			RETURNING id
		)
		SELECT EXISTS(SELECT 1 FROM cur)
	`, tokenID, userID, revokedAt.UTC()).Scan(&found)
	if err != nil {
		return fmt.Errorf("revoke cli token: %w", err)
	}
	if !found {
		return domain.ErrCLISessionNotFound
	}
	return nil
}

func (r *CLIAuthRepository) PurgeCLIAuthRequestsBatch(ctx context.Context, cutoff time.Time, limit int) (int64, error) {
	if limit <= 0 {
		limit = 1000
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("begin purge cli auth requests tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	locked, err := tryAdvisoryXactLock(ctx, tx, cliAuthRequestsPurgeLockKey)
	if err != nil || !locked {
		return 0, err
	}
	tag, err := tx.Exec(ctx, `
		DELETE FROM cli_auth_requests
		WHERE id IN (
			SELECT id
			FROM cli_auth_requests
			WHERE expires_at <= $1
			ORDER BY expires_at ASC
			LIMIT $2
			FOR UPDATE SKIP LOCKED
		)
	`, cutoff.UTC(), limit)
	if err != nil {
		return 0, fmt.Errorf("purge cli auth requests batch: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit purge cli auth requests tx: %w", err)
	}
	return tag.RowsAffected(), nil
}

func (r *CLIAuthRepository) PurgeExpiredCLITokensBatch(ctx context.Context, now, revokedCutoff time.Time, limit int) (int64, error) {
	if limit <= 0 {
		limit = 1000
	}
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, fmt.Errorf("begin purge cli tokens tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	locked, err := tryAdvisoryXactLock(ctx, tx, cliTokensPurgeLockKey)
	if err != nil || !locked {
		return 0, err
	}
	deletedExp, err := purgeCLITokensByExpiry(ctx, tx, now.UTC(), limit)
	if err != nil {
		return 0, err
	}
	deletedRev := int64(0)
	if rem := limit - int(deletedExp); rem > 0 {
		deletedRev, err = purgeCLITokensByRevokedAt(ctx, tx, revokedCutoff.UTC(), rem)
		if err != nil {
			return 0, err
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return 0, fmt.Errorf("commit purge cli tokens tx: %w", err)
	}
	return deletedExp + deletedRev, nil
}

func tryAdvisoryXactLock(ctx context.Context, tx pgx.Tx, key int64) (bool, error) {
	var locked bool
	if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock($1)`, key).Scan(&locked); err != nil {
		return false, fmt.Errorf("acquire advisory xact lock: %w", err)
	}
	return locked, nil
}

func purgeCLITokensByExpiry(ctx context.Context, tx pgx.Tx, now time.Time, limit int) (int64, error) {
	tag, err := tx.Exec(ctx, `
		DELETE FROM cli_tokens
		WHERE id IN (
			SELECT id
			FROM cli_tokens
			WHERE expires_at <= $1
			ORDER BY expires_at ASC
			LIMIT $2
			FOR UPDATE SKIP LOCKED
		)
	`, now, limit)
	if err != nil {
		return 0, fmt.Errorf("purge expired cli tokens: %w", err)
	}
	return tag.RowsAffected(), nil
}

func purgeCLITokensByRevokedAt(ctx context.Context, tx pgx.Tx, cutoff time.Time, limit int) (int64, error) {
	tag, err := tx.Exec(ctx, `
		DELETE FROM cli_tokens
		WHERE id IN (
			SELECT id
			FROM cli_tokens
			WHERE revoked_at IS NOT NULL AND revoked_at <= $1
			ORDER BY revoked_at ASC
			LIMIT $2
			FOR UPDATE SKIP LOCKED
		)
	`, cutoff, limit)
	if err != nil {
		return 0, fmt.Errorf("purge revoked cli tokens: %w", err)
	}
	return tag.RowsAffected(), nil
}
