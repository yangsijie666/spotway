package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

type AuthRepository struct {
	pool *pgxpool.Pool
}

func NewAuthRepository(pool *pgxpool.Pool) *AuthRepository {
	return &AuthRepository{pool: pool}
}

func (r *AuthRepository) UpsertUserByOAuthIdentityWithDefaultTrip(
	ctx context.Context,
	profile domain.OAuthIdentityProfile,
	now time.Time,
) (*domain.User, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	now = now.UTC()

	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin auth upsert tx: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Step 1: Lookup existing identity by (provider, provider_user_id) first so email changes never split accounts.
	var userID uuid.UUID
	var rawEmail, displayName, avatarURL string
	var createdAt, updatedAt time.Time
	var activatedAt *time.Time

	err = tx.QueryRow(ctx, `
		SELECT u.id, u.email, u.display_name, u.avatar_url, u.created_at, u.updated_at, u.activated_at
		FROM user_identities ui
		JOIN users u ON u.id = ui.user_id
		WHERE ui.provider = $1 AND ui.provider_user_id = $2
	`, profile.Provider, profile.ProviderUserID).Scan(
		&userID, &rawEmail, &displayName, &avatarURL, &createdAt, &updatedAt, &activatedAt,
	)

	candidate, errUser := domain.NewUser(profile.VerifiedEmail.String(), profile.DisplayName, profile.AvatarURL, now)
	if errUser != nil {
		return nil, errUser
	}

	if err == nil {
		// Identity found: update display_name, avatar_url and identity snapshot without splitting users.
		err = tx.QueryRow(ctx, `
			UPDATE users
			SET display_name = $2,
			    avatar_url   = CASE WHEN $3 <> '' THEN $3 ELSE users.avatar_url END,
			    updated_at   = $4
			WHERE id = $1
			RETURNING id, email, display_name, avatar_url, created_at, updated_at, activated_at
		`, userID, candidate.DisplayName(), candidate.AvatarURL(), now).Scan(
			&userID, &rawEmail, &displayName, &avatarURL, &createdAt, &updatedAt, &activatedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("update existing user by identity: %w", err)
		}
		if _, err := tx.Exec(ctx, `
			UPDATE user_identities
			SET provider_login = $3, provider_email = $4, updated_at = $5
			WHERE provider = $1 AND provider_user_id = $2
		`, profile.Provider, profile.ProviderUserID, profile.ProviderLogin, profile.VerifiedEmail.String(), now); err != nil {
			return nil, fmt.Errorf("update user identity snapshot: %w", err)
		}
	} else if errors.Is(err, pgx.ErrNoRows) {
		// Step 2: Identity not found -> upsert by normalized lowercase verified email, then bind identity.
		err = tx.QueryRow(ctx, `
			INSERT INTO users (id, email, display_name, avatar_url, created_at, updated_at)
			VALUES ($1, $2, $3, $4, $5, $5)
			ON CONFLICT (email) DO UPDATE
			SET display_name = EXCLUDED.display_name,
			    avatar_url   = CASE WHEN EXCLUDED.avatar_url <> '' THEN EXCLUDED.avatar_url ELSE users.avatar_url END,
			    updated_at   = EXCLUDED.updated_at
			RETURNING id, email, display_name, avatar_url, created_at, updated_at, activated_at
		`, candidate.ID(), candidate.Email().String(), candidate.DisplayName(), candidate.AvatarURL(), now).Scan(
			&userID, &rawEmail, &displayName, &avatarURL, &createdAt, &updatedAt, &activatedAt,
		)
		if err != nil {
			return nil, fmt.Errorf("upsert user by email: %w", err)
		}

		ident, errIdent := domain.NewUserIdentity(
			userID,
			profile.Provider,
			profile.ProviderUserID,
			profile.ProviderLogin,
			profile.VerifiedEmail.String(),
			now,
		)
		if errIdent != nil {
			return nil, errIdent
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO user_identities (id, user_id, provider, provider_user_id, provider_login, provider_email, created_at, updated_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $7)
			ON CONFLICT (provider, provider_user_id) DO UPDATE
			SET provider_login = EXCLUDED.provider_login,
			    provider_email = EXCLUDED.provider_email,
			    updated_at     = EXCLUDED.updated_at
		`, ident.ID(), ident.UserID(), ident.Provider(), ident.ProviderUserID(), ident.ProviderLogin(), ident.ProviderEmail().String(), now); err != nil {
			return nil, fmt.Errorf("upsert user identity: %w", err)
		}
	} else {
		return nil, fmt.Errorf("lookup user identity: %w", err)
	}

	// Step 3: Idempotently initialize default 1-day empty trip in the same transaction so GET /api/v1/trip stays pure read-only.
	newTripID, err := uuid.NewV7()
	if err != nil {
		newTripID = uuid.New()
	}
	var insertedTripID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO trips (id, owner_user_id, title, budget_currency, version, created_at, updated_at)
		VALUES ($1, $2, '我的旅行', 'JPY', 1, $3, $3)
		ON CONFLICT (owner_user_id) DO NOTHING
		RETURNING id
	`, newTripID, userID, now).Scan(&insertedTripID)
	if err == nil {
		dayID, err := uuid.NewV7()
		if err != nil {
			dayID = uuid.New()
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO trip_days (id, trip_id, day_number, theme_title, created_at, updated_at)
			VALUES ($1, $2, 1, '', $3, $3)
		`, dayID, insertedTripID, now); err != nil {
			return nil, fmt.Errorf("insert default trip day 1: %w", err)
		}
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("init default trip: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit auth upsert tx: %w", err)
	}

	return domain.RehydrateUser(userID, rawEmail, displayName, avatarURL, createdAt, updatedAt, activatedAt)
}

func (r *AuthRepository) FindUserByID(ctx context.Context, userID uuid.UUID) (*domain.User, error) {
	var id uuid.UUID
	var email, displayName, avatarURL string
	var createdAt, updatedAt time.Time
	var activatedAt *time.Time

	err := r.pool.QueryRow(ctx, `
		SELECT id, email, display_name, avatar_url, created_at, updated_at, activated_at
		FROM users
		WHERE id = $1
	`, userID).Scan(&id, &email, &displayName, &avatarURL, &createdAt, &updatedAt, &activatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.ErrUserNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find user by id: %w", err)
	}
	return domain.RehydrateUser(id, email, displayName, avatarURL, createdAt, updatedAt, activatedAt)
}

func (r *AuthRepository) CreateSession(ctx context.Context, session *domain.Session) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO user_sessions (id, user_id, token_hash, expires_at, revoked_at, created_at)
		VALUES ($1, $2, $3, $4, $5, $6)
	`, session.ID(), session.UserID(), session.TokenHash(), session.ExpiresAt(), session.RevokedAt(), session.CreatedAt())
	if err != nil {
		return fmt.Errorf("create session: %w", err)
	}
	return nil
}

func (r *AuthRepository) FindActiveSessionByTokenHash(ctx context.Context, tokenHash string, now time.Time) (*domain.Session, *domain.User, error) {
	var (
		sID, uID        uuid.UUID
		sHash           string
		expiresAt       time.Time
		revokedAt       *time.Time
		sCreatedAt      time.Time
		email           string
		displayName     string
		avatarURL       string
		uCreatedAt      time.Time
		uUpdatedAt      time.Time
		uActivatedAt    *time.Time
	)

	err := r.pool.QueryRow(ctx, `
		SELECT s.id, s.user_id, s.token_hash, s.expires_at, s.revoked_at, s.created_at,
		       u.email, u.display_name, u.avatar_url, u.created_at, u.updated_at, u.activated_at
		FROM user_sessions s
		JOIN users u ON u.id = s.user_id
		WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > $2
	`, tokenHash, now.UTC()).Scan(
		&sID, &uID, &sHash, &expiresAt, &revokedAt, &sCreatedAt,
		&email, &displayName, &avatarURL, &uCreatedAt, &uUpdatedAt, &uActivatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, domain.ErrUnauthorized
	}
	if err != nil {
		return nil, nil, fmt.Errorf("find active session: %w", err)
	}

	sess, err := domain.RehydrateSession(sID, uID, sHash, expiresAt, revokedAt, sCreatedAt)
	if err != nil {
		return nil, nil, err
	}
	if err := sess.ValidateAt(now); err != nil {
		return nil, nil, domain.ErrUnauthorized
	}
	user, err := domain.RehydrateUser(uID, email, displayName, avatarURL, uCreatedAt, uUpdatedAt, uActivatedAt)
	if err != nil {
		return nil, nil, err
	}
	return sess, user, nil
}

func (r *AuthRepository) RevokeSessionByTokenHash(ctx context.Context, tokenHash string, revokedAt time.Time) error {
	_, err := r.pool.Exec(ctx, `
		UPDATE user_sessions
		SET revoked_at = $2
		WHERE token_hash = $1 AND revoked_at IS NULL
	`, tokenHash, revokedAt.UTC())
	if err != nil {
		return fmt.Errorf("revoke session: %w", err)
	}
	return nil
}

func (r *AuthRepository) PurgeExpiredSessionsBatch(ctx context.Context, now time.Time, limit int) (int64, error) {
	if limit <= 0 {
		limit = 1000
	}
	tag, err := r.pool.Exec(ctx, `
		DELETE FROM user_sessions
		WHERE id IN (
			SELECT id FROM user_sessions
			WHERE expires_at <= $1 OR revoked_at IS NOT NULL
			ORDER BY expires_at ASC
			LIMIT $2
		)
	`, now.UTC(), limit)
	if err != nil {
		return 0, fmt.Errorf("purge expired sessions batch: %w", err)
	}
	return tag.RowsAffected(), nil
}
