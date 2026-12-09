package media

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"time"

	"github.com/google/uuid"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/media"
)

const (
	UploadPresignTTL   = 6 * time.Hour
	RedirectPresignTTL = 15 * time.Minute
)

type UploadedMediaDTO struct {
	ID        string `json:"id"`
	URL       string `json:"url"`
	MIMEType  string `json:"mime_type"`
	SizeBytes int    `json:"size_bytes"`
}

type Service struct {
	repo  domain.MediaRepository
	store domain.ObjectStore
	now   func() time.Time
}

func NewService(repo domain.MediaRepository, store domain.ObjectStore) *Service {
	return &Service{
		repo:  repo,
		store: store,
		now:   func() time.Time { return time.Now().UTC() },
	}
}

type countingLimitReader struct {
	r     io.Reader
	limit int64
	read  int64
	over  bool
}

func (c *countingLimitReader) Read(p []byte) (int, error) {
	n, err := c.r.Read(p)
	c.read += int64(n)
	if c.read > c.limit {
		c.over = true
		return 0, domain.ErrMediaTooLarge
	}
	return n, err
}

func (s *Service) UploadImageStream(ctx context.Context, ownerUserID uuid.UUID, r io.Reader, sizeHint int64) (UploadedMediaDTO, error) {
	if sizeHint > domain.MaxImageSizeBytes {
		return UploadedMediaDTO{}, domain.ErrMediaTooLarge
	}

	tripID, err := s.repo.FindTripIDByOwner(ctx, ownerUserID)
	if err != nil {
		return UploadedMediaDTO{}, err
	}

	// Read only first 512 bytes for magic-byte MIME detection
	head := make([]byte, 512)
	n, readErr := io.ReadFull(r, head)
	if readErr != nil && !errors.Is(readErr, io.EOF) && !errors.Is(readErr, io.ErrUnexpectedEOF) {
		return UploadedMediaDTO{}, fmt.Errorf("read image header: %w", readErr)
	}
	if n == 0 {
		return UploadedMediaDTO{}, domain.ErrInvalidMediaType
	}
	head = head[:n]

	detectedMIME := http.DetectContentType(head)
	ext, ok := domain.ExtensionForMIME(detectedMIME)
	if !ok {
		return UploadedMediaDTO{}, domain.ErrInvalidMediaType
	}

	assetID, err := uuid.NewV7()
	if err != nil {
		assetID = uuid.New()
	}
	storageKey := fmt.Sprintf("%s/%s%s", tripID.String(), assetID.String(), ext)

	hasher := sha256.New()
	combined := io.MultiReader(bytes.NewReader(head), r)
	limiter := &countingLimitReader{r: combined, limit: domain.MaxImageSizeBytes}
	stream := io.TeeReader(limiter, hasher)

	if err := s.store.PutStream(ctx, storageKey, stream, sizeHint, detectedMIME); err != nil {
		_ = s.store.Delete(context.Background(), storageKey)
		if limiter.over || errors.Is(err, domain.ErrMediaTooLarge) {
			return UploadedMediaDTO{}, domain.ErrMediaTooLarge
		}
		return UploadedMediaDTO{}, fmt.Errorf("stream upload media: %w", err)
	}
	if limiter.over || limiter.read > domain.MaxImageSizeBytes {
		_ = s.store.Delete(context.Background(), storageKey)
		return UploadedMediaDTO{}, domain.ErrMediaTooLarge
	}

	shaHex := hex.EncodeToString(hasher.Sum(nil))
	asset, err := domain.NewPendingAsset(assetID, tripID, ownerUserID, storageKey, detectedMIME, int(limiter.read), shaHex, s.now())
	if err != nil {
		_ = s.store.Delete(context.Background(), storageKey)
		return UploadedMediaDTO{}, err
	}

	persisted, reused, err := s.repo.CreateOrReuseBySHA256(ctx, asset)
	if err != nil {
		// DB write failed: compensate by deleting uploaded object
		_ = s.store.Delete(context.Background(), storageKey)
		return UploadedMediaDTO{}, fmt.Errorf("persist media metadata: %w", err)
	}
	if reused && persisted.StorageKey() != storageKey {
		// Duplicate content reused existing row: clean up the newly uploaded object
		_ = s.store.Delete(context.Background(), storageKey)
	}

	presignedURL, err := s.store.PresignGetURL(ctx, persisted.StorageKey(), UploadPresignTTL)
	if err != nil {
		return UploadedMediaDTO{}, fmt.Errorf("presign uploaded media: %w", err)
	}

	return UploadedMediaDTO{
		ID:        persisted.ID().String(),
		URL:       presignedURL,
		MIMEType:  persisted.MIMEType(),
		SizeBytes: persisted.SizeBytes(),
	}, nil
}

func (s *Service) PresignMediaRedirect(ctx context.Context, requesterUserID, mediaID uuid.UUID) (string, error) {
	asset, err := s.repo.FindAssetByID(ctx, mediaID)
	if err != nil {
		return "", err
	}
	if asset.OwnerUserID() != requesterUserID {
		return "", domain.ErrMediaForbidden
	}
	url, err := s.store.PresignGetURL(ctx, asset.StorageKey(), RedirectPresignTTL)
	if err != nil {
		return "", fmt.Errorf("presign redirect media: %w", err)
	}
	return url, nil
}

func (s *Service) PurgePendingOrphans(ctx context.Context, olderThan time.Duration, limit int) (int64, error) {
	if limit <= 0 {
		limit = 1000
	}
	cutoff := s.now().Add(-olderThan)
	deleted, err := s.repo.DeletePendingOrphansBefore(ctx, cutoff, limit)
	if err != nil {
		return 0, err
	}
	for _, a := range deleted {
		if delErr := s.store.Delete(ctx, a.StorageKey()); delErr != nil {
			slog.Warn("delete orphan media object after db cleanup failed", "media_id", a.ID(), "storage_key", a.StorageKey(), "error", delErr)
		}
	}
	return int64(len(deleted)), nil
}
