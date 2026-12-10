package main

import (
	"context"
	"errors"
	"flag"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	appauth "github.com/yangsijie666/spotway/backend/internal/application/auth"
	appfx "github.com/yangsijie666/spotway/backend/internal/application/fx"
	appmedia "github.com/yangsijie666/spotway/backend/internal/application/media"
	appplace "github.com/yangsijie666/spotway/backend/internal/application/place"
	apptrip "github.com/yangsijie666/spotway/backend/internal/application/trip"
	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/config"
	infrafx "github.com/yangsijie666/spotway/backend/internal/infrastructure/fx"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/oauth"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/persistence/postgres"
	infraplace "github.com/yangsijie666/spotway/backend/internal/infrastructure/place"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/storage"
	httpiface "github.com/yangsijie666/spotway/backend/internal/interfaces/http"
)

func main() {
	mode := flag.String("mode", "server", "run mode: server or cleanup")
	flag.Parse()

	cfg := config.Load()

	if *mode != "cleanup" {
		if err := cfg.Validate(); err != nil {
			slog.Error("invalid server configuration", "error", err)
			os.Exit(1)
		}
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	pool, err := postgres.NewPool(ctx, cfg.DatabaseURL, cfg.PGPoolMaxConns)
	if err != nil {
		slog.Error("failed to connect to postgres", "error", err)
		os.Exit(1)
	}
	defer pool.Close()

	objectStore, err := storage.NewS3ObjectStore(storage.S3Config{
		Endpoint:        cfg.S3Endpoint,
		PublicEndpoint:  cfg.S3PublicEndpoint,
		UsePathStyle:    cfg.S3UsePathStyle,
		Region:          cfg.S3Region,
		Bucket:          cfg.S3Bucket,
		AccessKeyID:     cfg.S3AccessKeyID,
		SecretAccessKey: cfg.S3SecretAccessKey,
	})
	if err != nil {
		slog.Error("failed to initialize S3 object store", "error", err)
		os.Exit(1)
	}

	authRepo := postgres.NewAuthRepository(pool)
	cliAuthRepo := postgres.NewCLIAuthRepository(pool)
	tripRepo := postgres.NewTripRepository(pool)
	mediaRepo := postgres.NewMediaRepository(pool)
	placeCacheRepo := postgres.NewPlaceCacheRepository(pool)
	fxRepo := postgres.NewFxRepository(pool)

	oauthProviders, enabledProviders := buildOAuthProviders(cfg)
	authSvc := appauth.NewServiceWithProviders(authRepo, oauthProviders, appauth.Config{
		AppBaseURL:       cfg.AppBaseURL,
		FrontendBaseURL:  cfg.FrontendBaseURL,
		OAuthStateSecret: cfg.OAuthStateSecret,
	})
	cliAuthSvc := appauth.NewCLIAuthService(cliAuthRepo, appauth.CLIConfig{
		FrontendBaseURL: cfg.FrontendBaseURL,
	})
	mediaSvc := appmedia.NewService(mediaRepo, objectStore)

	if *mode == "cleanup" {
		runCleanupMode(ctx, authSvc, cliAuthSvc, mediaSvc, placeCacheRepo)
		return
	}

	if cfg.S3UsePathStyle && cfg.S3Endpoint != "" {
		initCtx, cancel := context.WithTimeout(ctx, 5*time.Second)
		if err := objectStore.EnsureBucket(initCtx); err != nil {
			slog.Warn("ensure local S3 bucket failed", "error", err)
		}
		cancel()
	}

	tzResolver, err := infraplace.NewTZFResolver()
	if err != nil {
		slog.Error("failed to initialize offline timezone resolver", "error", err)
		os.Exit(1)
	}

	amapClient := infraplace.NewAmapClient(cfg.AmapAPIKey)
	googleClient := infraplace.NewGooglePlacesClient(infraplace.GoogleClientConfig{
		APIKey:         cfg.GooglePlacesAPIKey,
		PlacesBaseURL:  cfg.GooglePlacesBaseURL,
		GeocodeBaseURL: cfg.GoogleGeocodeBaseURL,
	})

	placeSvc := appplace.NewService(amapClient, googleClient, placeCacheRepo, tzResolver)
	tripSvc := apptrip.NewService(tripRepo, mediaRepo, objectStore, tzResolver)
	fxSvc := appfx.NewService(fxRepo, infrafx.NewFrankfurterClient())

	// Periodic daily FX sync (single-replica xact lock guarded)
	go func() {
		syncCtx, cancel := context.WithTimeout(ctx, 20*time.Second)
		if err := fxSvc.SyncDailyRates(syncCtx); err != nil {
			slog.Warn("initial fx sync skipped/failed (fallback active)", "error", err)
		}
		cancel()

		ticker := time.NewTicker(24 * time.Hour)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-ticker.C:
				tCtx, tCancel := context.WithTimeout(ctx, 20*time.Second)
				if err := fxSvc.SyncDailyRates(tCtx); err != nil {
					slog.Warn("daily fx sync failed", "error", err)
				}
				tCancel()
			}
		}
	}()

	router := httpiface.NewRouter(httpiface.RouterDeps{
		Health:           httpiface.NewHealthHandler(pool),
		Auth:             httpiface.NewAuthHandler(authSvc, cfg.CookieSecure).WithCLIAuth(cliAuthSvc),
		Trip:             httpiface.NewTripHandler(tripSvc),
		Media:            httpiface.NewMediaHandler(mediaSvc),
		Place:            httpiface.NewPlaceHandler(placeSvc),
		Fx:               httpiface.NewFxHandler(fxSvc),
		AllowedOrigin:    cfg.CORSAllowedOrigin,
		EdgeSharedSecret: cfg.EdgeSharedSecret,
	})

	srv := &http.Server{
		Addr:              cfg.HTTPAddr,
		Handler:           router,
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       15 * time.Second,
		WriteTimeout:      15 * time.Second,
		IdleTimeout:       60 * time.Second,
	}

	go func() {
		slog.Info("spotway backend listening", "addr", cfg.HTTPAddr, "oauth_providers", enabledProviders)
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

func buildOAuthProviders(cfg config.Config) (map[string]domainAuth.OAuthProviderClient, []string) {
	providers := make(map[string]domainAuth.OAuthProviderClient, 2)
	enabled := make([]string, 0, 2)
	if strings.TrimSpace(cfg.GitHubClientID) != "" && strings.TrimSpace(cfg.GitHubClientSecret) != "" {
		providers[domainAuth.ProviderGitHub] = oauth.NewGitHubClientWithBaseURLs(
			cfg.GitHubClientID,
			cfg.GitHubClientSecret,
			cfg.GitHubOAuthBaseURL,
			cfg.GitHubAPIBaseURL,
			nil,
		)
		enabled = append(enabled, domainAuth.ProviderGitHub)
	}
	if strings.TrimSpace(cfg.GiteeClientID) != "" && strings.TrimSpace(cfg.GiteeClientSecret) != "" {
		providers[domainAuth.ProviderGitee] = oauth.NewGiteeClientWithBaseURLs(
			cfg.GiteeClientID,
			cfg.GiteeClientSecret,
			cfg.GiteeOAuthBaseURL,
			cfg.GiteeAPIBaseURL,
			nil,
		)
		enabled = append(enabled, domainAuth.ProviderGitee)
	}
	return providers, enabled
}

func runCleanupMode(
	ctx context.Context,
	authSvc *appauth.Service,
	cliAuthSvc *appauth.CLIAuthService,
	mediaSvc *appmedia.Service,
	placeCache *postgres.PlaceCacheRepository,
) {
	const (
		batchLimit = 1000
		maxBatches = 50
		batchYield = 50 * time.Millisecond
	)
	slog.Info("starting spotway batched cleanup job", "batch_limit", batchLimit, "max_batches", maxBatches)

	var totalOrphans, totalSessions, totalCache, totalCLIRequests, totalCLITokens int64
	for {
		n, err := mediaSvc.PurgePendingOrphans(ctx, 24*time.Hour, batchLimit)
		if err != nil {
			slog.Error("purge pending orphan media failed", "error", err)
			break
		}
		totalOrphans += n
		if n < batchLimit {
			break
		}
	}
	for {
		n, err := authSvc.PurgeExpiredSessionsBatch(ctx, batchLimit)
		if err != nil {
			slog.Error("purge expired sessions failed", "error", err)
			break
		}
		totalSessions += n
		if n < batchLimit {
			break
		}
	}
	for {
		n, err := placeCache.PurgeExpiredBatch(ctx, time.Now().UTC(), batchLimit)
		if err != nil {
			slog.Error("purge expired place cache failed", "error", err)
			break
		}
		totalCache += n
		if n < batchLimit {
			break
		}
	}
	totalCLIRequests = runBoundedCleanupLoop(ctx, "cli_auth_requests", maxBatches, batchLimit, batchYield, cliAuthSvc.PurgeCLIAuthRequestsBatch)
	totalCLITokens = runBoundedCleanupLoop(ctx, "cli_tokens", maxBatches, batchLimit, batchYield, cliAuthSvc.PurgeExpiredCLITokensBatch)

	slog.Info("spotway cleanup job finished",
		"orphans_deleted", totalOrphans,
		"sessions_deleted", totalSessions,
		"place_cache_deleted", totalCache,
		"cli_requests_deleted", totalCLIRequests,
		"cli_tokens_deleted", totalCLITokens,
	)
}

func runBoundedCleanupLoop(
	ctx context.Context,
	table string,
	maxBatches, batchLimit int,
	yield time.Duration,
	purgeFn func(context.Context, int) (int64, error),
) int64 {
	var total int64
	for batch := 0; batch < maxBatches; batch++ {
		if ctx.Err() != nil {
			break
		}
		n, err := purgeFn(ctx, batchLimit)
		if err != nil {
			slog.Error("purge cli auth batch failed", "table", table, "error", err)
			break
		}
		total += n
		if n < int64(batchLimit) {
			break
		}
		select {
		case <-ctx.Done():
			return total
		case <-time.After(yield):
		}
	}
	return total
}
