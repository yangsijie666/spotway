package trip

import (
	"context"
	"encoding/json"
	"time"

	"github.com/google/uuid"
	domainMedia "github.com/yangsijie666/spotway/backend/internal/domain/media"
	domainPlace "github.com/yangsijie666/spotway/backend/internal/domain/place"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/trip"
)

const tripMediaPresignTTL = 6 * time.Hour

type TripDTO struct {
	ID             string              `json:"id"`
	Title          string              `json:"title"`
	BudgetCurrency domain.CurrencyCode `json:"budget_currency"`
	BudgetAmount   *float64            `json:"budget_amount"`
	StartDate      *string             `json:"start_date"`
	Version        int                 `json:"version"`
}

type TripDayDTO struct {
	ID         string `json:"id"`
	DayNumber  int    `json:"day_number"`
	ThemeTitle string `json:"theme_title"`
}

type TripItemDTO struct {
	ID                   string                    `json:"id"`
	Category             domain.Category           `json:"category"`
	Name                 string                    `json:"name"`
	DayID                *string                   `json:"day_id"`
	CheckoutDayID        *string                   `json:"checkout_day_id"`
	MainLocation         *domain.ConfirmedLocation `json:"main_location"`
	DestinationLocation  *domain.ConfirmedLocation `json:"destination_location"`
	OpenSlots            []domain.TimeSlot         `json:"open_slots"`
	ClosedDays           []int16                   `json:"closed_days"`
	PolicyCheckInTime    string                    `json:"policy_check_in_time"`
	PolicyCheckOutTime   string                    `json:"policy_check_out_time"`
	PlannedStartTime     string                    `json:"planned_start_time"`
	PlannedEndTime       string                    `json:"planned_end_time"`
	SuggestedDurationMin *int                      `json:"suggested_duration_min"`
	Rating               *float64                  `json:"rating"`
	PerCapita            *domain.PerCapitaCost     `json:"per_capita"`
	EstimatedSpend       *domain.EstimatedSpend    `json:"estimated_spend"`
	BackupLocations      []domain.BackupLocation   `json:"backup_locations"`
	CoverMediaID         *string                   `json:"cover_media_id"`
	ContentBlocks        json.RawMessage           `json:"content_blocks"`
	Version              int                       `json:"version"`
	CreatedAt            string                    `json:"created_at"`
	UpdatedAt            string                    `json:"updated_at"`
}

type AffectedItemDTO struct {
	ID             string                 `json:"id"`
	DayID          *string                `json:"day_id"`
	CheckoutDayID  *string                `json:"checkout_day_id"`
	EstimatedSpend *domain.EstimatedSpend `json:"estimated_spend"`
	Version        int                    `json:"version"`
}

type TripAggregateDTO struct {
	Trip      TripDTO           `json:"trip"`
	Days      []TripDayDTO      `json:"days"`
	Items     []TripItemDTO     `json:"items"`
	MediaURLs map[string]string `json:"media_urls"`
}

type UpdateTripResultDTO struct {
	Trip          TripDTO           `json:"trip"`
	Days          []TripDayDTO      `json:"days"`
	AffectedItems []AffectedItemDTO `json:"affected_items"`
}

type DeleteDayResultDTO struct {
	DeletedDayID  string            `json:"deleted_day_id"`
	AffectedItems []AffectedItemDTO `json:"affected_items"`
	Days          []TripDayDTO      `json:"days"`
}

type BatchScheduleResultDTO struct {
	AffectedItems []AffectedItemDTO `json:"affected_items"`
}

type Service struct {
	repo      domain.TripRepository
	mediaRepo domainMedia.MediaRepository
	store     domainMedia.ObjectStore
	tz        domainPlace.TimezoneResolver
	now       func() time.Time
}

func NewService(
	repo domain.TripRepository,
	mediaRepo domainMedia.MediaRepository,
	store domainMedia.ObjectStore,
	tz domainPlace.TimezoneResolver,
) *Service {
	return &Service{
		repo:      repo,
		mediaRepo: mediaRepo,
		store:     store,
		tz:        tz,
		now:       func() time.Time { return time.Now().UTC() },
	}
}

func (s *Service) GetTripAggregate(ctx context.Context, ownerUserID uuid.UUID) (TripAggregateDTO, error) {
	agg, err := s.repo.LoadTripAggregateReadOnly(ctx, ownerUserID)
	if err != nil {
		return TripAggregateDTO{}, err
	}

	mediaURLs := make(map[string]string)
	if s.mediaRepo != nil && s.store != nil {
		assets, err := s.mediaRepo.ListTripAssets(ctx, agg.Trip.ID())
		if err != nil {
			return TripAggregateDTO{}, err
		}
		for _, a := range assets {
			if url, err := s.store.PresignGetURL(ctx, a.StorageKey(), tripMediaPresignTTL); err == nil {
				mediaURLs[a.ID().String()] = url
			}
		}
	}

	return TripAggregateDTO{
		Trip:      toTripDTO(agg.Trip),
		Days:      toDayDTOs(agg.Trip.Days()),
		Items:     toItemDTOs(agg.Items),
		MediaURLs: mediaURLs,
	}, nil
}

func (s *Service) UpdateTrip(ctx context.Context, ownerUserID uuid.UUID, expectedVersion int, patch domain.TripPatch) (UpdateTripResultDTO, error) {
	tr, affected, err := s.repo.UpdateTripWithDayChanges(ctx, ownerUserID, expectedVersion, patch, s.now())
	if err != nil {
		return UpdateTripResultDTO{}, err
	}
	return UpdateTripResultDTO{
		Trip:          toTripDTO(tr),
		Days:          toDayDTOs(tr.Days()),
		AffectedItems: toAffectedDTOs(affected),
	}, nil
}

func (s *Service) UpdateDayTheme(ctx context.Context, ownerUserID, dayID uuid.UUID, themeTitle string) (TripDayDTO, error) {
	day, err := s.repo.UpdateDayTheme(ctx, ownerUserID, dayID, themeTitle, s.now())
	if err != nil {
		return TripDayDTO{}, err
	}
	return toDayDTO(day), nil
}

func (s *Service) DeleteDay(ctx context.Context, ownerUserID, dayID uuid.UUID) (DeleteDayResultDTO, error) {
	days, affected, err := s.repo.DeleteDayAndAdjustItems(ctx, ownerUserID, dayID, s.now())
	if err != nil {
		return DeleteDayResultDTO{}, err
	}
	return DeleteDayResultDTO{
		DeletedDayID:  dayID.String(),
		AffectedItems: toAffectedDTOs(affected),
		Days:          toDayDTOs(days),
	}, nil
}

func (s *Service) CreateItem(ctx context.Context, ownerUserID uuid.UUID, params domain.CreateItemParams) (TripItemDTO, error) {
	s.enrichLocationTimezone(params.MainLocation)
	s.enrichLocationTimezone(params.DestinationLocation)

	item, err := s.repo.CreateItemIdempotent(ctx, ownerUserID, params, s.now())
	if err != nil {
		return TripItemDTO{}, err
	}
	return toItemDTO(item), nil
}

func (s *Service) PatchItem(ctx context.Context, ownerUserID, itemID uuid.UUID, expectedVersion int, patch domain.ItemPatch) (TripItemDTO, error) {
	if patch.MainLocation.IsSet {
		s.enrichLocationTimezone(patch.MainLocation.Value)
	}
	if patch.DestinationLocation.IsSet {
		s.enrichLocationTimezone(patch.DestinationLocation.Value)
	}

	item, err := s.repo.PatchItemPartialWithOptimisticLock(ctx, ownerUserID, itemID, expectedVersion, patch, s.now())
	if err != nil {
		return TripItemDTO{}, err
	}
	return toItemDTO(item), nil
}

func (s *Service) DeleteItem(ctx context.Context, ownerUserID, itemID uuid.UUID) error {
	return s.repo.DeleteItem(ctx, ownerUserID, itemID)
}

func (s *Service) BatchScheduleItems(ctx context.Context, ownerUserID uuid.UUID, targetDayID *uuid.UUID, itemIDs []uuid.UUID) (BatchScheduleResultDTO, error) {
	affected, err := s.repo.BatchScheduleItems(ctx, ownerUserID, targetDayID, itemIDs, s.now())
	if err != nil {
		return BatchScheduleResultDTO{}, err
	}
	return BatchScheduleResultDTO{
		AffectedItems: toAffectedDTOs(affected),
	}, nil
}

func (s *Service) enrichLocationTimezone(loc *domain.ConfirmedLocation) {
	if loc == nil || s.tz == nil {
		return
	}
	if tz := s.tz.ResolveTimezone(loc.Lat, loc.Lng); tz != "" {
		loc.Timezone = tz
	}
}

func toTripDTO(t *domain.Trip) TripDTO {
	return TripDTO{
		ID:             t.ID().String(),
		Title:          t.Title(),
		BudgetCurrency: t.BudgetCurrency(),
		BudgetAmount:   t.BudgetAmount(),
		StartDate:      t.StartDate(),
		Version:        t.Version(),
	}
}

func toDayDTO(d *domain.TripDay) TripDayDTO {
	return TripDayDTO{
		ID:         d.ID().String(),
		DayNumber:  d.DayNumber(),
		ThemeTitle: d.ThemeTitle(),
	}
}

func toDayDTOs(days []*domain.TripDay) []TripDayDTO {
	out := make([]TripDayDTO, len(days))
	for i, d := range days {
		out[i] = toDayDTO(d)
	}
	return out
}

func toItemDTO(it *domain.TripItem) TripItemDTO {
	blocks := it.ContentBlocks()
	if len(blocks) == 0 {
		blocks = json.RawMessage("[]")
	}
	openSlots := it.OpenSlots()
	if openSlots == nil {
		openSlots = []domain.TimeSlot{}
	}
	closedDays := it.ClosedDays()
	if closedDays == nil {
		closedDays = []int16{}
	}
	backups := it.BackupLocations()
	if backups == nil {
		backups = []domain.BackupLocation{}
	}
	return TripItemDTO{
		ID:                   it.ID().String(),
		Category:             it.Category(),
		Name:                 it.Name(),
		DayID:                uuidPtrToStrPtr(it.DayID()),
		CheckoutDayID:        uuidPtrToStrPtr(it.CheckoutDayID()),
		MainLocation:         it.MainLocation(),
		DestinationLocation:  it.DestinationLocation(),
		OpenSlots:            openSlots,
		ClosedDays:           closedDays,
		PolicyCheckInTime:    it.PolicyCheckInTime(),
		PolicyCheckOutTime:   it.PolicyCheckOutTime(),
		PlannedStartTime:     it.PlannedStartTime(),
		PlannedEndTime:       it.PlannedEndTime(),
		SuggestedDurationMin: it.SuggestedDurationMin(),
		Rating:               it.Rating(),
		PerCapita:            it.PerCapita(),
		EstimatedSpend:       it.EstimatedSpend(),
		BackupLocations:      backups,
		CoverMediaID:         uuidPtrToStrPtr(it.CoverMediaID()),
		ContentBlocks:        blocks,
		Version:              it.Version(),
		CreatedAt:            it.CreatedAt().Format(time.RFC3339),
		UpdatedAt:            it.UpdatedAt().Format(time.RFC3339),
	}
}

func toItemDTOs(items []*domain.TripItem) []TripItemDTO {
	out := make([]TripItemDTO, len(items))
	for i, it := range items {
		out[i] = toItemDTO(it)
	}
	return out
}

func toAffectedDTOs(items []*domain.TripItem) []AffectedItemDTO {
	out := make([]AffectedItemDTO, len(items))
	for i, it := range items {
		out[i] = AffectedItemDTO{
			ID:             it.ID().String(),
			DayID:          uuidPtrToStrPtr(it.DayID()),
			CheckoutDayID:  uuidPtrToStrPtr(it.CheckoutDayID()),
			EstimatedSpend: it.EstimatedSpend(),
			Version:        it.Version(),
		}
	}
	return out
}

func uuidPtrToStrPtr(p *uuid.UUID) *string {
	if p == nil {
		return nil
	}
	s := p.String()
	return &s
}
