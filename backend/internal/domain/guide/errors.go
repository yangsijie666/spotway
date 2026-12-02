package guide

import "errors"

var (
	ErrGuideNotFound     = errors.New("guide not found")
	ErrEmptyTitle        = errors.New("guide title cannot be empty")
	ErrEmptyDestination  = errors.New("guide destination cannot be empty")
	ErrInvalidDaysCount  = errors.New("days count must be between 1 and 60")
	ErrInvalidVisibility = errors.New("invalid guide visibility")
	ErrEmptySpotName     = errors.New("spot name cannot be empty")
	ErrInvalidDayIndex   = errors.New("spot day index out of guide days range")
	ErrInvalidCategory   = errors.New("invalid spot category")
	ErrInvalidCoordinate = errors.New("coordinate out of valid latitude/longitude bounds")
)
