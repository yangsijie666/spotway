package storage

import (
	"bytes"
	"context"
	"io"
	"net/http"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestS3ObjectStore_VirtualHostPresignOffline(t *testing.T) {
	store, err := NewS3ObjectStore(S3Config{
		Endpoint:        "https://oss-cn-hangzhou-internal.aliyuncs.com",
		PublicEndpoint:  "https://oss-cn-hangzhou.aliyuncs.com",
		UsePathStyle:    false,
		Region:          "oss-cn-hangzhou",
		Bucket:          "spotway-prod",
		AccessKeyID:     "AKIAEXAMPLE",
		SecretAccessKey: "SECRETEXAMPLE",
	})
	if err != nil {
		t.Fatalf("NewS3ObjectStore failed: %v", err)
	}

	u, err := store.PresignGetURL(context.Background(), "trip-1/abc.webp", 15*time.Minute)
	if err != nil {
		t.Fatalf("PresignGetURL failed: %v", err)
	}
	if !strings.HasPrefix(u, "https://spotway-prod.oss-cn-hangzhou.aliyuncs.com/trip-1/abc.webp") {
		t.Fatalf("expected virtual-hosted style public URL, got %q", u)
	}
	if !strings.Contains(u, "X-Amz-Signature=") {
		t.Fatalf("expected SigV4 signature in URL, got %q", u)
	}
}

func TestS3ObjectStore_PathStyleMediaPrefixPresignOffline(t *testing.T) {
	store, err := NewS3ObjectStore(S3Config{
		Endpoint:        "https://example-account.r2.cloudflarestorage.com",
		PublicEndpoint:  "https://spotway.app/media",
		UsePathStyle:    true,
		Region:          "auto",
		Bucket:          "spotway-media",
		AccessKeyID:     "AKIAEXAMPLE",
		SecretAccessKey: "SECRETEXAMPLE",
	})
	if err != nil {
		t.Fatalf("NewS3ObjectStore failed: %v", err)
	}

	u, err := store.PresignGetURL(context.Background(), "trip-1/abc.webp", 6*time.Hour)
	if err != nil {
		t.Fatalf("PresignGetURL failed: %v", err)
	}
	if !strings.HasPrefix(u, "https://spotway.app/media/spotway-media/trip-1/abc.webp?") {
		t.Fatalf("expected path-style /media prefix public URL, got %q", u)
	}
	if !strings.Contains(u, "X-Amz-Signature=") {
		t.Fatalf("expected SigV4 signature in URL, got %q", u)
	}
}

func TestS3ObjectStore_RealLocalMinIOStreamUploadPresignAndDelete(t *testing.T) {
	endpoint := os.Getenv("TEST_S3_ENDPOINT")
	if endpoint == "" {
		endpoint = "http://localhost:9000"
	}
	store, err := NewS3ObjectStore(S3Config{
		Endpoint:        endpoint,
		PublicEndpoint:  endpoint,
		UsePathStyle:    true,
		Region:          "us-east-1",
		Bucket:          "spotway-media",
		AccessKeyID:     "spotway_minio",
		SecretAccessKey: "spotway_minio_dev",
	})
	if err != nil {
		t.Fatalf("NewS3ObjectStore failed: %v", err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	if err := store.EnsureBucket(ctx); err != nil {
		t.Skipf("local S3/MinIO unavailable at %s: %v", endpoint, err)
	}

	payload := []byte{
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
	key := "test-trip/" + uuid.NewString() + ".png"

	// Wrap in io.Reader-only (non-seekable) to simulate real io.TeeReader stream
	nonSeekable := io.NopCloser(bytes.NewReader(payload))
	if err := store.PutStream(ctx, key, nonSeekable, int64(len(payload)), "image/png"); err != nil {
		t.Fatalf("PutStream failed: %v", err)
	}

	presigned, err := store.PresignGetURL(ctx, key, 15*time.Minute)
	if err != nil {
		t.Fatalf("PresignGetURL failed: %v", err)
	}

	resp, err := http.Get(presigned)
	if err != nil {
		t.Fatalf("HTTP GET presigned URL failed: %v", err)
	}
	defer func() { _ = resp.Body.Close() }()
	if resp.StatusCode != http.StatusOK {
		body, _ := io.ReadAll(resp.Body)
		t.Fatalf("expected 200 from presigned URL, got %d body=%s", resp.StatusCode, string(body))
	}
	gotBytes, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read presigned body: %v", err)
	}
	if !bytes.Equal(gotBytes, payload) {
		t.Fatalf("downloaded bytes mismatch: got %d bytes, want %d bytes", len(gotBytes), len(payload))
	}

	if err := store.Delete(ctx, key); err != nil {
		t.Fatalf("Delete failed: %v", err)
	}
	// Deleting non-existent key must silently succeed
	if err := store.Delete(ctx, key); err != nil {
		t.Fatalf("Delete missing key should silently ignore NoSuchKey, got %v", err)
	}
}
