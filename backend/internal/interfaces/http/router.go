package http

import (
	"log/slog"
	"net/http"
	"time"
)

func NewRouter(health *HealthHandler, guides *GuideHandler, allowedOrigin string) http.Handler {
	mux := http.NewServeMux()

	mux.HandleFunc("GET /api/v1/health", health.Check)
	mux.HandleFunc("GET /api/v1/guides", guides.List)
	mux.HandleFunc("POST /api/v1/guides", guides.Create)
	mux.HandleFunc("GET /api/v1/guides/{id}", guides.GetByID)
	mux.HandleFunc("POST /api/v1/guides/{id}/spots", guides.AddSpot)

	return withLogging(withCORS(mux, allowedOrigin))
}

func withCORS(next http.Handler, allowedOrigin string) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if allowedOrigin != "" {
			w.Header().Set("Access-Control-Allow-Origin", allowedOrigin)
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
			w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization")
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
