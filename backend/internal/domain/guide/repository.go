package guide

import (
	"context"

	"github.com/google/uuid"
)

// Repository defines the persistence port for the Guide aggregate.
// Concrete implementations live in internal/infrastructure/persistence.
type Repository interface {
	Save(ctx context.Context, g *Guide) error
	FindByID(ctx context.Context, id uuid.UUID) (*Guide, error)
	List(ctx context.Context, limit, offset int) ([]*Guide, error)
	AddSpot(ctx context.Context, spot *Spot) error
}
