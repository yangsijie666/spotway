package config

import "testing"

func TestLoad_Defaults(t *testing.T) {
	for _, k := range []string{
		"HTTP_ADDR", "DATABASE_URL", "PG_POOL_MAX_CONNS", "CORS_ALLOWED_ORIGIN",
		"APP_BASE_URL", "FRONTEND_BASE_URL", "COOKIE_SECURE",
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
