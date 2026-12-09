package trip

import (
	"context"
	"time"

	"github.com/google/uuid"
)

type TripAggregate struct {
	Trip  *Trip
	Items []*TripItem
}

type TripRepository interface {
	LoadTripAggregateReadOnly(ctx context.Context, ownerUserID uuid.UUID) (*TripAggregate, error)
	UpdateTripWithDayChanges(
		ctx context.Context,
		ownerUserID uuid.UUID,
		expectedVersion int,
		patch TripPatch,
		now time.Time,
	) (*Trip, []*TripItem, error)
	UpdateDayTheme(ctx context.Context, ownerUserID, dayID uuid.UUID, themeTitle string, now time.Time) (*TripDay, error)
	DeleteDayAndAdjustItems(ctx context.Context, ownerUserID, dayID uuid.UUID, now time.Time) ([]*TripDay, []*TripItem, error)
	CreateItemIdempotent(ctx context.Context, ownerUserID uuid.UUID, params CreateItemParams, now time.Time) (*TripItem, error)
	PatchItemPartialWithOptimisticLock(
		ctx context.Context,
		ownerUserID, itemID uuid.UUID,
		expectedVersion int,
		patch ItemPatch,
		now time.Time,
	) (*TripItem, error)
	DeleteItem(ctx context.Context, ownerUserID, itemID uuid.UUID) error
	BatchScheduleItems(ctx context.Context, ownerUserID uuid.UUID, targetDayID *uuid.UUID, itemIDs []uuid.UUID, now time.Time) ([]*TripItem, error)
}
