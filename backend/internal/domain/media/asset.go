package media

import (
	"context"
	"errors"
	"io"
	"time"

	"github.com/google/uuid"
)

const (
	MaxImageSizeBytes = 10 * 1024 * 1024 // 10 MB

	StatusPending  = "pending"
	StatusAttached = "attached"
)

var (
	ErrMediaNotFound     = errors.New("media asset not found")
	ErrMediaTooLarge     = errors.New("media file exceeds 10 MB limit")
	ErrInvalidMediaType  = errors.New("unsupported or invalid image file type")
	ErrMediaForbidden    = errors.New("access forbidden")
)

var AllowedImageMIME = map[string]string{
	"image/jpeg": ".jpg",
	"image/png":  ".png",
	"image/webp": ".webp",
	"image/gif":  ".gif",
}

func ExtensionForMIME(mime string) (string, bool) {
	ext, ok := AllowedImageMIME[mime]
	return ext, ok
}

type MediaAsset struct {
	id          uuid.UUID
	tripID      uuid.UUID
	ownerUserID uuid.UUID
	storageKey  string
	mimeType    string
	sizeBytes   int
	sha256Hex   string
	status      string
	createdAt   time.Time
}

func NewPendingAsset(id, tripID, ownerUserID uuid.UUID, storageKey, mimeType string, sizeBytes int, sha256Hex string, now time.Time) (*MediaAsset, error) {
	if _, ok := AllowedImageMIME[mimeType]; !ok {
		return nil, ErrInvalidMediaType
	}
	if sizeBytes <= 0 || sizeBytes > MaxImageSizeBytes {
		return nil, ErrMediaTooLarge
	}
	if id == uuid.Nil {
		var err error
		id, err = uuid.NewV7()
		if err != nil {
			id = uuid.New()
		}
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	return &MediaAsset{
		id:          id,
		tripID:      tripID,
		ownerUserID: ownerUserID,
		storageKey:  storageKey,
		mimeType:    mimeType,
		sizeBytes:   sizeBytes,
		sha256Hex:   sha256Hex,
		status:      StatusPending,
		createdAt:   now.UTC(),
	}, nil
}

func RehydrateAsset(id, tripID, ownerUserID uuid.UUID, storageKey, mimeType string, sizeBytes int, sha256Hex, status string, createdAt time.Time) *MediaAsset {
	return &MediaAsset{
		id:          id,
		tripID:      tripID,
		ownerUserID: ownerUserID,
		storageKey:  storageKey,
		mimeType:    mimeType,
		sizeBytes:   sizeBytes,
		sha256Hex:   sha256Hex,
		status:      status,
		createdAt:   createdAt.UTC(),
	}
}

func (a *MediaAsset) ID() uuid.UUID          { return a.id }
func (a *MediaAsset) TripID() uuid.UUID      { return a.tripID }
func (a *MediaAsset) OwnerUserID() uuid.UUID { return a.ownerUserID }
func (a *MediaAsset) StorageKey() string     { return a.storageKey }
func (a *MediaAsset) MIMEType() string       { return a.mimeType }
func (a *MediaAsset) SizeBytes() int         { return a.sizeBytes }
func (a *MediaAsset) SHA256Hex() string      { return a.sha256Hex }
func (a *MediaAsset) Status() string         { return a.status }
func (a *MediaAsset) CreatedAt() time.Time   { return a.createdAt }

type ObjectStore interface {
	PutStream(ctx context.Context, key string, body io.Reader, sizeHint int64, contentType string) error
	PresignGetURL(ctx context.Context, key string, ttl time.Duration) (string, error)
	Delete(ctx context.Context, key string) error
}

type MediaRepository interface {
	FindTripIDByOwner(ctx context.Context, ownerUserID uuid.UUID) (uuid.UUID, error)
	CreateOrReuseBySHA256(ctx context.Context, asset *MediaAsset) (*MediaAsset, bool, error)
	FindAssetByID(ctx context.Context, mediaID uuid.UUID) (*MediaAsset, error)
	ListTripAssets(ctx context.Context, tripID uuid.UUID) ([]*MediaAsset, error)
	MarkAttachedByIDs(ctx context.Context, tripID uuid.UUID, ids []uuid.UUID) error
	ListPendingOrphansBefore(ctx context.Context, before time.Time, limit int) ([]*MediaAsset, error)
	DeletePendingOrphansBefore(ctx context.Context, before time.Time, limit int) ([]*MediaAsset, error)
	DeleteByIDsBatch(ctx context.Context, ids []uuid.UUID) (int64, error)
}
