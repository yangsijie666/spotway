package auth

import (
	"context"
	"time"

	"github.com/google/uuid"
)

// OAuthIdentityProfile is the provider-agnostic verified profile fetched after OAuth callback.
type OAuthIdentityProfile struct {
	Provider       string
	ProviderUserID string
	ProviderLogin  string
	DisplayName    string
	VerifiedEmail  Email
	AvatarURL      string
}

type OAuthProviderClient interface {
	AuthorizeURL(state, redirectURI string) string
	ExchangeCode(ctx context.Context, code, redirectURI string) (string, error)
	FetchUserProfile(ctx context.Context, accessToken string) (OAuthIdentityProfile, error)
}

type AuthRepository interface {
	UpsertUserByOAuthIdentityWithDefaultTrip(ctx context.Context, profile OAuthIdentityProfile, now time.Time) (*User, error)
	FindUserByID(ctx context.Context, userID uuid.UUID) (*User, error)
	CreateSession(ctx context.Context, session *Session) error
	FindActiveSessionByTokenHash(ctx context.Context, tokenHash string, now time.Time) (*Session, *User, error)
	RevokeSessionByTokenHash(ctx context.Context, tokenHash string, revokedAt time.Time) error
	PurgeExpiredSessionsBatch(ctx context.Context, now time.Time, limit int) (int64, error)
	RedeemInviteCode(ctx context.Context, userID uuid.UUID, normalizedCode string) error
}

// InviteAdminRepository isolates offline CLI operational invite management from online auth hot paths.
type InviteAdminRepository interface {
	CreateInviteCodes(ctx context.Context, codes []*InviteCode) error
	ListInviteCodes(ctx context.Context, filter InviteCodeListFilter) ([]InviteCodeSummary, error)
	RevokeInviteCode(ctx context.Context, normalizedCode string) (*InviteCode, error)
}
