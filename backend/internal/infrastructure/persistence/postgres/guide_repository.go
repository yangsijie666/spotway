package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/guide"
)

// GuideRepository implements domain/guide.Repository backed by PostgreSQL.
type GuideRepository struct {
	pool *pgxpool.Pool
}

func NewGuideRepository(pool *pgxpool.Pool) *GuideRepository {
	return &GuideRepository{pool: pool}
}

func (r *GuideRepository) Save(ctx context.Context, g *domain.Guide) error {
	const query = `
		INSERT INTO guides (id, title, destination, summary, days_count, visibility, created_at, updated_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		ON CONFLICT (id) DO UPDATE SET
			title = EXCLUDED.title,
			destination = EXCLUDED.destination,
			summary = EXCLUDED.summary,
			days_count = EXCLUDED.days_count,
			visibility = EXCLUDED.visibility,
			updated_at = EXCLUDED.updated_at
	`
	_, err := r.pool.Exec(ctx, query,
		g.ID,
		g.Title,
		g.Destination,
		g.Summary,
		g.DaysCount,
		string(g.Visibility),
		g.CreatedAt,
		g.UpdatedAt,
	)
	if err != nil {
		return fmt.Errorf("save guide: %w", err)
	}
	return nil
}

func (r *GuideRepository) FindByID(ctx context.Context, id uuid.UUID) (*domain.Guide, error) {
	const guideQuery = `
		SELECT id, title, destination, summary, days_count, visibility, created_at, updated_at
		FROM guides
		WHERE id = $1
	`
	var (
		gID         uuid.UUID
		title       string
		destination string
		summary     string
		daysCount   int
		visibility  string
		createdAt   time.Time
		updatedAt   time.Time
	)

	err := r.pool.QueryRow(ctx, guideQuery, id).Scan(
		&gID, &title, &destination, &summary, &daysCount, &visibility, &createdAt, &updatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, domain.ErrGuideNotFound
		}
		return nil, fmt.Errorf("query guide: %w", err)
	}

	const spotsQuery = `
		SELECT id, guide_id, day_index, order_index, name, category, address, latitude, longitude, notes, created_at
		FROM guide_spots
		WHERE guide_id = $1
		ORDER BY day_index ASC, order_index ASC
	`
	rows, err := r.pool.Query(ctx, spotsQuery, id)
	if err != nil {
		return nil, fmt.Errorf("query guide spots: %w", err)
	}
	defer rows.Close()

	spots := make([]domain.Spot, 0)
	for rows.Next() {
		var (
			s          domain.Spot
			cat        string
			lat, lng   *float64
		)
		if err := rows.Scan(
			&s.ID, &s.GuideID, &s.DayIndex, &s.OrderIndex,
			&s.Name, &cat, &s.Address, &lat, &lng, &s.Notes, &s.CreatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan spot: %w", err)
		}
		s.Category = domain.SpotCategory(cat)
		if lat != nil && lng != nil {
			s.Coordinate = &domain.Coordinate{Latitude: *lat, Longitude: *lng}
		}
		spots = append(spots, s)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate spots: %w", err)
	}

	return domain.RehydrateGuide(
		gID, title, destination, summary, daysCount,
		domain.Visibility(visibility), spots, createdAt, updatedAt,
	), nil
}

func (r *GuideRepository) List(ctx context.Context, limit, offset int) ([]*domain.Guide, error) {
	const query = `
		SELECT id, title, destination, summary, days_count, visibility, created_at, updated_at
		FROM guides
		ORDER BY created_at DESC
		LIMIT $1 OFFSET $2
	`
	rows, err := r.pool.Query(ctx, query, limit, offset)
	if err != nil {
		return nil, fmt.Errorf("list guides: %w", err)
	}
	defer rows.Close()

	guides := make([]*domain.Guide, 0)
	for rows.Next() {
		var (
			id          uuid.UUID
			title       string
			destination string
			summary     string
			daysCount   int
			visibility  string
			createdAt   time.Time
			updatedAt   time.Time
		)
		if err := rows.Scan(
			&id, &title, &destination, &summary, &daysCount, &visibility, &createdAt, &updatedAt,
		); err != nil {
			return nil, fmt.Errorf("scan guide: %w", err)
		}
		guides = append(guides, domain.RehydrateGuide(
			id, title, destination, summary, daysCount,
			domain.Visibility(visibility), nil, createdAt, updatedAt,
		))
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate guides: %w", err)
	}
	return guides, nil
}

func (r *GuideRepository) AddSpot(ctx context.Context, spot *domain.Spot) error {
	var lat, lng *float64
	if spot.Coordinate != nil {
		lat = &spot.Coordinate.Latitude
		lng = &spot.Coordinate.Longitude
	}

	const query = `
		INSERT INTO guide_spots (
			id, guide_id, day_index, order_index, name, category, address, latitude, longitude, notes, created_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
	`
	_, err := r.pool.Exec(ctx, query,
		spot.ID,
		spot.GuideID,
		spot.DayIndex,
		spot.OrderIndex,
		spot.Name,
		string(spot.Category),
		spot.Address,
		lat,
		lng,
		spot.Notes,
		spot.CreatedAt,
	)
	if err != nil {
		return fmt.Errorf("insert guide spot: %w", err)
	}

	_, _ = r.pool.Exec(ctx, `UPDATE guides SET updated_at = $1 WHERE id = $2`, time.Now().UTC(), spot.GuideID)
	return nil
}
