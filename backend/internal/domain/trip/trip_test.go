package trip

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestNewDefaultTrip_AndPartialUpdates(t *testing.T) {
	now := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	ownerID := uuid.New()

	tr := NewDefaultTrip(ownerID, now)
	if tr.ID() == uuid.Nil || tr.OwnerUserID() != ownerID {
		t.Fatalf("invalid default trip ids")
	}
	if tr.BudgetCurrency() != CurrencyJPY || tr.BudgetAmount() != nil || len(tr.Days()) != 1 {
		t.Fatalf("unexpected default trip state: currency=%s budget=%v days=%d", tr.BudgetCurrency(), tr.BudgetAmount(), len(tr.Days()))
	}

	// Budget <= 0 must be rejected
	zero := 0.0
	if _, err := tr.ApplyPartialUpdate(TripPatch{BudgetAmount: Set(&zero)}, now); !errors.Is(err, ErrInvalidBudgetAmount) {
		t.Fatalf("expected ErrInvalidBudgetAmount for 0, got %v", err)
	}
	neg := -500.0
	if _, err := tr.ApplyPartialUpdate(TripPatch{BudgetAmount: Set(&neg)}, now); !errors.Is(err, ErrInvalidBudgetAmount) {
		t.Fatalf("expected ErrInvalidBudgetAmount for negative, got %v", err)
	}

	// DaysCount outside 1..30 must be rejected
	zeroDays := 0
	if _, err := tr.ApplyPartialUpdate(TripPatch{DaysCount: Set(zeroDays)}, now); !errors.Is(err, ErrInvalidDaysCount) {
		t.Fatalf("expected ErrInvalidDaysCount for 0, got %v", err)
	}
	tooMany := 31
	if _, err := tr.ApplyPartialUpdate(TripPatch{DaysCount: Set(tooMany)}, now); !errors.Is(err, ErrInvalidDaysCount) {
		t.Fatalf("expected ErrInvalidDaysCount for 31, got %v", err)
	}

	// Valid partial update: title, positive budget, start_date, expand to 5 days
	budget := 250000.0
	start := "2026-11-18"
	res, err := tr.ApplyPartialUpdate(TripPatch{
		Title:          Set("京都深秋五日行"),
		BudgetCurrency: Set(CurrencyUSD),
		BudgetAmount:   Set(&budget),
		StartDate:      Set(&start),
		DaysCount:      Set(5),
	}, now.Add(time.Minute))
	if err != nil {
		t.Fatalf("valid ApplyPartialUpdate failed: %v", err)
	}
	if tr.Title() != "京都深秋五日行" || tr.BudgetCurrency() != CurrencyUSD || *tr.BudgetAmount() != 250000 {
		t.Fatalf("unexpected updated trip: %+v", tr)
	}
	if len(tr.Days()) != 5 || len(res.AddedDays) != 4 || len(res.RemovedDayIDs) != 0 {
		t.Fatalf("expected 5 days (+4 added), got days=%d added=%d removed=%d", len(tr.Days()), len(res.AddedDays), len(res.RemovedDayIDs))
	}

	// Shrink from 5 -> 3 days returns the 2 removed tail day IDs
	day4ID := tr.Days()[3].ID()
	day5ID := tr.Days()[4].ID()
	shrinkRes, err := tr.ApplyPartialUpdate(TripPatch{DaysCount: Set(3)}, now.Add(2*time.Minute))
	if err != nil {
		t.Fatalf("shrink days failed: %v", err)
	}
	if len(tr.Days()) != 3 || len(shrinkRes.RemovedDayIDs) != 2 || shrinkRes.RemovedDayIDs[0] != day4ID || shrinkRes.RemovedDayIDs[1] != day5ID {
		t.Fatalf("unexpected shrink result: %+v", shrinkRes)
	}

	// Clear budget_amount and start_date via explicit nil Optional
	if _, err := tr.ApplyPartialUpdate(TripPatch{
		BudgetAmount: Set[*float64](nil),
		StartDate:    Set[*string](nil),
	}, now.Add(3*time.Minute)); err != nil {
		t.Fatalf("clear optional fields failed: %v", err)
	}
	if tr.BudgetAmount() != nil || tr.StartDate() != nil {
		t.Fatalf("expected budget_amount and start_date cleared")
	}

	// RemoveDay keeps continuous 1..N numbering and blocks deleting the last remaining day
	day2ID := tr.Days()[1].ID()
	if err := tr.RemoveDay(day2ID, now.Add(4*time.Minute)); err != nil {
		t.Fatalf("RemoveDay(day2) failed: %v", err)
	}
	if len(tr.Days()) != 2 || tr.Days()[0].DayNumber() != 1 || tr.Days()[1].DayNumber() != 2 {
		t.Fatalf("expected renumbered 2 days, got %+v", tr.Days())
	}
	if err := tr.RemoveDay(tr.Days()[1].ID(), now.Add(5*time.Minute)); err != nil {
		t.Fatalf("RemoveDay to 1 day failed: %v", err)
	}
	if err := tr.RemoveDay(tr.Days()[0].ID(), now.Add(6*time.Minute)); !errors.Is(err, ErrMinDaysRequired) {
		t.Fatalf("expected ErrMinDaysRequired when deleting last day, got %v", err)
	}
}
