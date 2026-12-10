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

// CLIAuthApprovalTarget carries the validated loopback callback target returned on approval.
type CLIAuthApprovalTarget struct {
	CallbackURL string
	State       string
}

// ConsumeCLIAuthCodeParams carries precomputed PKCE and token creation inputs for atomic grant exchange.
type ConsumeCLIAuthCodeParams struct {
	RequestTokenHash      string
	AuthCodeHash          string
	ExpectedCodeChallenge string
	NewTokenID            uuid.UUID
	NewTokenHash          string
	ExpiresAt             time.Time
	Now                   time.Time
}

// CLIAuthRepository defines persistence operations for CLI loopback authorization and long-lived tokens.
type CLIAuthRepository interface {
	CreateCLIAuthRequest(ctx context.Context, req *CLIAuthRequest) error
	FindCLIAuthRequestByTokenHash(ctx context.Context, tokenHash string) (*CLIAuthRequest, error)
	ApproveCLIAuthRequest(ctx context.Context, requestTokenHash string, userID uuid.UUID, authCodeHash string, authCodeExpiresAt, now time.Time) (CLIAuthApprovalTarget, error)
	DenyCLIAuthRequest(ctx context.Context, requestTokenHash string, userID uuid.UUID, now time.Time) error
	ConsumeAuthCodeAndCreateToken(ctx context.Context, params ConsumeCLIAuthCodeParams) (*CLIToken, *User, error)
	EvictExcessCLITokens(ctx context.Context, userID uuid.UUID, maxActive int, now time.Time) (int64, error)
	FindActiveCLITokenByHash(ctx context.Context, tokenHash string, now time.Time) (*CLIToken, *User, error)
	TouchCLIToken(ctx context.Context, tokenID uuid.UUID, lastUsedAt time.Time, newExpiresAt *time.Time) error
	ListActiveCLITokensByUser(ctx context.Context, userID uuid.UUID, now time.Time, limit int) ([]*CLIToken, error)
	RevokeCLIToken(ctx context.Context, userID, tokenID uuid.UUID, revokedAt time.Time) error
	PurgeCLIAuthRequestsBatch(ctx context.Context, cutoff time.Time, limit int) (int64, error)
	PurgeExpiredCLITokensBatch(ctx context.Context, now, revokedCutoff time.Time, limit int) (int64, error)
}
