package fx

import (
	"bytes"
	"context"
	"io"
	"math"
	"net/http"
	"sync/atomic"
	"testing"
	"time"
)

type rtFunc func(*http.Request) (*http.Response, error)

func (f rtFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestFrankfurterClient_InvertsRatesAndRetries(t *testing.T) {
	var attempts atomic.Int32
	client := NewFrankfurterClientWithOptions("https://fx.test", &http.Client{
		Timeout: 5 * time.Second,
		Transport: rtFunc(func(r *http.Request) (*http.Response, error) {
			if attempts.Add(1) == 1 {
				return &http.Response{StatusCode: http.StatusBadGateway, Body: io.NopCloser(bytes.NewBufferString("err"))}, nil
			}
			body := `{"amount":1,"base":"CNY","date":"2026-12-08","rates":{"JPY":20.0,"USD":0.14,"EUR":0.125,"HKD":1.08,"THB":4.7,"KRW":200.0}}`
			return &http.Response{StatusCode: http.StatusOK, Body: io.NopCloser(bytes.NewBufferString(body))}, nil
		}),
	}, []time.Duration{time.Millisecond, time.Millisecond})

	rates, err := client.FetchLatestCNYRates(context.Background())
	if err != nil {
		t.Fatalf("FetchLatestCNYRates failed: %v", err)
	}
	if attempts.Load() != 2 {
		t.Fatalf("expected 1 retry (2 attempts), got %d", attempts.Load())
	}
	if rates["CNY"] != 1.0 || math.Abs(rates["JPY"]-0.05) > 1e-6 || math.Abs(rates["KRW"]-0.005) > 1e-6 {
		t.Fatalf("unexpected inverted rates: %+v", rates)
	}
	if len(rates) != 7 {
		t.Fatalf("expected 7 currencies, got %d", len(rates))
	}
}
