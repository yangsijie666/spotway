package place

import (
	"math"

	"github.com/ringsaturn/tzf"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/place"
)

var (
	ErrInvalidCoordinate = domain.ErrInvalidCoordinate
)

const (
	earthAxisA = 6378245.0
	earthEE    = 0.00669342162296594323
)

func ValidateCoords(lat, lng float64) error {
	if math.IsNaN(lat) || math.IsInf(lat, 0) || math.IsNaN(lng) || math.IsInf(lng, 0) {
		return ErrInvalidCoordinate
	}
	if lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return ErrInvalidCoordinate
	}
	return nil
}

// IsInMainlandChina returns true when (lat, lng) lies inside Mainland China's GCJ-02 bounding region,
// excluding Taiwan, Hong Kong, Macau, Korea, Japan/Okinawa, East China Sea, and neighboring
// Southeast/South Asia regions (synced with `cli/src/geo.rs`).
func IsInMainlandChina(lat, lng float64) bool {
	if lng < 73.5 || lng > 135.1 || lat < 18.1 || lat > 53.6 {
		return false
	}
	// Exclude Taiwan
	if lat >= 21.8 && lat <= 25.4 && lng >= 119.3 && lng <= 122.2 {
		return false
	}
	// Exclude Hong Kong & Macau
	if lat >= 22.1 && lat <= 22.56 && lng >= 113.5 && lng <= 114.5 {
		return false
	}
	// Exclude Japan west of 135.1°E (Kyushu, western Honshu, Shikoku) and Okinawa/Ryukyu
	if lng >= 129.4 && lat >= 30.0 && lat <= 38.0 {
		return false
	}
	if lng >= 122.9 && lat >= 24.0 && lat <= 30.2 {
		return false
	}
	// Exclude Korean Peninsula & Jeju
	if lng >= 124.5 && lng <= 131.2 && lat >= 33.0 && lat <= 40.2 {
		return false
	}
	// Exclude East China Sea / Pacific east of Zhejiang-Jiangsu-Shandong coastline
	if lat < 37.0 && lng > 123.2 {
		return false
	}
	// Exclude northern Southeast Asia (Hanoi, Ha Long Bay, Chiang Mai, Chiang Rai, Luang Prabang)
	if lat < 21.12 && lng < 108.5 {
		return false
	}
	// Exclude Myanmar / Bangladesh / Eastern India west of Yunnan & south of Tibet
	if lat < 27.0 && lng < 97.4 {
		return false
	}
	return true
}

func WGS84ToGCJ02(lat, lng float64) (float64, float64) {
	if !IsInMainlandChina(lat, lng) {
		return lat, lng
	}
	dLat, dLng := gcjDelta(lat, lng)
	return lat + dLat, lng + dLng
}

func GCJ02ToWGS84(gcjLat, gcjLng float64) (float64, float64) {
	if !IsInMainlandChina(gcjLat, gcjLng) {
		return gcjLat, gcjLng
	}
	// Iterative refinement converges to <1e-7 deg in 3 iterations
	wgsLat, wgsLng := gcjLat, gcjLng
	for range 4 {
		estLat, estLng := WGS84ToGCJ02(wgsLat, wgsLng)
		wgsLat += gcjLat - estLat
		wgsLng += gcjLng - estLng
	}
	return wgsLat, wgsLng
}

func gcjDelta(lat, lng float64) (float64, float64) {
	dLat := transformLat(lng-105.0, lat-35.0)
	dLng := transformLng(lng-105.0, lat-35.0)
	radLat := lat / 180.0 * math.Pi
	magic := math.Sin(radLat)
	magic = 1 - earthEE*magic*magic
	sqrtMagic := math.Sqrt(magic)
	dLat = (dLat * 180.0) / ((earthAxisA * (1 - earthEE)) / (magic * sqrtMagic) * math.Pi)
	dLng = (dLng * 180.0) / (earthAxisA / sqrtMagic * math.Cos(radLat) * math.Pi)
	return dLat, dLng
}

func transformLat(x, y float64) float64 {
	ret := -100.0 + 2.0*x + 3.0*y + 0.2*y*y + 0.1*x*y + 0.2*math.Sqrt(math.Abs(x))
	ret += (20.0*math.Sin(6.0*x*math.Pi) + 20.0*math.Sin(2.0*x*math.Pi)) * 2.0 / 3.0
	ret += (20.0*math.Sin(y*math.Pi) + 40.0*math.Sin(y/3.0*math.Pi)) * 2.0 / 3.0
	ret += (160.0*math.Sin(y/12.0*math.Pi) + 320*math.Sin(y*math.Pi/30.0)) * 2.0 / 3.0
	return ret
}

func transformLng(x, y float64) float64 {
	ret := 300.0 + x + 2.0*y + 0.1*x*x + 0.1*x*y + 0.1*math.Sqrt(math.Abs(x))
	ret += (20.0*math.Sin(6.0*x*math.Pi) + 20.0*math.Sin(2.0*x*math.Pi)) * 2.0 / 3.0
	ret += (20.0*math.Sin(x*math.Pi) + 40.0*math.Sin(x/3.0*math.Pi)) * 2.0 / 3.0
	ret += (150.0*math.Sin(x/12.0*math.Pi) + 300.0*math.Sin(x/30.0*math.Pi)) * 2.0 / 3.0
	return ret
}

// TZFResolver resolves IANA timezone strings offline from (lat, lng) using embedded tzf polygons.
type TZFResolver struct {
	finder tzf.F
}

func NewTZFResolver() (*TZFResolver, error) {
	f, err := tzf.NewDefaultFinder()
	if err != nil {
		return nil, err
	}
	return &TZFResolver{finder: f}, nil
}

func (r *TZFResolver) ResolveTimezone(lat, lng float64) string {
	if r == nil || r.finder == nil || ValidateCoords(lat, lng) != nil {
		return ""
	}
	return r.finder.GetTimezoneName(lng, lat)
}
