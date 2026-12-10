package http

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"strings"

	appauth "github.com/yangsijie666/spotway/backend/internal/application/auth"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

const (
	OAuthStateCookieName = "spotway_oauth_state"
	SessionCookieName    = "spotway_session"
	sessionMaxAgeSec     = 2592000 // 30 days
)

type authContextKey struct{}

type AuthHandler struct {
	svc          *appauth.Service
	cookieSecure bool
}

func NewAuthHandler(svc *appauth.Service, cookieSecure bool) *AuthHandler {
	return &AuthHandler{
		svc:          svc,
		cookieSecure: cookieSecure,
	}
}

func CurrentUserFromContext(ctx context.Context) (*domain.User, bool) {
	u, ok := ctx.Value(authContextKey{}).(*domain.User)
	return u, ok && u != nil
}

func ContextWithUser(ctx context.Context, u *domain.User) context.Context {
	return context.WithValue(ctx, authContextKey{}, u)
}

func (h *AuthHandler) RequireSession(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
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
		next.ServeHTTP(w, r.WithContext(ContextWithUser(r.Context(), user)))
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
			http.Redirect(w, r, h.svc.FrontendErrorRedirectURL("oauth_upstream_failed"), http.StatusFound)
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

	if oauthErr := strings.TrimSpace(r.URL.Query().Get("error")); oauthErr != "" {
		errKey := "oauth_upstream_failed"
		if oauthErr == "access_denied" {
			errKey = "oauth_denied"
		}
		slog.Warn("oauth callback returned provider error", "provider", provider, "oauth_error", oauthErr)
		http.Redirect(w, r, h.svc.FrontendErrorRedirectURL(errKey), http.StatusFound)
		return
	}

	stateCookie, err := r.Cookie(OAuthStateCookieName)
	if err != nil || stateCookie.Value == "" {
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
		http.Redirect(w, r, h.svc.FrontendErrorRedirectURL(errKey), http.StatusFound)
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
