package http

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	"github.com/google/uuid"
	appauth "github.com/yangsijie666/spotway/backend/internal/application/auth"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

const (
	OAuthStateCookieName = "spotway_oauth_state"
	SessionCookieName    = "spotway_session"
	sessionMaxAgeSec     = 2592000 // 30 days
)

type AuthMethod string

const (
	AuthMethodBrowserCookie AuthMethod = "browser_cookie"
	AuthMethodCLIToken      AuthMethod = "cli_token"
)

type AuthPrincipal struct {
	Method     AuthMethod
	CLITokenID *uuid.UUID
}

type authContextKey struct{}
type authPrincipalContextKey struct{}

type AuthHandler struct {
	svc          *appauth.Service
	cliSvc       *appauth.CLIAuthService
	cookieSecure bool
}

func NewAuthHandler(svc *appauth.Service, cookieSecure bool) *AuthHandler {
	return &AuthHandler{
		svc:          svc,
		cookieSecure: cookieSecure,
	}
}

func (h *AuthHandler) WithCLIAuth(cliSvc *appauth.CLIAuthService) *AuthHandler {
	h.cliSvc = cliSvc
	return h
}

func (h *AuthHandler) HasCLIAuth() bool {
	return h != nil && h.cliSvc != nil
}

func CurrentUserFromContext(ctx context.Context) (*domain.User, bool) {
	u, ok := ctx.Value(authContextKey{}).(*domain.User)
	return u, ok && u != nil
}

func ContextWithUser(ctx context.Context, u *domain.User) context.Context {
	return context.WithValue(ctx, authContextKey{}, u)
}

func AuthPrincipalFromContext(ctx context.Context) (AuthPrincipal, bool) {
	p, ok := ctx.Value(authPrincipalContextKey{}).(AuthPrincipal)
	return p, ok
}

func ContextWithPrincipal(ctx context.Context, p AuthPrincipal) context.Context {
	return context.WithValue(ctx, authPrincipalContextKey{}, p)
}

func (h *AuthHandler) RequireSession(next http.Handler) http.Handler {
	return h.authenticateRequest(next, false)
}

func (h *AuthHandler) RequireSessionNoTouch(next http.Handler) http.Handler {
	return h.authenticateRequest(next, true)
}

func (h *AuthHandler) authenticateRequest(next http.Handler, skipTouch bool) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		authHeader := strings.TrimSpace(r.Header.Get("Authorization"))
		if authHeader != "" {
			if h.cliSvc == nil {
				writeBusinessError(w, CodeUnauthorized, "")
				return
			}
			scheme, rawToken, ok := strings.Cut(authHeader, " ")
			if !ok || !strings.EqualFold(scheme, "Bearer") {
				writeBusinessError(w, CodeUnauthorized, "")
				return
			}
			rawToken = strings.TrimSpace(rawToken)
			if !strings.HasPrefix(rawToken, domain.CLITokenPrefix) {
				writeBusinessError(w, CodeUnauthorized, "")
				return
			}
			user, tok, err := h.cliSvc.AuthenticateToken(r.Context(), rawToken, skipTouch)
			if err != nil {
				writeDomainError(w, err)
				return
			}
			tokID := tok.ID()
			ctx := ContextWithUser(r.Context(), user)
			ctx = ContextWithPrincipal(ctx, AuthPrincipal{
				Method:     AuthMethodCLIToken,
				CLITokenID: &tokID,
			})
			next.ServeHTTP(w, r.WithContext(ctx))
			return
		}

		cookie, err := r.Cookie(SessionCookieName)
		if err != nil || cookie.Value == "" {
			writeBusinessError(w, CodeUnauthorized, "")
			return
		}
		user, err := h.svc.AuthenticateSession(r.Context(), cookie.Value)
		if err != nil {
			writeDomainError(w, err)
			return
		}
		ctx := ContextWithUser(r.Context(), user)
		ctx = ContextWithPrincipal(ctx, AuthPrincipal{Method: AuthMethodBrowserCookie})
		next.ServeHTTP(w, r.WithContext(ctx))
	})
}

func (h *AuthHandler) RequireBrowserSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		principal, ok := AuthPrincipalFromContext(r.Context())
		if !ok || principal.Method != AuthMethodBrowserCookie {
			writeDomainError(w, domain.ErrBrowserSessionRequired)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (h *AuthHandler) RequireActiveUser(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, ok := CurrentUserFromContext(r.Context())
		if !ok {
			writeBusinessError(w, CodeUnauthorized, "")
			return
		}
		if !user.IsActive() {
			writeBusinessError(w, CodeInviteRequired, "")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (h *AuthHandler) GitHubLogin(w http.ResponseWriter, r *http.Request) {
	h.oauthLogin(w, r, domain.ProviderGitHub)
}

func (h *AuthHandler) GitHubCallback(w http.ResponseWriter, r *http.Request) {
	h.oauthCallback(w, r, domain.ProviderGitHub)
}

func (h *AuthHandler) GiteeLogin(w http.ResponseWriter, r *http.Request) {
	h.oauthLogin(w, r, domain.ProviderGitee)
}

func (h *AuthHandler) GiteeCallback(w http.ResponseWriter, r *http.Request) {
	h.oauthCallback(w, r, domain.ProviderGitee)
}

func oauthCallbackPath(provider string) string {
	return "/api/v1/auth/" + provider + "/callback"
}

func (h *AuthHandler) oauthLogin(w http.ResponseWriter, r *http.Request, provider string) {
	redirectPath := r.URL.Query().Get("redirect")
	res, err := h.svc.StartOAuthLogin(provider, redirectPath)
	if err != nil {
		if errors.Is(err, domain.ErrOAuthProviderNotConfigured) {
			slog.Warn("oauth provider is not configured", "provider", provider)
			http.Redirect(w, r, h.svc.FrontendErrorRedirectURLForPath(redirectPath, "oauth_upstream_failed"), http.StatusFound)
			return
		}
		writeDomainError(w, err)
		return
	}

	cookiePath := res.CallbackPath
	if cookiePath == "" {
		cookiePath = oauthCallbackPath(provider)
	}
	http.SetCookie(w, &http.Cookie{
		Name:     OAuthStateCookieName,
		Value:    res.StateCookieValue,
		Path:     cookiePath,
		MaxAge:   res.StateCookieMaxAge,
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	http.Redirect(w, r, res.AuthorizeURL, http.StatusFound)
}

func (h *AuthHandler) oauthCallback(w http.ResponseWriter, r *http.Request, provider string) {
	// Always clear the short-lived state cookie immediately upon callback
	http.SetCookie(w, &http.Cookie{
		Name:     OAuthStateCookieName,
		Value:    "",
		Path:     oauthCallbackPath(provider),
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})

	stateCookie, cookieErr := r.Cookie(OAuthStateCookieName)
	errorRedirectPath := "/"
	if cookieErr == nil && stateCookie.Value != "" {
		errorRedirectPath = h.svc.ExtractRedirectPathFromState(provider, stateCookie.Value)
	}

	if oauthErr := strings.TrimSpace(r.URL.Query().Get("error")); oauthErr != "" {
		errKey := "oauth_upstream_failed"
		if oauthErr == "access_denied" {
			errKey = "oauth_denied"
		}
		slog.Warn("oauth callback returned provider error", "provider", provider, "oauth_error", oauthErr)
		http.Redirect(w, r, h.svc.FrontendErrorRedirectURLForPath(errorRedirectPath, errKey), http.StatusFound)
		return
	}

	if cookieErr != nil || stateCookie.Value == "" {
		http.Redirect(w, r, h.svc.FrontendErrorRedirectURL("oauth_state_invalid"), http.StatusFound)
		return
	}

	code := r.URL.Query().Get("code")
	queryState := r.URL.Query().Get("state")

	res, err := h.svc.CompleteOAuthCallback(r.Context(), provider, code, queryState, stateCookie.Value)
	if err != nil {
		errKey := "oauth_upstream_failed"
		switch {
		case errors.Is(err, domain.ErrInvalidOAuthState):
			errKey = "oauth_state_invalid"
		case errors.Is(err, domain.ErrVerifiedEmailRequired):
			errKey = "oauth_verified_email_required"
		case errors.Is(err, domain.ErrOAuthProviderNotConfigured):
			slog.Warn("oauth callback received for unconfigured provider", "provider", provider)
		default:
			slog.Error("oauth callback failed", "provider", provider, "error", err)
		}
		http.Redirect(w, r, h.svc.FrontendErrorRedirectURLForPath(errorRedirectPath, errKey), http.StatusFound)
		return
	}

	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    res.SessionToken,
		Path:     "/",
		MaxAge:   sessionMaxAgeSec,
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	http.Redirect(w, r, res.RedirectURL, http.StatusFound)
}

func (h *AuthHandler) Me(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	writeJSON(w, http.StatusOK, appauth.UserDTO{
		ID:           user.ID().String(),
		DisplayName:  user.DisplayName(),
		Email:        user.Email().String(),
		AvatarURL:    user.AvatarURL(),
		AccessStatus: user.AccessStatus(),
	})
}

func (h *AuthHandler) Logout(w http.ResponseWriter, r *http.Request) {
	if principal, ok := AuthPrincipalFromContext(r.Context()); ok && principal.Method == AuthMethodCLIToken {
		user, userOK := CurrentUserFromContext(r.Context())
		if !userOK || h.cliSvc == nil || principal.CLITokenID == nil {
			writeBusinessError(w, CodeUnauthorized, "")
			return
		}
		if err := h.cliSvc.RevokeSession(r.Context(), user.ID(), *principal.CLITokenID); err != nil {
			writeDomainError(w, err)
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{
			"logged_out": true,
		})
		return
	}
	if cookie, err := r.Cookie(SessionCookieName); err == nil && cookie.Value != "" {
		if err := h.svc.Logout(r.Context(), cookie.Value); err != nil {
			writeDomainError(w, err)
			return
		}
	}
	http.SetCookie(w, &http.Cookie{
		Name:     SessionCookieName,
		Value:    "",
		Path:     "/",
		MaxAge:   -1,
		HttpOnly: true,
		Secure:   h.cookieSecure,
		SameSite: http.SameSiteLaxMode,
	})
	writeJSON(w, http.StatusOK, map[string]bool{
		"logged_out": true,
	})
}

type redeemInviteRequest struct {
	Code string `json:"code"`
}

func (h *AuthHandler) RedeemInvite(w http.ResponseWriter, r *http.Request) {
	user, ok := CurrentUserFromContext(r.Context())
	if !ok {
		writeBusinessError(w, CodeUnauthorized, "")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, 4096)
	var req redeemInviteRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeBusinessError(w, CodeInvalidArgument, "invalid json payload")
		return
	}
	res, err := h.svc.RedeemInviteCode(r.Context(), user, req.Code)
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, res)
}
