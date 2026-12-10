package config

import (
	"errors"
	"os"
	"strconv"
	"strings"
)

type Config struct {
	HTTPAddr             string
	DatabaseURL          string
	PGPoolMaxConns       int32
	CORSAllowedOrigin    string
	AppBaseURL           string
	FrontendBaseURL      string
	GitHubClientID       string
	GitHubClientSecret   string
	GitHubOAuthBaseURL   string
	GitHubAPIBaseURL     string
	GiteeClientID        string
	GiteeClientSecret    string
	GiteeOAuthBaseURL    string
	GiteeAPIBaseURL      string
	OAuthStateSecret     string
	EdgeSharedSecret     string
	CookieSecure         bool
	S3Endpoint           string
	S3PublicEndpoint     string
	S3UsePathStyle       bool
	S3Region             string
	S3Bucket             string
	S3AccessKeyID        string
	S3SecretAccessKey    string
	AmapAPIKey           string
	GooglePlacesAPIKey   string
	GooglePlacesBaseURL  string
	GoogleGeocodeBaseURL string
}

func Load() Config {
	return Config{
		HTTPAddr:             envOrDefault("HTTP_ADDR", ":8080"),
		DatabaseURL:          envOrDefault("DATABASE_URL", "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"),
		PGPoolMaxConns:       envInt32OrDefault("PG_POOL_MAX_CONNS", 25),
		CORSAllowedOrigin:    envOrDefault("CORS_ALLOWED_ORIGIN", "http://localhost:3000"),
		AppBaseURL:           strings.TrimRight(envOrDefault("APP_BASE_URL", "http://localhost:8080"), "/"),
		FrontendBaseURL:      strings.TrimRight(envOrDefault("FRONTEND_BASE_URL", "http://localhost:3000"), "/"),
		GitHubClientID:       strings.TrimSpace(os.Getenv("GITHUB_CLIENT_ID")),
		GitHubClientSecret:   strings.TrimSpace(os.Getenv("GITHUB_CLIENT_SECRET")),
		GitHubOAuthBaseURL:   strings.TrimRight(envOrDefault("GITHUB_OAUTH_BASE_URL", "https://github.com"), "/"),
		GitHubAPIBaseURL:     strings.TrimRight(envOrDefault("GITHUB_API_BASE_URL", "https://api.github.com"), "/"),
		GiteeClientID:        strings.TrimSpace(os.Getenv("GITEE_CLIENT_ID")),
		GiteeClientSecret:    strings.TrimSpace(os.Getenv("GITEE_CLIENT_SECRET")),
		GiteeOAuthBaseURL:    strings.TrimRight(envOrDefault("GITEE_OAUTH_BASE_URL", "https://gitee.com"), "/"),
		GiteeAPIBaseURL:      strings.TrimRight(envOrDefault("GITEE_API_BASE_URL", "https://gitee.com/api/v5"), "/"),
		OAuthStateSecret:     strings.TrimSpace(os.Getenv("OAUTH_STATE_SECRET")),
		EdgeSharedSecret:     strings.TrimSpace(os.Getenv("EDGE_SHARED_SECRET")),
		CookieSecure:         envBoolOrDefault("COOKIE_SECURE", false),
		S3Endpoint:           strings.TrimRight(strings.TrimSpace(os.Getenv("S3_ENDPOINT")), "/"),
		S3PublicEndpoint:     strings.TrimRight(strings.TrimSpace(os.Getenv("S3_PUBLIC_ENDPOINT")), "/"),
		S3UsePathStyle:       envBoolOrDefault("S3_USE_PATH_STYLE", false),
		S3Region:             envOrDefault("S3_REGION", "us-east-1"),
		S3Bucket:             envOrDefault("S3_BUCKET", "spotway-media"),
		S3AccessKeyID:        strings.TrimSpace(os.Getenv("S3_ACCESS_KEY_ID")),
		S3SecretAccessKey:    strings.TrimSpace(os.Getenv("S3_SECRET_ACCESS_KEY")),
		AmapAPIKey:           strings.TrimSpace(os.Getenv("AMAP_API_KEY")),
		GooglePlacesAPIKey:   strings.TrimSpace(os.Getenv("GOOGLE_PLACES_API_KEY")),
		GooglePlacesBaseURL:  strings.TrimRight(envOrDefault("GOOGLE_PLACES_BASE_URL", "https://places.googleapis.com"), "/"),
		GoogleGeocodeBaseURL: strings.TrimRight(envOrDefault("GOOGLE_GEOCODE_BASE_URL", "https://maps.googleapis.com"), "/"),
	}
}

func (c Config) Validate() error {
	if strings.TrimSpace(c.DatabaseURL) == "" {
		return errors.New("DATABASE_URL is required")
	}
	if c.PGPoolMaxConns <= 0 {
		return errors.New("PG_POOL_MAX_CONNS must be positive")
	}
	if len(strings.TrimSpace(c.OAuthStateSecret)) < 32 {
		return errors.New("OAUTH_STATE_SECRET must be at least 32 bytes")
	}
	if strings.TrimSpace(c.S3Region) == "" || strings.TrimSpace(c.S3Bucket) == "" {
		return errors.New("S3_REGION and S3_BUCKET are required")
	}
	hasGitHubID := strings.TrimSpace(c.GitHubClientID) != ""
	hasGitHubSecret := strings.TrimSpace(c.GitHubClientSecret) != ""
	if hasGitHubID != hasGitHubSecret {
		return errors.New("GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be set together")
	}
	hasGiteeID := strings.TrimSpace(c.GiteeClientID) != ""
	hasGiteeSecret := strings.TrimSpace(c.GiteeClientSecret) != ""
	if hasGiteeID != hasGiteeSecret {
		return errors.New("GITEE_CLIENT_ID and GITEE_CLIENT_SECRET must be set together")
	}
	if c.CookieSecure {
		if !(hasGitHubID && hasGitHubSecret) && !(hasGiteeID && hasGiteeSecret) {
			return errors.New("at least one complete OAuth provider (GitHub or Gitee) is required when COOKIE_SECURE=true")
		}
		if strings.TrimSpace(c.S3AccessKeyID) == "" || strings.TrimSpace(c.S3SecretAccessKey) == "" {
			return errors.New("S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required when COOKIE_SECURE=true")
		}
	}
	return nil
}

func envOrDefault(key, fallback string) string {
	if v := strings.TrimSpace(os.Getenv(key)); v != "" {
		return v
	}
	return fallback
}

func envInt32OrDefault(key string, fallback int32) int32 {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	n, err := strconv.ParseInt(raw, 10, 32)
	if err != nil || n <= 0 {
		return fallback
	}
	return int32(n)
}

func envBoolOrDefault(key string, fallback bool) bool {
	raw := strings.TrimSpace(os.Getenv(key))
	if raw == "" {
		return fallback
	}
	b, err := strconv.ParseBool(raw)
	if err != nil {
		return fallback
	}
	return b
}
