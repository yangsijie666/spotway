package auth

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"net"
	"net/url"
	"strconv"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
)

const (
	CLITokenPrefix           = "spw_"
	CLITokenTTL              = 90 * 24 * time.Hour
	CLITokenTouchInterval    = time.Hour
	CLITokenSlideThreshold   = 83 * 24 * time.Hour
	CLIAuthRequestTTL        = 10 * time.Minute
	CLIAuthCodeTTL           = 2 * time.Minute
	CLIAuthRequestRetention  = time.Hour
	CLITokenRevokeGrace      = time.Hour
	MaxActiveCLITokensPerUser = 20
)

type CLIAuthRequestStatus string

const (
	CLIAuthRequestStatusPending  CLIAuthRequestStatus = "pending"
	CLIAuthRequestStatusApproved CLIAuthRequestStatus = "approved"
	CLIAuthRequestStatusDenied   CLIAuthRequestStatus = "denied"
	CLIAuthRequestStatusConsumed CLIAuthRequestStatus = "consumed"
	CLIAuthRequestStatusExpired  CLIAuthRequestStatus = "expired"
	CLIAuthRequestStatusUsed     CLIAuthRequestStatus = "used"
)

type CLIAuthRequest struct {
	id                uuid.UUID
	requestTokenHash  string
	userCode          string
	deviceName        string
	callbackURL       string
	state             string
	codeChallenge     string
	status            CLIAuthRequestStatus
	handledByUserID   *uuid.UUID
	authCodeHash      string
	authCodeExpiresAt *time.Time
	expiresAt         time.Time
	createdAt         time.Time
}

type CLIToken struct {
	id         uuid.UUID
	userID     uuid.UUID
	tokenHash  string
	deviceName string
	lastUsedAt time.Time
	expiresAt  time.Time
	revokedAt  *time.Time
	createdAt  time.Time
}

func ValidateLoopbackCallbackURL(raw string) (string, error) {
	if raw == "" || len(raw) > 128 || strings.TrimSpace(raw) != raw {
		return "", ErrCLIAuthRequestInvalid
	}
	if strings.ContainsAny(raw, "?#") {
		return "", ErrCLIAuthRequestInvalid
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "http" || parsed.User != nil || parsed.Opaque != "" {
		return "", ErrCLIAuthRequestInvalid
	}
	if parsed.Path != "/callback" || parsed.RawPath != "" || parsed.RawQuery != "" || parsed.ForceQuery || parsed.Fragment != "" {
		return "", ErrCLIAuthRequestInvalid
	}
	host := parsed.Hostname()
	if host != "127.0.0.1" && host != "::1" {
		return "", ErrCLIAuthRequestInvalid
	}
	portStr := parsed.Port()
	port, err := strconv.Atoi(portStr)
	if err != nil || port < 1024 || port > 65535 || strconv.Itoa(port) != portStr {
		return "", ErrCLIAuthRequestInvalid
	}
	canonical := "http://" + net.JoinHostPort(host, portStr) + "/callback"
	if canonical != raw {
		return "", ErrCLIAuthRequestInvalid
	}
	return canonical, nil
}

func NormalizeDeviceName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	count := utf8.RuneCountInString(name)
	if count < 1 || count > 64 {
		return "", ErrCLIAuthRequestInvalid
	}
	for _, r := range name {
		if unicode.IsControl(r) {
			return "", ErrCLIAuthRequestInvalid
		}
	}
	return name, nil
}

func ValidateCLIState(raw string) (string, error) {
	if len(raw) < 16 || len(raw) > 128 {
		return "", ErrCLIAuthRequestInvalid
	}
	for i := 0; i < len(raw); i++ {
		if !isBase64URLChar(raw[i]) {
			return "", ErrCLIAuthRequestInvalid
		}
	}
	return raw, nil
}

func isBase64URLChar(ch byte) bool {
	return (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_'
}

func isPKCEVerifierChar(ch byte) bool {
	return isBase64URLChar(ch) || ch == '.' || ch == '~'
}

func ValidatePKCEChallenge(raw string) error {
	if len(raw) != 43 {
		return ErrCLIAuthRequestInvalid
	}
	for i := 0; i < len(raw); i++ {
		if !isBase64URLChar(raw[i]) {
			return ErrCLIAuthRequestInvalid
		}
	}
	decoded, err := base64.RawURLEncoding.DecodeString(raw)
	if err != nil || len(decoded) != sha256.Size {
		return ErrCLIAuthRequestInvalid
	}
	return nil
}

func ValidatePKCEVerifier(raw string) error {
	if len(raw) < 43 || len(raw) > 128 {
		return ErrCLIAuthGrantInvalid
	}
	for i := 0; i < len(raw); i++ {
		if !isPKCEVerifierChar(raw[i]) {
			return ErrCLIAuthGrantInvalid
		}
	}
	return nil
}

func ComputePKCEChallenge(verifier string) (string, error) {
	if err := ValidatePKCEVerifier(verifier); err != nil {
		return "", err
	}
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:]), nil
}

func VerifyPKCE(verifier, expectedChallenge string) bool {
	if err := ValidatePKCEChallenge(expectedChallenge); err != nil {
		return false
	}
	computed, err := ComputePKCEChallenge(verifier)
	if err != nil {
		return false
	}
	return subtle.ConstantTimeCompare([]byte(computed), []byte(expectedChallenge)) == 1
}

func GenerateCLIUserCode() (string, error) {
	var buf [9]byte
	buf[4] = '-'
	positions := [8]int{0, 1, 2, 3, 5, 6, 7, 8}
	for _, pos := range positions {
		n, err := rand.Int(rand.Reader, inviteCodeAlphabetLen)
		if err != nil {
			return "", err
		}
		buf[pos] = inviteCodeAlphabet[n.Int64()]
	}
	return string(buf[:]), nil
}

func NewCLIAuthRequest(
	requestTokenHash, userCode, rawDeviceName, rawCallbackURL, rawState, codeChallenge string,
	now time.Time,
) (*CLIAuthRequest, error) {
	if len(requestTokenHash) != 64 || len(userCode) != 9 || userCode[4] != '-' {
		return nil, ErrCLIAuthRequestInvalid
	}
	deviceName, err := NormalizeDeviceName(rawDeviceName)
	if err != nil {
		return nil, err
	}
	callbackURL, err := ValidateLoopbackCallbackURL(rawCallbackURL)
	if err != nil {
		return nil, err
	}
	state, err := ValidateCLIState(rawState)
	if err != nil {
		return nil, err
	}
	if err := ValidatePKCEChallenge(codeChallenge); err != nil {
		return nil, err
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	utcNow := now.UTC()
	return &CLIAuthRequest{
		id:               newUUIDv7(),
		requestTokenHash: requestTokenHash,
		userCode:         userCode,
		deviceName:       deviceName,
		callbackURL:      callbackURL,
		state:            state,
		codeChallenge:    codeChallenge,
		status:           CLIAuthRequestStatusPending,
		expiresAt:        utcNow.Add(CLIAuthRequestTTL),
		createdAt:        utcNow,
	}, nil
}

func RehydrateCLIAuthRequest(
	id uuid.UUID,
	requestTokenHash, userCode, deviceName, callbackURL, state, codeChallenge string,
	status CLIAuthRequestStatus,
	handledByUserID *uuid.UUID,
	authCodeHash string,
	authCodeExpiresAt *time.Time,
	expiresAt, createdAt time.Time,
) (*CLIAuthRequest, error) {
	if id == uuid.Nil || len(requestTokenHash) != 64 || !isPersistedCLIRequestStatus(status) {
		return nil, ErrCLIAuthRequestInvalid
	}
	return &CLIAuthRequest{
		id:                id,
		requestTokenHash:  requestTokenHash,
		userCode:          userCode,
		deviceName:        deviceName,
		callbackURL:       callbackURL,
		state:             state,
		codeChallenge:     codeChallenge,
		status:            status,
		handledByUserID:   copyUUIDPtr(handledByUserID),
		authCodeHash:      authCodeHash,
		authCodeExpiresAt: copyUTCPtr(authCodeExpiresAt),
		expiresAt:         expiresAt.UTC(),
		createdAt:         createdAt.UTC(),
	}, nil
}

func (r *CLIAuthRequest) ID() uuid.UUID                { return r.id }
func (r *CLIAuthRequest) RequestTokenHash() string     { return r.requestTokenHash }
func (r *CLIAuthRequest) UserCode() string             { return r.userCode }
func (r *CLIAuthRequest) DeviceName() string           { return r.deviceName }
func (r *CLIAuthRequest) CallbackURL() string          { return r.callbackURL }
func (r *CLIAuthRequest) State() string                { return r.state }
func (r *CLIAuthRequest) CodeChallenge() string        { return r.codeChallenge }
func (r *CLIAuthRequest) PersistedStatus() CLIAuthRequestStatus { return r.status }
func (r *CLIAuthRequest) HandledByUserID() *uuid.UUID  { return copyUUIDPtr(r.handledByUserID) }
func (r *CLIAuthRequest) AuthCodeHash() string         { return r.authCodeHash }
func (r *CLIAuthRequest) AuthCodeExpiresAt() *time.Time { return copyUTCPtr(r.authCodeExpiresAt) }
func (r *CLIAuthRequest) ExpiresAt() time.Time         { return r.expiresAt }
func (r *CLIAuthRequest) CreatedAt() time.Time         { return r.createdAt }

func (r *CLIAuthRequest) StatusAt(now time.Time) CLIAuthRequestStatus {
	if r.status != CLIAuthRequestStatusPending {
		return CLIAuthRequestStatusUsed
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if !now.UTC().Before(r.expiresAt) {
		return CLIAuthRequestStatusExpired
	}
	return CLIAuthRequestStatusPending
}

func (r *CLIAuthRequest) CallbackHost() string {
	parsed, err := url.Parse(r.callbackURL)
	if err != nil {
		return ""
	}
	return parsed.Host
}

func NewCLIToken(userID uuid.UUID, tokenHash, rawDeviceName string, now time.Time) (*CLIToken, error) {
	if userID == uuid.Nil || len(tokenHash) != 64 {
		return nil, ErrUnauthorized
	}
	deviceName, err := NormalizeDeviceName(rawDeviceName)
	if err != nil {
		return nil, err
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	utcNow := now.UTC()
	return &CLIToken{
		id:         newUUIDv7(),
		userID:     userID,
		tokenHash:  tokenHash,
		deviceName: deviceName,
		lastUsedAt: utcNow,
		expiresAt:  utcNow.Add(CLITokenTTL),
		createdAt:  utcNow,
	}, nil
}

func RehydrateCLIToken(
	id, userID uuid.UUID,
	tokenHash, deviceName string,
	lastUsedAt, expiresAt time.Time,
	revokedAt *time.Time,
	createdAt time.Time,
) (*CLIToken, error) {
	if id == uuid.Nil || userID == uuid.Nil || len(tokenHash) != 64 {
		return nil, ErrUnauthorized
	}
	return &CLIToken{
		id:         id,
		userID:     userID,
		tokenHash:  tokenHash,
		deviceName: deviceName,
		lastUsedAt: lastUsedAt.UTC(),
		expiresAt:  expiresAt.UTC(),
		revokedAt:  copyUTCPtr(revokedAt),
		createdAt:  createdAt.UTC(),
	}, nil
}

func (t *CLIToken) ID() uuid.UUID         { return t.id }
func (t *CLIToken) UserID() uuid.UUID     { return t.userID }
func (t *CLIToken) TokenHash() string     { return t.tokenHash }
func (t *CLIToken) DeviceName() string    { return t.deviceName }
func (t *CLIToken) LastUsedAt() time.Time { return t.lastUsedAt }
func (t *CLIToken) ExpiresAt() time.Time  { return t.expiresAt }
func (t *CLIToken) RevokedAt() *time.Time { return copyUTCPtr(t.revokedAt) }
func (t *CLIToken) CreatedAt() time.Time  { return t.createdAt }

func (t *CLIToken) ValidateAt(now time.Time) error {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	if t.revokedAt != nil {
		return ErrSessionRevoked
	}
	if !now.UTC().Before(t.expiresAt) {
		return ErrSessionExpired
	}
	return nil
}

func (t *CLIToken) NeedsTouch(now time.Time) bool {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return !now.UTC().Before(t.lastUsedAt.Add(CLITokenTouchInterval))
}

func (t *CLIToken) NeedsExpirySlide(now time.Time) bool {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return t.expiresAt.Sub(now.UTC()) < CLITokenSlideThreshold
}

func isPersistedCLIRequestStatus(st CLIAuthRequestStatus) bool {
	switch st {
	case CLIAuthRequestStatusPending, CLIAuthRequestStatusApproved, CLIAuthRequestStatusDenied, CLIAuthRequestStatusConsumed:
		return true
	default:
		return false
	}
}

func copyUUIDPtr(src *uuid.UUID) *uuid.UUID {
	if src == nil {
		return nil
	}
	v := *src
	return &v
}

func newUUIDv7() uuid.UUID {
	id, err := uuid.NewV7()
	if err != nil {
		return uuid.New()
	}
	return id
}
