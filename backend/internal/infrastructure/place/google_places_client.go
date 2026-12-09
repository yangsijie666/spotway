package place

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math"
	"net/http"
	"net/url"
	"sort"
	"strconv"
	"strings"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/place"
)

const (
	defaultGooglePlacesBaseURL  = "https://places.googleapis.com"
	defaultGoogleGeocodeBaseURL = "https://maps.googleapis.com"
	defaultNominatimBaseURL     = "https://nominatim.openstreetmap.org"
)

type GoogleClientConfig struct {
	APIKey           string
	PlacesBaseURL    string
	GeocodeBaseURL   string
	NominatimBaseURL string
	HTTPClient       *http.Client
}

type GooglePlacesClient struct {
	apiKey           string
	placesBaseURL    string
	geocodeBaseURL   string
	nominatimBaseURL string
	httpClient       *http.Client
}

func NewGooglePlacesClient(cfg GoogleClientConfig) *GooglePlacesClient {
	placesBase := strings.TrimRight(strings.TrimSpace(cfg.PlacesBaseURL), "/")
	if placesBase == "" {
		placesBase = defaultGooglePlacesBaseURL
	}
	geocodeBase := strings.TrimRight(strings.TrimSpace(cfg.GeocodeBaseURL), "/")
	if geocodeBase == "" {
		geocodeBase = defaultGoogleGeocodeBaseURL
	}
	nomBase := strings.TrimRight(strings.TrimSpace(cfg.NominatimBaseURL), "/")
	if nomBase == "" {
		nomBase = defaultNominatimBaseURL
	}
	hc := cfg.HTTPClient
	if hc == nil {
		hc = &http.Client{Timeout: placeHTTPTimeout}
	}
	if hc.Timeout <= 0 || hc.Timeout > placeHTTPTimeout {
		hc.Timeout = placeHTTPTimeout
	}
	return &GooglePlacesClient{
		apiKey:           strings.TrimSpace(cfg.APIKey),
		placesBaseURL:    placesBase,
		geocodeBaseURL:   geocodeBase,
		nominatimBaseURL: nomBase,
		httpClient:       hc,
	}
}

func (c *GooglePlacesClient) Name() string     { return domain.ProviderGoogle }
func (c *GooglePlacesClient) Configured() bool { return true } // supports local dev Nominatim fallback when APIKey is empty

func (c *GooglePlacesClient) Search(ctx context.Context, query string, biasLat, biasLng *float64) ([]domain.Candidate, error) {
	if c.apiKey == "" {
		return c.searchNominatim(ctx, query, biasLat, biasLng)
	}
	ctx, cancel := context.WithTimeout(ctx, placeHTTPTimeout)
	defer cancel()

	reqBody := map[string]any{
		"textQuery":      query,
		"maxResultCount": 8,
		"languageCode":   "zh-CN",
	}
	if biasLat != nil && biasLng != nil && ValidateCoords(*biasLat, *biasLng) == nil {
		reqBody["locationBias"] = map[string]any{
			"circle": map[string]any{
				"center": map[string]float64{
					"latitude":  *biasLat,
					"longitude": *biasLng,
				},
				"radius": 15000.0,
			},
		}
	}
	bodyBytes, err := json.Marshal(reqBody)
	if err != nil {
		return nil, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.placesBaseURL+"/v1/places:searchText", bytes.NewReader(bodyBytes))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Goog-Api-Key", c.apiKey)
	req.Header.Set("X-Goog-FieldMask", "places.id,places.displayName,places.formattedAddress,places.location")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("google places search: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("google places search status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}

	var parsed struct {
		Places []struct {
			ID               string `json:"id"`
			DisplayName      struct{ Text string `json:"text"` } `json:"displayName"`
			FormattedAddress string `json:"formattedAddress"`
			Location         struct {
				Latitude  float64 `json:"latitude"`
				Longitude float64 `json:"longitude"`
			} `json:"location"`
		} `json:"places"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return nil, fmt.Errorf("decode google places search: %w", err)
	}

	out := make([]domain.Candidate, 0, len(parsed.Places))
	for _, p := range parsed.Places {
		if ValidateCoords(p.Location.Latitude, p.Location.Longitude) != nil {
			continue
		}
		out = append(out, domain.Candidate{
			Name:    strings.TrimSpace(p.DisplayName.Text),
			Address: strings.TrimSpace(p.FormattedAddress),
			Lat:     p.Location.Latitude,
			Lng:     p.Location.Longitude,
			PlaceID: strings.TrimSpace(p.ID),
		})
	}
	return out, nil
}

func (c *GooglePlacesClient) Reverse(ctx context.Context, lat, lng float64) (domain.ReverseResult, error) {
	if err := ValidateCoords(lat, lng); err != nil {
		return domain.ReverseResult{}, err
	}
	if c.apiKey == "" {
		return c.reverseNominatim(ctx, lat, lng)
	}
	ctx, cancel := context.WithTimeout(ctx, placeHTTPTimeout)
	defer cancel()

	q := url.Values{}
	q.Set("latlng", strconv.FormatFloat(lat, 'f', 6, 64)+","+strconv.FormatFloat(lng, 'f', 6, 64))
	q.Set("key", c.apiKey)
	q.Set("language", "zh-CN")

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.geocodeBaseURL+"/maps/api/geocode/json?"+q.Encode(), nil)
	if err != nil {
		return domain.ReverseResult{}, err
	}
	resp, err := c.httpClient.Do(req)
	if err != nil {
		return domain.ReverseResult{}, fmt.Errorf("google reverse geocode: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return domain.ReverseResult{}, fmt.Errorf("google reverse status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return domain.ReverseResult{}, err
	}

	var parsed struct {
		Status  string `json:"status"`
		Results []struct {
			PlaceID          string `json:"place_id"`
			FormattedAddress string `json:"formatted_address"`
		} `json:"results"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return domain.ReverseResult{}, fmt.Errorf("decode google reverse: %w", err)
	}
	if parsed.Status != "OK" && parsed.Status != "ZERO_RESULTS" {
		return domain.ReverseResult{}, fmt.Errorf("google reverse status=%s", parsed.Status)
	}
	if len(parsed.Results) == 0 {
		return domain.ReverseResult{
			Name:     fmt.Sprintf("%.5f, %.5f", lat, lng),
			Address:  "",
			Lat:      lat,
			Lng:      lng,
			Provider: domain.ProviderGoogle,
		}, nil
	}

	first := parsed.Results[0]
	name := strings.TrimSpace(first.FormattedAddress)
	if parts := strings.Split(name, ","); len(parts) > 0 && strings.TrimSpace(parts[0]) != "" {
		name = strings.TrimSpace(parts[0])
	}
	return domain.ReverseResult{
		Name:     name,
		Address:  strings.TrimSpace(first.FormattedAddress),
		Lat:      lat,
		Lng:      lng,
		Provider: domain.ProviderGoogle,
		PlaceID:  strings.TrimSpace(first.PlaceID),
	}, nil
}

func (c *GooglePlacesClient) searchNominatim(ctx context.Context, query string, biasLat, biasLng *float64) ([]domain.Candidate, error) {
	ctx, cancel := context.WithTimeout(ctx, placeHTTPTimeout)
	defer cancel()

	q := url.Values{}
	q.Set("format", "jsonv2")
	q.Set("q", query)
	q.Set("limit", "8")
	q.Set("accept-language", "zh-CN,en")
	hasBias := biasLat != nil && biasLng != nil && ValidateCoords(*biasLat, *biasLng) == nil
	if hasBias {
		// Soft geographic viewbox (~55km x 55km around bias center, without bounded=1 so global fallback still works)
		west := math.Max(-180, *biasLng-0.3)
		east := math.Min(180, *biasLng+0.3)
		north := math.Min(90, *biasLat+0.3)
		south := math.Max(-90, *biasLat-0.3)
		q.Set("viewbox", fmt.Sprintf("%.5f,%.5f,%.5f,%.5f", west, north, east, south))
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.nominatimBaseURL+"/search?"+q.Encode(), nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", "SpotWay/1.0 (local-dev)")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("nominatim search: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("nominatim search status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return nil, err
	}

	var items []struct {
		PlaceID     int64  `json:"place_id"`
		Name        string `json:"name"`
		DisplayName string `json:"display_name"`
		Lat         string `json:"lat"`
		Lon         string `json:"lon"`
	}
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, fmt.Errorf("decode nominatim search: %w", err)
	}

	out := make([]domain.Candidate, 0, len(items))
	for _, it := range items {
		lat, err1 := strconv.ParseFloat(it.Lat, 64)
		lng, err2 := strconv.ParseFloat(it.Lon, 64)
		if err1 != nil || err2 != nil || ValidateCoords(lat, lng) != nil {
			continue
		}
		name := strings.TrimSpace(it.Name)
		if name == "" {
			name, _, _ = strings.Cut(it.DisplayName, ",")
			name = strings.TrimSpace(name)
		}
		out = append(out, domain.Candidate{
			Name:    name,
			Address: strings.TrimSpace(it.DisplayName),
			Lat:     lat,
			Lng:     lng,
			PlaceID: "",
		})
	}
	if hasBias && len(out) > 1 {
		bLat, bLng := *biasLat, *biasLng
		sort.SliceStable(out, func(i, j int) bool {
			return approxDistanceKm(bLat, bLng, out[i].Lat, out[i].Lng) < approxDistanceKm(bLat, bLng, out[j].Lat, out[j].Lng)
		})
	}
	return out, nil
}

func approxDistanceKm(lat1, lng1, lat2, lng2 float64) float64 {
	const earthR = 6371.0
	dLat := (lat2 - lat1) * math.Pi / 180.0
	dLng := (lng2 - lng1) * math.Pi / 180.0
	a := math.Sin(dLat/2)*math.Sin(dLat/2) +
		math.Cos(lat1*math.Pi/180.0)*math.Cos(lat2*math.Pi/180.0)*
			math.Sin(dLng/2)*math.Sin(dLng/2)
	return earthR * 2 * math.Atan2(math.Sqrt(a), math.Sqrt(1-a))
}

func (c *GooglePlacesClient) reverseNominatim(ctx context.Context, lat, lng float64) (domain.ReverseResult, error) {
	ctx, cancel := context.WithTimeout(ctx, placeHTTPTimeout)
	defer cancel()

	q := url.Values{}
	q.Set("format", "jsonv2")
	q.Set("lat", strconv.FormatFloat(lat, 'f', 6, 64))
	q.Set("lon", strconv.FormatFloat(lng, 'f', 6, 64))
	q.Set("accept-language", "zh-CN,en")

	req, err := http.NewRequestWithContext(ctx, http.MethodGet, c.nominatimBaseURL+"/reverse?"+q.Encode(), nil)
	if err != nil {
		return domain.ReverseResult{}, err
	}
	req.Header.Set("User-Agent", "SpotWay/1.0 (local-dev)")

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return domain.ReverseResult{}, fmt.Errorf("nominatim reverse: %w", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		return domain.ReverseResult{}, fmt.Errorf("nominatim reverse status %d", resp.StatusCode)
	}
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if err != nil {
		return domain.ReverseResult{}, err
	}

	var parsed struct {
		Name        string `json:"name"`
		DisplayName string `json:"display_name"`
	}
	if err := json.Unmarshal(raw, &parsed); err != nil {
		return domain.ReverseResult{}, fmt.Errorf("decode nominatim reverse: %w", err)
	}
	name := strings.TrimSpace(parsed.Name)
	if name == "" {
		name, _, _ = strings.Cut(parsed.DisplayName, ",")
		name = strings.TrimSpace(name)
	}
	if name == "" {
		name = fmt.Sprintf("%.5f, %.5f", lat, lng)
	}
	return domain.ReverseResult{
		Name:     name,
		Address:  strings.TrimSpace(parsed.DisplayName),
		Lat:      lat,
		Lng:      lng,
		Provider: domain.ProviderGoogle,
	}, nil
}
