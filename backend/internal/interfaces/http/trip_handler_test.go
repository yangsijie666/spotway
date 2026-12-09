package http

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"testing"
	"time"

	"github.com/google/uuid"
	apptrip "github.com/yangsijie666/spotway/backend/internal/application/trip"
	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	domainMedia "github.com/yangsijie666/spotway/backend/internal/domain/media"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/persistence/postgres"
	infraplace "github.com/yangsijie666/spotway/backend/internal/infrastructure/place"
)

type stubObjectStoreForTrip struct{}

func (stubObjectStoreForTrip) PutStream(_ context.Context, _ string, _ io.Reader, _ int64, _ string) error {
	return nil
}
func (stubObjectStoreForTrip) PresignGetURL(_ context.Context, key string, _ time.Duration) (string, error) {
	return "https://cdn.spotway.test/" + key + "?X-Amz-Signature=offline", nil
}
func (stubObjectStoreForTrip) Delete(_ context.Context, _ string) error { return nil }

func doJSONReq(t *testing.T, mux http.Handler, method, path string, user *domainAuth.User, body any) (*httptest.ResponseRecorder, map[string]any) {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if user != nil {
		req = req.WithContext(ContextWithUser(req.Context(), user))
	}
	rec := httptest.NewRecorder()
	mux.ServeHTTP(rec, req)

	var env map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &env); err != nil {
		t.Fatalf("%s %s non-json body (status=%d): %s", method, path, rec.Code, rec.Body.String())
	}
	return rec, env
}

func TestTripHandler_All8EndpointsAndInvariantsWithRealPG16(t *testing.T) {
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

	tz, err := infraplace.NewTZFResolver()
	if err != nil {
		t.Fatalf("NewTZFResolver: %v", err)
	}

	authRepo := postgres.NewAuthRepository(pool)
	uniq := uuid.NewString()[:8]
	emailA, _ := domainAuth.NewEmail("trip-a-" + uniq + "@spotway.app")
	emailB, _ := domainAuth.NewEmail("trip-b-" + uniq + "@spotway.app")
	userA, err := authRepo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domainAuth.OAuthIdentityProfile{
		Provider: domainAuth.ProviderGitHub, ProviderUserID: "ta-" + uniq, DisplayName: "A", VerifiedEmail: emailA,
	}, time.Now())
	if err != nil {
		t.Fatalf("create user A: %v", err)
	}
	userB, err := authRepo.UpsertUserByOAuthIdentityWithDefaultTrip(ctx, domainAuth.OAuthIdentityProfile{
		Provider: domainAuth.ProviderGitHub, ProviderUserID: "tb-" + uniq, DisplayName: "B", VerifiedEmail: emailB,
	}, time.Now())
	if err != nil {
		t.Fatalf("create user B: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE id IN ($1, $2)`, userA.ID(), userB.ID())
	})

	tripRepo := postgres.NewTripRepository(pool)
	mediaRepo := postgres.NewMediaRepository(pool)
	tripSvc := apptrip.NewService(tripRepo, mediaRepo, stubObjectStoreForTrip{}, tz)
	h := NewTripHandler(tripSvc)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/v1/trip", h.GetTrip)
	mux.HandleFunc("PATCH /api/v1/trip", h.UpdateTrip)
	mux.HandleFunc("PATCH /api/v1/trip/days/{dayId}", h.UpdateDayTheme)
	mux.HandleFunc("DELETE /api/v1/trip/days/{dayId}", h.DeleteDay)
	mux.HandleFunc("POST /api/v1/trip/items", h.CreateItem)
	mux.HandleFunc("PATCH /api/v1/trip/items/{itemId}", h.PatchItem)
	mux.HandleFunc("DELETE /api/v1/trip/items/{itemId}", h.DeleteItem)
	mux.HandleFunc("POST /api/v1/trip/items/batch-schedule", h.BatchSchedule)

	// Insert a pending media asset for user A to verify GET /trip media_urls and pending->attached transition
	tripAID, err := mediaRepo.FindTripIDByOwner(ctx, userA.ID())
	if err != nil {
		t.Fatalf("find trip A id: %v", err)
	}
	mediaAsset, err := domainMedia.NewPendingAsset(
		uuid.Nil, tripAID, userA.ID(), tripAID.String()+"/cover-"+uniq+".webp", "image/webp", 1234,
		"1234567890abcdef1234567890abcdef1234567890abcdef1234567890abcd"+uniq[:2], time.Now(),
	)
	if err != nil {
		t.Fatalf("NewPendingAsset: %v", err)
	}
	mediaAsset, _, err = mediaRepo.CreateOrReuseBySHA256(ctx, mediaAsset)
	if err != nil {
		t.Fatalf("CreateOrReuseBySHA256: %v", err)
	}

	// 1. GET /api/v1/trip pure read-only returns 1 default day + presigned media_urls
	rec, env := doJSONReq(t, mux, http.MethodGet, "/api/v1/trip", userA, nil)
	if rec.Code != http.StatusOK || int(env["code"].(float64)) != 0 {
		t.Fatalf("GET /trip failed: %d %v", rec.Code, env)
	}
	tripData := env["data"].(map[string]any)
	days := tripData["days"].([]any)
	if len(days) != 1 {
		t.Fatalf("expected 1 default day, got %d", len(days))
	}
	mediaURLs := tripData["media_urls"].(map[string]any)
	if mediaURLs[mediaAsset.ID().String()] == "" {
		t.Fatalf("expected presigned media_urls entry for %s, got %v", mediaAsset.ID(), mediaURLs)
	}

	// 2. PATCH /api/v1/trip: reject budget=0 (30004), then expand 3 -> 5 days
	rec, env = doJSONReq(t, mux, http.MethodPatch, "/api/v1/trip", userA, map[string]any{
		"budget_amount": 0,
		"version":       1,
	})
	if rec.Code != http.StatusBadRequest || int(env["code"].(float64)) != CodeDomainValidation {
		t.Fatalf("expected 400 (30004) for budget_amount=0, got %d %v", rec.Code, env)
	}

	rec, env = doJSONReq(t, mux, http.MethodPatch, "/api/v1/trip", userA, map[string]any{
		"title":         "京都深秋五日行",
		"budget_amount": 250000,
		"start_date":    "2026-11-18",
		"days_count":    5,
		"version":       1,
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH /trip expand failed: %d %v", rec.Code, env)
	}
	days5 := env["data"].(map[string]any)["days"].([]any)
	if len(days5) != 5 {
		t.Fatalf("expected 5 days after expand, got %d", len(days5))
	}
	day1ID := days5[0].(map[string]any)["id"].(string)
	day2ID := days5[1].(map[string]any)["id"].(string)
	day4ID := days5[3].(map[string]any)["id"].(string)

	// 3. PATCH /api/v1/trip/days/{dayId} updates theme
	rec, env = doJSONReq(t, mux, http.MethodPatch, "/api/v1/trip/days/"+day2ID, userA, map[string]any{
		"theme_title": "四条河原町与锦市场",
	})
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["theme_title"] != "四条河原町与锦市场" {
		t.Fatalf("PATCH day theme failed: %d %v", rec.Code, env)
	}

	// 4. POST /api/v1/trip/items with client UUIDv7, nil main_location (soft validation), cover_media_id
	foodUUID, _ := uuid.NewV7()
	foodBody := map[string]any{
		"id":             foodUUID.String(),
		"category":       "food",
		"name":           "麺屋 猪一",
		"day_id":         day2ID,
		"main_location":  nil,
		"open_slots":     []map[string]string{{"start": "11:00", "end": "14:30"}},
		"closed_days":    []int{1},
		"rating":         4.8,
		"per_capita":     map[string]any{"amount": 1800, "currency": "JPY"},
		"estimated_spend": map[string]any{"amount": 14000, "currency": "JPY"},
		"cover_media_id": mediaAsset.ID().String(),
		"backup_locations": []map[string]any{{
			"id": "bk_1", "name": "猪一 離れ", "address": "京都", "lat": 35.002, "lng": 135.765, "provider": "google", "rating": 4.7,
		}},
		"content_blocks": []map[string]any{{"id": "blk1", "type": "paragraph", "text": "白酱油拉面"}},
	}
	rec, env = doJSONReq(t, mux, http.MethodPost, "/api/v1/trip/items", userA, foodBody)
	if rec.Code != http.StatusCreated {
		t.Fatalf("POST /items failed: %d %v", rec.Code, env)
	}
	// Repeat POST with SAME UUIDv7 by user A -> natural idempotency returns same item
	rec, env = doJSONReq(t, mux, http.MethodPost, "/api/v1/trip/items", userA, foodBody)
	if rec.Code != http.StatusCreated || env["data"].(map[string]any)["id"] != foodUUID.String() {
		t.Fatalf("idempotent POST /items failed: %d %v", rec.Code, env)
	}
	// Cross-user POST with SAME UUIDv7 by user B -> 409 code=30005
	rec, env = doJSONReq(t, mux, http.MethodPost, "/api/v1/trip/items", userB, map[string]any{
		"id": foodUUID.String(), "category": "food", "name": "Steal ID",
	})
	if rec.Code != http.StatusConflict || int(env["code"].(float64)) != CodeItemIDConflict {
		t.Fatalf("expected 409 (30005) on cross-user item ID conflict, got %d %v", rec.Code, env)
	}
	// Verify media asset transitioned pending -> attached
	var mediaStatus string
	if err := pool.QueryRow(ctx, `SELECT status FROM media_assets WHERE id = $1`, mediaAsset.ID()).Scan(&mediaStatus); err != nil || mediaStatus != "attached" {
		t.Fatalf("expected media status attached, got %q err=%v", mediaStatus, err)
	}

	// 5. PATCH /api/v1/trip/items/{itemId}:
	// 5a. Immutable category -> 400 (30003)
	rec, env = doJSONReq(t, mux, http.MethodPatch, "/api/v1/trip/items/"+foodUUID.String(), userA, map[string]any{
		"version": 1, "category": "shopping",
	})
	if rec.Code != http.StatusBadRequest || int(env["code"].(float64)) != CodeCategoryImmutable {
		t.Fatalf("expected 400 (30003) for category change, got %d %v", rec.Code, env)
	}
	// 5b. Swap backup -> main (omitting content_blocks) computes timezone=Asia/Tokyo and preserves content_blocks
	rec, env = doJSONReq(t, mux, http.MethodPatch, "/api/v1/trip/items/"+foodUUID.String(), userA, map[string]any{
		"version": 1,
		"main_location": map[string]any{
			"name": "猪一 離れ", "address": "京都", "lat": 35.002, "lng": 135.765, "provider": "google",
		},
		"backup_locations": []any{},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH /items main_location failed: %d %v", rec.Code, env)
	}
	patchedItem := env["data"].(map[string]any)
	if int(patchedItem["version"].(float64)) != 2 {
		t.Fatalf("expected version=2, got %v", patchedItem["version"])
	}
	if patchedItem["main_location"].(map[string]any)["timezone"] != "Asia/Tokyo" {
		t.Fatalf("expected server-derived timezone Asia/Tokyo, got %v", patchedItem["main_location"])
	}
	if len(patchedItem["content_blocks"].([]any)) != 1 {
		t.Fatalf("expected omitted content_blocks preserved, got %v", patchedItem["content_blocks"])
	}
	// 5c. Stale version=1 -> 409 (30002)
	rec, env = doJSONReq(t, mux, http.MethodPatch, "/api/v1/trip/items/"+foodUUID.String(), userA, map[string]any{
		"version": 1, "name": "Stale Edit",
	})
	if rec.Code != http.StatusConflict || int(env["code"].(float64)) != CodeVersionConflict {
		t.Fatalf("expected 409 (30002) on stale version, got %d %v", rec.Code, env)
	}

	// 6. Create 3-night stay (day1..day4) with nightly spend, then DELETE middle day (day2)
	rec, env = doJSONReq(t, mux, http.MethodPost, "/api/v1/trip/items", userA, map[string]any{
		"category":        "stay",
		"name":            "Ace Hotel Kyoto",
		"day_id":          day1ID,
		"checkout_day_id": day4ID,
		"estimated_spend": map[string]any{
			"amount":          63000,
			"currency":        "JPY",
			"stay_mode":       "nightly",
			"nightly_amounts": []float64{20000, 21000, 22000},
		},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create stay failed: %d %v", rec.Code, env)
	}
	stayID := env["data"].(map[string]any)["id"].(string)

	rec, env = doJSONReq(t, mux, http.MethodDelete, "/api/v1/trip/days/"+day2ID, userA, nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("DELETE middle day failed: %d %v", rec.Code, env)
	}
	delData := env["data"].(map[string]any)
	remDays := delData["days"].([]any)
	if len(remDays) != 4 {
		t.Fatalf("expected 4 remaining days, got %d", len(remDays))
	}
	for i, d := range remDays {
		if int(d.(map[string]any)["day_number"].(float64)) != i+1 {
			t.Fatalf("expected continuous day_number %d, got %v", i+1, d)
		}
	}
	affected := delData["affected_items"].([]any)
	if len(affected) != 2 {
		t.Fatalf("expected 2 affected items (food unscheduled + stay truncated), got %v", affected)
	}
	var stayTruncatedOK, foodUnscheduledOK bool
	for _, a := range affected {
		m := a.(map[string]any)
		if m["id"] == stayID {
			sp := m["estimated_spend"].(map[string]any)
			if m["day_id"] == day1ID && m["checkout_day_id"] == day4ID && int(sp["amount"].(float64)) == 41000 {
				stayTruncatedOK = true
			}
		}
		if m["id"] == foodUUID.String() && m["day_id"] == nil {
			foodUnscheduledOK = true
		}
	}
	if !stayTruncatedOK || !foodUnscheduledOK {
		t.Fatalf("unexpected affected_items on middle-day delete: %v", affected)
	}

	// 7. POST /api/v1/trip/items/batch-schedule: schedule food to day1, then clear day1 with target_day_id=null
	rec, env = doJSONReq(t, mux, http.MethodPost, "/api/v1/trip/items/batch-schedule", userA, map[string]any{
		"target_day_id": day1ID,
		"item_ids":      []string{foodUUID.String()},
	})
	if rec.Code != http.StatusOK || len(env["data"].(map[string]any)["affected_items"].([]any)) != 1 {
		t.Fatalf("batch-schedule assign failed: %d %v", rec.Code, env)
	}
	rec, env = doJSONReq(t, mux, http.MethodPost, "/api/v1/trip/items/batch-schedule", userA, map[string]any{
		"target_day_id": nil,
		"item_ids":      []string{foodUUID.String(), stayID},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("batch-schedule clear (null) failed: %d %v", rec.Code, env)
	}
	for _, a := range env["data"].(map[string]any)["affected_items"].([]any) {
		m := a.(map[string]any)
		if m["day_id"] != nil || m["checkout_day_id"] != nil {
			t.Fatalf("expected cleared day_id & checkout_day_id, got %v", m)
		}
	}

	// 8. DELETE /api/v1/trip/items/{itemId}
	rec, env = doJSONReq(t, mux, http.MethodDelete, "/api/v1/trip/items/"+foodUUID.String(), userA, nil)
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["deleted_item_id"] != foodUUID.String() {
		t.Fatalf("DELETE /items failed: %d %v", rec.Code, env)
	}
}
