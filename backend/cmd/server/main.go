package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	appguide "github.com/yangsijie666/spotway/backend/internal/application/guide"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/config"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/persistence/postgres"
	httpiface "github.com/yangsijie666/spotway/backend/internal/interfaces/http"
)

func main() {
	cfg := config.Load()

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := postgres.NewPool(ctx, cfg.DatabaseURL)
	if err != nil {
		slog.Error("failed to connect to postgres", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	// Dependency wiring (Composition Root)
	guideRepo := postgres.NewGuideRepository(pool)
	guideService := appguide.NewService(guideRepo)

	healthHandler := httpiface.NewHealthHandler(pool)
	guideHandler := httpiface.NewGuideHandler(guideService)
	router := httpiface.NewRouter(healthHandler, guideHandler, cfg.CORSAllowedOrigin)

	srv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
	}

	go func() {
		slog.Info("spotway backend listening", "addr", cfg.HTTPAddr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			slog.Error("http server failed", "error", err)
			stop()
		}
	}()

	<-ctx.Done()
	slog.Info("shutting down spotway backend")

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		slog.Error("graceful shutdown error", "error", err)
	}
}
