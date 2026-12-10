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
	if !IsInMainlandChina(18.2528, 109.5120) || !IsInMainlandChina(42.8913, 129.5089) {
		t.Fatalf("expected Sanya and Yanji to be in Mainland China")
	}
	for _, overseas := range []struct {
		name     string
		lat, lng float64
	}{
		{"Kyoto", 35.00192, 135.76695},
		{"Fukuoka", 33.5902, 130.4017},
		{"Okinawa", 26.2124, 127.6809},
		{"Seoul", 37.5665, 126.9780},
		{"Jeju", 33.4996, 126.5312},
		{"Hanoi", 21.0285, 105.8542},
		{"Chiang Mai", 18.7883, 98.9853},
		{"London", 51.5074, -0.1278},
	} {
		if IsInMainlandChina(overseas.lat, overseas.lng) {
			t.Fatalf("expected %s (%f, %f) to be outside Mainland China", overseas.name, overseas.lat, overseas.lng)
		}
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
