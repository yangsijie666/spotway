package place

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

	domain "github.com/yangsijie666/spotway/backend/internal/domain/place"
)

const (
	defaultAmapBaseURL = "https://restapi.amap.com"
	placeHTTPTimeout   = 2400 * time.Millisecond
)

type AmapClient struct {
	apiKey     string
	baseURL    string
	httpClient *http.Client
}

func NewAmapClient(apiKey string) *AmapClient {
	return NewAmapClientWithBaseURL(apiKey, defaultAmapBaseURL, &http.Client{Timeout: placeHTTPTimeout})
}

func NewAmapClientWithBaseURL(apiKey, baseURL string, httpClient *http.Client) *AmapClient {
	if httpClient == nil {
		httpClient = &http.Client{Timeout: placeHTTPTimeout}
	}
	if httpClient.Timeout <= 0 || httpClient.Timeout > placeHTTPTimeout {
		httpClient.Timeout = placeHTTPTimeout
	}
	return &AmapClient{
		apiKey:     strings.TrimSpace(apiKey),
		baseURL:    strings.TrimRight(baseURL, "/"),
		httpClient: httpClient,
	}
}

func (c *AmapClient) Name() string     { return domain.ProviderAmap }
func (c *AmapClient) Configured() bool { return c.apiKey != "" }

func (c *AmapClient) Search(ctx context.Context, query string, biasLat, biasLng *float64) ([]domain.Candidate, error) {
	if !c.Configured() {
		return nil, domain.ErrPlaceUpstreamDown
	}
	ctx, cancel := context.WithTimeout(ctx, placeHTTPTimeout)
	defer cancel()

	q := url.Values{}
	q.Set("key", c.apiKey)
	q.Set("keywords", query)
	q.Set("offset", "8")
	q.Set("extensions", "base")
	if biasLat != nil && biasLng != nil && ValidateCoords(*biasLat, *biasLng) == nil {
		gcjLat, gcjLng := WGS84ToGCJ02(*biasLat, *biasLng)
		q.Set("location", formatCoordPair(gcjLng, gcjLat))
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/v3/place/text?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("amap search request: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("amap search status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}

	var parsed struct {
		Status string `json:"status"`
		Info   string `json:"info"`
		POIs   []struct {
			ID       string          `json:"id"`
			Name     string          `json:"name"`
			Address  json.RawMessage `json:"address"`
			Location string          `json:"location"`
			PName    json.RawMessage `json:"pname"`
			CityName json.RawMessage `json:"cityname"`
			AdName   json.RawMessage `json:"adname"`
		} `json:"pois"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, fmt.Errorf("decode amap search: %w", err)
	}
	if parsed.Status != "1" {
		return nil, fmt.Errorf("amap search status=%s info=%s", parsed.Status, parsed.Info)
	}

	out := make([]domain.Candidate, 0, len(parsed.POIs))
	for _, p := range parsed.POIs {
		gcjLng, gcjLat, ok := parseLngLat(p.Location)
		if !ok {
			continue
		}
		wgsLat, wgsLng := GCJ02ToWGS84(gcjLat, gcjLng)
		if ValidateCoords(wgsLat, wgsLng) != nil {
			continue
		}
		addr := decodeAmapString(p.Address)
		if addr == "" {
			parts := make([]string, 0, 3)
			for _, f := range []json.RawMessage{p.PName, p.CityName, p.AdName} {
				if s := decodeAmapString(f); s != "" {
					parts = append(parts, s)
				}
			}
			addr = strings.Join(parts, "")
		}
		out = append(out, domain.Candidate{
			Name:    strings.TrimSpace(p.Name),
			Address: strings.TrimSpace(addr),
			Lat:     wgsLat,
			Lng:     wgsLng,
			PlaceID: strings.TrimSpace(p.ID),
		})
	}
	return out, nil
}

func (c *AmapClient) Reverse(ctx context.Context, lat, lng float64) (domain.ReverseResult, error) {
	if !c.Configured() {
		return domain.ReverseResult{}, domain.ErrPlaceUpstreamDown
	}
	if err := ValidateCoords(lat, lng); err != nil {
		return domain.ReverseResult{}, err
	}
	ctx, cancel := context.WithTimeout(ctx, placeHTTPTimeout)
	defer cancel()

	gcjLat, gcjLng := WGS84ToGCJ02(lat, lng)
	q := url.Values{}
	q.Set("key", c.apiKey)
	q.Set("location", formatCoordPair(gcjLng, gcjLat))
	q.Set("extensions", "base")

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.baseURL+"/v3/geocode/regeo?"+q.Encode(), nil)
	if err != nil {
		return domain.ReverseResult{}, err
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return domain.ReverseResult{}, fmt.Errorf("amap reverse request: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return domain.ReverseResult{}, fmt.Errorf("amap reverse status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return domain.ReverseResult{}, err
	}

	var parsed struct {
		Status    string `json:"status"`
		Info      string `json:"info"`
		Regeocode struct {
			FormattedAddress json.RawMessage `json:"formatted_address"`
			AddressComponent struct {
				Township json.RawMessage `json:"township"`
				District json.RawMessage `json:"district"`
				City     json.RawMessage `json:"city"`
			} `json:"addressComponent"`
		} `json:"regeocode"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return domain.ReverseResult{}, fmt.Errorf("decode amap reverse: %w", err)
	}
	if parsed.Status != "1" {
		return domain.ReverseResult{}, fmt.Errorf("amap reverse status=%s info=%s", parsed.Status, parsed.Info)
	}

	addr := decodeAmapString(parsed.Regeocode.FormattedAddress)
	name := decodeAmapString(parsed.Regeocode.AddressComponent.Township)
	if name == "" {
		name = decodeAmapString(parsed.Regeocode.AddressComponent.District)
	}
	if name == "" {
		name = addr
	}
	if name == "" {
		name = fmt.Sprintf("%.5f, %.5f", lat, lng)
	}
	return domain.ReverseResult{
		Name:     name,
		Address:  addr,
		Lat:      lat,
		Lng:      lng,
		Provider: domain.ProviderAmap,
	}, nil
}

func formatCoordPair(lng, lat float64) string {
	return strconv.FormatFloat(lng, 'f', 6, 64) + "," + strconv.FormatFloat(lat, 'f', 6, 64)
}

func parseLngLat(raw string) (float64, float64, bool) {
	lngStr, latStr, ok := strings.Cut(strings.TrimSpace(raw), ",")
	if !ok {
		return 0, 0, false
	}
	lng, err1 := strconv.ParseFloat(strings.TrimSpace(lngStr), 64)
	lat, err2 := strconv.ParseFloat(strings.TrimSpace(latStr), 64)
	if err1 != nil || err2 != nil {
		return 0, 0, false
	}
	return lng, lat, true
}

func decodeAmapString(raw json.RawMessage) string {
	if len(raw) == 0 {
		return ""
	}
	var s string
	if err := json.Unmarshal(raw, &s); err == nil {
		return strings.TrimSpace(s)
	}
	return ""
}
