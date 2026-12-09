package media

import (
	"bytes"
	"context"
	"errors"
	"io"
	"testing"
	"time"

	"github.com/google/uuid"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/media"
)

// Minimal valid 1x1 PNG bytes
var samplePNG = []byte{
	0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
	0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01,
	0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
	0x89, 0x00, 0x00, 0x00, 0x0a, 0x49, 0x44, 0x41,
	0x54, 0x78, 0x9c, 0x63, 0x00, 0x01, 0x00, 0x00,
	0x05, 0x00, 0x01, 0x0d, 0x0a, 0x2d, 0xb4, 0x00,
	0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, 0xae,
	0x42, 0x60, 0x82,
}

type memObjectStore struct {
	objects map[string][]byte
	deleted []string
}

func newMemObjectStore() *memObjectStore {
	return &memObjectStore{objects: map[string][]byte{}}
}

func (m *memObjectStore) PutStream(_ context.Context, key string, body io.Reader, _ int64, _ string) error {
	data, err := io.ReadAll(body)
	if err != nil {
		return err
	}
	m.objects[key] = data
	return nil
}

func (m *memObjectStore) PresignGetURL(_ context.Context, key string, ttl time.Duration) (string, error) {
	return "https://cdn.test/" + key + "?ttl=" + ttl.String(), nil
}

func (m *memObjectStore) Delete(_ context.Context, key string) error {
	delete(m.objects, key)
	m.deleted = append(m.deleted, key)
	return nil
}

type memMediaRepo struct {
	tripByOwner map[uuid.UUID]uuid.UUID
	byID        map[uuid.UUID]*domain.MediaAsset
	byHash      map[string]*domain.MediaAsset
	failCreate  error
}

func newMemMediaRepo(ownerID, tripID uuid.UUID) *memMediaRepo {
	return &memMediaRepo{
		tripByOwner: map[uuid.UUID]uuid.UUID{ownerID: tripID},
		byID:        map[uuid.UUID]*domain.MediaAsset{},
		byHash:      map[string]*domain.MediaAsset{},
	}
}

func (r *memMediaRepo) FindTripIDByOwner(_ context.Context, ownerID uuid.UUID) (uuid.UUID, error) {
	tid, ok := r.tripByOwner[ownerID]
	if !ok {
		return uuid.Nil, domain.ErrMediaNotFound
	}
	return tid, nil
}
func (r *memMediaRepo) CreateOrReuseBySHA256(_ context.Context, a *domain.MediaAsset) (*domain.MediaAsset, bool, error) {
	if r.failCreate != nil {
		return nil, false, r.failCreate
	}
	k := a.TripID().String() + ":" + a.SHA256Hex()
	if existing, ok := r.byHash[k]; ok {
		return existing, true, nil
	}
	r.byHash[k] = a
	r.byID[a.ID()] = a
	return a, false, nil
}
func (r *memMediaRepo) FindAssetByID(_ context.Context, id uuid.UUID) (*domain.MediaAsset, error) {
	a, ok := r.byID[id]
	if !ok {
		return nil, domain.ErrMediaNotFound
	}
	return a, nil
}
func (r *memMediaRepo) ListTripAssets(_ context.Context, _ uuid.UUID) ([]*domain.MediaAsset, error) {
	return nil, nil
}
func (r *memMediaRepo) MarkAttachedByIDs(_ context.Context, _ uuid.UUID, _ []uuid.UUID) error {
	return nil
}
func (r *memMediaRepo) ListPendingOrphansBefore(_ context.Context, _ time.Time, _ int) ([]*domain.MediaAsset, error) {
	return nil, nil
}
func (r *memMediaRepo) DeletePendingOrphansBefore(_ context.Context, before time.Time, limit int) ([]*domain.MediaAsset, error) {
	var deleted []*domain.MediaAsset
	for id, a := range r.byID {
		if a.Status() == domain.StatusPending && a.CreatedAt().Before(before) {
			deleted = append(deleted, a)
			delete(r.byID, id)
			delete(r.byHash, a.TripID().String()+":"+a.SHA256Hex())
			if limit > 0 && len(deleted) >= limit {
				break
			}
		}
	}
	return deleted, nil
}
func (r *memMediaRepo) DeleteByIDsBatch(_ context.Context, _ []uuid.UUID) (int64, error) {
	return 0, nil
}

func TestMediaService_RejectsSpoofedMagicBytesAndOversize(t *testing.T) {
	ownerID, tripID := uuid.New(), uuid.New()
	store := newMemObjectStore()
	repo := newMemMediaRepo(ownerID, tripID)
	svc := NewService(repo, store)

	// Spoofed text pretending to be image
	_, err := svc.UploadImageStream(context.Background(), ownerID, bytes.NewReader([]byte("<html>not an image</html>")), -1)
	if !errors.Is(err, domain.ErrInvalidMediaType) {
		t.Fatalf("expected ErrInvalidMediaType (40003), got %v", err)
	}
	if len(store.objects) != 0 {
		t.Fatalf("must not upload invalid file to object store")
	}

	// Oversize (> 10MB) starting with valid PNG header
	big := append(append([]byte{}, samplePNG...), make([]byte, domain.MaxImageSizeBytes+10)...)
	_, err = svc.UploadImageStream(context.Background(), ownerID, bytes.NewReader(big), int64(len(big)))
	if !errors.Is(err, domain.ErrMediaTooLarge) {
		t.Fatalf("expected ErrMediaTooLarge (40002), got %v", err)
	}
}

func TestMediaService_DedupCompensationAndCrossUserIsolation(t *testing.T) {
	ownerA, ownerB, tripA := uuid.New(), uuid.New(), uuid.New()
	store := newMemObjectStore()
	repo := newMemMediaRepo(ownerA, tripA)
	svc := NewService(repo, store)

	// 1. Valid upload succeeds & returns presigned URL
	dto1, err := svc.UploadImageStream(context.Background(), ownerA, bytes.NewReader(samplePNG), int64(len(samplePNG)))
	if err != nil {
		t.Fatalf("UploadImageStream failed: %v", err)
	}
	if dto1.MIMEType != "image/png" || dto1.SizeBytes != len(samplePNG) || dto1.URL == "" {
		t.Fatalf("unexpected upload DTO: %+v", dto1)
	}

	// 2. Duplicate upload reuses same ID and cleans up duplicate object
	dto2, err := svc.UploadImageStream(context.Background(), ownerA, bytes.NewReader(samplePNG), int64(len(samplePNG)))
	if err != nil {
		t.Fatalf("duplicate upload failed: %v", err)
	}
	if dto2.ID != dto1.ID {
		t.Fatalf("expected dedup to return same id %s, got %s", dto1.ID, dto2.ID)
	}
	if len(store.objects) != 1 || len(store.deleted) != 1 {
		t.Fatalf("expected duplicate S3 object cleaned up: objects=%d deleted=%d", len(store.objects), len(store.deleted))
	}

	// 3. Owner A can presign redirect, User B gets ErrMediaForbidden (20003)
	mediaUUID := uuid.MustParse(dto1.ID)
	redirectURL, err := svc.PresignMediaRedirect(context.Background(), ownerA, mediaUUID)
	if err != nil || redirectURL == "" {
		t.Fatalf("owner presign failed: url=%q err=%v", redirectURL, err)
	}
	if _, err := svc.PresignMediaRedirect(context.Background(), ownerB, mediaUUID); !errors.Is(err, domain.ErrMediaForbidden) {
		t.Fatalf("expected ErrMediaForbidden for user B, got %v", err)
	}

	// 4. DB failure triggers S3 Delete compensation
	repo.failCreate = errors.New("db down")
	otherPNG := append(append([]byte{}, samplePNG...), 0x00)
	if _, err := svc.UploadImageStream(context.Background(), ownerA, bytes.NewReader(otherPNG), int64(len(otherPNG))); err == nil {
		t.Fatalf("expected error on db failure")
	}
	if len(store.deleted) != 2 {
		t.Fatalf("expected S3 Delete compensation on DB failure, deleted=%d", len(store.deleted))
	}
}

func TestMediaService_PurgePendingOrphansSkipsAttachedAssets(t *testing.T) {
	ownerID, tripID := uuid.New(), uuid.New()
	store := newMemObjectStore()
	repo := newMemMediaRepo(ownerID, tripID)
	now := time.Date(2026, 12, 9, 12, 0, 0, 0, time.UTC)
	oldTime := now.Add(-48 * time.Hour)

	pendingAsset := domain.RehydrateAsset(uuid.New(), tripID, ownerID, tripID.String()+"/old-pending.png", "image/png", 100, "sha-pending", domain.StatusPending, oldTime)
	attachedAsset := domain.RehydrateAsset(uuid.New(), tripID, ownerID, tripID.String()+"/old-attached.png", "image/png", 100, "sha-attached", domain.StatusAttached, oldTime)
	repo.byID[pendingAsset.ID()] = pendingAsset
	repo.byID[attachedAsset.ID()] = attachedAsset
	store.objects[pendingAsset.StorageKey()] = samplePNG
	store.objects[attachedAsset.StorageKey()] = samplePNG

	svc := NewService(repo, store)
	svc.now = func() time.Time { return now }

	deletedCount, err := svc.PurgePendingOrphans(context.Background(), 24*time.Hour, 100)
	if err != nil {
		t.Fatalf("PurgePendingOrphans failed: %v", err)
	}
	if deletedCount != 1 {
		t.Fatalf("expected 1 pending orphan deleted, got %d", deletedCount)
	}
	if _, exists := store.objects[pendingAsset.StorageKey()]; exists {
		t.Fatalf("expected pending orphan object deleted from store")
	}
	if _, exists := store.objects[attachedAsset.StorageKey()]; !exists {
		t.Fatalf("attached asset object MUST NOT be deleted from store")
	}
}
