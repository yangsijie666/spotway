package auth

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

const cliTouchTimeout = 200 * time.Millisecond

type CLIConfig struct {
	FrontendBaseURL string
}

type StartCLIAuthInput struct {
	DeviceName          string
	CallbackURL         string
	State               string
	CodeChallenge       string
	CodeChallengeMethod string
}

type StartCLIAuthResult struct {
	RequestID    string    `json:"request_id"`
	UserCode     string    `json:"user_code"`
	AuthorizeURL string    `json:"authorize_url"`
	ExpiresAt    time.Time `json:"expires_at"`
}

type CLIAuthRequestView struct {
	Status           string `json:"status"`
	UserCode         string `json:"user_code,omitempty"`
	DeviceName       string `json:"device_name,omitempty"`
	CallbackHost     string `json:"callback_host,omitempty"`
	ExpiresInSeconds *int   `json:"expires_in_seconds,omitempty"`
}

type ApproveCLIAuthResult struct {
	RedirectURL string `json:"redirect_url"`
}

type ExchangeCLITokenInput struct {
	RequestID    string
	Code         string
	CodeVerifier string
}

type CLISessionDTO struct {
	ID         string    `json:"id"`
	DeviceName string    `json:"device_name"`
	CreatedAt  time.Time `json:"created_at"`
	LastUsedAt time.Time `json:"last_used_at"`
	ExpiresAt  time.Time `json:"expires_at"`
	IsCurrent  bool      `json:"is_current"`
}

type ExchangeCLITokenResult struct {
	AccessToken string        `json:"access_token"`
	Session     CLISessionDTO `json:"session"`
	User        UserDTO       `json:"user"`
}

type CLIAuthService struct {
	repo domain.CLIAuthRepository
	cfg  CLIConfig
	now  func() time.Time
}

func NewCLIAuthService(repo domain.CLIAuthRepository, cfg CLIConfig) *CLIAuthService {
	return &CLIAuthService{
		repo: repo,
		cfg: CLIConfig{
			FrontendBaseURL: strings.TrimRight(strings.TrimSpace(cfg.FrontendBaseURL), "/"),
		},
		now: func() time.Time { return time.Now().UTC() },
	}
}

func (s *CLIAuthService) Start(ctx context.Context, input StartCLIAuthInput) (StartCLIAuthResult, error) {
	method := strings.TrimSpace(input.CodeChallengeMethod)
	if method != "" && method != "S256" {
		return StartCLIAuthResult{}, domain.ErrCLIAuthRequestInvalid
	}
	rawRequestID, err := randomURLToken(24)
	if err != nil {
		return StartCLIAuthResult{}, fmt.Errorf("generate cli request id: %w", err)
	}
	userCode, err := domain.GenerateCLIUserCode()
	if err != nil {
		return StartCLIAuthResult{}, fmt.Errorf("generate cli user code: %w", err)
	}
	req, err := domain.NewCLIAuthRequest(
		hashToken(rawRequestID),
		userCode,
		input.DeviceName,
		input.CallbackURL,
		input.State,
		input.CodeChallenge,
		s.now(),
	)
	if err != nil {
		return StartCLIAuthResult{}, err
	}
	if err := s.repo.CreateCLIAuthRequest(ctx, req); err != nil {
		return StartCLIAuthResult{}, err
	}
	return StartCLIAuthResult{
		RequestID:    rawRequestID,
		UserCode:     req.UserCode(),
		AuthorizeURL: s.cfg.FrontendBaseURL + "/cli-auth?req=" + url.QueryEscape(rawRequestID),
		ExpiresAt:    req.ExpiresAt(),
	}, nil
}

func (s *CLIAuthService) GetRequestStatus(ctx context.Context, rawRequestID string) (CLIAuthRequestView, error) {
	rawRequestID = strings.TrimSpace(rawRequestID)
	if rawRequestID == "" {
		return CLIAuthRequestView{}, domain.ErrCLIAuthRequestNotFound
	}
	req, err := s.repo.FindCLIAuthRequestByTokenHash(ctx, hashToken(rawRequestID))
	if err != nil {
		return CLIAuthRequestView{}, err
	}
	now := s.now()
	status := req.StatusAt(now)
	if status != domain.CLIAuthRequestStatusPending {
		return CLIAuthRequestView{Status: string(status)}, nil
	}
	remaining := int(req.ExpiresAt().Sub(now).Seconds())
	if remaining < 1 {
		remaining = 1
	}
	return CLIAuthRequestView{
		Status:           string(status),
		UserCode:         req.UserCode(),
		DeviceName:       req.DeviceName(),
		CallbackHost:     req.CallbackHost(),
		ExpiresInSeconds: &remaining,
	}, nil
}

func (s *CLIAuthService) Approve(ctx context.Context, user *domain.User, rawRequestID string) (ApproveCLIAuthResult, error) {
	if user == nil {
		return ApproveCLIAuthResult{}, domain.ErrUnauthorized
	}
	if !user.IsActive() {
		return ApproveCLIAuthResult{}, domain.ErrForbidden
	}
	rawRequestID = strings.TrimSpace(rawRequestID)
	if rawRequestID == "" {
		return ApproveCLIAuthResult{}, domain.ErrCLIAuthRequestNotFound
	}
	rawCode, err := randomURLToken(32)
	if err != nil {
		return ApproveCLIAuthResult{}, fmt.Errorf("generate cli auth code: %w", err)
	}
	now := s.now()
	target, err := s.repo.ApproveCLIAuthRequest(
		ctx,
		hashToken(rawRequestID),
		user.ID(),
		hashToken(rawCode),
		now.Add(domain.CLIAuthCodeTTL),
		now,
	)
	if err != nil {
		return ApproveCLIAuthResult{}, err
	}
	redirectURL := target.CallbackURL + "?code=" + url.QueryEscape(rawCode) + "&state=" + url.QueryEscape(target.State)
	return ApproveCLIAuthResult{RedirectURL: redirectURL}, nil
}

func (s *CLIAuthService) Deny(ctx context.Context, user *domain.User, rawRequestID string) error {
	if user == nil {
		return domain.ErrUnauthorized
	}
	if !user.IsActive() {
		return domain.ErrForbidden
	}
	rawRequestID = strings.TrimSpace(rawRequestID)
	if rawRequestID == "" {
		return domain.ErrCLIAuthRequestNotFound
	}
	return s.repo.DenyCLIAuthRequest(ctx, hashToken(rawRequestID), user.ID(), s.now())
}

func (s *CLIAuthService) ExchangeToken(ctx context.Context, input ExchangeCLITokenInput) (ExchangeCLITokenResult, error) {
	reqID := strings.TrimSpace(input.RequestID)
	code := strings.TrimSpace(input.Code)
	if reqID == "" || code == "" {
		return ExchangeCLITokenResult{}, domain.ErrCLIAuthGrantInvalid
	}
	expectedChallenge, err := domain.ComputePKCEChallenge(input.CodeVerifier)
	if err != nil {
		return ExchangeCLITokenResult{}, domain.ErrCLIAuthGrantInvalid
	}
	rawSecret, err := randomURLToken(32)
	if err != nil {
		return ExchangeCLITokenResult{}, fmt.Errorf("generate cli access token: %w", err)
	}
	rawToken := domain.CLITokenPrefix + rawSecret
	tokenID, err := uuid.NewV7()
	if err != nil {
		tokenID = uuid.New()
	}
	now := s.now()
	tok, user, err := s.repo.ConsumeAuthCodeAndCreateToken(ctx, domain.ConsumeCLIAuthCodeParams{
		RequestTokenHash:      hashToken(reqID),
		AuthCodeHash:          hashToken(code),
		ExpectedCodeChallenge: expectedChallenge,
		NewTokenID:            tokenID,
		NewTokenHash:          hashToken(rawToken),
		ExpiresAt:             now.Add(domain.CLITokenTTL),
		Now:                   now,
	})
	if err != nil {
		return ExchangeCLITokenResult{}, err
	}
	if _, evErr := s.repo.EvictExcessCLITokens(ctx, user.ID(), domain.MaxActiveCLITokensPerUser, now); evErr != nil {
		slog.Warn("best-effort cli token LRU eviction failed", "user_id", user.ID().String(), "err", evErr)
	}
	return ExchangeCLITokenResult{
		AccessToken: rawToken,
		Session:     toCLISessionDTO(tok, true),
		User:        toUserDTO(user),
	}, nil
}

func toCLISessionDTO(tok *domain.CLIToken, isCurrent bool) CLISessionDTO {
	return CLISessionDTO{
		ID:         tok.ID().String(),
		DeviceName: tok.DeviceName(),
		CreatedAt:  tok.CreatedAt(),
		LastUsedAt: tok.LastUsedAt(),
		ExpiresAt:  tok.ExpiresAt(),
		IsCurrent:  isCurrent,
	}
}

func (s *CLIAuthService) AuthenticateToken(ctx context.Context, rawToken string, skipTouch bool) (*domain.User, *domain.CLIToken, error) {
	if !strings.HasPrefix(rawToken, domain.CLITokenPrefix) ||
		len(rawToken) <= len(domain.CLITokenPrefix) ||
		strings.ContainsAny(rawToken, " \t\r\n") {
		return nil, nil, domain.ErrUnauthorized
	}
	now := s.now()
	tok, user, err := s.repo.FindActiveCLITokenByHash(ctx, hashToken(rawToken), now)
	if err != nil {
		if errors.Is(err, domain.ErrUnauthorized) ||
			errors.Is(err, domain.ErrSessionExpired) ||
			errors.Is(err, domain.ErrSessionRevoked) {
			return nil, nil, domain.ErrUnauthorized
		}
		return nil, nil, err
	}
	if err := tok.ValidateAt(now); err != nil {
		return nil, nil, domain.ErrUnauthorized
	}
	if !skipTouch && tok.NeedsTouch(now) {
		var newExpiresAt *time.Time
		if tok.NeedsExpirySlide(now) {
			exp := now.Add(domain.CLITokenTTL)
			newExpiresAt = &exp
		}
		touchCtx, cancel := context.WithTimeout(ctx, cliTouchTimeout)
		touchErr := s.repo.TouchCLIToken(touchCtx, tok.ID(), now, newExpiresAt)
		cancel()
		if touchErr != nil {
			slog.Warn("cli token touch failed or timed out; continuing request", "token_id", tok.ID().String(), "err", touchErr)
		}
	}
	return user, tok, nil
}

func (s *CLIAuthService) ListSessions(ctx context.Context, userID uuid.UUID, currentTokenID *uuid.UUID) ([]CLISessionDTO, error) {
	tokens, err := s.repo.ListActiveCLITokensByUser(ctx, userID, s.now(), domain.MaxActiveCLITokensPerUser)
	if err != nil {
		return nil, err
	}
	out := make([]CLISessionDTO, 0, len(tokens))
	for _, tok := range tokens {
		isCurrent := currentTokenID != nil && tok.ID() == *currentTokenID
		out = append(out, toCLISessionDTO(tok, isCurrent))
	}
	return out, nil
}

func (s *CLIAuthService) RevokeSession(ctx context.Context, userID, sessionID uuid.UUID) error {
	if userID == uuid.Nil || sessionID == uuid.Nil {
		return domain.ErrCLISessionNotFound
	}
	return s.repo.RevokeCLIToken(ctx, userID, sessionID, s.now())
}

func (s *CLIAuthService) PurgeCLIAuthRequestsBatch(ctx context.Context, limit int) (int64, error) {
	cutoff := s.now().Add(-domain.CLIAuthRequestRetention)
	return s.repo.PurgeCLIAuthRequestsBatch(ctx, cutoff, limit)
}

func (s *CLIAuthService) PurgeExpiredCLITokensBatch(ctx context.Context, limit int) (int64, error) {
	now := s.now()
	revokedCutoff := now.Add(-domain.CLITokenRevokeGrace)
	return s.repo.PurgeExpiredCLITokensBatch(ctx, now, revokedCutoff, limit)
}
