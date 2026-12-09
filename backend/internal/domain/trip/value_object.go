package trip

import (
	"fmt"
	"math"
	"regexp"
	"sort"
	"strings"

	"github.com/google/uuid"
)

type CurrencyCode string

const (
	CurrencyJPY CurrencyCode = "JPY"
	CurrencyCNY CurrencyCode = "CNY"
	CurrencyUSD CurrencyCode = "USD"
	CurrencyEUR CurrencyCode = "EUR"
	CurrencyHKD CurrencyCode = "HKD"
	CurrencyTHB CurrencyCode = "THB"
	CurrencyKRW CurrencyCode = "KRW"
)

var validCurrencies = map[CurrencyCode]struct{}{
	CurrencyJPY: {},
	CurrencyCNY: {},
	CurrencyUSD: {},
	CurrencyEUR: {},
	CurrencyHKD: {},
	CurrencyTHB: {},
	CurrencyKRW: {},
}

func ParseCurrencyCode(raw string) (CurrencyCode, error) {
	c := CurrencyCode(strings.ToUpper(strings.TrimSpace(raw)))
	if _, ok := validCurrencies[c]; !ok {
		return "", ErrInvalidCurrency
	}
	return c, nil
}

type Category string

const (
	CategoryShopping   Category = "shopping"
	CategoryFood       Category = "food"
	CategoryAttraction Category = "attraction"
	CategoryStay       Category = "stay"
	CategoryTransport  Category = "transport"
)

func ParseCategory(raw string) (Category, error) {
	c := Category(strings.ToLower(strings.TrimSpace(raw)))
	switch c {
	case CategoryShopping, CategoryFood, CategoryAttraction, CategoryStay, CategoryTransport:
		return c, nil
	default:
		return "", ErrInvalidCategory
	}
}

func (c Category) SupportsBackupLocations() bool {
	return c == CategoryShopping || c == CategoryFood
}

func (c Category) SupportsRating() bool {
	return c == CategoryFood || c == CategoryStay
}

func (c Category) SupportsPerCapita() bool {
	return c == CategoryFood || c == CategoryAttraction
}

func (c Category) SupportsClosedDays() bool {
	return c == CategoryShopping || c == CategoryFood || c == CategoryAttraction
}

func (c Category) IsStay() bool {
	return c == CategoryStay
}

func (c Category) IsTransport() bool {
	return c == CategoryTransport
}

func (c Category) SupportsMultiDayRange() bool {
	return c == CategoryStay || c == CategoryTransport
}

// Optional represents a three-state patch field: omitted (IsSet=false) vs explicitly provided (IsSet=true).
type Optional[T any] struct {
	IsSet bool
	Value T
}

func Set[T any](v T) Optional[T] {
	return Optional[T]{IsSet: true, Value: v}
}

type ConfirmedLocation struct {
	Name     string  `json:"name"`
	Address  string  `json:"address"`
	Lat      float64 `json:"lat"`
	Lng      float64 `json:"lng"`
	Provider string  `json:"provider,omitempty"`
	PlaceID  string  `json:"place_id,omitempty"`
	Timezone string  `json:"timezone,omitempty"`
}

func ValidateLocation(loc *ConfirmedLocation) (*ConfirmedLocation, error) {
	if loc == nil {
		return nil, nil
	}
	if math.IsNaN(loc.Lat) || math.IsInf(loc.Lat, 0) || loc.Lat < -90 || loc.Lat > 90 ||
		math.IsNaN(loc.Lng) || math.IsInf(loc.Lng, 0) || loc.Lng < -180 || loc.Lng > 180 {
		return nil, ErrInvalidLocation
	}
	prov := strings.ToLower(strings.TrimSpace(loc.Provider))
	if prov != "" && prov != "amap" && prov != "google" {
		return nil, ErrInvalidLocation
	}
	out := *loc
	out.Name = strings.TrimSpace(out.Name)
	out.Address = strings.TrimSpace(out.Address)
	out.Provider = prov
	out.PlaceID = strings.TrimSpace(out.PlaceID)
	out.Timezone = strings.TrimSpace(out.Timezone)
	return &out, nil
}

type TimeSlot struct {
	Start string `json:"start"`
	End   string `json:"end"`
}

var hhmmRegex = regexp.MustCompile(`^([01]\d|2[0-3]):[0-5]\d$`)

func ValidateTimeHHMM(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "", nil
	}
	if !hhmmRegex.MatchString(s) {
		return "", ErrInvalidTimeFormat
	}
	return s, nil
}

func ValidateOpenSlots(slots []TimeSlot) ([]TimeSlot, error) {
	if len(slots) == 0 {
		return []TimeSlot{}, nil
	}
	if len(slots) > 6 {
		return nil, ErrInvalidOpenSlots
	}
	out := make([]TimeSlot, 0, len(slots))
	for _, s := range slots {
		st, err1 := ValidateTimeHHMM(s.Start)
		en, err2 := ValidateTimeHHMM(s.End)
		if err1 != nil || err2 != nil {
			return nil, ErrInvalidOpenSlots
		}
		if st == "" && en == "" {
			continue
		}
		if st == "" || en == "" {
			return nil, ErrInvalidOpenSlots
		}
		out = append(out, TimeSlot{Start: st, End: en})
	}
	return out, nil
}

func ValidateClosedDays(days []int16) ([]int16, error) {
	if len(days) == 0 {
		return []int16{}, nil
	}
	seen := make(map[int16]struct{}, len(days))
	out := make([]int16, 0, len(days))
	for _, d := range days {
		if d < 0 || d > 6 {
			return nil, ErrInvalidClosedDays
		}
		if _, dup := seen[d]; dup {
			continue
		}
		seen[d] = struct{}{}
		out = append(out, d)
	}
	sort.Slice(out, func(i, j int) bool { return out[i] < out[j] })
	return out, nil
}

func ValidateRating(r *float64) (*float64, error) {
	if r == nil {
		return nil, nil
	}
	if math.IsNaN(*r) || math.IsInf(*r, 0) || *r < 0.5 || *r > 5.0 {
		return nil, ErrInvalidRating
	}
	rounded := math.Round(*r*10) / 10
	return &rounded, nil
}

type BackupLocation struct {
	ID         string     `json:"id"`
	Name       string     `json:"name"`
	Address    string     `json:"address"`
	Lat        float64    `json:"lat"`
	Lng        float64    `json:"lng"`
	Provider   string     `json:"provider,omitempty"`
	PlaceID    string     `json:"place_id,omitempty"`
	OpenSlots  []TimeSlot `json:"open_slots,omitempty"`
	ClosedDays []int16    `json:"closed_days,omitempty"`
	Rating     *float64   `json:"rating,omitempty"`
}

func ValidateBackupLocations(cat Category, locs []BackupLocation) ([]BackupLocation, error) {
	if len(locs) == 0 {
		return []BackupLocation{}, nil
	}
	if !cat.SupportsBackupLocations() {
		return nil, ErrCategoryFieldInvalid
	}
	if len(locs) > 10 {
		return nil, ErrInvalidBackupLocs
	}
	out := make([]BackupLocation, 0, len(locs))
	for _, b := range locs {
		loc, err := ValidateLocation(&ConfirmedLocation{
			Name:     b.Name,
			Address:  b.Address,
			Lat:      b.Lat,
			Lng:      b.Lng,
			Provider: b.Provider,
			PlaceID:  b.PlaceID,
		})
		if err != nil {
			return nil, ErrInvalidBackupLocs
		}
		slots, err := ValidateOpenSlots(b.OpenSlots)
		if err != nil {
			return nil, ErrInvalidBackupLocs
		}
		closed, err := ValidateClosedDays(b.ClosedDays)
		if err != nil {
			return nil, ErrInvalidBackupLocs
		}
		var rating *float64
		if b.Rating != nil {
			if !cat.SupportsRating() {
				return nil, ErrCategoryFieldInvalid
			}
			rating, err = ValidateRating(b.Rating)
			if err != nil {
				return nil, ErrInvalidBackupLocs
			}
		}
		id := strings.TrimSpace(b.ID)
		if id == "" {
			id = "bk_" + uuid.NewString()[:8]
		}
		out = append(out, BackupLocation{
			ID:         id,
			Name:       loc.Name,
			Address:    loc.Address,
			Lat:        loc.Lat,
			Lng:        loc.Lng,
			Provider:   loc.Provider,
			PlaceID:    loc.PlaceID,
			OpenSlots:  slots,
			ClosedDays: closed,
			Rating:     rating,
		})
	}
	return out, nil
}

type StaySpendMode string

const (
	StaySpendTotal   StaySpendMode = "total"
	StaySpendNightly StaySpendMode = "nightly"
)

type EstimatedSpend struct {
	Amount         float64        `json:"amount"`
	Currency       CurrencyCode   `json:"currency"`
	StayMode       *StaySpendMode `json:"stay_mode,omitempty"`
	NightlyAmounts []*float64     `json:"nightly_amounts,omitempty"`
}

func ValidateEstimatedSpend(cat Category, s *EstimatedSpend) (*EstimatedSpend, error) {
	if s == nil {
		return nil, nil
	}
	cur, err := ParseCurrencyCode(string(s.Currency))
	if err != nil {
		return nil, err
	}
	if math.IsNaN(s.Amount) || math.IsInf(s.Amount, 0) || s.Amount < 0 {
		return nil, ErrInvalidSpend
	}
	out := &EstimatedSpend{
		Amount:   math.Round(s.Amount*100) / 100,
		Currency: cur,
	}
	if !cat.IsStay() {
		if s.StayMode != nil || len(s.NightlyAmounts) > 0 {
			return nil, ErrCategoryFieldInvalid
		}
		return out, nil
	}

	mode := StaySpendTotal
	if s.StayMode != nil {
		mode = StaySpendMode(strings.ToLower(strings.TrimSpace(string(*s.StayMode))))
		if mode != StaySpendTotal && mode != StaySpendNightly {
			return nil, ErrInvalidSpend
		}
	}
	out.StayMode = &mode

	if mode == StaySpendNightly {
		if len(s.NightlyAmounts) > 30 {
			return nil, ErrInvalidSpend
		}
		sum := 0.0
		copied := make([]*float64, len(s.NightlyAmounts))
		for i, v := range s.NightlyAmounts {
			if v == nil {
				continue
			}
			if math.IsNaN(*v) || math.IsInf(*v, 0) || *v < 0 {
				return nil, ErrInvalidSpend
			}
			rounded := math.Round(*v*100) / 100
			copied[i] = &rounded
			sum += rounded
		}
		out.NightlyAmounts = copied
		out.Amount = math.Round(sum*100) / 100
	} else {
		out.NightlyAmounts = nil
	}
	return out, nil
}

// SyncNightlySpendForNights resizes nightly_amounts to match effective stay nights and recomputes total amount.
func SyncNightlySpendForNights(spend *EstimatedSpend, nights int) *EstimatedSpend {
	if spend == nil || spend.StayMode == nil || *spend.StayMode != StaySpendNightly {
		return spend
	}
	effectiveLen := nights
	if effectiveLen < 1 {
		effectiveLen = 1
	}
	var fallback *float64
	for i := len(spend.NightlyAmounts) - 1; i >= 0; i-- {
		if spend.NightlyAmounts[i] != nil {
			v := *spend.NightlyAmounts[i]
			fallback = &v
			break
		}
	}
	if fallback == nil && spend.Amount > 0 {
		v := spend.Amount
		fallback = &v
	}

	resized := make([]*float64, effectiveLen)
	sum := 0.0
	for i := 0; i < effectiveLen; i++ {
		if i < len(spend.NightlyAmounts) {
			if spend.NightlyAmounts[i] != nil {
				v := math.Round(*spend.NightlyAmounts[i]*100) / 100
				resized[i] = &v
				sum += v
			}
		} else if fallback != nil {
			v := math.Round(*fallback*100) / 100
			resized[i] = &v
			sum += v
		}
	}
	mode := StaySpendNightly
	return &EstimatedSpend{
		Amount:         math.Round(sum*100) / 100,
		Currency:       spend.Currency,
		StayMode:       &mode,
		NightlyAmounts: resized,
	}
}

type PerCapitaCost struct {
	Amount   float64      `json:"amount"`
	Currency CurrencyCode `json:"currency"`
}

func ValidatePerCapita(cat Category, pc *PerCapitaCost) (*PerCapitaCost, error) {
	if pc == nil {
		return nil, nil
	}
	if !cat.SupportsPerCapita() {
		return nil, ErrCategoryFieldInvalid
	}
	cur, err := ParseCurrencyCode(string(pc.Currency))
	if err != nil {
		return nil, err
	}
	if math.IsNaN(pc.Amount) || math.IsInf(pc.Amount, 0) || pc.Amount < 0 {
		return nil, ErrInvalidPerCapita
	}
	return &PerCapitaCost{
		Amount:   math.Round(pc.Amount*100) / 100,
		Currency: cur,
	}, nil
}

func newV7OrV4() uuid.UUID {
	id, err := uuid.NewV7()
	if err != nil {
		return uuid.New()
	}
	return id
}

func ValidateDateYYYYMMDD(raw string) (string, error) {
	s := strings.TrimSpace(raw)
	if len(s) != 10 {
		return "", ErrInvalidStartDate
	}
	var y, m, d int
	if _, err := fmt.Sscanf(s, "%4d-%2d-%2d", &y, &m, &d); err != nil {
		return "", ErrInvalidStartDate
	}
	if y < 1970 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31 {
		return "", ErrInvalidStartDate
	}
	return fmt.Sprintf("%04d-%02d-%02d", y, m, d), nil
}
