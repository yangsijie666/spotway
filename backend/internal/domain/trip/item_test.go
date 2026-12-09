package trip

import (
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
)

func fptr(v float64) *float64 { return &v }
func iptr(v int) *int         { return &v }

func TestNewTripItem_FiveCategoryExclusivityAndSoftScheduling(t *testing.T) {
	now := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	tripID := uuid.New()
	day1, day2, day3 := uuid.New(), uuid.New(), uuid.New()
	dayOrder := []uuid.UUID{day1, day2, day3}
	clientID, _ := uuid.NewV7()

	// 1. Food item: allows soft-validation scheduling (nil main_location + day1), per_capita, rating, backup_locations, open_slots, closed_days
	food, err := NewTripItem(CreateItemParams{
		ID:            &clientID,
		TripID:        tripID,
		Category:      CategoryFood,
		Name:          "麺屋 猪一",
		DayID:         &day1,
		MainLocation:  nil, // soft validation: allowed even when scheduled!
		OpenSlots:     []TimeSlot{{Start: "11:00", End: "14:30"}, {Start: "17:30", End: "21:00"}},
		ClosedDays:    []int16{1},
		Rating:        fptr(4.8),
		PerCapita:     &PerCapitaCost{Amount: 1800, Currency: CurrencyJPY},
		EstimatedSpend: &EstimatedSpend{Amount: 14000, Currency: CurrencyJPY},
		BackupLocations: []BackupLocation{{
			Name: "猪一 離れ", Address: "京都", Lat: 35.0, Lng: 135.76, Provider: "google", Rating: fptr(4.6),
		}},
		ContentBlocks: json.RawMessage(`[{"id":"b1","type":"paragraph","text":"白酱油拉面"}]`),
	}, dayOrder, now)
	if err != nil {
		t.Fatalf("valid food item failed: %v", err)
	}
	if food.ID() != clientID || food.Version() != 1 || food.DayID() == nil || *food.DayID() != day1 {
		t.Fatalf("unexpected food item metadata: id=%s ver=%d day=%v", food.ID(), food.Version(), food.DayID())
	}

	// 2. Shopping item: forbids rating and per_capita, allows backup_locations (without rating)
	if _, err := NewTripItem(CreateItemParams{
		TripID: tripID, Category: CategoryShopping, Name: "Loft", Rating: fptr(4.5),
	}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected shopping with rating rejected, got %v", err)
	}
	if _, err := NewTripItem(CreateItemParams{
		TripID: tripID, Category: CategoryShopping, Name: "Loft", PerCapita: &PerCapitaCost{Amount: 100, Currency: CurrencyJPY},
	}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected shopping with per_capita rejected, got %v", err)
	}

	// 3. Attraction item: allows per_capita, forbids backup_locations and rating
	if _, err := NewTripItem(CreateItemParams{
		TripID: tripID, Category: CategoryAttraction, Name: "清水寺",
		BackupLocations: []BackupLocation{{Name: "b", Lat: 35, Lng: 135}},
	}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected attraction with backup_locations rejected, got %v", err)
	}
	if _, err := NewTripItem(CreateItemParams{
		TripID: tripID, Category: CategoryAttraction, Name: "清水寺",
		PerCapita: &PerCapitaCost{Amount: 500, Currency: CurrencyJPY},
	}, dayOrder, now); err != nil {
		t.Fatalf("valid attraction with per_capita failed: %v", err)
	}

	// 4. Stay item: allows checkout_day_id, rating, policy times, nightly spend; forbids duration, closed_days, destination_location, per_capita
	nightlyMode := StaySpendNightly
	stay, err := NewTripItem(CreateItemParams{
		TripID:             tripID,
		Category:           CategoryStay,
		Name:               "Ace Hotel Kyoto",
		DayID:              &day1,
		CheckoutDayID:      &day3,
		PolicyCheckInTime:  "15:00",
		PolicyCheckOutTime: "12:00",
		Rating:             fptr(4.9),
		EstimatedSpend: &EstimatedSpend{
			Amount:         999, // must be reconciled to nightly sum 21000+25000=46000
			Currency:       CurrencyJPY,
			StayMode:       &nightlyMode,
			NightlyAmounts: []*float64{fptr(21000), fptr(25000)},
		},
	}, dayOrder, now)
	if err != nil {
		t.Fatalf("valid stay failed: %v", err)
	}
	if stay.EstimatedSpend().Amount != 46000 {
		t.Fatalf("expected nightly sum 46000, got %v", stay.EstimatedSpend().Amount)
	}
	// Stay forbids suggested_duration_min
	if _, err := NewTripItem(CreateItemParams{
		TripID: tripID, Category: CategoryStay, Name: "Hotel", SuggestedDurationMin: iptr(60),
	}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected stay with duration rejected, got %v", err)
	}
	// Stay rejects checkout_day_id before day_id or orphan checkout_day_id
	if _, err := NewTripItem(CreateItemParams{
		TripID: tripID, Category: CategoryStay, Name: "Hotel", DayID: &day3, CheckoutDayID: &day1,
	}, dayOrder, now); !errors.Is(err, ErrInvalidStayRange) {
		t.Fatalf("expected checkout before checkin rejected, got %v", err)
	}
	if _, err := NewTripItem(CreateItemParams{
		TripID: tripID, Category: CategoryStay, Name: "Hotel", CheckoutDayID: &day2,
	}, dayOrder, now); !errors.Is(err, ErrInvalidStayRange) {
		t.Fatalf("expected orphan checkout_day_id rejected, got %v", err)
	}

	// 5. Transport item: allows destination_location; forbids checkout_day_id, backup_locations, closed_days, rating, per_capita
	tr, err := NewTripItem(CreateItemParams{
		TripID:               tripID,
		Category:             CategoryTransport,
		Name:                 "新干线 东京→京都",
		MainLocation:         &ConfirmedLocation{Name: "东京站", Lat: 35.68, Lng: 139.76, Provider: "google", Timezone: "Asia/Tokyo"},
		DestinationLocation:  &ConfirmedLocation{Name: "京都站", Lat: 34.98, Lng: 135.75, Provider: "google", Timezone: "Asia/Tokyo"},
		PlannedStartTime:     "09:00",
		PlannedEndTime:       "11:15",
		SuggestedDurationMin: iptr(135),
	}, dayOrder, now)
	if err != nil {
		t.Fatalf("valid transport failed: %v", err)
	}
	if tr.DestinationLocation() == nil || tr.DestinationLocation().Name != "京都站" {
		t.Fatalf("unexpected transport destination: %+v", tr.DestinationLocation())
	}
	// Non-transport forbids destination_location
	if _, err := NewTripItem(CreateItemParams{
		TripID:              tripID,
		Category:            CategoryFood,
		Name:                "Bad Food",
		DestinationLocation: &ConfirmedLocation{Name: "X", Lat: 35, Lng: 135},
	}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected food with destination_location rejected, got %v", err)
	}
}

func TestTripItem_ApplyPatchThreeStateAndImmutableCategory(t *testing.T) {
	now := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	tripID := uuid.New()
	day1, day2 := uuid.New(), uuid.New()
	dayOrder := []uuid.UUID{day1, day2}

	item, err := NewTripItem(CreateItemParams{
		TripID:         tripID,
		Category:       CategoryFood,
		Name:           "麺屋 猪一",
		DayID:          &day1,
		Rating:         fptr(4.8),
		PerCapita:      &PerCapitaCost{Amount: 1800, Currency: CurrencyJPY},
		EstimatedSpend: &EstimatedSpend{Amount: 14000, Currency: CurrencyJPY},
		ContentBlocks:  json.RawMessage(`[{"id":"b1","type":"paragraph","text":"keep me"}]`),
	}, dayOrder, now)
	if err != nil {
		t.Fatalf("create food item: %v", err)
	}

	// Attempt to switch category -> ErrCategoryImmutable (30003)
	if err := item.ApplyPatch(ItemPatch{Category: Set(CategoryShopping)}, dayOrder, now.Add(time.Minute)); !errors.Is(err, ErrCategoryImmutable) {
		t.Fatalf("expected ErrCategoryImmutable, got %v", err)
	}
	// Passing the SAME category is a no-op allowed by idempotent clients
	if err := item.ApplyPatch(ItemPatch{
		Category:  Set(CategoryFood),
		Name:      Set("麺屋 猪一 本店"),
		PerCapita: Set[*PerCapitaCost](nil), // explicit null clears per_capita
		DayID:     Set[*uuid.UUID](nil),     // explicit null unschedules item
	}, dayOrder, now.Add(2*time.Minute)); err != nil {
		t.Fatalf("partial patch failed: %v", err)
	}
	if item.Name() != "麺屋 猪一 本店" || item.PerCapita() != nil || item.DayID() != nil {
		t.Fatalf("expected patched fields updated & cleared")
	}
	// Omitted fields (EstimatedSpend, Rating, ContentBlocks) remain intact!
	if item.EstimatedSpend() == nil || item.EstimatedSpend().Amount != 14000 || item.Rating() == nil || *item.Rating() != 4.8 {
		t.Fatalf("omitted fields were unexpectedly modified")
	}
	if string(item.ContentBlocks()) != `[{"id":"b1","type":"paragraph","text":"keep me"}]` {
		t.Fatalf("omitted content_blocks was modified: %s", string(item.ContentBlocks()))
	}
	if item.Version() != 2 {
		t.Fatalf("expected version incremented to 2, got %d", item.Version())
	}
}

func TestTripItem_TruncateStayForRemovedDaysAllBranches(t *testing.T) {
	now := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	tripID := uuid.New()
	d1, d2, d3, d4 := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	days4 := []uuid.UUID{d1, d2, d3, d4}
	nightlyMode := StaySpendNightly

	newStay := func(in, out *uuid.UUID, rates ...float64) *TripItem {
		ptrs := make([]*float64, len(rates))
		for i, r := range rates {
			v := r
			ptrs[i] = &v
		}
		it, err := NewTripItem(CreateItemParams{
			TripID:        tripID,
			Category:      CategoryStay,
			Name:          "Hotel",
			DayID:         in,
			CheckoutDayID: out,
			EstimatedSpend: &EstimatedSpend{
				Currency:       CurrencyJPY,
				StayMode:       &nightlyMode,
				NightlyAmounts: ptrs,
			},
		}, days4, now)
		if err != nil {
			t.Fatalf("create stay: %v", err)
		}
		return it
	}

	// 1. Delete middle day (d2) from d1..d4 (3 nights -> 2 nights)
	sMid := newStay(&d1, &d4, 20000, 21000, 22000)
	changed := sMid.TruncateStayForRemovedDays(days4, []uuid.UUID{d2}, now.Add(time.Minute))
	if !changed {
		t.Fatalf("expected middle-day deletion to mark stay changed")
	}
	if *sMid.DayID() != d1 || *sMid.CheckoutDayID() != d4 {
		t.Fatalf("expected endpoints d1..d4 preserved, got %v..%v", sMid.DayID(), sMid.CheckoutDayID())
	}
	if len(sMid.EstimatedSpend().NightlyAmounts) != 2 || sMid.EstimatedSpend().Amount != 41000 {
		t.Fatalf("expected 2 nights totaling 41000, got %+v", sMid.EstimatedSpend())
	}

	// 2. Delete check-in day (d1) from d1..d3 (2 nights -> 1 night d2..d3)
	sIn := newStay(&d1, &d3, 18000, 19000)
	if !sIn.TruncateStayForRemovedDays(days4, []uuid.UUID{d1}, now.Add(time.Minute)) {
		t.Fatalf("expected check-in deletion changed")
	}
	if *sIn.DayID() != d2 || *sIn.CheckoutDayID() != d3 || sIn.EstimatedSpend().Amount != 18000 {
		t.Fatalf("expected shifted to d2..d3 (18000), got %v..%v spend=%+v", sIn.DayID(), sIn.CheckoutDayID(), sIn.EstimatedSpend())
	}

	// 3. Delete check-out day (d3) from d1..d3 (2 nights -> 1 night d1..d2)
	sOut := newStay(&d1, &d3, 18000, 19000)
	if !sOut.TruncateStayForRemovedDays(days4, []uuid.UUID{d3}, now.Add(time.Minute)) {
		t.Fatalf("expected check-out deletion changed")
	}
	if *sOut.DayID() != d1 || *sOut.CheckoutDayID() != d2 || sOut.EstimatedSpend().Amount != 18000 {
		t.Fatalf("expected shifted to d1..d2 (18000), got %v..%v spend=%+v", sOut.DayID(), sOut.CheckoutDayID(), sOut.EstimatedSpend())
	}

	// 4. Delete single-day stay (d2 only) -> unscheduled
	sSingle := newStay(&d2, nil, 15000)
	if !sSingle.TruncateStayForRemovedDays(days4, []uuid.UUID{d2}, now.Add(time.Minute)) {
		t.Fatalf("expected single-day stay deletion changed")
	}
	if sSingle.DayID() != nil || sSingle.CheckoutDayID() != nil {
		t.Fatalf("expected unscheduled stay, got %v..%v", sSingle.DayID(), sSingle.CheckoutDayID())
	}

	// 5. Shrink days (remove d3, d4): stay on d3..d4 becomes unscheduled
	sTail := newStay(&d3, &d4, 25000)
	if !sTail.TruncateStayForRemovedDays(days4, []uuid.UUID{d3, d4}, now.Add(time.Minute)) {
		t.Fatalf("expected tail stay deletion changed")
	}
	if sTail.DayID() != nil || sTail.CheckoutDayID() != nil {
		t.Fatalf("expected tail stay unscheduled, got %v..%v", sTail.DayID(), sTail.CheckoutDayID())
	}

	// 6. Non-stay on removed day -> unscheduled; non-stay on surviving day -> untouched
	food, _ := NewTripItem(CreateItemParams{TripID: tripID, Category: CategoryFood, Name: "Ramen", DayID: &d3}, days4, now)
	if !food.TruncateStayForRemovedDays(days4, []uuid.UUID{d3}, now.Add(time.Minute)) || food.DayID() != nil {
		t.Fatalf("expected food on d3 unscheduled")
	}
	foodKeep, _ := NewTripItem(CreateItemParams{TripID: tripID, Category: CategoryFood, Name: "Cafe", DayID: &d1}, days4, now)
	if foodKeep.TruncateStayForRemovedDays(days4, []uuid.UUID{d3}, now.Add(time.Minute)) || *foodKeep.DayID() != d1 {
		t.Fatalf("expected food on d1 untouched")
	}
}

func TestTripDomain_ValueObjectEdgesRehydrationAndAllPatchFields(t *testing.T) {
	now := time.Date(2026, 12, 8, 9, 0, 0, 0, time.UTC)
	tripID := uuid.New()
	d1, d2 := uuid.New(), uuid.New()
	dayOrder := []uuid.UUID{d1, d2}

	// TripDay theme update & Rehydrate
	day, err := NewTripDay(tripID, 1, "四条河原町", now)
	if err != nil {
		t.Fatalf("NewTripDay failed: %v", err)
	}
	if err := day.UpdateTheme("锦市场", now.Add(time.Minute)); err != nil || day.ThemeTitle() != "锦市场" {
		t.Fatalf("UpdateTheme failed: %v", err)
	}
	if err := day.UpdateTheme(string(make([]rune, 85)), now); !errors.Is(err, ErrInvalidThemeTitle) {
		t.Fatalf("expected ErrInvalidThemeTitle for >80 runes, got %v", err)
	}
	if _, err := NewTripDay(tripID, 0, "", now); !errors.Is(err, ErrInvalidDaysCount) {
		t.Fatalf("expected ErrInvalidDaysCount")
	}
	rDay := RehydrateTripDay(day.ID(), tripID, 1, "锦市场", now, now)
	rTrip := RehydrateTrip(tripID, uuid.New(), "Kyoto", CurrencyJPY, fptr(100000), nil, 2, []*TripDay{rDay}, now, now)
	if rTrip.Version() != 2 || rTrip.CreatedAt().IsZero() || rTrip.UpdatedAt().IsZero() || rDay.TripID() != tripID || rDay.CreatedAt().IsZero() || rDay.UpdatedAt().IsZero() {
		t.Fatalf("unexpected rehydrated trip/day getters")
	}
	if _, err := rTrip.ApplyPartialUpdate(TripPatch{Title: Set("  ")}, now); !errors.Is(err, ErrInvalidTitle) {
		t.Fatalf("expected ErrInvalidTitle")
	}
	if _, err := rTrip.ApplyPartialUpdate(TripPatch{BudgetCurrency: Set(CurrencyCode("BTC"))}, now); !errors.Is(err, ErrInvalidCurrency) {
		t.Fatalf("expected ErrInvalidCurrency")
	}
	badDate := "2026/11/18"
	if _, err := rTrip.ApplyPartialUpdate(TripPatch{StartDate: Set(&badDate)}, now); !errors.Is(err, ErrInvalidStartDate) {
		t.Fatalf("expected ErrInvalidStartDate")
	}

	// Value object validation errors
	if _, err := ValidateLocation(&ConfirmedLocation{Lat: 91, Lng: 0}); !errors.Is(err, ErrInvalidLocation) {
		t.Fatalf("expected ErrInvalidLocation for lat>90")
	}
	if _, err := ValidateLocation(&ConfirmedLocation{Lat: 35, Lng: 135, Provider: "osm"}); !errors.Is(err, ErrInvalidLocation) {
		t.Fatalf("expected ErrInvalidLocation for invalid provider")
	}
	if _, err := ValidateOpenSlots([]TimeSlot{
		{Start: "09:00", End: "10:00"}, {Start: "10:00", End: "11:00"}, {Start: "11:00", End: "12:00"},
		{Start: "12:00", End: "13:00"}, {Start: "13:00", End: "14:00"}, {Start: "14:00", End: "15:00"},
		{Start: "15:00", End: "16:00"},
	}); !errors.Is(err, ErrInvalidOpenSlots) {
		t.Fatalf("expected >6 open slots rejected")
	}
	if _, err := ValidateOpenSlots([]TimeSlot{{Start: "25:00", End: "26:00"}}); !errors.Is(err, ErrInvalidOpenSlots) {
		t.Fatalf("expected invalid HH:MM rejected")
	}
	if _, err := ValidateOpenSlots([]TimeSlot{{Start: "09:00", End: ""}}); !errors.Is(err, ErrInvalidOpenSlots) {
		t.Fatalf("expected half-empty slot rejected")
	}
	if _, err := ValidateClosedDays([]int16{7}); !errors.Is(err, ErrInvalidClosedDays) {
		t.Fatalf("expected weekday 7 rejected")
	}
	cd, err := ValidateClosedDays([]int16{3, 1, 3})
	if err != nil || len(cd) != 2 || cd[0] != 1 || cd[1] != 3 {
		t.Fatalf("expected sorted deduped closed days, got %v err=%v", cd, err)
	}
	if _, err := ValidateRating(fptr(5.5)); !errors.Is(err, ErrInvalidRating) {
		t.Fatalf("expected rating > 5.0 rejected")
	}
	if _, err := ValidatePerCapita(CategoryFood, &PerCapitaCost{Amount: -1, Currency: CurrencyJPY}); !errors.Is(err, ErrInvalidPerCapita) {
		t.Fatalf("expected negative per_capita rejected")
	}
	badMode := StaySpendMode("weekly")
	if _, err := ValidateEstimatedSpend(CategoryStay, &EstimatedSpend{Amount: 100, Currency: CurrencyJPY, StayMode: &badMode}); !errors.Is(err, ErrInvalidSpend) {
		t.Fatalf("expected invalid stay mode rejected")
	}
	if _, err := ValidateEstimatedSpend(CategoryFood, &EstimatedSpend{Amount: -1, Currency: CurrencyJPY}); !errors.Is(err, ErrInvalidSpend) {
		t.Fatalf("expected negative spend rejected")
	}
	totalMode := StaySpendTotal
	if _, err := ValidateEstimatedSpend(CategoryFood, &EstimatedSpend{Amount: 100, Currency: CurrencyJPY, StayMode: &totalMode}); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected stay_mode on food rejected")
	}

	// SyncNightlySpendForNights expand & nil-passthrough
	if SyncNightlySpendForNights(nil, 2) != nil {
		t.Fatalf("expected nil spend passthrough")
	}
	nightlyMode := StaySpendNightly
	expanded := SyncNightlySpendForNights(&EstimatedSpend{
		Amount: 20000, Currency: CurrencyJPY, StayMode: &nightlyMode, NightlyAmounts: []*float64{fptr(20000)},
	}, 3)
	if len(expanded.NightlyAmounts) != 3 || expanded.Amount != 60000 {
		t.Fatalf("expected nightly expand to 3 nights totaling 60000, got %+v", expanded)
	}

	// BackupLocations limit > 10 & shopping rating forbidden
	if _, err := ValidateBackupLocations(CategoryShopping, []BackupLocation{{Name: "s", Lat: 35, Lng: 135, Rating: fptr(4.0)}}); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected rating on shopping backup rejected")
	}
	var eleven []BackupLocation
	for range 11 {
		eleven = append(eleven, BackupLocation{Name: "b", Lat: 35, Lng: 135})
	}
	if _, err := ValidateBackupLocations(CategoryFood, eleven); !errors.Is(err, ErrInvalidBackupLocs) {
		t.Fatalf("expected >10 backups rejected")
	}

	// ApplyPatch across all fields + ReferencedMediaIDs + RehydrateTripItem
	coverID := uuid.New()
	bodyImgID := uuid.New()
	blocks := json.RawMessage(`[{"id":"1","type":"image","imageId":"` + bodyImgID.String() + `"}]`)

	tr, err := NewTripItem(CreateItemParams{TripID: tripID, Category: CategoryTransport, Name: "JR"}, dayOrder, now)
	if err != nil {
		t.Fatalf("create transport: %v", err)
	}
	if err := tr.ApplyPatch(ItemPatch{
		MainLocation:         Set(&ConfirmedLocation{Name: "Tokyo", Lat: 35.68, Lng: 139.76, Provider: "google"}),
		DestinationLocation:  Set(&ConfirmedLocation{Name: "Kyoto", Lat: 34.98, Lng: 135.75, Provider: "google"}),
		OpenSlots:            Set([]TimeSlot{{Start: "06:00", End: "23:00"}}),
		PlannedStartTime:     Set("09:00"),
		PlannedEndTime:       Set("11:15"),
		SuggestedDurationMin: Set(iptr(135)),
		EstimatedSpend:       Set(&EstimatedSpend{Amount: 14170, Currency: CurrencyJPY}),
		CoverMediaID:         Set(&coverID),
		ContentBlocks:        Set(blocks),
	}, dayOrder, now.Add(time.Minute)); err != nil {
		t.Fatalf("transport full patch failed: %v", err)
	}
	mediaIDs := tr.ReferencedMediaIDs()
	if len(mediaIDs) != 2 {
		t.Fatalf("expected 2 referenced media IDs (cover + body image), got %v", mediaIDs)
	}

	stay, _ := NewTripItem(CreateItemParams{TripID: tripID, Category: CategoryStay, Name: "Inn", DayID: &d1}, dayOrder, now)
	if err := stay.ApplyPatch(ItemPatch{
		CheckoutDayID:      Set(&d2),
		PolicyCheckInTime:  Set("15:00"),
		PolicyCheckOutTime: Set("11:00"),
		Rating:             Set(fptr(4.5)),
	}, dayOrder, now.Add(time.Minute)); err != nil {
		t.Fatalf("stay patch failed: %v", err)
	}
	// Invalid patch rejections
	if err := stay.ApplyPatch(ItemPatch{SuggestedDurationMin: Set(iptr(30))}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected stay duration patch rejected")
	}
	if err := stay.ApplyPatch(ItemPatch{ClosedDays: Set([]int16{1})}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected stay closed_days patch rejected")
	}
	if err := tr.ApplyPatch(ItemPatch{PolicyCheckInTime: Set("15:00")}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected non-stay policyCheckInTime rejected")
	}
	if err := tr.ApplyPatch(ItemPatch{PolicyCheckOutTime: Set("11:00")}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected non-stay policyCheckOutTime rejected")
	}
	if err := tr.ApplyPatch(ItemPatch{Rating: Set(fptr(4.0))}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
		t.Fatalf("expected transport rating rejected")
	}

	rehydrated := RehydrateTripItem(
		tr.ID(), tr.TripID(), tr.Category(), tr.Name(), tr.DayID(), tr.CheckoutDayID(),
		tr.MainLocation(), tr.DestinationLocation(), nil, nil,
		tr.PolicyCheckInTime(), tr.PolicyCheckOutTime(), tr.PlannedStartTime(), tr.PlannedEndTime(),
		tr.SuggestedDurationMin(), tr.Rating(), tr.PerCapita(), tr.EstimatedSpend(),
		nil, tr.CoverMediaID(), nil, tr.Version(), tr.CreatedAt(), tr.UpdatedAt(),
	)
	if rehydrated.TripID() != tripID || len(rehydrated.OpenSlots()) != 0 || len(rehydrated.ClosedDays()) != 0 ||
		len(rehydrated.BackupLocations()) != 0 || string(rehydrated.ContentBlocks()) != "[]" ||
		rehydrated.CoverMediaID() == nil || rehydrated.CreatedAt().IsZero() || rehydrated.UpdatedAt().IsZero() {
		t.Fatalf("unexpected rehydrated item getters")
	}
}

func TestTripItem_MultiDayTransportRangeAndDayDeletion(t *testing.T) {
	now := time.Date(2026, 12, 9, 10, 0, 0, 0, time.UTC)
	tripID := uuid.New()
	d1, d2, d3 := uuid.New(), uuid.New(), uuid.New()
	dayOrder := []uuid.UUID{d1, d2, d3}

	// Transport allows cross-day departure -> arrival span via checkout_day_id
	tr, err := NewTripItem(CreateItemParams{
		TripID:        tripID,
		Category:      CategoryTransport,
		Name:          "夜航 MU511",
		DayID:         &d1,
		CheckoutDayID: &d3,
	}, dayOrder, now)
	if err != nil {
		t.Fatalf("expected multi-day transport accepted, got %v", err)
	}
	if tr.DayID() == nil || *tr.DayID() != d1 || tr.CheckoutDayID() == nil || *tr.CheckoutDayID() != d3 {
		t.Fatalf("unexpected transport span: %v..%v", tr.DayID(), tr.CheckoutDayID())
	}

	// Transport rejects arrival day before departure day or orphan end day
	if _, err := NewTripItem(CreateItemParams{
		TripID: tripID, Category: CategoryTransport, Name: "Bad Order", DayID: &d3, CheckoutDayID: &d1,
	}, dayOrder, now); !errors.Is(err, ErrInvalidStayRange) {
		t.Fatalf("expected reversed transport range rejected, got %v", err)
	}
	if _, err := NewTripItem(CreateItemParams{
		TripID: tripID, Category: CategoryTransport, Name: "Orphan End", CheckoutDayID: &d2,
	}, dayOrder, now); !errors.Is(err, ErrInvalidStayRange) {
		t.Fatalf("expected orphan transport end day rejected, got %v", err)
	}

	// Non-range categories (food / shopping / attraction) strictly reject checkout_day_id
	for _, cat := range []Category{CategoryFood, CategoryShopping, CategoryAttraction} {
		if _, err := NewTripItem(CreateItemParams{
			TripID: tripID, Category: cat, Name: "Single Day Only", DayID: &d1, CheckoutDayID: &d2,
		}, dayOrder, now); !errors.Is(err, ErrCategoryFieldInvalid) {
			t.Fatalf("expected %s with checkout_day_id rejected, got %v", cat, err)
		}
	}

	// Deleting arrival day d3 narrows d1..d3 transport to d1..d2
	if !tr.TruncateStayForRemovedDays(dayOrder, []uuid.UUID{d3}, now.Add(time.Minute)) {
		t.Fatalf("expected transport modified on d3 removal")
	}
	if tr.DayID() == nil || *tr.DayID() != d1 || tr.CheckoutDayID() == nil || *tr.CheckoutDayID() != d2 {
		t.Fatalf("expected transport narrowed to d1..d2, got %v..%v", tr.DayID(), tr.CheckoutDayID())
	}

	// Deleting d2 collapses d1..d2 transport to single-day d1 (checkout_day_id = nil)
	if !tr.TruncateStayForRemovedDays([]uuid.UUID{d1, d2}, []uuid.UUID{d2}, now.Add(2*time.Minute)) {
		t.Fatalf("expected transport modified on d2 removal")
	}
	if tr.DayID() == nil || *tr.DayID() != d1 || tr.CheckoutDayID() != nil {
		t.Fatalf("expected transport collapsed to single-day d1 with nil end, got %v..%v", tr.DayID(), tr.CheckoutDayID())
	}
}
