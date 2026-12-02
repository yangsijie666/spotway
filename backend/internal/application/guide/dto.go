package guide

import (
	"time"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/guide"
)

type CreateGuideCommand struct {
	Title       string
	Destination string
	Summary     string
	DaysCount   int
	Visibility  string
}

type AddSpotCommand struct {
	GuideID   string
	DayIndex  int
	Name      string
	Category  string
	Address   string
	Latitude  *float64
	Longitude *float64
	Notes     string
}

type CoordinateDTO struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

type SpotDTO struct {
	ID         string         `json:"id"`
	GuideID    string         `json:"guide_id"`
	DayIndex   int            `json:"day_index"`
	OrderIndex int            `json:"order_index"`
	Name       string         `json:"name"`
	Category   string         `json:"category"`
	Address    string         `json:"address"`
	Coordinate *CoordinateDTO `json:"coordinate,omitempty"`
	Notes      string         `json:"notes"`
	CreatedAt  time.Time      `json:"created_at"`
}

type GuideDTO struct {
	ID          string    `json:"id"`
	Title       string    `json:"title"`
	Destination string    `json:"destination"`
	Summary     string    `json:"summary"`
	DaysCount   int       `json:"days_count"`
	Visibility  string    `json:"visibility"`
	Spots       []SpotDTO `json:"spots"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

func toSpotDTO(s domain.Spot) SpotDTO {
	var coord *CoordinateDTO
	if s.Coordinate != nil {
		coord = &CoordinateDTO{
			Latitude:  s.Coordinate.Latitude,
			Longitude: s.Coordinate.Longitude,
		}
	}
	return SpotDTO{
		ID:         s.ID.String(),
		GuideID:    s.GuideID.String(),
		DayIndex:   s.DayIndex,
		OrderIndex: s.OrderIndex,
		Name:       s.Name,
		Category:   string(s.Category),
		Address:    s.Address,
		Coordinate: coord,
		Notes:      s.Notes,
		CreatedAt:  s.CreatedAt,
	}
}

func toGuideDTO(g *domain.Guide) *GuideDTO {
	spots := make([]SpotDTO, 0, len(g.Spots))
	for _, s := range g.Spots {
		spots = append(spots, toSpotDTO(s))
	}
	return &GuideDTO{
		ID:          g.ID.String(),
		Title:       g.Title,
		Destination: g.Destination,
		Summary:     g.Summary,
		DaysCount:   g.DaysCount,
		Visibility:  string(g.Visibility),
		Spots:       spots,
		CreatedAt:   g.CreatedAt,
		UpdatedAt:   g.UpdatedAt,
	}
}
