package place

import (
	"bytes"
	"context"
	"io"
	"math"
	"net/http"
	"strings"
	"testing"
	"time"
)

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func jsonResponse(status int, body string) *http.Response {
	return &http.Response{
		StatusCode: status,
		Header:     http.Header{"Content-Type": []string{"application/json"}},
		Body:       io.NopCloser(bytes.NewBufferString(body)),
	}
}

func TestAmapClient_SearchConvertsGCJ02ToWGS84AndHandlesEmptyAddressArray(t *testing.T) {
	gcjLat, gcjLng := WGS84ToGCJ02(30.242785, 120.148732)
	client := NewAmapClientWithBaseURL("amap-key", "https://amap.test", &http.Client{
		Timeout: 2400 * time.Millisecond,
		Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
			if !strings.HasPrefix(r.URL.Path, "/v3/place/text") {
				t.Fatalf("unexpected path: %s", r.URL.Path)
			}
			body := `{"status":"1","pois":[{"id":"B023B08T1N","name":"西湖风景名胜区","address":[],"location":"` +
				formatCoordPair(gcjLng, gcjLat) + `"}]}`
			return jsonResponse(http.StatusOK, body), nil
		}),
	})

	results, err := client.Search(context.Background(), "西湖", nil, nil)
	if err != nil {
		t.Fatalf("Amap Search failed: %v", err)
	}
	if len(results) != 1 || results[0].Name != "西湖风景名胜区" || results[0].PlaceID != "B023B08T1N" {
		t.Fatalf("unexpected amap results: %+v", results)
	}
	if math.Abs(results[0].Lat-30.242785) >= 0.0001 || math.Abs(results[0].Lng-120.148732) >= 0.0001 {
		t.Fatalf("expected WGS-84 coordinates, got (%f, %f)", results[0].Lat, results[0].Lng)
	}
}

func TestGooglePlacesClient_CustomProxyBaseURLsAndNominatimFallback(t *testing.T) {
	var seenSearchURL, seenGeocodeURL, seenFieldMask string
	client := NewGooglePlacesClient(GoogleClientConfig{
		APIKey:         "goog-key",
		PlacesBaseURL:  "https://cf-worker.example.com/places",
		GeocodeBaseURL: "https://cf-worker.example.com/geocode",
		HTTPClient: &http.Client{
			Timeout: 2400 * time.Millisecond,
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				if r.Method == http.MethodPost {
					seenSearchURL = r.URL.String()
					seenFieldMask = r.Header.Get("X-Goog-FieldMask")
					return jsonResponse(http.StatusOK, `{
						"places": [{
							"id": "ChIJ_example_123",
							"displayName": {"text": "麺屋 猪一"},
							"formattedAddress": "京都市下京区惠美须之町 542",
							"location": {"latitude": 35.00192, "longitude": 135.76695}
						}]
					}`), nil
				}
				seenGeocodeURL = r.URL.String()
				return jsonResponse(http.StatusOK, `{
					"status": "OK",
					"results": [{
						"place_id": "ChIJ_example_123",
						"formatted_address": "京都市下京区惠美须之町 542"
					}]
				}`), nil
			}),
		},
	})

	lat, lng := 35.008, 135.762
	items, err := client.Search(context.Background(), "麺屋 猪一", &lat, &lng)
	if err != nil {
		t.Fatalf("Google Search failed: %v", err)
	}
	if seenSearchURL != "https://cf-worker.example.com/places/v1/places:searchText" {
		t.Fatalf("expected custom proxy places URL, got %q", seenSearchURL)
	}
	if !strings.Contains(seenFieldMask, "places.location") {
		t.Fatalf("missing X-Goog-FieldMask: %q", seenFieldMask)
	}
	if len(items) != 1 || items[0].PlaceID != "ChIJ_example_123" {
		t.Fatalf("unexpected google results: %+v", items)
	}

	rev, err := client.Reverse(context.Background(), 35.00192, 135.76695)
	if err != nil {
		t.Fatalf("Google Reverse failed: %v", err)
	}
	if !strings.HasPrefix(seenGeocodeURL, "https://cf-worker.example.com/geocode/maps/api/geocode/json") {
		t.Fatalf("expected custom proxy geocode URL, got %q", seenGeocodeURL)
	}
	if rev.Address != "京都市下京区惠美须之町 542" || rev.Provider != "google" {
		t.Fatalf("unexpected reverse result: %+v", rev)
	}

	// Dev fallback to Nominatim when APIKey is empty (verifies viewbox biasing + proximity sort)
	var seenNominatimViewbox string
	devClient := NewGooglePlacesClient(GoogleClientConfig{
		APIKey:           "",
		NominatimBaseURL: "https://nominatim.test",
		HTTPClient: &http.Client{
			Timeout: 2400 * time.Millisecond,
			Transport: roundTripFunc(func(r *http.Request) (*http.Response, error) {
				seenNominatimViewbox = r.URL.Query().Get("viewbox")
				return jsonResponse(http.StatusOK, `[
					{"place_id":102,"name":"Montbell Boulder","display_name":"Boulder, Colorado, USA","lat":"40.0150","lon":"-105.2705"},
					{"place_id":101,"name":"Montbell Kyoto","display_name":"Kyoto, Japan","lat":"35.0067","lon":"135.7689"}
				]`), nil
			}),
		},
	})
	devItems, err := devClient.Search(context.Background(), "Montbell", &lat, &lng)
	if err != nil || seenNominatimViewbox == "" || len(devItems) != 2 {
		t.Fatalf("expected Nominatim viewbox fallback to work: viewbox=%q items=%+v err=%v", seenNominatimViewbox, devItems, err)
	}
	if devItems[0].Name != "Montbell Kyoto" {
		t.Fatalf("expected proximity-sorted Kyoto result first, got %+v", devItems)
	}
}
