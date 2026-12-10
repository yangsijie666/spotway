package main

import (
	"reflect"
	"testing"

	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/config"
)

func TestBuildOAuthProviders_RegistersOnlyCompletePairs(t *testing.T) {
	t.Run("registers both when both pairs present", func(t *testing.T) {
		providers, enabled := buildOAuthProviders(config.Config{
			GitHubClientID:     "gh-id",
			GitHubClientSecret: "gh-sec",
			GitHubOAuthBaseURL: "https://github.com",
			GitHubAPIBaseURL:   "https://api.github.com",
			GiteeClientID:      "gitee-id",
			GiteeClientSecret:  "gitee-sec",
			GiteeOAuthBaseURL:  "https://gitee.com",
			GiteeAPIBaseURL:    "https://gitee.com/api/v5",
		})
		if providers[domainAuth.ProviderGitHub] == nil || providers[domainAuth.ProviderGitee] == nil {
			t.Fatalf("expected both providers registered, got %v", providers)
		}
		if !reflect.DeepEqual(enabled, []string{domainAuth.ProviderGitHub, domainAuth.ProviderGitee}) {
			t.Fatalf("unexpected enabled providers: %v", enabled)
		}
	})

	t.Run("registers only github when gitee empty or half-configured", func(t *testing.T) {
		providers, enabled := buildOAuthProviders(config.Config{
			GitHubClientID:     "gh-id",
			GitHubClientSecret: "gh-sec",
			GiteeClientID:      "half-only",
		})
		if providers[domainAuth.ProviderGitHub] == nil {
			t.Fatalf("expected github registered")
		}
		if providers[domainAuth.ProviderGitee] != nil {
			t.Fatalf("expected gitee omitted when secret missing")
		}
		if !reflect.DeepEqual(enabled, []string{domainAuth.ProviderGitHub}) {
			t.Fatalf("unexpected enabled providers: %v", enabled)
		}
	})

	t.Run("registers empty map when none configured", func(t *testing.T) {
		providers, enabled := buildOAuthProviders(config.Config{})
		if len(providers) != 0 || len(enabled) != 0 {
			t.Fatalf("expected no providers, got %v %v", providers, enabled)
		}
	})
}
