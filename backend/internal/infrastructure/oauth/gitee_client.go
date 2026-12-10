package oauth

import (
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
	defaultGiteeOAuthBaseURL = "https://gitee.com"
	defaultGiteeAPIBaseURL   = "https://gitee.com/api/v5"
	defaultGiteeTimeout      = 5 * time.Second
	giteeUserAgent           = "SpotWay-Backend"
	giteeRetryDelay          = 150 * time.Millisecond
	giteeMaxResponseBytes    = 1 << 20
	giteeNoreplyDomain       = "@user.noreply.gitee.com"
	giteeDefaultAvatarSuffix = "no_portrait.png"
)

var _ domain.OAuthProviderClient = (*GiteeClient)(nil)

type GiteeClient struct {
	clientID     string
	clientSecret string
	oauthBaseURL string
	apiBaseURL   string
	httpClient   *http.Client
}

func NewGiteeClient(clientID, clientSecret string) *GiteeClient {
	return NewGiteeClientWithBaseURLs(
		clientID,
		clientSecret,
		defaultGiteeOAuthBaseURL,
		defaultGiteeAPIBaseURL,
		&http.Client{Timeout: defaultGiteeTimeout},
	)
}

func NewGiteeClientWithBaseURLs(clientID, clientSecret, oauthBaseURL, apiBaseURL string, httpClient *http.Client) *GiteeClient {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: defaultGiteeTimeout}
	}
	if httpClient.Timeout <= 0 {
		httpClient.Timeout = defaultGiteeTimeout
	}
	return &GiteeClient{
		clientID:     clientID,
		clientSecret: clientSecret,
		oauthBaseURL: strings.TrimRight(oauthBaseURL, "/"),
		apiBaseURL:   strings.TrimRight(apiBaseURL, "/"),
		httpClient:   httpClient,
	}
}

func (c *GiteeClient) AuthorizeURL(state, redirectURI string) string {
	q := url.Values{}
	q.Set("client_id", c.clientID)
	q.Set("redirect_uri", redirectURI)
	q.Set("response_type", "code")
	q.Set("scope", "user_info emails")
	q.Set("state", state)
	return c.oauthBaseURL + "/oauth/authorize?" + q.Encode()
}

func (c *GiteeClient) ExchangeCode(ctx context.Context, code, redirectURI string) (string, error) {
	form := url.Values{}
	form.Set("grant_type", "authorization_code")
	form.Set("code", code)
	form.Set("client_id", c.clientID)
	form.Set("client_secret", c.clientSecret)
	form.Set("redirect_uri", redirectURI)
	encoded := form.Encode()

	respBody, err := c.doWithRetry(ctx, func() (*http.Request, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.oauthBaseURL+"/oauth/token", strings.NewReader(encoded))
		if err != nil {
			return nil, err
		}
		req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		req.Header.Set("Accept", "application/json")
		req.Header.Set("User-Agent", giteeUserAgent)
		return req, nil
	})
	if err != nil {
		return "", fmt.Errorf("gitee exchange code: %w", err)
	}

	var tokenResp struct {
		AccessToken string `json:"access_token"`
		Error       string `json:"error"`
		ErrorDesc   string `json:"error_description"`
	}
	if err := json.Unmarshal(respBody, &tokenResp); err != nil {
		return "", fmt.Errorf("decode gitee token response: %w", err)
	}
	if tokenResp.AccessToken == "" {
		return "", fmt.Errorf("gitee oauth error: %s %s", tokenResp.Error, tokenResp.ErrorDesc)
	}
	return tokenResp.AccessToken, nil
}

func (c *GiteeClient) FetchUserProfile(ctx context.Context, accessToken string) (domain.OAuthIdentityProfile, error) {
	userBody, err := c.doBearerGET(ctx, c.apiBaseURL+"/user", accessToken)
	if err != nil {
		return domain.OAuthIdentityProfile{}, fmt.Errorf("gitee fetch user: %w", err)
	}

	var giteeUser struct {
		ID        int64  `json:"id"`
		Login     string `json:"login"`
		Name      string `json:"name"`
		AvatarURL string `json:"avatar_url"`
	}
	if err := json.Unmarshal(userBody, &giteeUser); err != nil {
		return domain.OAuthIdentityProfile{}, fmt.Errorf("decode gitee user: %w", err)
	}
	if giteeUser.ID <= 0 {
		return domain.OAuthIdentityProfile{}, domain.ErrInvalidIdentity
	}

	verifiedEmail, err := c.fetchVerifiedPrimaryEmail(ctx, accessToken)
	if err != nil {
		return domain.OAuthIdentityProfile{}, err
	}

	displayName := strings.TrimSpace(giteeUser.Name)
	if displayName == "" {
		displayName = strings.TrimSpace(giteeUser.Login)
	}

	return domain.OAuthIdentityProfile{
		Provider:       domain.ProviderGitee,
		ProviderUserID: strconv.FormatInt(giteeUser.ID, 10),
		ProviderLogin:  strings.TrimSpace(giteeUser.Login),
		DisplayName:    displayName,
		VerifiedEmail:  verifiedEmail,
		AvatarURL:      normalizeGiteeAvatar(giteeUser.AvatarURL),
	}, nil
}

func (c *GiteeClient) fetchVerifiedPrimaryEmail(ctx context.Context, accessToken string) (domain.Email, error) {
	emailBody, err := c.doBearerGET(ctx, c.apiBaseURL+"/emails", accessToken)
	if err != nil {
		return domain.Email{}, fmt.Errorf("gitee fetch emails: %w", err)
	}

	var emails []struct {
		Email   string          `json:"email"`
		State   string          `json:"state"`
		Primary bool            `json:"primary"`
		Scope   json.RawMessage `json:"scope"`
	}
	if err := json.Unmarshal(emailBody, &emails); err != nil {
		return domain.Email{}, fmt.Errorf("decode gitee emails: %w", err)
	}

	var fallback domain.Email
	hasFallback := false
	for _, entry := range emails {
		if !strings.EqualFold(strings.TrimSpace(entry.State), "confirmed") {
			continue
		}
		candidate, err := domain.NewEmail(entry.Email)
		if err != nil || strings.HasSuffix(candidate.String(), giteeNoreplyDomain) {
			continue
		}
		if isPrimaryGiteeEmail(entry.Primary, entry.Scope) {
			return candidate, nil
		}
		if !hasFallback {
			fallback = candidate
			hasFallback = true
		}
	}
	if hasFallback {
		return fallback, nil
	}
	return domain.Email{}, domain.ErrVerifiedEmailRequired
}

func (c *GiteeClient) doBearerGET(ctx context.Context, endpoint, accessToken string) ([]byte, error) {
	return c.doWithRetry(ctx, func() (*http.Request, error) {
		req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("Authorization", "Bearer "+accessToken)
		req.Header.Set("Accept", "application/json")
		req.Header.Set("User-Agent", giteeUserAgent)
		return req, nil
	})
}

func normalizeGiteeAvatar(raw string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return ""
	}
	if parsed, err := url.Parse(trimmed); err == nil && strings.HasSuffix(strings.ToLower(parsed.Path), giteeDefaultAvatarSuffix) {
		return ""
	}
	if strings.HasSuffix(strings.ToLower(trimmed), giteeDefaultAvatarSuffix) {
		return ""
	}
	return trimmed
}

func isPrimaryGiteeEmail(primary bool, rawScope json.RawMessage) bool {
	if primary {
		return true
	}
	if len(rawScope) == 0 {
		return false
	}
	var scopes []string
	if err := json.Unmarshal(rawScope, &scopes); err == nil {
		for _, s := range scopes {
			if strings.EqualFold(strings.TrimSpace(s), "primary") {
				return true
			}
		}
		return false
	}
	var single string
	if err := json.Unmarshal(rawScope, &single); err == nil {
		return strings.EqualFold(strings.TrimSpace(single), "primary")
	}
	return false
}

func (c *GiteeClient) doWithRetry(ctx context.Context, buildReq func() (*http.Request, error)) ([]byte, error) {
	var lastErr error
	for attempt := 0; attempt < 2; attempt++ {
		if attempt > 0 {
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(giteeRetryDelay):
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
		body, readErr := io.ReadAll(io.LimitReader(resp.Body, giteeMaxResponseBytes))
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
