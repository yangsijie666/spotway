package auth

import "errors"

var (
	ErrInvalidOAuthState          = errors.New("invalid or expired oauth state")
	ErrOAuthProviderNotConfigured = errors.New("oauth provider is not configured")
	ErrVerifiedEmailRequired      = errors.New("verified email address is required")
	ErrSessionExpired        = errors.New("session expired")
	ErrSessionRevoked        = errors.New("session revoked")
	ErrUnauthorized          = errors.New("authentication required")
	ErrForbidden             = errors.New("access forbidden")
	ErrUserNotFound          = errors.New("user not found")
	ErrInvalidIdentity       = errors.New("invalid oauth identity")
	ErrInviteCodeInvalid     = errors.New("invite code is invalid")
	ErrInviteCodeUnavailable = errors.New("invite code is expired, revoked, or exhausted")
	ErrInviteCodeNotFound           = errors.New("invite code not found")
	ErrInviteCodeConflict           = errors.New("invite code already exists")
	ErrCLIAuthRequestInvalid        = errors.New("invalid cli authorization request")
	ErrCLIAuthRequestNotFound       = errors.New("cli authorization request not found")
	ErrCLIAuthRequestExpired        = errors.New("cli authorization request expired")
	ErrCLIAuthRequestAlreadyHandled = errors.New("cli authorization request already handled")
	ErrCLIAuthGrantInvalid          = errors.New("invalid or expired cli authorization grant")
	ErrCLISessionNotFound           = errors.New("cli session not found")
	ErrBrowserSessionRequired       = errors.New("browser session is required")
)
