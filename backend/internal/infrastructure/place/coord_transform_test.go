package place

import (
	"math"
	"testing"
)

func TestCoordTransform_RoundTripAccuracyAndBounds(t *testing.T) {
	// West Lake, Hangzhou (WGS-84)
	wgsLat, wgsLng := 30.242785, 120.148732
	gcjLat, gcjLng := WGS84ToGCJ02(wgsLat, wgsLng)
	if gcjLat == wgsLat && gcjLng == wgsLng {
		t.Fatalf("expected GCJ-02 offset inside Mainland China")
	}

	backLat, backLng := GCJ02ToWGS84(gcjLat, gcjLng)
	if math.Abs(backLat-wgsLat) >= 0.0001 || math.Abs(backLng-wgsLng) >= 0.0001 {
		t.Fatalf("round-trip error exceeded 0.0001 deg: got (%f, %f), want (%f, %f)", backLat, backLng, wgsLat, wgsLng)
	}

	if !IsInMainlandChina(39.9042, 116.4074) {
		t.Fatalf("expected Beijing to be in Mainland China")
	}
	if IsInMainlandChina(35.00192, 135.76695) {
		t.Fatalf("expected Kyoto to be outside Mainland China")
	}
	if IsInMainlandChina(51.5074, -0.1278) {
		t.Fatalf("expected London to be outside Mainland China")
	}

	if err := ValidateCoords(91, 0); err == nil {
		t.Fatalf("expected error for lat=91")
	}
	if err := ValidateCoords(0, -181); err == nil {
		t.Fatalf("expected error for lng=-181")
	}
	if err := ValidateCoords(35.0, 135.7); err != nil {
		t.Fatalf("expected valid coords, got %v", err)
	}
}

func TestTimezoneResolver_MajorCities(t *testing.T) {
	resolver, err := NewTZFResolver()
	if err != nil {
		t.Fatalf("NewTZFResolver failed: %v", err)
	}
	cases := []struct {
		name string
		lat  float64
		lng  float64
		want string
	}{
		{"Tokyo", 35.681236, 139.767125, "Asia/Tokyo"},
		{"Beijing", 39.9042, 116.4074, "Asia/Shanghai"},
		{"London", 51.5074, -0.1278, "Europe/London"},
	}
	for _, tc := range cases {
		got := resolver.ResolveTimezone(tc.lat, tc.lng)
		if got != tc.want {
			t.Fatalf("%s: expected timezone %q, got %q", tc.name, tc.want, got)
		}
	}
}
