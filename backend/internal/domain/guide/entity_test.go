package guide

import (
	"errors"
	"testing"
)

func TestNewGuideAndAddSpot(t *testing.T) {
	g, err := NewGuide("京都三日慢游", "日本京都", "清水寺到岚山经典路线", 3, VisibilityPublic)
	if err != nil {
		t.Fatalf("expected valid guide, got error: %v", err)
	}

	coord, err := NewCoordinate(34.9949, 135.7850)
	if err != nil {
		t.Fatalf("expected valid coordinate, got error: %v", err)
	}

	s1, err := g.AddSpot(1, "清水寺", CategoryAttraction, "京都市东山区", &coord, "建议清晨前往")
	if err != nil {
		t.Fatalf("expected first spot added, got error: %v", err)
	}
	if s1.OrderIndex != 1 {
		t.Fatalf("expected order_index 1, got %d", s1.OrderIndex)
	}

	s2, err := g.AddSpot(1, "二年坂咖啡馆", CategoryFood, "京都市东山区", nil, "歇脚打卡")
	if err != nil {
		t.Fatalf("expected second spot added, got error: %v", err)
	}
	if s2.OrderIndex != 2 {
		t.Fatalf("expected order_index 2, got %d", s2.OrderIndex)
	}

	if _, err := g.AddSpot(4, "超范围行程", CategoryOther, "", nil, ""); !errors.Is(err, ErrInvalidDayIndex) {
		t.Fatalf("expected ErrInvalidDayIndex, got %v", err)
	}
}

func TestNewGuideValidation(t *testing.T) {
	if _, err := NewGuide("  ", "东京", "", 3, VisibilityPrivate); !errors.Is(err, ErrEmptyTitle) {
		t.Fatalf("expected ErrEmptyTitle, got %v", err)
	}
	if _, err := NewGuide("东京五日", "", "", 5, VisibilityPrivate); !errors.Is(err, ErrEmptyDestination) {
		t.Fatalf("expected ErrEmptyDestination, got %v", err)
	}
	if _, err := NewGuide("东京零日", "东京", "", 0, VisibilityPrivate); !errors.Is(err, ErrInvalidDaysCount) {
		t.Fatalf("expected ErrInvalidDaysCount, got %v", err)
	}
	if _, err := NewCoordinate(95, 135); !errors.Is(err, ErrInvalidCoordinate) {
		t.Fatalf("expected ErrInvalidCoordinate, got %v", err)
	}
}
