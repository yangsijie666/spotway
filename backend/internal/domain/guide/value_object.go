package guide

import "strings"

// Visibility controls whether a travel guide is private or publicly shared.
type Visibility string

const (
	VisibilityPrivate Visibility = "private"
	VisibilityPublic  Visibility = "public"
)

func ParseVisibility(raw string) (Visibility, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", string(VisibilityPrivate):
		return VisibilityPrivate, nil
	case string(VisibilityPublic):
		return VisibilityPublic, nil
	default:
		return "", ErrInvalidVisibility
	}
}

// SpotCategory classifies a stop on a travel itinerary.
type SpotCategory string

const (
	CategoryAttraction SpotCategory = "attraction"
	CategoryFood       SpotCategory = "food"
	CategoryStay       SpotCategory = "stay"
	CategoryTransport  SpotCategory = "transport"
	CategoryOther      SpotCategory = "other"
)

func ParseSpotCategory(raw string) (SpotCategory, error) {
	switch strings.ToLower(strings.TrimSpace(raw)) {
	case "", string(CategoryAttraction):
		return CategoryAttraction, nil
	case string(CategoryFood):
		return CategoryFood, nil
	case string(CategoryStay):
		return CategoryStay, nil
	case string(CategoryTransport):
		return CategoryTransport, nil
	case string(CategoryOther):
		return CategoryOther, nil
	default:
		return "", ErrInvalidCategory
	}
}

// Coordinate is an immutable geographic point value object (WGS-84).
type Coordinate struct {
	Latitude  float64
	Longitude float64
}

func NewCoordinate(lat, lng float64) (Coordinate, error) {
	if lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return Coordinate{}, ErrInvalidCoordinate
	}
	return Coordinate{
		Latitude:  lat,
		Longitude: lng,
	}, nil
}
