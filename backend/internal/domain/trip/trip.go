package trip

import (
	"math"
	"strings"
	"time"

	"github.com/google/uuid"
)

const (
	MinTripDays = 1
	MaxTripDays = 30
)

type TripDay struct {
	id         uuid.UUID
	tripID     uuid.UUID
	dayNumber  int
	themeTitle string
	createdAt  time.Time
	updatedAt  time.Time
}

func NewTripDay(tripID uuid.UUID, dayNumber int, themeTitle string, now time.Time) (*TripDay, error) {
	if dayNumber < MinTripDays || dayNumber > MaxTripDays {
		return nil, ErrInvalidDaysCount
	}
	theme := strings.TrimSpace(themeTitle)
	if len([]rune(theme)) > 80 {
		return nil, ErrInvalidThemeTitle
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return &TripDay{
		id:         newV7OrV4(),
		tripID:     tripID,
		dayNumber:  dayNumber,
		themeTitle: theme,
		createdAt:  now.UTC(),
		updatedAt:  now.UTC(),
	}, nil
}

func RehydrateTripDay(id, tripID uuid.UUID, dayNumber int, themeTitle string, createdAt, updatedAt time.Time) *TripDay {
	return &TripDay{
		id:         id,
		tripID:     tripID,
		dayNumber:  dayNumber,
		themeTitle: themeTitle,
		createdAt:  createdAt.UTC(),
		updatedAt:  updatedAt.UTC(),
	}
}

func (d *TripDay) ID() uuid.UUID        { return d.id }
func (d *TripDay) TripID() uuid.UUID    { return d.tripID }
func (d *TripDay) DayNumber() int       { return d.dayNumber }
func (d *TripDay) ThemeTitle() string   { return d.themeTitle }
func (d *TripDay) CreatedAt() time.Time { return d.createdAt }
func (d *TripDay) UpdatedAt() time.Time { return d.updatedAt }

func (d *TripDay) UpdateTheme(theme string, now time.Time) error {
	t := strings.TrimSpace(theme)
	if len([]rune(t)) > 80 {
		return ErrInvalidThemeTitle
	}
	d.themeTitle = t
	d.updatedAt = now.UTC()
	return nil
}

type Trip struct {
	id             uuid.UUID
	ownerUserID    uuid.UUID
	title          string
	budgetCurrency CurrencyCode
	budgetAmount   *float64
	startDate      *string // YYYY-MM-DD
	version        int
	days           []*TripDay
	createdAt      time.Time
	updatedAt      time.Time
}

func NewDefaultTrip(ownerUserID uuid.UUID, now time.Time) *Trip {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	utcNow := now.UTC()
	tripID := newV7OrV4()
	day1, _ := NewTripDay(tripID, 1, "", utcNow)
	days := []*TripDay{day1}
	return &Trip{
		id:             tripID,
		ownerUserID:    ownerUserID,
		title:          "我的旅行",
		budgetCurrency: CurrencyJPY,
		budgetAmount:   nil,
		startDate:      nil,
		version:        1,
		days:           days,
		createdAt:      utcNow,
		updatedAt:      utcNow,
	}
}

func RehydrateTrip(
	id, ownerUserID uuid.UUID,
	title string,
	budgetCurrency CurrencyCode,
	budgetAmount *float64,
	startDate *string,
	version int,
	days []*TripDay,
	createdAt, updatedAt time.Time,
) *Trip {
	return &Trip{
		id:             id,
		ownerUserID:    ownerUserID,
		title:          title,
		budgetCurrency: budgetCurrency,
		budgetAmount:   budgetAmount,
		startDate:      startDate,
		version:        version,
		days:           days,
		createdAt:      createdAt.UTC(),
		updatedAt:      updatedAt.UTC(),
	}
}

func (t *Trip) ID() uuid.UUID                { return t.id }
func (t *Trip) OwnerUserID() uuid.UUID       { return t.ownerUserID }
func (t *Trip) Title() string                { return t.title }
func (t *Trip) BudgetCurrency() CurrencyCode { return t.budgetCurrency }
func (t *Trip) BudgetAmount() *float64       { return t.budgetAmount }
func (t *Trip) StartDate() *string           { return t.startDate }
func (t *Trip) Version() int                 { return t.version }
func (t *Trip) Days() []*TripDay             { return t.days }
func (t *Trip) CreatedAt() time.Time         { return t.createdAt }
func (t *Trip) UpdatedAt() time.Time         { return t.updatedAt }

type TripPatch struct {
	Title          Optional[string]
	BudgetCurrency Optional[CurrencyCode]
	BudgetAmount   Optional[*float64]
	StartDate      Optional[*string]
	DaysCount      Optional[int]
}

type TripUpdateResult struct {
	AddedDays     []*TripDay
	RemovedDayIDs []uuid.UUID
}

func (t *Trip) ApplyPartialUpdate(patch TripPatch, now time.Time) (TripUpdateResult, error) {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	utcNow := now.UTC()

	nextTitle := t.title
	if patch.Title.IsSet {
		trimmed := strings.TrimSpace(patch.Title.Value)
		if trimmed == "" || len([]rune(trimmed)) > 120 {
			return TripUpdateResult{}, ErrInvalidTitle
		}
		nextTitle = trimmed
	}

	nextCurrency := t.budgetCurrency
	if patch.BudgetCurrency.IsSet {
		c, err := ParseCurrencyCode(string(patch.BudgetCurrency.Value))
		if err != nil {
			return TripUpdateResult{}, err
		}
		nextCurrency = c
	}

	nextBudget := t.budgetAmount
	if patch.BudgetAmount.IsSet {
		if patch.BudgetAmount.Value == nil {
			nextBudget = nil
		} else {
			v := *patch.BudgetAmount.Value
			if math.IsNaN(v) || math.IsInf(v, 0) || v <= 0 {
				return TripUpdateResult{}, ErrInvalidBudgetAmount
			}
			rounded := math.Round(v*100) / 100
			nextBudget = &rounded
		}
	}

	nextStartDate := t.startDate
	if patch.StartDate.IsSet {
		if patch.StartDate.Value == nil || strings.TrimSpace(*patch.StartDate.Value) == "" {
			nextStartDate = nil
		} else {
			d, err := ValidateDateYYYYMMDD(*patch.StartDate.Value)
			if err != nil {
				return TripUpdateResult{}, err
			}
			nextStartDate = &d
		}
	}

	var res TripUpdateResult
	nextDays := t.days
	if patch.DaysCount.IsSet {
		target := patch.DaysCount.Value
		if target < MinTripDays || target > MaxTripDays {
			return TripUpdateResult{}, ErrInvalidDaysCount
		}
		current := len(t.days)
		if target > current {
			nextDays = append([]*TripDay{}, t.days...)
			for num := current + 1; num <= target; num++ {
				d, err := NewTripDay(t.id, num, "", utcNow)
				if err != nil {
					return TripUpdateResult{}, err
				}
				nextDays = append(nextDays, d)
				res.AddedDays = append(res.AddedDays, d)
			}
		} else if target < current {
			nextDays = append([]*TripDay{}, t.days[:target]...)
			for _, removed := range t.days[target:] {
				res.RemovedDayIDs = append(res.RemovedDayIDs, removed.id)
			}
		}
	}

	t.title = nextTitle
	t.budgetCurrency = nextCurrency
	t.budgetAmount = nextBudget
	t.startDate = nextStartDate
	t.days = nextDays
	t.version++
	t.updatedAt = utcNow
	return res, nil
}

func (t *Trip) RemoveDay(dayID uuid.UUID, now time.Time) error {
	if len(t.days) <= MinTripDays {
		return ErrMinDaysRequired
	}
	idx := -1
	for i, d := range t.days {
		if d.id == dayID {
			idx = i
			break
		}
	}
	if idx < 0 {
		return ErrDayNotFound
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	utcNow := now.UTC()

	remaining := make([]*TripDay, 0, len(t.days)-1)
	for i, d := range t.days {
		if i == idx {
			continue
		}
		d.dayNumber = len(remaining) + 1
		d.updatedAt = utcNow
		remaining = append(remaining, d)
	}
	t.days = remaining
	t.updatedAt = utcNow
	return nil
}
