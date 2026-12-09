package postgres

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/media"
)

type MediaRepository struct {
	pool *pgxpool.Pool
}

func NewMediaRepository(pool *pgxpool.Pool) *MediaRepository {
	return &MediaRepository{pool: pool}
}

func (r *MediaRepository) FindTripIDByOwner(ctx context.Context, ownerUserID uuid.UUID) (uuid.UUID, error) {
	var tripID uuid.UUID
	err := r.pool.QueryRow(ctx, `SELECT id FROM trips WHERE owner_user_id = $1`, ownerUserID).Scan(&tripID)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, domain.ErrMediaNotFound
	}
	if err != nil {
		return uuid.Nil, fmt.Errorf("find trip id by owner: %w", err)
	}
	return tripID, nil
}

func (r *MediaRepository) CreateOrReuseBySHA256(ctx context.Context, asset *domain.MediaAsset) (*domain.MediaAsset, bool, error) {
	var (
		id          uuid.UUID
		tripID      uuid.UUID
		ownerUserID uuid.UUID
		storageKey  string
		mimeType    string
		sizeBytes   int
		sha256Hex   string
		status      string
		createdAt   time.Time
	)

	err := r.pool.QueryRow(ctx, `
		INSERT INTO media_assets (id, trip_id, owner_user_id, storage_key, mime_type, size_bytes, sha256_hex, status, created_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
		ON CONFLICT (trip_id, sha256_hex) DO UPDATE
		SET created_at = CASE
			WHEN media_assets.status = 'pending' THEN EXCLUDED.created_at
			ELSE media_assets.created_at
		END
		RETURNING id, trip_id, owner_user_id, storage_key, mime_type, size_bytes, sha256_hex, status, created_at
	`,
		asset.ID(), asset.TripID(), asset.OwnerUserID(), asset.StorageKey(),
		asset.MIMEType(), asset.SizeBytes(), asset.SHA256Hex(), asset.Status(), asset.CreatedAt(),
	).Scan(&id, &tripID, &ownerUserID, &storageKey, &mimeType, &sizeBytes, &sha256Hex, &status, &createdAt)
	if err != nil {
		return nil, false, fmt.Errorf("upsert media asset: %w", err)
	}
	reused := id != asset.ID()
	return domain.RehydrateAsset(id, tripID, ownerUserID, storageKey, mimeType, sizeBytes, sha256Hex, status, createdAt), reused, nil
}

func (r *MediaRepository) FindAssetByID(ctx context.Context, mediaID uuid.UUID) (*domain.MediaAsset, error) {
	var (
		id          uuid.UUID
		tripID      uuid.UUID
		ownerUserID uuid.UUID
		storageKey  string
		mimeType    string
		sizeBytes   int
		sha256Hex   string
		status      string
		createdAt   time.Time
	)
	err := r.pool.QueryRow(ctx, `
		SELECT id, trip_id, owner_user_id, storage_key, mime_type, size_bytes, sha256_hex, status, created_at
		FROM media_assets
		WHERE id = $1
	`, mediaID).Scan(&id, &tripID, &ownerUserID, &storageKey, &mimeType, &sizeBytes, &sha256Hex, &status, &createdAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, domain.ErrMediaNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find media asset: %w", err)
	}
	return domain.RehydrateAsset(id, tripID, ownerUserID, storageKey, mimeType, sizeBytes, sha256Hex, status, createdAt), nil
}

func (r *MediaRepository) ListTripAssets(ctx context.Context, tripID uuid.UUID) ([]*domain.MediaAsset, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, trip_id, owner_user_id, storage_key, mime_type, size_bytes, sha256_hex, status, created_at
		FROM media_assets
		WHERE trip_id = $1
	`, tripID)
	if err != nil {
		return nil, fmt.Errorf("list trip media assets: %w", err)
	}
	defer rows.Close()

	var assets []*domain.MediaAsset
	for rows.Next() {
		var (
			id, tID, oID uuid.UUID
			key, mime    string
			size         int
			sha, status  string
			createdAt    time.Time
		)
		if err := rows.Scan(&id, &tID, &oID, &key, &mime, &size, &sha, &status, &createdAt); err != nil {
			return nil, fmt.Errorf("scan trip media asset: %w", err)
		}
		assets = append(assets, domain.RehydrateAsset(id, tID, oID, key, mime, size, sha, status, createdAt))
	}
	return assets, rows.Err()
}

func (r *MediaRepository) MarkAttachedByIDs(ctx context.Context, tripID uuid.UUID, ids []uuid.UUID) error {
	if len(ids) == 0 {
		return nil
	}
	_, err := r.pool.Exec(ctx, `
		UPDATE media_assets
		SET status = 'attached'
		WHERE trip_id = $1 AND id = ANY($2::uuid[]) AND status = 'pending'
	`, tripID, uuidStrings(ids))
	if err != nil {
		return fmt.Errorf("mark media attached: %w", err)
	}
	return nil
}

func (r *MediaRepository) ListPendingOrphansBefore(ctx context.Context, before time.Time, limit int) ([]*domain.MediaAsset, error) {
	if limit <= 0 {
		limit = 1000
	}
	rows, err := r.pool.Query(ctx, `
		SELECT id, trip_id, owner_user_id, storage_key, mime_type, size_bytes, sha256_hex, status, created_at
		FROM media_assets
		WHERE status = 'pending' AND created_at < $1
		ORDER BY created_at ASC
		LIMIT $2
	`, before.UTC(), limit)
	if err != nil {
		return nil, fmt.Errorf("list pending orphan media: %w", err)
	}
	defer rows.Close()

	var assets []*domain.MediaAsset
	for rows.Next() {
		var (
			id, tID, oID uuid.UUID
			key, mime    string
			size         int
			sha, status  string
			createdAt    time.Time
		)
		if err := rows.Scan(&id, &tID, &oID, &key, &mime, &size, &sha, &status, &createdAt); err != nil {
			return nil, fmt.Errorf("scan orphan media: %w", err)
		}
		assets = append(assets, domain.RehydrateAsset(id, tID, oID, key, mime, size, sha, status, createdAt))
	}
	return assets, rows.Err()
}

func (r *MediaRepository) DeletePendingOrphansBefore(ctx context.Context, before time.Time, limit int) ([]*domain.MediaAsset, error) {
	if limit <= 0 {
		limit = 1000
	}
	rows, err := r.pool.Query(ctx, `
		DELETE FROM media_assets
		WHERE id IN (
			SELECT id
			FROM media_assets
			WHERE status = 'pending' AND created_at < $1
			ORDER BY created_at ASC
			LIMIT $2
			FOR UPDATE SKIP LOCKED
		)
		AND status = 'pending'
		RETURNING id, trip_id, owner_user_id, storage_key, mime_type, size_bytes, sha256_hex, status, created_at
	`, before.UTC(), limit)
	if err != nil {
		return nil, fmt.Errorf("delete pending orphan media: %w", err)
	}
	defer rows.Close()

	var assets []*domain.MediaAsset
	for rows.Next() {
		var (
			id, tID, oID uuid.UUID
			key, mime    string
			size         int
			sha, status  string
			createdAt    time.Time
		)
		if err := rows.Scan(&id, &tID, &oID, &key, &mime, &size, &sha, &status, &createdAt); err != nil {
			return nil, fmt.Errorf("scan deleted orphan media: %w", err)
		}
		assets = append(assets, domain.RehydrateAsset(id, tID, oID, key, mime, size, sha, status, createdAt))
	}
	return assets, rows.Err()
}

func (r *MediaRepository) DeleteByIDsBatch(ctx context.Context, ids []uuid.UUID) (int64, error) {
	if len(ids) == 0 {
		return 0, nil
	}
	tag, err := r.pool.Exec(ctx, `DELETE FROM media_assets WHERE id = ANY($1::uuid[]) AND status = 'pending'`, uuidStrings(ids))
	if err != nil {
		return 0, fmt.Errorf("delete media assets batch: %w", err)
	}
	return tag.RowsAffected(), nil
}
