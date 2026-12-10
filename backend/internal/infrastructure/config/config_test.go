package config

import "testing"

func TestLoad_Defaults(t *testing.T) {
	for _, k := range []string{
		"HTTP_ADDR", "DATABASE_URL", "PG_POOL_MAX_CONNS", "CORS_ALLOWED_ORIGIN",
		"APP_BASE_URL", "FRONTEND_BASE_URL", "COOKIE_SECURE",
		"GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "GITHUB_OAUTH_BASE_URL", "GITHUB_API_BASE_URL",
		"GITEE_CLIENT_ID", "GITEE_CLIENT_SECRET", "GITEE_OAUTH_BASE_URL", "GITEE_API_BASE_URL",
		"S3_ENDPOINT", "S3_PUBLIC_ENDPOINT", "S3_USE_PATH_STYLE", "S3_REGION", "S3_BUCKET",
		"GOOGLE_PLACES_BASE_URL", "GOOGLE_GEOCODE_BASE_URL",
	} {
		t.Setenv(k, "")
	}

	cfg := Load()

	if cfg.HTTPAddr != ":8080" {
		t.Fatalf("expected default HTTPAddr :8080, got %q", cfg.HTTPAddr)
	}
	if cfg.PGPoolMaxConns != 25 {
		t.Fatalf("expected default PGPoolMaxConns 25, got %d", cfg.PGPoolMaxConns)
	}
	if cfg.CookieSecure {
		t.Fatalf("expected default CookieSecure false")
	}
	if cfg.S3UsePathStyle {
		t.Fatalf("expected default S3UsePathStyle false (OSS/COS virtual-hosted default)")
	}
	if cfg.GiteeOAuthBaseURL != "https://gitee.com" {
		t.Fatalf("expected default GiteeOAuthBaseURL https://gitee.com, got %q", cfg.GiteeOAuthBaseURL)
	}
	if cfg.GiteeAPIBaseURL != "https://gitee.com/api/v5" {
		t.Fatalf("expected default GiteeAPIBaseURL https://gitee.com/api/v5, got %q", cfg.GiteeAPIBaseURL)
	}
	if cfg.GooglePlacesBaseURL != "https://places.googleapis.com" {
		t.Fatalf("expected default GooglePlacesBaseURL, got %q", cfg.GooglePlacesBaseURL)
	}
	if cfg.GoogleGeocodeBaseURL != "https://maps.googleapis.com" {
		t.Fatalf("expected default GoogleGeocodeBaseURL, got %q", cfg.GoogleGeocodeBaseURL)
	}
}

func TestLoad_OverridesAndValidation(t *testing.T) {
	t.Setenv("PG_POOL_MAX_CONNS", "24")
	t.Setenv("COOKIE_SECURE", "true")
	t.Setenv("S3_USE_PATH_STYLE", "true")
	t.Setenv("S3_ENDPOINT", "http://minio:9000")
	t.Setenv("S3_PUBLIC_ENDPOINT", "http://localhost:9000")
	t.Setenv("S3_REGION", "oss-cn-hangzhou")
	t.Setenv("S3_BUCKET", "spotway-prod")
	t.Setenv("GITHUB_CLIENT_ID", "gh-client-id")
	t.Setenv("GITHUB_CLIENT_SECRET", "gh-client-secret")
	t.Setenv("S3_ACCESS_KEY_ID", "ak")
	t.Setenv("S3_SECRET_ACCESS_KEY", "sk")
	t.Setenv("OAUTH_STATE_SECRET", "0123456789abcdef0123456789abcdef")
	t.Setenv("GOOGLE_PLACES_BASE_URL", "https://proxy.example.com/places")
	t.Setenv("GOOGLE_GEOCODE_BASE_URL", "https://proxy.example.com/geocode")
	t.Setenv("AMAP_API_KEY", "amap-key")

	cfg := Load()

	if cfg.PGPoolMaxConns != 24 {
		t.Fatalf("expected PGPoolMaxConns 24, got %d", cfg.PGPoolMaxConns)
	}
	if !cfg.CookieSecure || !cfg.S3UsePathStyle {
		t.Fatalf("expected bool overrides true")
	}
	if cfg.S3Endpoint != "http://minio:9000" || cfg.S3PublicEndpoint != "http://localhost:9000" {
		t.Fatalf("unexpected S3 endpoints: %q / %q", cfg.S3Endpoint, cfg.S3PublicEndpoint)
	}
	if cfg.GooglePlacesBaseURL != "https://proxy.example.com/places" {
		t.Fatalf("unexpected GooglePlacesBaseURL: %q", cfg.GooglePlacesBaseURL)
	}
	if cfg.GoogleGeocodeBaseURL != "https://proxy.example.com/geocode" {
		t.Fatalf("unexpected GoogleGeocodeBaseURL: %q", cfg.GoogleGeocodeBaseURL)
	}
	if cfg.AmapAPIKey != "amap-key" {
		t.Fatalf("unexpected AmapAPIKey: %q", cfg.AmapAPIKey)
	}
	if err := cfg.Validate(); err != nil {
		t.Fatalf("expected valid config, got %v", err)
	}

	invalid := cfg
	invalid.OAuthStateSecret = ""
	if err := invalid.Validate(); err == nil {
		t.Fatalf("expected error when OAUTH_STATE_SECRET is empty")
	}

	shortSecret := cfg
	shortSecret.OAuthStateSecret = "too-short-secret"
	if err := shortSecret.Validate(); err == nil {
		t.Fatalf("expected error when OAUTH_STATE_SECRET is shorter than 32 bytes")
	}

	missingGH := cfg
	missingGH.GitHubClientSecret = ""
	if err := missingGH.Validate(); err == nil {
		t.Fatalf("expected error when GITHUB_CLIENT_SECRET is empty with COOKIE_SECURE=true")
	}

	missingS3 := cfg
	missingS3.S3SecretAccessKey = ""
	if err := missingS3.Validate(); err == nil {
		t.Fatalf("expected error when S3_SECRET_ACCESS_KEY is empty with COOKIE_SECURE=true")
	}
}

func TestValidate_OAuthProviderPairingAndProductionRequirement(t *testing.T) {
	t.Setenv("GITEE_CLIENT_ID", "gitee-id")
	t.Setenv("GITEE_CLIENT_SECRET", "gitee-secret")
	t.Setenv("GITEE_OAUTH_BASE_URL", "https://gitee-stub.example.com/")
	t.Setenv("GITEE_API_BASE_URL", "https://gitee-stub.example.com/api/v5/")

	loaded := Load()
	if loaded.GiteeClientID != "gitee-id" || loaded.GiteeClientSecret != "gitee-secret" {
		t.Fatalf("unexpected gitee credentials loaded: %q / %q", loaded.GiteeClientID, loaded.GiteeClientSecret)
	}
	if loaded.GiteeOAuthBaseURL != "https://gitee-stub.example.com" {
		t.Fatalf("expected trailing slash trimmed from GiteeOAuthBaseURL, got %q", loaded.GiteeOAuthBaseURL)
	}
	if loaded.GiteeAPIBaseURL != "https://gitee-stub.example.com/api/v5" {
		t.Fatalf("expected trailing slash trimmed from GiteeAPIBaseURL, got %q", loaded.GiteeAPIBaseURL)
	}

	base := Config{
		DatabaseURL:       "postgres://spotway:dev@localhost:6432/spotway?sslmode=disable",
		PGPoolMaxConns:    10,
		OAuthStateSecret:  "0123456789abcdef0123456789abcdef",
		S3Region:          "us-east-1",
		S3Bucket:          "spotway-media",
		S3AccessKeyID:     "ak",
		S3SecretAccessKey: "sk",
	}

	// Dev mode (CookieSecure=false): zero providers allowed
	if err := base.Validate(); err != nil {
		t.Fatalf("expected dev config with zero providers to validate, got %v", err)
	}

	// Half-configured GitHub rejected even in dev mode
	halfGHID := base
	halfGHID.GitHubClientID = "gh-id"
	if err := halfGHID.Validate(); err == nil {
		t.Fatalf("expected error when only GITHUB_CLIENT_ID is set")
	}
	halfGHSec := base
	halfGHSec.GitHubClientSecret = "gh-sec"
	if err := halfGHSec.Validate(); err == nil {
		t.Fatalf("expected error when only GITHUB_CLIENT_SECRET is set")
	}

	// Half-configured Gitee rejected even in dev mode
	halfGiteeID := base
	halfGiteeID.GiteeClientID = "gitee-id"
	if err := halfGiteeID.Validate(); err == nil {
		t.Fatalf("expected error when only GITEE_CLIENT_ID is set")
	}
	halfGiteeSec := base
	halfGiteeSec.GiteeClientSecret = "gitee-sec"
	if err := halfGiteeSec.Validate(); err == nil {
		t.Fatalf("expected error when only GITEE_CLIENT_SECRET is set")
	}

	// Production mode (CookieSecure=true): zero providers rejected
	prodZero := base
	prodZero.CookieSecure = true
	if err := prodZero.Validate(); err == nil {
		t.Fatalf("expected error when COOKIE_SECURE=true and no OAuth provider is configured")
	}

	// Production mode: GitHub-only passes (zero-downtime rollout before Gitee keys injected)
	prodGHOnly := prodZero
	prodGHOnly.GitHubClientID = "gh-id"
	prodGHOnly.GitHubClientSecret = "gh-sec"
	if err := prodGHOnly.Validate(); err != nil {
		t.Fatalf("expected COOKIE_SECURE=true with GitHub-only to pass, got %v", err)
	}

	// Production mode: Gitee-only passes
	prodGiteeOnly := prodZero
	prodGiteeOnly.GiteeClientID = "gitee-id"
	prodGiteeOnly.GiteeClientSecret = "gitee-sec"
	if err := prodGiteeOnly.Validate(); err != nil {
		t.Fatalf("expected COOKIE_SECURE=true with Gitee-only to pass, got %v", err)
	}

	// Production mode: GitHub complete + Gitee half-configured still rejected
	prodHalfGitee := prodGHOnly
	prodHalfGitee.GiteeClientID = "gitee-id"
	if err := prodHalfGitee.Validate(); err == nil {
		t.Fatalf("expected error when GitHub is complete but Gitee is half-configured")
	}
}
