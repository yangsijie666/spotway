package auth

import (
	"strings"
	"time"

	"github.com/google/uuid"
)

const (
	SessionTTL             = 30 * 24 * time.Hour
	ProviderGitHub         = "github"
	ProviderGitee          = "gitee"
	AccessStatusWaitlisted = "waitlisted"
	AccessStatusActive     = "active"
)

func IsSupportedOAuthProvider(provider string) bool {
	return provider == ProviderGitHub || provider == ProviderGitee
}

// Email is a normalized, lowercase, non-empty verified email value object.
type Email struct {
	value string
}

func NewEmail(raw string) (Email, error) {
	v := strings.ToLower(strings.TrimSpace(raw))
	if v == "" || len(v) > 255 {
		return Email{}, ErrVerifiedEmailRequired
	}
	at := strings.IndexByte(v, '@')
	if at <= 0 || at == len(v)-1 || strings.Contains(v[at+1:], "@") {
		return Email{}, ErrVerifiedEmailRequired
	}
	return Email{value: v}, nil
}

func (e Email) String() string {
	return e.value
}

// User represents an account uniquely identified by a normalized verified email.
type User struct {
	id          uuid.UUID
	email       Email
	displayName string
	avatarURL   string
	activatedAt *time.Time
	createdAt   time.Time
	updatedAt   time.Time
}

func NewUser(rawEmail, displayName, avatarURL string, now time.Time) (*User, error) {
	email, err := NewEmail(rawEmail)
	if err != nil {
		return nil, err
	}
	name := normalizeDisplayName(displayName, email)
	if now.IsZero() {
		now = time.Now().UTC()
	}
	id, err := uuid.NewV7()
	if err != nil {
		id = uuid.New()
	}
	return &User{
		id:          id,
		email:       email,
		displayName: name,
		avatarURL:   strings.TrimSpace(avatarURL),
		createdAt:   now.UTC(),
		updatedAt:   now.UTC(),
	}, nil
}

func RehydrateUser(id uuid.UUID, rawEmail, displayName, avatarURL string, createdAt, updatedAt time.Time, activatedAt *time.Time) (*User, error) {
	if id == uuid.Nil {
		return nil, ErrUserNotFound
	}
	email, err := NewEmail(rawEmail)
	if err != nil {
		return nil, err
	}
	var actCopy *time.Time
	if activatedAt != nil {
		t := activatedAt.UTC()
		actCopy = &t
	}
	return &User{
		id:          id,
		email:       email,
		displayName: normalizeDisplayName(displayName, email),
		avatarURL:   strings.TrimSpace(avatarURL),
		activatedAt: actCopy,
		createdAt:   createdAt.UTC(),
		updatedAt:   updatedAt.UTC(),
	}, nil
}

func normalizeDisplayName(displayName string, email Email) string {
	name := strings.TrimSpace(displayName)
	if name == "" {
		local, _, _ := strings.Cut(email.String(), "@")
		name = local
	}
	runes := []rune(name)
	if len(runes) > 80 {
		name = string(runes[:80])
	}
	return name
}

func (u *User) ID() uuid.UUID        { return u.id }
func (u *User) Email() Email         { return u.email }
func (u *User) DisplayName() string  { return u.displayName }
func (u *User) AvatarURL() string    { return u.avatarURL }
func (u *User) CreatedAt() time.Time { return u.createdAt }
func (u *User) UpdatedAt() time.Time { return u.updatedAt }

func (u *User) ActivatedAt() *time.Time {
	if u == nil || u.activatedAt == nil {
		return nil
	}
	t := *u.activatedAt
	return &t
}

func (u *User) IsActive() bool {
	return u != nil && u.activatedAt != nil
}

func (u *User) AccessStatus() string {
	if u.IsActive() {
		return AccessStatusActive
	}
	return AccessStatusWaitlisted
}

func (u *User) Activate(at time.Time) {
	if u == nil || u.activatedAt != nil {
		return
	}
	if at.IsZero() {
		at = time.Now().UTC()
	}
	t := at.UTC()
	u.activatedAt = &t
	u.updatedAt = t
}

// UserIdentity binds an external identity provider account to a User.
type UserIdentity struct {
	id             uuid.UUID
	userID         uuid.UUID
	provider       string
	providerUserID string
	providerLogin  string
	providerEmail  Email
	createdAt      time.Time
	updatedAt      time.Time
}

func NewUserIdentity(userID uuid.UUID, provider, providerUserID, providerLogin, rawEmail string, now time.Time) (*UserIdentity, error) {
	provider = strings.ToLower(strings.TrimSpace(provider))
	providerUserID = strings.TrimSpace(providerUserID)
	if userID == uuid.Nil || provider == "" || providerUserID == "" {
		return nil, ErrInvalidIdentity
	}
	email, err := NewEmail(rawEmail)
	if err != nil {
		return nil, err
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	id, err := uuid.NewV7()
	if err != nil {
		id = uuid.New()
	}
	return &UserIdentity{
		id:             id,
		userID:         userID,
		provider:       provider,
		providerUserID: providerUserID,
		providerLogin:  strings.TrimSpace(providerLogin),
		providerEmail:  email,
		createdAt:      now.UTC(),
		updatedAt:      now.UTC(),
	}, nil
}

func (i *UserIdentity) ID() uuid.UUID          { return i.id }
func (i *UserIdentity) UserID() uuid.UUID      { return i.userID }
func (i *UserIdentity) Provider() string       { return i.provider }
func (i *UserIdentity) ProviderUserID() string { return i.providerUserID }
func (i *UserIdentity) ProviderLogin() string  { return i.providerLogin }
func (i *UserIdentity) ProviderEmail() Email   { return i.providerEmail }

// Session represents a persistent server-side login session backed by an HttpOnly opaque token.
type Session struct {
	id        uuid.UUID
	userID    uuid.UUID
	tokenHash string
	expiresAt time.Time
	revokedAt *time.Time
	createdAt time.Time
}

func NewSession(userID uuid.UUID, tokenHash string, now time.Time) (*Session, error) {
	tokenHash = strings.TrimSpace(tokenHash)
	if userID == uuid.Nil || len(tokenHash) != 64 {
		return nil, ErrUnauthorized
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	id, err := uuid.NewV7()
	if err != nil {
		id = uuid.New()
	}
	utcNow := now.UTC()
	return &Session{
		id:        id,
		userID:    userID,
		tokenHash: tokenHash,
		expiresAt: utcNow.Add(SessionTTL),
		createdAt: utcNow,
	}, nil
}

func RehydrateSession(id, userID uuid.UUID, tokenHash string, expiresAt time.Time, revokedAt *time.Time, createdAt time.Time) (*Session, error) {
	if id == uuid.Nil || userID == uuid.Nil || len(tokenHash) != 64 {
		return nil, ErrUnauthorized
	}
	var revCopy *time.Time
	if revokedAt != nil {
		t := revokedAt.UTC()
		revCopy = &t
	}
	return &Session{
		id:        id,
		userID:    userID,
		tokenHash: tokenHash,
		expiresAt: expiresAt.UTC(),
		revokedAt: revCopy,
		createdAt: createdAt.UTC(),
	}, nil
}

func (s *Session) ID() uuid.UUID         { return s.id }
func (s *Session) UserID() uuid.UUID     { return s.userID }
func (s *Session) TokenHash() string     { return s.tokenHash }
func (s *Session) ExpiresAt() time.Time  { return s.expiresAt }
func (s *Session) RevokedAt() *time.Time { return s.revokedAt }
func (s *Session) CreatedAt() time.Time  { return s.createdAt }

func (s *Session) Revoke(at time.Time) {
	if at.IsZero() {
		at = time.Now().UTC()
	}
	t := at.UTC()
	s.revokedAt = &t
}

func (s *Session) ValidateAt(now time.Time) error {
	if s.revokedAt != nil {
		return ErrSessionRevoked
	}
	if !now.Before(s.expiresAt) {
		return ErrSessionExpired
	}
	return nil
}
