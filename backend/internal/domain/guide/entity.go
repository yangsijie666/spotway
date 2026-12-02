package guide

import (
	"strings"
	"time"

	"github.com/google/uuid"
)

const (
	minDaysCount = 1
	maxDaysCount = 60
)

// Spot is an entity belonging to the Guide aggregate representing one stop ("踩点").
type Spot struct {
	ID         uuid.UUID
	GuideID    uuid.UUID
	DayIndex   int
	OrderIndex int
	Name       string
	Category   SpotCategory
	Address    string
	Coordinate *Coordinate
	Notes      string
	CreatedAt  time.Time
}

// Guide is the aggregate root representing a travel itinerary/guide ("旅行攻略").
type Guide struct {
	ID          uuid.UUID
	Title       string
	Destination string
	Summary     string
	DaysCount   int
	Visibility  Visibility
	Spots       []Spot
	CreatedAt   time.Time
	UpdatedAt   time.Time
}

// NewGuide creates a validated Guide aggregate root.
func NewGuide(title, destination, summary string, daysCount int, visibility Visibility) (*Guide, error) {
	title = strings.TrimSpace(title)
	destination = strings.TrimSpace(destination)
	summary = strings.TrimSpace(summary)

	if title == "" {
		return nil, ErrEmptyTitle
	}
	if destination == "" {
		return nil, ErrEmptyDestination
	}
	if daysCount < minDaysCount || daysCount > maxDaysCount {
		return nil, ErrInvalidDaysCount
	}
	if visibility == "" {
		visibility = VisibilityPrivate
	}
	if _, err := ParseVisibility(string(visibility)); err != nil {
		return nil, err
	}

	now := time.Now().UTC()
	return &Guide{
		ID:          uuid.New(),
		Title:       title,
		Destination: destination,
		Summary:     summary,
		DaysCount:   daysCount,
		Visibility:  visibility,
		Spots:       make([]Spot, 0),
		CreatedAt:   now,
		UpdatedAt:   now,
	}, nil
}

// RehydrateGuide reconstructs a Guide aggregate from persistence storage.
func RehydrateGuide(
	id uuid.UUID,
	title, destination, summary string,
	daysCount int,
	visibility Visibility,
	spots []Spot,
	createdAt, updatedAt time.Time,
) *Guide {
	if spots == nil {
		spots = make([]Spot, 0)
	}
	return &Guide{
		ID:          id,
		Title:       title,
		Destination: destination,
		Summary:     summary,
		DaysCount:   daysCount,
		Visibility:  visibility,
		Spots:       spots,
		CreatedAt:   createdAt,
		UpdatedAt:   updatedAt,
	}
}

// AddSpot appends a new stop to a specific itinerary day and enforces aggregate invariants.
func (g *Guide) AddSpot(
	dayIndex int,
	name string,
	category SpotCategory,
	address string,
	coord *Coordinate,
	notes string,
) (*Spot, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return nil, ErrEmptySpotName
	}
	if dayIndex < 1 || dayIndex > g.DaysCount {
		return nil, ErrInvalidDayIndex
	}
	if category == "" {
		category = CategoryAttraction
	}
	if _, err := ParseSpotCategory(string(category)); err != nil {
		return nil, err
	}

	nextOrder := 1
	for _, existing := range g.Spots {
		if existing.DayIndex == dayIndex && existing.OrderIndex >= nextOrder {
			nextOrder = existing.OrderIndex + 1
		}
	}

	now := time.Now().UTC()
	spot := Spot{
		ID:         uuid.New(),
		GuideID:    g.ID,
		DayIndex:   dayIndex,
		OrderIndex: nextOrder,
		Name:       name,
		Category:   category,
		Address:    strings.TrimSpace(address),
		Coordinate: coord,
		Notes:      strings.TrimSpace(notes),
		CreatedAt:  now,
	}
	g.Spots = append(g.Spots, spot)
	g.UpdatedAt = now
	return &spot, nil
}

func (g *Guide) Publish() {
	g.Visibility = VisibilityPublic
	g.UpdatedAt = time.Now().UTC()
}

func (g *Guide) MakePrivate() {
	g.Visibility = VisibilityPrivate
	g.UpdatedAt = time.Now().UTC()
}
