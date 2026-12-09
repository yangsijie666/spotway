package fx

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"strings"
	"time"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/fx"
)

const (
	defaultFrankfurterBaseURL = "https://api.frankfurter.dev"
	frankfurterTimeout        = 5 * time.Second
)

type FrankfurterClient struct {
	baseURL    string
	httpClient *http.Client
	backoffs   []time.Duration
}

func NewFrankfurterClient() *FrankfurterClient {
	return NewFrankfurterClientWithOptions(
		defaultFrankfurterBaseURL,
		&http.Client{Timeout: frankfurterTimeout},
		[]time.Duration{2 * time.Second, 6 * time.Second},
	)
}

func NewFrankfurterClientWithOptions(baseURL string, httpClient *http.Client, backoffs []time.Duration) *FrankfurterClient {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: frankfurterTimeout}
	}
	if httpClient.Timeout <= 0 {
		httpClient.Timeout = frankfurterTimeout
	}
	if len(backoffs) == 0 {
		backoffs = []time.Duration{2 * time.Second, 6 * time.Second}
	}
	return &FrankfurterClient{
		baseURL:    strings.TrimRight(strings.TrimSpace(baseURL), "/"),
		httpClient: httpClient,
		backoffs:   backoffs,
	}
}

func (c *FrankfurterClient) FetchLatestCNYRates(ctx context.Context) (map[string]float64, error) {
	url := c.baseURL + "/v1/latest?base=CNY&symbols=JPY,USD,EUR,HKD,THB,KRW"
	var lastErr error

	maxAttempts := 1 + len(c.backoffs)
	for attempt := 0; attempt < maxAttempts; attempt++ {
		if attempt > 0 {
			wait := c.backoffs[attempt-1]
			select {
			case <-ctx.Done():
				return nil, ctx.Err()
			case <-time.After(wait):
			}
		}

		reqCtx, cancel := context.WithTimeout(ctx, frankfurterTimeout)
		req, err := http.NewRequestWithContext(reqCtx, http.MethodGet, url, nil)
		if err != nil {
			cancel()
			return nil, err
		}

		resp, err := c.httpClient.Do(req)
		if err != nil {
			cancel()
			lastErr = err
			continue
		}
		raw, readErr := io.ReadAll(io.LimitReader(resp.Body, 256*1024))
		_ = resp.Body.Close()
		cancel()
		if readErr != nil {
			lastErr = readErr
			continue
		}
		if resp.StatusCode >= 500 || resp.StatusCode == http.StatusTooManyRequests {
			lastErr = fmt.Errorf("frankfurter status %d", resp.StatusCode)
			continue
		}
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("frankfurter status %d", resp.StatusCode)
		}

		var parsed struct {
			Rates map[string]float64 `json:"rates"`
		}
		if err := json.Unmarshal(raw, &parsed); err != nil {
			return nil, fmt.Errorf("decode frankfurter response: %w", err)
		}

		out := map[string]float64{"CNY": 1.0}
		for _, cur := range domain.SupportedCurrencies {
			if cur == "CNY" {
				continue
			}
			perCNY, ok := parsed.Rates[cur]
			if !ok || math.IsNaN(perCNY) || math.IsInf(perCNY, 0) || perCNY <= 0 {
				return nil, fmt.Errorf("invalid or missing rate for %s", cur)
			}
			out[cur] = 1.0 / perCNY
		}
		return out, nil
	}
	return nil, fmt.Errorf("frankfurter fetch failed after retries: %w", lastErr)
}
