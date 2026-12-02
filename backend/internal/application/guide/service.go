package guide

import (
	"context"

	"github.com/google/uuid"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/guide"
)

// Service orchestrates travel guide use cases without leaking transport or storage details.
type Service struct {
	repo domain.Repository
}

func NewService(repo domain.Repository) *Service {
	return &Service{repo: repo}
}

func (s *Service) CreateGuide(ctx context.Context, cmd CreateGuideCommand) (*GuideDTO, error) {
	visibility, err := domain.ParseVisibility(cmd.Visibility)
	if err != nil {
		return nil, err
	}

	g, err := domain.NewGuide(cmd.Title, cmd.Destination, cmd.Summary, cmd.DaysCount, visibility)
	if err != nil {
		return nil, err
	}

	if err := s.repo.Save(ctx, g); err != nil {
		return nil, err
	}

	return toGuideDTO(g), nil
}

func (s *Service) GetGuide(ctx context.Context, rawID string) (*GuideDTO, error) {
	id, err := uuid.Parse(rawID)
	if err != nil {
		return nil, domain.ErrGuideNotFound
	}

	g, err := s.repo.FindByID(ctx, id)
	if err != nil {
		return nil, err
	}

	return toGuideDTO(g), nil
}

func (s *Service) ListGuides(ctx context.Context, limit, offset int) ([]*GuideDTO, error) {
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	if offset < 0 {
		offset = 0
	}

	guides, err := s.repo.List(ctx, limit, offset)
	if err != nil {
		return nil, err
	}

	result := make([]*GuideDTO, 0, len(guides))
	for _, g := range guides {
		result = append(result, toGuideDTO(g))
	}
	return result, nil
}

func (s *Service) AddSpot(ctx context.Context, cmd AddSpotCommand) (*SpotDTO, error) {
	guideID, err := uuid.Parse(cmd.GuideID)
	if err != nil {
		return nil, domain.ErrGuideNotFound
	}

	g, err := s.repo.FindByID(ctx, guideID)
	if err != nil {
		return nil, err
	}

	category, err := domain.ParseSpotCategory(cmd.Category)
	if err != nil {
		return nil, err
	}

	var coord *domain.Coordinate
	if cmd.Latitude != nil && cmd.Longitude != nil {
		c, err := domain.NewCoordinate(*cmd.Latitude, *cmd.Longitude)
		if err != nil {
			return nil, err
		}
		coord = &c
	}

	spot, err := g.AddSpot(cmd.DayIndex, cmd.Name, category, cmd.Address, coord, cmd.Notes)
	if err != nil {
		return nil, err
	}

	if err := s.repo.AddSpot(ctx, spot); err != nil {
		return nil, err
	}

	dto := toSpotDTO(*spot)
	return &dto, nil
}
