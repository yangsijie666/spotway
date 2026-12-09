package http

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	appmedia "github.com/yangsijie666/spotway/backend/internal/application/media"
	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/persistence/postgres"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/storage"
)

var validPNG = []byte{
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

func makeMultipartImage(t *testing.T, filename string, data []byte) (*bytes.Buffer, string) {
	t.Helper()
	var buf bytes.Buffer
	mw := multipart.NewWriter(&buf)
	part, err := mw.CreateFormFile("file", filename)
	if err != nil {
		t.Fatalf("create form file: %v", err)
	}
	if _, err := part.Write(data); err != nil {
		t.Fatalf("write part: %v", err)
	}
	if err := mw.Close(); err != nil {
		t.Fatalf("close multipart: %v", err)
	}
	return &buf, mw.FormDataContentType()
}

func TestMediaHandler_UploadDedupAndCrossUserAuthWithRealPGAndS3(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:5432/spotway?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := postgres.NewPool(ctx, dsn, 5)
	if err != nil {
		t.Skipf("postgres unavailable: %v", err)
	}
	defer pool.Close()

	s3Endpoint := os.Getenv("TEST_S3_ENDPOINT")
	if s3Endpoint == "" {
		s3Endpoint = "http://localhost:9000"
	}
	store, err := storage.NewS3ObjectStore(storage.S3Config{
		Endpoint:        s3Endpoint,
		PublicEndpoint:  s3Endpoint,
		UsePathStyle:    true,
		Region:          "us-east-1",
		Bucket:          "spotway-media",
		AccessKeyID:     "spotway_minio",
		SecretAccessKey: "spotway_minio_dev",
	})
	if err != nil {
		t.Fatalf("NewS3ObjectStore: %v", err)
	}
	if err := store.EnsureBucket(ctx); err != nil {
		t.Skipf("local S3 unavailable: %v", err)
	}

	authRepo := postgres.NewAuthRepository(pool)
	uniq := uuid.NewString()[:8]
	emailA, _ := domainAuth.NewEmail("media-a-" + uniq + "@spotway.app")
	emailB, _ := domainAuth.NewEmail("media-b-" + uniq + "@spotway.app")
	userA, err := authRepo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domainAuth.OAuthIdentityProfile{
		Provider: domainAuth.ProviderGitHub, ProviderUserID: "ma-" + uniq, DisplayName: "A", VerifiedEmail: emailA,
	}, time.Now())
	if err != nil {
		t.Fatalf("create user A: %v", err)
	}
	userB, err := authRepo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domainAuth.OAuthIdentityProfile{
		Provider: domainAuth.ProviderGitHub, ProviderUserID: "mb-" + uniq, DisplayName: "B", VerifiedEmail: emailB,
	}, time.Now())
	if err != nil {
		t.Fatalf("create user B: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id IN ($1, $2)`, userA.ID(), userB.ID())
	})

	mediaRepo := postgres.NewMediaRepository(pool)
	mediaSvc := appmedia.NewService(mediaRepo, store)
	handler := NewMediaHandler(mediaSvc)

	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/v1/media", handler.Upload)
	mux.HandleFunc("GET /api/v1/media/{mediaId}", handler.Redirect)

	// 1. User A uploads valid PNG -> 201 + presigned URL works
	body1, ct1 := makeMultipartImage(t, "photo.png", validPNG)
	req1 := httptest.NewRequest(http.MethodPost, "/api/v1/media", body1)
	req1.Header.Set("Content-Type", ct1)
	req1 = req1.WithContext(ContextWithUser(req1.Context(), userA))
	rec1 := httptest.NewRecorder()
	mux.ServeHTTP(rec1, req1)
	if rec1.Code != http.StatusCreated {
		t.Fatalf("expected 201 on upload, got %d body=%s", rec1.Code, rec1.Body.String())
	}
	var env1 map[string]any
	_ = json.Unmarshal(rec1.Body.Bytes(), &env1)
	data1 := env1["data"].(map[string]any)
	mediaID := data1["id"].(string)
	presignedURL := data1["url"].(string)

	// Verify real HTTP GET on returned presigned URL
	dlResp, err := http.Get(presignedURL)
	if err != nil {
		t.Fatalf("fetch presigned upload URL: %v", err)
	}
	dlBytes, _ := io.ReadAll(dlResp.Body)
	_ = dlResp.Body.Close()
	if dlResp.StatusCode != http.StatusOK || !bytes.Equal(dlBytes, validPNG) {
		t.Fatalf("presigned GET mismatch: status=%d len=%d", dlResp.StatusCode, len(dlBytes))
	}

	// 2. Duplicate upload by User A returns same ID
	body2, ct2 := makeMultipartImage(t, "same.png", validPNG)
	req2 := httptest.NewRequest(http.MethodPost, "/api/v1/media", body2)
	req2.Header.Set("Content-Type", ct2)
	req2 = req2.WithContext(ContextWithUser(req2.Context(), userA))
	rec2 := httptest.NewRecorder()
	mux.ServeHTTP(rec2, req2)
	if rec2.Code != http.StatusCreated {
		t.Fatalf("expected 201 on dedup upload, got %d", rec2.Code)
	}
	var env2 map[string]any
	_ = json.Unmarshal(rec2.Body.Bytes(), &env2)
	if env2["data"].(map[string]any)["id"] != mediaID {
		t.Fatalf("expected dedup id %s, got %v", mediaID, env2["data"].(map[string]any)["id"])
	}

	// 3. Owner A GET /api/v1/media/{id} -> 302 + Cache-Control private, max-age=300
	reqGetA := httptest.NewRequest(http.MethodGet, "/api/v1/media/"+mediaID, nil)
	reqGetA = reqGetA.WithContext(ContextWithUser(reqGetA.Context(), userA))
	recGetA := httptest.NewRecorder()
	mux.ServeHTTP(recGetA, reqGetA)
	if recGetA.Code != http.StatusFound {
		t.Fatalf("expected 302 for owner A, got %d body=%s", recGetA.Code, recGetA.Body.String())
	}
	if recGetA.Header().Get("Cache-Control") != "private, max-age=300" {
		t.Fatalf("unexpected Cache-Control: %q", recGetA.Header().Get("Cache-Control"))
	}

	// 4. User B GET /api/v1/media/{id} -> 403 code=20003
	reqGetB := httptest.NewRequest(http.MethodGet, "/api/v1/media/"+mediaID, nil)
	reqGetB = reqGetB.WithContext(ContextWithUser(reqGetB.Context(), userB))
	recGetB := httptest.NewRecorder()
	mux.ServeHTTP(recGetB, reqGetB)
	if recGetB.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for user B, got %d", recGetB.Code)
	}
	var envB map[string]any
	_ = json.Unmarshal(recGetB.Body.Bytes(), &envB)
	if int(envB["code"].(float64)) != CodeForbidden {
		t.Fatalf("expected code 20003, got %v", envB["code"])
	}

	// 5. Spoofed non-image -> 400 code=40003
	bodyBad, ctBad := makeMultipartImage(t, "evil.png", []byte("not really a png"))
	reqBad := httptest.NewRequest(http.MethodPost, "/api/v1/media", bodyBad)
	reqBad.Header.Set("Content-Type", ctBad)
	reqBad = reqBad.WithContext(ContextWithUser(reqBad.Context(), userA))
	recBad := httptest.NewRecorder()
	mux.ServeHTTP(recBad, reqBad)
	if recBad.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 for spoofed image, got %d", recBad.Code)
	}
	var envBad map[string]any
	_ = json.Unmarshal(recBad.Body.Bytes(), &envBad)
	if int(envBad["code"].(float64)) != CodeInvalidMediaType {
		t.Fatalf("expected code 40003, got %v", envBad["code"])
	}
}
