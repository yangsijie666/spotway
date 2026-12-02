package config

import "os"

type Config struct {
	HTTPAddr          string
	DatabaseURL       string
	CORSAllowedOrigin string
}

func Load() Config {
	return Config{
		HTTPAddr:          envOrDefault("HTTP_ADDR", ":8080"),
		DatabaseURL:       envOrDefault("DATABASE_URL", "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"),
		CORSAllowedOrigin: envOrDefault("CORS_ALLOWED_ORIGIN", "http://localhost:3000"),
	}
}

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
