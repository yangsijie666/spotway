package oauth

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

const (
	defaultGitHubOAuthBaseURL = "https://github.com"
	defaultGitHubAPIBaseURL   = "https://api.github.com"
	defaultGitHubTimeout      = 5 * time.Second
)

type GitHubClient struct {
	clientID     string
	clientSecret string
	oauthBaseURL string
	apiBaseURL   string
	httpClient   *http.Client
}

func NewGitHubClient(clientID, clientSecret string) *GitHubClient {
	return NewGitHubClientWithBaseURLs(
		clientID,
		clientSecret,
		defaultGitHubOAuthBaseURL,
		defaultGitHubAPIBaseURL,
		&http.Client{Timeout: defaultGitHubTimeout},
	)
}

func NewGitHubClientWithBaseURLs(clientID, clientSecret, oauthBaseURL, apiBaseURL string, httpClient *http.Client) *GitHubClient {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: defaultGitHubTimeout}
	}
	if httpClient.Timeout <= 0 {
		httpClient.Timeout = defaultGitHubTimeout
	}
	return &GitHubClient{
		clientID:     clientID,
		clientSecret: clientSecret,
		oauthBaseURL: strings.TrimRight(oauthBaseURL, "/"),
		apiBaseURL:   strings.TrimRight(apiBaseURL, "/"),
		httpClient:   httpClient,
	}
}

func (c *GitHubClient) AuthorizeURL(state, redirectURI string) string {
	q := url.Values{}
	q.Set("client_id", c.clientID)
	q.Set("redirect_uri", redirectURI)
	q.Set("scope", "read:user user:email")
	q.Set("state", state)
	return c.oauthBaseURL + "/login/oauth/authorize?" + q.Encode()
}

func (c *GitHubClient) ExchangeCode(ctx context.Context, code, redirectURI string) (string, error) {
	bodyBytes, err := json.Marshal(map[string]string{
		"client_id":     c.clientID,
		"client_secret": c.clientSecret,
		"code":          code,
		"redirect_uri":  redirectURI,
	})
	if err != nil {
		return "", err
	}

	respBody, err := c.doWithRetry(ctx, func() (*http.Request, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.oauthBaseURL+"/login/oauth/access_token", bytes.NewReader(bodyBytes))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("Accept", "application/json")
		return req, nil
	})
	if err != nil {
		return "", fmt.Errorf("github exchange code: %w", err)
	}

	var tokenResp struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error"`
		ErrorDesc   string `json:"error_description"`
	}
	if err := json.Unmarshal(respBody, &tokenResp); err != nil {
		return "", fmt.Errorf("decode github token response: %w", err)
	}
	if tokenResp.AccessToken == "" {
		return "", fmt.Errorf("github oauth error: %s %s", tokenResp.Error, tokenResp.ErrorDesc)
	}
	return tokenResp.AccessToken, nil
}

func (c *GitHubClient) FetchUserProfile(ctx context.Context, accessToken string) (domain.OAuthIdentityProfile, error) {
	userBody, err := c.doWithRetry(ctx, func() (*http.Request, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.apiBaseURL+"/user", nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+accessToken)
		req.Header.Set("Accept", "application/vnd.github+json")
		return req, nil
	})
	if err != nil {
		return domain.OAuthIdentityProfile{}, fmt.Errorf("github fetch user: %w", err)
	}

	var ghUser struct {
		ID        int64  `json:"id"`
		Login     string `json:"login"`
		Name      string `json:"name"`
		AvatarURL string `json:"avatar_url"`
	}
	if err := json.Unmarshal(userBody, &ghUser); err != nil {
		return domain.OAuthIdentityProfile{}, fmt.Errorf("decode github user: %w", err)
	}
	if ghUser.ID <= 0 {
		return domain.OAuthIdentityProfile{}, domain.ErrInvalidIdentity
	}

	verifiedEmail, err := c.fetchVerifiedPrimaryEmail(ctx, accessToken)
	if err != nil {
		return domain.OAuthIdentityProfile{}, err
	}

	displayName := strings.TrimSpace(ghUser.Name)
	if displayName == "" {
		displayName = strings.TrimSpace(ghUser.Login)
	}

	return domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitHub,
		ProviderUserID: strconv.FormatInt(ghUser.ID, 10),
		ProviderLogin:  strings.TrimSpace(ghUser.Login),
		DisplayName:    displayName,
		VerifiedEmail:  verifiedEmail,
		AvatarURL:      strings.TrimSpace(ghUser.AvatarURL),
	}, nil
}

func (c *GitHubClient) fetchVerifiedPrimaryEmail(ctx context.Context, accessToken string) (domain.Email, error) {
	emailBody, err := c.doWithRetry(ctx, func() (*http.Request, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.apiBaseURL+"/user/emails", nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+accessToken)
		req.Header.Set("Accept", "application/vnd.github+json")
		return req, nil
	})
	if err != nil {
		return domain.Email{}, fmt.Errorf("github fetch emails: %w", err)
	}

	var emails []struct {
		Email    string `json:"email"`
		Primary  bool   `json:"primary"`
		Verified bool   `json:"verified"`
	}
	if err := json.Unmarshal(emailBody, &emails); err != nil {
		return domain.Email{}, fmt.Errorf("decode github emails: %w", err)
	}

	var fallbackVerified string
	for _, entry := range emails {
		if !entry.Verified {
			continue
		}
		if entry.Primary {
			return domain.NewEmail(entry.Email)
		}
		if fallbackVerified == "" {
			fallbackVerified = entry.Email
		}
	}
	if fallbackVerified != "" {
		return domain.NewEmail(fallbackVerified)
	}
	return domain.Email{}, domain.ErrVerifiedEmailRequired
}

func (c *GitHubClient) doWithRetry(ctx context.Context, buildReq func() (*http.Request, error)) ([]byte, error) {
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(150 * time.Millisecond):
			}
		}
		req, err := buildReq()
		if err != nil {
			return nil, err
		}
		resp, err := c.httpClient.Do(req)
		if err != nil {
			lastErr = err
			continue
		}
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
		_ = resp.Body.Close()
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if resp.StatusCode >= 500 {
			lastErr = fmt.Errorf("upstream status %d", resp.StatusCode)
			continue
		}
		if resp.StatusCode < 200 || resp.StatusCode >= 300 {
			return nil, fmt.Errorf("upstream status %d: %s", resp.StatusCode, string(body))
		}
		return body, nil
	}
	return nil, lastErr
}
