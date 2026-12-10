package http

import (
	"crypto/subtle"
	"log/slog"
	"net/http"
	"strings"
	"time"
)

const EdgeSecretHeaderName = "X-Edge-Secret"

type RouterDeps struct {
	Health           *HealthHandler
	Auth             *AuthHandler
	Trip             *TripHandler
	Media            *MediaHandler
	Place            *PlaceHandler
	Fx               *FxHandler
	AllowedOrigin    string
	EdgeSharedSecret string
}

func NewRouter(deps RouterDeps) http.Handler {
	mux := http.NewServeMux()
	placeLimiter := WithUserRateLimit(30)
	inviteLimiter := WithUserRateLimit(10)

	// Health probe (public)
	if deps.Health != nil {
		mux.HandleFunc("GET /api/v1/health", deps.Health.Check)
	}

	// Auth (4 public OAuth endpoints + 3 session endpoints allowing waitlisted users)
	if deps.Auth != nil {
		mux.HandleFunc("GET /api/v1/auth/github/login", deps.Auth.GitHubLogin)
		mux.HandleFunc("GET /api/v1/auth/github/callback", deps.Auth.GitHubCallback)
		mux.HandleFunc("GET /api/v1/auth/gitee/login", deps.Auth.GiteeLogin)
		mux.HandleFunc("GET /api/v1/auth/gitee/callback", deps.Auth.GiteeCallback)
		mux.Handle("GET /api/v1/auth/me", deps.Auth.RequireSession(http.HandlerFunc(deps.Auth.Me)))
		mux.Handle("POST /api/v1/auth/logout", deps.Auth.RequireSessionNoTouch(http.HandlerFunc(deps.Auth.Logout)))
		mux.Handle("POST /api/v1/auth/invite/redeem", deps.Auth.RequireSession(inviteLimiter(http.HandlerFunc(deps.Auth.RedeemInvite))))

		if deps.Auth.HasCLIAuth() {
			trustEdge := strings.TrimSpace(deps.EdgeSharedSecret) != ""
			cliStartIPLimiter := WithIPRateLimit(10, trustEdge)
			cliStartGlobalLimiter := WithGlobalRateLimit(120)
			cliTokenIPLimiter := WithIPRateLimit(10, trustEdge)
			cliReadLimiter := WithUserRateLimit(30)
			cliActionLimiter := WithUserRateLimit(10)
			cliSessionsLimiter := WithUserRateLimit(30)
			sameOrigin := RequireSameOrigin(deps.AllowedOrigin)

			mux.Handle("POST /api/v1/auth/cli/start",
				cliStartIPLimiter(cliStartGlobalLimiter(http.HandlerFunc(deps.Auth.CLIStart))))
			mux.Handle("POST /api/v1/auth/cli/token",
				cliTokenIPLimiter(http.HandlerFunc(deps.Auth.CLIExchangeToken)))
			mux.Handle("GET /api/v1/auth/cli/requests/{requestId}",
				deps.Auth.RequireSession(deps.Auth.RequireBrowserSession(deps.Auth.RequireActiveUser(cliReadLimiter(http.HandlerFunc(deps.Auth.CLIGetRequest))))))
			mux.Handle("POST /api/v1/auth/cli/requests/{requestId}/approve",
				deps.Auth.RequireSession(deps.Auth.RequireBrowserSession(deps.Auth.RequireActiveUser(sameOrigin(cliActionLimiter(http.HandlerFunc(deps.Auth.CLIApprove)))))))
			mux.Handle("POST /api/v1/auth/cli/requests/{requestId}/deny",
				deps.Auth.RequireSession(deps.Auth.RequireBrowserSession(deps.Auth.RequireActiveUser(sameOrigin(cliActionLimiter(http.HandlerFunc(deps.Auth.CLIDeny)))))))
			mux.Handle("GET /api/v1/auth/cli/sessions",
				deps.Auth.RequireSession(deps.Auth.RequireActiveUser(cliSessionsLimiter(http.HandlerFunc(deps.Auth.CLIListSessions)))))
			mux.Handle("DELETE /api/v1/auth/cli/sessions/{sessionId}",
				deps.Auth.RequireSessionNoTouch(deps.Auth.RequireActiveUser(cliSessionsLimiter(http.HandlerFunc(deps.Auth.CLIRevokeSession)))))
		}
	}

	requireAuth := func(h http.HandlerFunc) http.Handler {
		if deps.Auth != nil {
			return deps.Auth.RequireSession(deps.Auth.RequireActiveUser(h))
		}
		return h
	}

	// Trip & items (8 authenticated endpoints)
	if deps.Trip != nil {
		mux.Handle("GET /api/v1/trip", requireAuth(deps.Trip.GetTrip))
		mux.Handle("PATCH /api/v1/trip", requireAuth(deps.Trip.UpdateTrip))
		mux.Handle("PATCH /api/v1/trip/days/{dayId}", requireAuth(deps.Trip.UpdateDayTheme))
		mux.Handle("DELETE /api/v1/trip/days/{dayId}", requireAuth(deps.Trip.DeleteDay))
		mux.Handle("POST /api/v1/trip/items", requireAuth(deps.Trip.CreateItem))
		mux.Handle("PATCH /api/v1/trip/items/{itemId}", requireAuth(deps.Trip.PatchItem))
		mux.Handle("DELETE /api/v1/trip/items/{itemId}", requireAuth(deps.Trip.DeleteItem))
		mux.Handle("POST /api/v1/trip/items/batch-schedule", requireAuth(deps.Trip.BatchSchedule))
	}

	// Media (2 authenticated endpoints)
	if deps.Media != nil {
		mux.Handle("POST /api/v1/media", requireAuth(deps.Media.Upload))
		mux.Handle("GET /api/v1/media/{mediaId}", requireAuth(deps.Media.Redirect))
	}

	// Place proxy (2 authenticated endpoints with 30 req/min per-user rate limit)
	if deps.Place != nil {
		mux.Handle("GET /api/v1/places/search", requireAuth(func(w http.ResponseWriter, r *http.Request) {
			placeLimiter(http.HandlerFunc(deps.Place.Search)).ServeHTTP(w, r)
		}))
		mux.Handle("GET /api/v1/places/reverse", requireAuth(func(w http.ResponseWriter, r *http.Request) {
			placeLimiter(http.HandlerFunc(deps.Place.Reverse)).ServeHTTP(w, r)
		}))
	}

	// FX rates (1 authenticated endpoint)
	if deps.Fx != nil {
		mux.Handle("GET /api/v1/fx-rates", requireAuth(deps.Fx.GetRates))
	}

	return withLogging(withEdgeSecret(withCORS(mux, deps.AllowedOrigin), deps.EdgeSharedSecret))
}

func RequireSameOrigin(allowedOrigin string) func(http.Handler) http.Handler {
	expected := strings.TrimRight(strings.TrimSpace(allowedOrigin), "/")
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if strings.EqualFold(strings.TrimSpace(r.Header.Get("Sec-Fetch-Site")), "cross-site") {
				writeBusinessError(w, CodeForbidden, "")
				return
			}
			origin := strings.TrimRight(strings.TrimSpace(r.Header.Get("Origin")), "/")
			if origin == "" || expected == "" || origin != expected {
				writeBusinessError(w, CodeForbidden, "")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

func withEdgeSecret(next http.Handler, expectedSecret string) http.Handler {
	secret := strings.TrimSpace(expectedSecret)
	if secret == "" {
		return next
	}
	expectedBytes := []byte(secret)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		provided := r.Header.Get(EdgeSecretHeaderName)
		if subtle.ConstantTimeCompare([]byte(provided), expectedBytes) != 1 {
			writeBusinessError(w, CodeForbidden, "")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func withCORS(next http.Handler, allowedOrigin string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if allowedOrigin != "" {
			w.Header().Set("Access-Control-Allow-Origin", allowedOrigin)
			w.Header().Set("Access-Control-Allow-Credentials", "true")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
			w.Header().Set("Vary", "Origin")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func withLogging(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		next.ServeHTTP(w, r)
		slog.Info("http request",
			"method", r.Method,
			"path", r.URL.Path,
			"duration_ms", time.Since(start).Milliseconds(),
		)
	})
}
