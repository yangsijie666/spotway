package auth

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

const (
	OAuthStateTTL = 10 * time.Minute
)

type Config struct {
	AppBaseURL       string
	FrontendBaseURL  string
	OAuthStateSecret string
}

type UserDTO struct {
	ID           string `json:"id"`
	DisplayName  string `json:"display_name"`
	Email        string `json:"email"`
	AvatarURL    string `json:"avatar_url"`
	AccessStatus string `json:"access_status"`
}

type LoginStartResult struct {
	AuthorizeURL      string
	CallbackPath      string
	Nonce             string
	StateCookieValue  string
	StateCookieMaxAge int
}

type CallbackResult struct {
	SessionToken string
	RedirectURL  string
	User         UserDTO
}

type RedeemInviteResult struct {
	AccessStatus string `json:"access_status"`
}

type oauthStatePayload struct {
	Provider     string `json:"provider"`
	Nonce        string `json:"nonce"`
	RedirectPath string `json:"redirect_path"`
	Exp          int64  `json:"exp"`
}

type Service struct {
	repo      domain.AuthRepository
	providers map[string]domain.OAuthProviderClient
	cfg       Config
	now       func() time.Time
}

func NewService(repo domain.AuthRepository, provider domain.OAuthProviderClient, cfg Config) *Service {
	providers := map[string]domain.OAuthProviderClient{}
	if provider != nil {
		providers[domain.ProviderGitHub] = provider
	}
	return NewServiceWithProviders(repo, providers, cfg)
}

func NewServiceWithProviders(repo domain.AuthRepository, providers map[string]domain.OAuthProviderClient, cfg Config) *Service {
	registered := make(map[string]domain.OAuthProviderClient, len(providers))
	for name, client := range providers {
		if domain.IsSupportedOAuthProvider(name) && client != nil {
			registered[name] = client
		}
	}
	return &Service{
		repo:      repo,
		providers: registered,
		cfg: Config{
			AppBaseURL:       strings.TrimRight(cfg.AppBaseURL, "/"),
			FrontendBaseURL:  strings.TrimRight(cfg.FrontendBaseURL, "/"),
			OAuthStateSecret: cfg.OAuthStateSecret,
		},
		now: func() time.Time { return time.Now().UTC() },
	}
}

func (s *Service) StartGitHubLogin(redirectPath string) (LoginStartResult, error) {
	return s.StartOAuthLogin(domain.ProviderGitHub, redirectPath)
}

func (s *Service) StartGiteeLogin(redirectPath string) (LoginStartResult, error) {
	return s.StartOAuthLogin(domain.ProviderGitee, redirectPath)
}

func (s *Service) StartOAuthLogin(provider, redirectPath string) (LoginStartResult, error) {
	client, err := s.providerClient(provider)
	if err != nil {
		return LoginStartResult{}, err
	}
	nonce, err := randomURLToken(24)
	if err != nil {
		return LoginStartResult{}, fmt.Errorf("generate oauth nonce: %w", err)
	}
	safePath := sanitizeRedirectPath(redirectPath)
	payload := oauthStatePayload{
		Provider:     provider,
		Nonce:        nonce,
		RedirectPath: safePath,
		Exp:          s.now().Add(OAuthStateTTL).Unix(),
	}
	cookieVal, err := s.signState(payload)
	if err != nil {
		return LoginStartResult{}, err
	}

	callbackPath := oauthCallbackPath(provider)
	callbackURI := s.cfg.AppBaseURL + callbackPath
	return LoginStartResult{
		AuthorizeURL:      client.AuthorizeURL(nonce, callbackURI),
		CallbackPath:      callbackPath,
		Nonce:             nonce,
		StateCookieValue:  cookieVal,
		StateCookieMaxAge: int(OAuthStateTTL.Seconds()),
	}, nil
}

func (s *Service) providerClient(provider string) (domain.OAuthProviderClient, error) {
	if !domain.IsSupportedOAuthProvider(provider) {
		return nil, domain.ErrOAuthProviderNotConfigured
	}
	client := s.providers[provider]
	if client == nil {
		return nil, domain.ErrOAuthProviderNotConfigured
	}
	return client, nil
}

func oauthCallbackPath(provider string) string {
	return "/api/v1/auth/" + provider + "/callback"
}

func (s *Service) CompleteGitHubCallback(ctx context.Context, code, queryState, stateCookieValue string) (CallbackResult, error) {
	return s.CompleteOAuthCallback(ctx, domain.ProviderGitHub, code, queryState, stateCookieValue)
}

func (s *Service) CompleteGiteeCallback(ctx context.Context, code, queryState, stateCookieValue string) (CallbackResult, error) {
	return s.CompleteOAuthCallback(ctx, domain.ProviderGitee, code, queryState, stateCookieValue)
}

func (s *Service) CompleteOAuthCallback(ctx context.Context, provider, code, queryState, stateCookieValue string) (CallbackResult, error) {
	client, err := s.providerClient(provider)
	if err != nil {
		return CallbackResult{}, err
	}
	if strings.TrimSpace(code) == "" || strings.TrimSpace(queryState) == "" || strings.TrimSpace(stateCookieValue) == "" {
		return CallbackResult{}, domain.ErrInvalidOAuthState
	}

	payload, err := s.verifyState(stateCookieValue)
	if err != nil {
		return CallbackResult{}, err
	}
	if payload.Provider != provider {
		return CallbackResult{}, domain.ErrInvalidOAuthState
	}
	if s.now().Unix() > payload.Exp {
		return CallbackResult{}, domain.ErrInvalidOAuthState
	}
	if subtle.ConstantTimeCompare([]byte(queryState), []byte(payload.Nonce)) != 1 {
		return CallbackResult{}, domain.ErrInvalidOAuthState
	}

	callbackURI := s.cfg.AppBaseURL + oauthCallbackPath(provider)
	accessToken, err := client.ExchangeCode(ctx, code, callbackURI)
	if err != nil {
		return CallbackResult{}, err
	}
	profile, err := client.FetchUserProfile(ctx, accessToken)
	if err != nil {
		return CallbackResult{}, err
	}
	if profile.Provider != provider {
		return CallbackResult{}, domain.ErrInvalidOAuthState
	}
	if profile.VerifiedEmail.String() == "" {
		return CallbackResult{}, domain.ErrVerifiedEmailRequired
	}

	now := s.now()
	user, err := s.repo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, profile, now)
	if err != nil {
		return CallbackResult{}, err
	}

	rawToken, err := randomURLToken(32)
	if err != nil {
		return CallbackResult{}, fmt.Errorf("generate session token: %w", err)
	}
	session, err := domain.NewSession(user.ID(), hashToken(rawToken), now)
	if err != nil {
		return CallbackResult{}, err
	}
	if err := s.repo.CreateSession(ctx, session); err != nil {
		return CallbackResult{}, err
	}

	return CallbackResult{
		SessionToken: rawToken,
		RedirectURL:  s.cfg.FrontendBaseURL + sanitizeRedirectPath(payload.RedirectPath),
		User:         toUserDTO(user),
	}, nil
}

func (s *Service) AuthenticateSession(ctx context.Context, rawToken string) (*domain.User, error) {
	if strings.TrimSpace(rawToken) == "" {
		return nil, domain.ErrUnauthorized
	}
	_, user, err := s.repo.FindActiveSessionByTokenHash(ctx, hashToken(rawToken), s.now())
	if err != nil {
		if errors.Is(err, domain.ErrUnauthorized) ||
			errors.Is(err, domain.ErrSessionExpired) ||
			errors.Is(err, domain.ErrSessionRevoked) {
			return nil, domain.ErrUnauthorized
		}
		return nil, err
	}
	return user, nil
}

func (s *Service) GetCurrentUser(ctx context.Context, userID uuid.UUID) (UserDTO, error) {
	user, err := s.repo.FindUserByID(ctx, userID)
	if err != nil {
		return UserDTO{}, err
	}
	return toUserDTO(user), nil
}

func (s *Service) RedeemInviteCode(ctx context.Context, user *domain.User, rawCode string) (RedeemInviteResult, error) {
	if user == nil {
		return RedeemInviteResult{}, domain.ErrUnauthorized
	}
	if user.IsActive() {
		return RedeemInviteResult{AccessStatus: domain.AccessStatusActive}, nil
	}
	normalized, err := domain.NormalizeInviteCode(rawCode)
	if err != nil {
		return RedeemInviteResult{}, err
	}
	if err := s.repo.RedeemInviteCode(ctx, user.ID(), normalized); err != nil {
		if errors.Is(err, domain.ErrInviteCodeNotFound) {
			return RedeemInviteResult{}, domain.ErrInviteCodeInvalid
		}
		return RedeemInviteResult{}, err
	}
	return RedeemInviteResult{AccessStatus: domain.AccessStatusActive}, nil
}

func (s *Service) Logout(ctx context.Context, rawToken string) error {
	if strings.TrimSpace(rawToken) == "" {
		return nil
	}
	return s.repo.RevokeSessionByTokenHash(ctx, hashToken(rawToken), s.now())
}

func (s *Service) PurgeExpiredSessionsBatch(ctx context.Context, limit int) (int64, error) {
	return s.repo.PurgeExpiredSessionsBatch(ctx, s.now(), limit)
}

func (s *Service) FrontendErrorRedirectURL(errorCode string) string {
	return s.FrontendErrorRedirectURLForPath("/", errorCode)
}

// FrontendErrorRedirectURLForPath constructs the frontend OAuth error redirect URL.
// Only known OAuth login surfaces ("/" and "/cli-auth") retain their path and query
// parameters (e.g. ?req=...) so failed/cancelled CLI login returns to /cli-auth cleanly
// without ever redirecting errors onto non-login routes.
func (s *Service) FrontendErrorRedirectURLForPath(redirectPath, errorCode string) string {
	safePath := sanitizeRedirectPath(redirectPath)
	parsed, err := url.Parse(safePath)
	if err != nil || parsed.Scheme != "" || parsed.Host != "" || !strings.HasPrefix(parsed.Path, "/") {
		parsed = &url.URL{Path: "/"}
	}
	cleanPath := strings.TrimRight(parsed.Path, "/")
	if cleanPath != "/cli-auth" {
		parsed = &url.URL{Path: "/"}
	} else {
		parsed.Path = "/cli-auth"
		parsed.Fragment = ""
	}
	q := parsed.Query()
	q.Set("error", errorCode)
	parsed.RawQuery = q.Encode()
	return s.cfg.FrontendBaseURL + parsed.String()
}

// ExtractRedirectPathFromState verifies the signed OAuth state cookie for the given provider
// and returns its sanitized redirect path, falling back to "/" on any verification failure.
func (s *Service) ExtractRedirectPathFromState(provider, stateCookieValue string) string {
	if strings.TrimSpace(stateCookieValue) == "" {
		return "/"
	}
	payload, err := s.verifyState(stateCookieValue)
	if err != nil || payload.Provider != provider {
		return "/"
	}
	return sanitizeRedirectPath(payload.RedirectPath)
}

func (s *Service) signState(payload oauthStatePayload) (string, error) {
	if len(strings.TrimSpace(s.cfg.OAuthStateSecret)) == 0 {
		return "", errors.New("oauth state secret is not configured")
	}
	raw, err := json.Marshal(payload)
	if err != nil {
		return "", err
	}
	encoded := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, []byte(s.cfg.OAuthStateSecret))
	mac.Write([]byte(encoded))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return encoded + "." + sig, nil
}

func (s *Service) verifyState(cookieVal string) (oauthStatePayload, error) {
	if len(strings.TrimSpace(s.cfg.OAuthStateSecret)) == 0 {
		return oauthStatePayload{}, domain.ErrInvalidOAuthState
	}
	encoded, sigB64, ok := strings.Cut(cookieVal, ".")
	if !ok || encoded == "" || sigB64 == "" {
		return oauthStatePayload{}, domain.ErrInvalidOAuthState
	}
	gotSig, err := base64.RawURLEncoding.DecodeString(sigB64)
	if err != nil {
		return oauthStatePayload{}, domain.ErrInvalidOAuthState
	}
	mac := hmac.New(sha256.New, []byte(s.cfg.OAuthStateSecret))
	mac.Write([]byte(encoded))
	expectedSig := mac.Sum(nil)
	if !hmac.Equal(gotSig, expectedSig) {
		return oauthStatePayload{}, domain.ErrInvalidOAuthState
	}
	raw, err := base64.RawURLEncoding.DecodeString(encoded)
	if err != nil {
		return oauthStatePayload{}, domain.ErrInvalidOAuthState
	}
	var payload oauthStatePayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return oauthStatePayload{}, domain.ErrInvalidOAuthState
	}
	if payload.Nonce == "" {
		return oauthStatePayload{}, domain.ErrInvalidOAuthState
	}
	return payload, nil
}

func sanitizeRedirectPath(raw string) string {
	p := strings.TrimSpace(raw)
	if p == "" || !strings.HasPrefix(p, "/") {
		return "/"
	}
	if strings.HasPrefix(p, "//") || strings.HasPrefix(p, `/\`) || strings.ContainsAny(p, "\r\n") {
		return "/"
	}
	return p
}

func randomURLToken(numBytes int) (string, error) {
	buf := make([]byte, numBytes)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(buf), nil
}

func hashToken(raw string) string {
	sum := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(sum[:])
}

func toUserDTO(u *domain.User) UserDTO {
	return UserDTO{
		ID:           u.ID().String(),
		DisplayName:  u.DisplayName(),
		Email:        u.Email().String(),
		AvatarURL:    u.AvatarURL(),
		AccessStatus: u.AccessStatus(),
	}
}
