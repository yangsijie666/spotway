package trip

import (
	"encoding/json"
	"strings"
	"time"

	"github.com/google/uuid"
)

type TripItem struct {
	id                   uuid.UUID
	tripID               uuid.UUID
	category             Category
	name                 string
	dayID                *uuid.UUID
	checkoutDayID        *uuid.UUID
	mainLocation         *ConfirmedLocation
	destinationLocation  *ConfirmedLocation
	openSlots            []TimeSlot
	closedDays           []int16
	policyCheckInTime    string
	policyCheckOutTime   string
	plannedStartTime     string
	plannedEndTime       string
	suggestedDurationMin *int
	rating               *float64
	perCapita            *PerCapitaCost
	estimatedSpend       *EstimatedSpend
	backupLocations      []BackupLocation
	coverMediaID         *uuid.UUID
	contentBlocks        json.RawMessage
	version              int
	createdAt            time.Time
	updatedAt            time.Time
}

type CreateItemParams struct {
	ID                   *uuid.UUID
	TripID               uuid.UUID
	Category             Category
	Name                 string
	DayID                *uuid.UUID
	CheckoutDayID        *uuid.UUID
	MainLocation         *ConfirmedLocation
	DestinationLocation  *ConfirmedLocation
	OpenSlots            []TimeSlot
	ClosedDays           []int16
	PolicyCheckInTime    string
	PolicyCheckOutTime   string
	PlannedStartTime     string
	PlannedEndTime       string
	SuggestedDurationMin *int
	Rating               *float64
	PerCapita            *PerCapitaCost
	EstimatedSpend       *EstimatedSpend
	BackupLocations      []BackupLocation
	CoverMediaID         *uuid.UUID
	ContentBlocks        json.RawMessage
}

func NewTripItem(p CreateItemParams, dayOrder []uuid.UUID, now time.Time) (*TripItem, error) {
	cat, err := ParseCategory(string(p.Category))
	if err != nil {
		return nil, err
	}
	name := strings.TrimSpace(p.Name)
	if name == "" || len([]rune(name)) > 120 {
		return nil, ErrInvalidItemName
	}

	if err := validateDayAssignment(cat, p.DayID, p.CheckoutDayID, dayOrder); err != nil {
		return nil, err
	}

	mainLoc, err := ValidateLocation(p.MainLocation)
	if err != nil {
		return nil, err
	}

	var destLoc *ConfirmedLocation
	if p.DestinationLocation != nil {
		if !cat.IsTransport() {
			return nil, ErrCategoryFieldInvalid
		}
		destLoc, err = ValidateLocation(p.DestinationLocation)
		if err != nil {
			return nil, err
		}
	}

	openSlots, err := ValidateOpenSlots(p.OpenSlots)
	if err != nil {
		return nil, err
	}

	if len(p.ClosedDays) > 0 && !cat.SupportsClosedDays() {
		return nil, ErrCategoryFieldInvalid
	}
	closedDays, err := ValidateClosedDays(p.ClosedDays)
	if err != nil {
		return nil, err
	}

	policyIn, err := ValidateTimeHHMM(p.PolicyCheckInTime)
	if err != nil {
		return nil, err
	}
	policyOut, err := ValidateTimeHHMM(p.PolicyCheckOutTime)
	if err != nil {
		return nil, err
	}
	if !cat.IsStay() && (policyIn != "" || policyOut != "") {
		return nil, ErrCategoryFieldInvalid
	}

	plannedStart, err := ValidateTimeHHMM(p.PlannedStartTime)
	if err != nil {
		return nil, err
	}
	plannedEnd, err := ValidateTimeHHMM(p.PlannedEndTime)
	if err != nil {
		return nil, err
	}

	var dur *int
	if p.SuggestedDurationMin != nil {
		if cat.IsStay() {
			return nil, ErrCategoryFieldInvalid
		}
		if *p.SuggestedDurationMin <= 0 {
			return nil, ErrInvalidDuration
		}
		d := *p.SuggestedDurationMin
		dur = &d
	}

	if p.Rating != nil && !cat.SupportsRating() {
		return nil, ErrCategoryFieldInvalid
	}
	rating, err := ValidateRating(p.Rating)
	if err != nil {
		return nil, err
	}

	perCapita, err := ValidatePerCapita(cat, p.PerCapita)
	if err != nil {
		return nil, err
	}

	spend, err := ValidateEstimatedSpend(cat, p.EstimatedSpend)
	if err != nil {
		return nil, err
	}

	backups, err := ValidateBackupLocations(cat, p.BackupLocations)
	if err != nil {
		return nil, err
	}

	blocks, err := normalizeContentBlocks(p.ContentBlocks)
	if err != nil {
		return nil, err
	}

	id := newV7OrV4()
	if p.ID != nil && *p.ID != uuid.Nil {
		id = *p.ID
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	utcNow := now.UTC()

	return &TripItem{
		id:                   id,
		tripID:               p.TripID,
		category:             cat,
		name:                 name,
		dayID:                cloneUUIDPtr(p.DayID),
		checkoutDayID:        cloneUUIDPtr(p.CheckoutDayID),
		mainLocation:         mainLoc,
		destinationLocation:  destLoc,
		openSlots:            openSlots,
		closedDays:           closedDays,
		policyCheckInTime:    policyIn,
		policyCheckOutTime:   policyOut,
		plannedStartTime:     plannedStart,
		plannedEndTime:       plannedEnd,
		suggestedDurationMin: dur,
		rating:               rating,
		perCapita:            perCapita,
		estimatedSpend:       spend,
		backupLocations:      backups,
		coverMediaID:         cloneUUIDPtr(p.CoverMediaID),
		contentBlocks:        blocks,
		version:              1,
		createdAt:            utcNow,
		updatedAt:            utcNow,
	}, nil
}

func RehydrateTripItem(
	id, tripID uuid.UUID,
	category Category,
	name string,
	dayID, checkoutDayID *uuid.UUID,
	mainLocation, destinationLocation *ConfirmedLocation,
	openSlots []TimeSlot,
	closedDays []int16,
	policyIn, policyOut, plannedStart, plannedEnd string,
	suggestedDurationMin *int,
	rating *float64,
	perCapita *PerCapitaCost,
	estimatedSpend *EstimatedSpend,
	backupLocations []BackupLocation,
	coverMediaID *uuid.UUID,
	contentBlocks json.RawMessage,
	version int,
	createdAt, updatedAt time.Time,
) *TripItem {
	if openSlots == nil {
		openSlots = []TimeSlot{}
	}
	if closedDays == nil {
		closedDays = []int16{}
	}
	if backupLocations == nil {
		backupLocations = []BackupLocation{}
	}
	if len(contentBlocks) == 0 {
		contentBlocks = json.RawMessage("[]")
	}
	return &TripItem{
		id:                   id,
		tripID:               tripID,
		category:             category,
		name:                 name,
		dayID:                cloneUUIDPtr(dayID),
		checkoutDayID:        cloneUUIDPtr(checkoutDayID),
		mainLocation:         mainLocation,
		destinationLocation:  destinationLocation,
		openSlots:            openSlots,
		closedDays:           closedDays,
		policyCheckInTime:    policyIn,
		policyCheckOutTime:   policyOut,
		plannedStartTime:     plannedStart,
		plannedEndTime:       plannedEnd,
		suggestedDurationMin: suggestedDurationMin,
		rating:               rating,
		perCapita:            perCapita,
		estimatedSpend:       estimatedSpend,
		backupLocations:      backupLocations,
		coverMediaID:         cloneUUIDPtr(coverMediaID),
		contentBlocks:        contentBlocks,
		version:              version,
		createdAt:            createdAt.UTC(),
		updatedAt:            updatedAt.UTC(),
	}
}

func validateDayAssignment(cat Category, dayID, checkoutDayID *uuid.UUID, dayOrder []uuid.UUID) error {
	if checkoutDayID != nil {
		if !cat.SupportsMultiDayRange() {
			return ErrCategoryFieldInvalid
		}
		if dayID == nil {
			return ErrInvalidStayRange
		}
	}
	if dayID == nil {
		return nil
	}
	inIdx := indexOfUUID(dayOrder, *dayID)
	if inIdx < 0 {
		return ErrDayNotFound
	}
	if checkoutDayID != nil {
		outIdx := indexOfUUID(dayOrder, *checkoutDayID)
		if outIdx < 0 {
			return ErrDayNotFound
		}
		if outIdx < inIdx {
			return ErrInvalidStayRange
		}
	}
	return nil
}

func indexOfUUID(list []uuid.UUID, target uuid.UUID) int {
	for i, id := range list {
		if id == target {
			return i
		}
	}
	return -1
}

func cloneUUIDPtr(p *uuid.UUID) *uuid.UUID {
	if p == nil {
		return nil
	}
	v := *p
	return &v
}

func normalizeContentBlocks(raw json.RawMessage) (json.RawMessage, error) {
	trimmed := strings.TrimSpace(string(raw))
	if trimmed == "" || trimmed == "null" {
		return json.RawMessage("[]"), nil
	}
	var arr []json.RawMessage
	if err := json.Unmarshal([]byte(trimmed), &arr); err != nil {
		return nil, ErrInvalidItemName
	}
	return json.RawMessage(trimmed), nil
}

func (i *TripItem) ID() uuid.UUID                           { return i.id }
func (i *TripItem) TripID() uuid.UUID                       { return i.tripID }
func (i *TripItem) Category() Category                      { return i.category }
func (i *TripItem) Name() string                            { return i.name }
func (i *TripItem) DayID() *uuid.UUID                       { return cloneUUIDPtr(i.dayID) }
func (i *TripItem) CheckoutDayID() *uuid.UUID               { return cloneUUIDPtr(i.checkoutDayID) }
func (i *TripItem) MainLocation() *ConfirmedLocation        { return i.mainLocation }
func (i *TripItem) DestinationLocation() *ConfirmedLocation { return i.destinationLocation }
func (i *TripItem) OpenSlots() []TimeSlot                   { return i.openSlots }
func (i *TripItem) ClosedDays() []int16                     { return i.closedDays }
func (i *TripItem) PolicyCheckInTime() string               { return i.policyCheckInTime }
func (i *TripItem) PolicyCheckOutTime() string              { return i.policyCheckOutTime }
func (i *TripItem) PlannedStartTime() string                { return i.plannedStartTime }
func (i *TripItem) PlannedEndTime() string                  { return i.plannedEndTime }
func (i *TripItem) SuggestedDurationMin() *int              { return i.suggestedDurationMin }
func (i *TripItem) Rating() *float64                        { return i.rating }
func (i *TripItem) PerCapita() *PerCapitaCost               { return i.perCapita }
func (i *TripItem) EstimatedSpend() *EstimatedSpend         { return i.estimatedSpend }
func (i *TripItem) BackupLocations() []BackupLocation       { return i.backupLocations }
func (i *TripItem) CoverMediaID() *uuid.UUID                { return cloneUUIDPtr(i.coverMediaID) }
func (i *TripItem) ContentBlocks() json.RawMessage          { return i.contentBlocks }
func (i *TripItem) Version() int                            { return i.version }
func (i *TripItem) CreatedAt() time.Time                    { return i.createdAt }
func (i *TripItem) UpdatedAt() time.Time                    { return i.updatedAt }

type ItemPatch struct {
	Category             Optional[Category]
	Name                 Optional[string]
	DayID                Optional[*uuid.UUID]
	CheckoutDayID        Optional[*uuid.UUID]
	MainLocation         Optional[*ConfirmedLocation]
	DestinationLocation  Optional[*ConfirmedLocation]
	OpenSlots            Optional[[]TimeSlot]
	ClosedDays           Optional[[]int16]
	PolicyCheckInTime    Optional[string]
	PolicyCheckOutTime   Optional[string]
	PlannedStartTime     Optional[string]
	PlannedEndTime       Optional[string]
	SuggestedDurationMin Optional[*int]
	Rating               Optional[*float64]
	PerCapita            Optional[*PerCapitaCost]
	EstimatedSpend       Optional[*EstimatedSpend]
	BackupLocations      Optional[[]BackupLocation]
	CoverMediaID         Optional[*uuid.UUID]
	ContentBlocks        Optional[json.RawMessage]
}

func (i *TripItem) ApplyPatch(p ItemPatch, dayOrder []uuid.UUID, now time.Time) error {
	if p.Category.IsSet {
		nextCat, err := ParseCategory(string(p.Category.Value))
		if err != nil {
			return err
		}
		if nextCat != i.category {
			return ErrCategoryImmutable
		}
	}

	nextName := i.name
	if p.Name.IsSet {
		trimmed := strings.TrimSpace(p.Name.Value)
		if trimmed == "" || len([]rune(trimmed)) > 120 {
			return ErrInvalidItemName
		}
		nextName = trimmed
	}

	nextDayID := cloneUUIDPtr(i.dayID)
	nextCheckoutDayID := cloneUUIDPtr(i.checkoutDayID)
	if p.DayID.IsSet {
		nextDayID = cloneUUIDPtr(p.DayID.Value)
		// Unscheduling a stay also clears checkout_day_id unless explicitly set (which fails validation)
		if nextDayID == nil && !p.CheckoutDayID.IsSet {
			nextCheckoutDayID = nil
		}
	}
	if p.CheckoutDayID.IsSet {
		nextCheckoutDayID = cloneUUIDPtr(p.CheckoutDayID.Value)
	}
	if p.DayID.IsSet || p.CheckoutDayID.IsSet {
		if err := validateDayAssignment(i.category, nextDayID, nextCheckoutDayID, dayOrder); err != nil {
			return err
		}
	}

	nextMainLoc := i.mainLocation
	if p.MainLocation.IsSet {
		loc, err := ValidateLocation(p.MainLocation.Value)
		if err != nil {
			return err
		}
		nextMainLoc = loc
	}

	nextDestLoc := i.destinationLocation
	if p.DestinationLocation.IsSet {
		if p.DestinationLocation.Value != nil && !i.category.IsTransport() {
			return ErrCategoryFieldInvalid
		}
		loc, err := ValidateLocation(p.DestinationLocation.Value)
		if err != nil {
			return err
		}
		nextDestLoc = loc
	}

	nextOpenSlots := i.openSlots
	if p.OpenSlots.IsSet {
		slots, err := ValidateOpenSlots(p.OpenSlots.Value)
		if err != nil {
			return err
		}
		nextOpenSlots = slots
	}

	nextClosedDays := i.closedDays
	if p.ClosedDays.IsSet {
		if len(p.ClosedDays.Value) > 0 && !i.category.SupportsClosedDays() {
			return ErrCategoryFieldInvalid
		}
		days, err := ValidateClosedDays(p.ClosedDays.Value)
		if err != nil {
			return err
		}
		nextClosedDays = days
	}

	nextPolicyIn := i.policyCheckInTime
	if p.PolicyCheckInTime.IsSet {
		v, err := ValidateTimeHHMM(p.PolicyCheckInTime.Value)
		if err != nil {
			return err
		}
		if v != "" && !i.category.IsStay() {
			return ErrCategoryFieldInvalid
		}
		nextPolicyIn = v
	}

	nextPolicyOut := i.policyCheckOutTime
	if p.PolicyCheckOutTime.IsSet {
		v, err := ValidateTimeHHMM(p.PolicyCheckOutTime.Value)
		if err != nil {
			return err
		}
		if v != "" && !i.category.IsStay() {
			return ErrCategoryFieldInvalid
		}
		nextPolicyOut = v
	}

	nextStart := i.plannedStartTime
	if p.PlannedStartTime.IsSet {
		v, err := ValidateTimeHHMM(p.PlannedStartTime.Value)
		if err != nil {
			return err
		}
		nextStart = v
	}

	nextEnd := i.plannedEndTime
	if p.PlannedEndTime.IsSet {
		v, err := ValidateTimeHHMM(p.PlannedEndTime.Value)
		if err != nil {
			return err
		}
		nextEnd = v
	}

	nextDur := i.suggestedDurationMin
	if p.SuggestedDurationMin.IsSet {
		if p.SuggestedDurationMin.Value == nil {
			nextDur = nil
		} else {
			if i.category.IsStay() {
				return ErrCategoryFieldInvalid
			}
			if *p.SuggestedDurationMin.Value <= 0 {
				return ErrInvalidDuration
			}
			d := *p.SuggestedDurationMin.Value
			nextDur = &d
		}
	}

	nextRating := i.rating
	if p.Rating.IsSet {
		if p.Rating.Value != nil && !i.category.SupportsRating() {
			return ErrCategoryFieldInvalid
		}
		r, err := ValidateRating(p.Rating.Value)
		if err != nil {
			return err
		}
		nextRating = r
	}

	nextPerCapita := i.perCapita
	if p.PerCapita.IsSet {
		pc, err := ValidatePerCapita(i.category, p.PerCapita.Value)
		if err != nil {
			return err
		}
		nextPerCapita = pc
	}

	nextSpend := i.estimatedSpend
	if p.EstimatedSpend.IsSet {
		sp, err := ValidateEstimatedSpend(i.category, p.EstimatedSpend.Value)
		if err != nil {
			return err
		}
		nextSpend = sp
	}

	nextBackups := i.backupLocations
	if p.BackupLocations.IsSet {
		bks, err := ValidateBackupLocations(i.category, p.BackupLocations.Value)
		if err != nil {
			return err
		}
		nextBackups = bks
	}

	nextCover := cloneUUIDPtr(i.coverMediaID)
	if p.CoverMediaID.IsSet {
		nextCover = cloneUUIDPtr(p.CoverMediaID.Value)
	}

	nextBlocks := i.contentBlocks
	if p.ContentBlocks.IsSet {
		blk, err := normalizeContentBlocks(p.ContentBlocks.Value)
		if err != nil {
			return err
		}
		nextBlocks = blk
	}

	if now.IsZero() {
		now = time.Now().UTC()
	}

	i.name = nextName
	i.dayID = nextDayID
	i.checkoutDayID = nextCheckoutDayID
	i.mainLocation = nextMainLoc
	i.destinationLocation = nextDestLoc
	i.openSlots = nextOpenSlots
	i.closedDays = nextClosedDays
	i.policyCheckInTime = nextPolicyIn
	i.policyCheckOutTime = nextPolicyOut
	i.plannedStartTime = nextStart
	i.plannedEndTime = nextEnd
	i.suggestedDurationMin = nextDur
	i.rating = nextRating
	i.perCapita = nextPerCapita
	i.estimatedSpend = nextSpend
	i.backupLocations = nextBackups
	i.coverMediaID = nextCover
	i.contentBlocks = nextBlocks
	i.version++
	i.updatedAt = now.UTC()
	return nil
}

// TruncateStayForRemovedDays adjusts an item's scheduling and stay nightly spend when one or more days are removed.
// Returns true if the item was modified and needs persistence.
func (i *TripItem) TruncateStayForRemovedDays(oldDayOrder []uuid.UUID, removedDayIDs []uuid.UUID, now time.Time) bool {
	if i.dayID == nil || len(removedDayIDs) == 0 {
		return false
	}
	removed := make(map[uuid.UUID]struct{}, len(removedDayIDs))
	for _, id := range removedDayIDs {
		removed[id] = struct{}{}
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}

	if !i.category.SupportsMultiDayRange() {
		if _, gone := removed[*i.dayID]; !gone {
			return false
		}
		i.dayID = nil
		i.version++
		i.updatedAt = now.UTC()
		return true
	}

	inIdx := indexOfUUID(oldDayOrder, *i.dayID)
	if inIdx < 0 {
		if _, gone := removed[*i.dayID]; gone {
			i.dayID = nil
			i.checkoutDayID = nil
			i.version++
			i.updatedAt = now.UTC()
			return true
		}
		return false
	}

	outIdx := inIdx
	if i.checkoutDayID != nil {
		if idx := indexOfUUID(oldDayOrder, *i.checkoutDayID); idx >= inIdx {
			outIdx = idx
		}
	}

	// Check whether any day in [inIdx..outIdx] was removed
	anyRemoved := false
	surviving := make([]uuid.UUID, 0, outIdx-inIdx+1)
	for idx := inIdx; idx <= outIdx; idx++ {
		dayID := oldDayOrder[idx]
		if _, gone := removed[dayID]; gone {
			anyRemoved = true
		} else {
			surviving = append(surviving, dayID)
		}
	}
	if !anyRemoved {
		return false
	}

	if len(surviving) == 0 {
		i.dayID = nil
		i.checkoutDayID = nil
		i.version++
		i.updatedAt = now.UTC()
		return true
	}

	nextIn := surviving[0]
	var nextOut *uuid.UUID
	if i.checkoutDayID != nil {
		last := surviving[len(surviving)-1]
		if i.category.IsStay() || last != nextIn {
			nextOut = &last
		}
	}

	i.dayID = &nextIn
	i.checkoutDayID = nextOut
	if i.category.IsStay() {
		nextNights := len(surviving) - 1
		if nextNights < 1 {
			nextNights = 1
		}
		i.estimatedSpend = SyncNightlySpendForNights(i.estimatedSpend, nextNights)
	}
	i.version++
	i.updatedAt = now.UTC()
	return true
}

// ReferencedMediaIDs extracts all media UUIDs referenced by cover_media_id and image blocks in content_blocks.
func (i *TripItem) ReferencedMediaIDs() []uuid.UUID {
	seen := make(map[uuid.UUID]struct{})
	var ids []uuid.UUID
	add := func(id uuid.UUID) {
		if id == uuid.Nil {
			return
		}
		if _, ok := seen[id]; ok {
			return
		}
		seen[id] = struct{}{}
		ids = append(ids, id)
	}

	if i.coverMediaID != nil {
		add(*i.coverMediaID)
	}
	if len(i.contentBlocks) > 0 {
		var blocks []struct {
			Type    string `json:"type"`
			ImageID string `json:"imageId"`
		}
		if json.Unmarshal(i.contentBlocks, &blocks) == nil {
			for _, b := range blocks {
				if b.Type == "image" && b.ImageID != "" {
					if parsed, err := uuid.Parse(b.ImageID); err == nil {
						add(parsed)
					}
				}
			}
		}
	}
	return ids
}
