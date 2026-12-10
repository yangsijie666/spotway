package http

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	appauth "github.com/yangsijie666/spotway/backend/internal/application/auth"
	appfx "github.com/yangsijie666/spotway/backend/internal/application/fx"
	appmedia "github.com/yangsijie666/spotway/backend/internal/application/media"
	appplace "github.com/yangsijie666/spotway/backend/internal/application/place"
	apptrip "github.com/yangsijie666/spotway/backend/internal/application/trip"
	domainAuth "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	domainPlace "github.com/yangsijie666/spotway/backend/internal/domain/place"
	infrafx "github.com/yangsijie666/spotway/backend/internal/infrastructure/fx"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/oauth"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/persistence/postgres"
	infraplace "github.com/yangsijie666/spotway/backend/internal/infrastructure/place"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/storage"
)

type e2eRoundTripFunc func(*http.Request) (*http.Response, error)

func (f e2eRoundTripFunc) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestFullBackendE2E_All17RoutesRealPG16AndS3(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:6432/spotway?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := postgres.NewPool(ctx, dsn, 10)
	if err != nil {
		t.Skipf("postgres/pgbouncer unavailable at %s: %v", dsn, err)
	}
	t.Cleanup(pool.Close)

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

	tz, err := infraplace.NewTZFResolver()
	if err != nil {
		t.Fatalf("NewTZFResolver: %v", err)
	}

	uniq := uuid.NewString()[:8]
	userEmail, _ := domainAuth.NewEmail("e2e-" + uniq + "@spotway.app")
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), `DELETE FROM users WHERE email = $1`, userEmail.String()); err != nil {
			t.Errorf("cleanup e2e user %s: %v", userEmail.String(), err)
		}
	})

	oauthProvider := &stubOAuthProvider{
		profile: domainAuth.OAuthIdentityProfile{
			Provider:       domainAuth.ProviderGitHub,
			ProviderUserID: "e2e-" + uniq,
			ProviderLogin:  "e2e-" + uniq,
			DisplayName:    "林屿 E2E",
			VerifiedEmail:  userEmail,
			AvatarURL:      "https://avatars.example/e2e.png",
		},
	}

	authRepo := postgres.NewAuthRepository(pool)
	tripRepo := postgres.NewTripRepository(pool)
	mediaRepo := postgres.NewMediaRepository(pool)
	cacheRepo := postgres.NewPlaceCacheRepository(pool)
	fxRepo := postgres.NewFxRepository(pool)

	authSvc := appauth.NewService(authRepo, oauthProvider, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "e2e-oauth-state-secret-32-bytes!",
	})
	tripSvc := apptrip.NewService(tripRepo, mediaRepo, store, tz)
	mediaSvc := appmedia.NewService(mediaRepo, store)
	placeSvc := appplace.NewService(
		&stubPlaceProvider{name: domainPlace.ProviderAmap, configured: true, err: context.DeadlineExceeded},
		&stubPlaceProvider{
			name:       domainPlace.ProviderGoogle,
			configured: true,
			cands: []domainPlace.Candidate{{
				Name: "麺屋 猪一", Address: "京都市下京区", Lat: 35.00192, Lng: 135.76695, PlaceID: "ChIJ_e2e",
			}},
			rev: domainPlace.ReverseResult{Name: "麺屋 猪一", Address: "京都市下京区", PlaceID: "ChIJ_e2e"},
		},
		cacheRepo,
		tz,
	)
	fxClient := infrafx.NewFrankfurterClientWithOptions("https://fx.test", &http.Client{
		Transport: e2eRoundTripFunc(func(_ *http.Request) (*http.Response, error) {
			return &http.Response{
				StatusCode: http.StatusOK,
				Body: io.NopCloser(bytes.NewBufferString(
					`{"rates":{"JPY":21.0,"USD":0.138,"EUR":0.128,"HKD":1.08,"THB":4.72,"KRW":192.0}}`,
				)),
			}, nil
		}),
	}, []time.Duration{time.Millisecond})
	fxSvc := appfx.NewService(fxRepo, fxClient)
	if err := fxSvc.SyncDailyRates(ctx); err != nil {
		t.Fatalf("SyncDailyRates: %v", err)
	}

	router := NewRouter(RouterDeps{
		Health:        NewHealthHandler(pool),
		Auth:          NewAuthHandler(authSvc, false),
		Trip:          NewTripHandler(tripSvc),
		Media:         NewMediaHandler(mediaSvc),
		Place:         NewPlaceHandler(placeSvc),
		Fx:            NewFxHandler(fxSvc),
		AllowedOrigin: "http://localhost:3000",
	})

	// 1. Health check -> 200 code=0
	rec := httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/health", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("health failed: %d %s", rec.Code, rec.Body.String())
	}

	// 2. OAuth login -> callback -> session cookie
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/login", nil))
	if rec.Code != http.StatusFound {
		t.Fatalf("login failed: %d", rec.Code)
	}
	loc, _ := url.Parse(rec.Header().Get("Location"))
	var stateCookie *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == OAuthStateCookieName {
			stateCookie = c
		}
	}
	reqCB := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?code=gho_ok&state="+url.QueryEscape(loc.Query().Get("state")), nil)
	reqCB.AddCookie(stateCookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, reqCB)
	if rec.Code != http.StatusFound {
		t.Fatalf("callback failed: %d %s", rec.Code, rec.Body.String())
	}
	var sessCookie *http.Cookie
	for _, c := range rec.Result().Cookies() {
		if c.Name == SessionCookieName {
			sessCookie = c
		}
	}
	if sessCookie == nil {
		t.Fatalf("missing session cookie after callback")
	}

	callAuthed := func(method, path string, body any) (*httptest.ResponseRecorder, map[string]any) {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req := httptest.NewRequest(method, path, &buf)
		req.Header.Set("Content-Type", "application/json")
		req.AddCookie(sessCookie)
		r := httptest.NewRecorder()
		router.ServeHTTP(r, req)
		var env map[string]any
		_ = json.Unmarshal(r.Body.Bytes(), &env)
		return r, env
	}

	// 3. GET /api/v1/auth/me (waitlisted) -> redeem invite -> GET /api/v1/trip (1 default day), then expand to 3 days
	rec, env := callAuthed(http.MethodGet, "/api/v1/auth/me", nil)
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["email"] != userEmail.String() {
		t.Fatalf("/auth/me failed: %d %v", rec.Code, env)
	}
	if env["data"].(map[string]any)["access_status"] != "waitlisted" {
		t.Fatalf("expected waitlisted access_status for new OAuth user, got %v", env["data"])
	}
	if _, hasAct := env["data"].(map[string]any)["activated_at"]; hasAct {
		t.Fatalf("/auth/me must not expose activated_at: %v", env["data"])
	}

	// Activate via invite code redemption before calling workspace endpoints
	inviteAdminRepo := postgres.NewInviteAdminRepository(pool)
	e2eCode, err := domainAuth.NewInviteCode("SPOT-E2E-"+strings.ToUpper(uniq), 1, nil, "e2e", time.Now().UTC())
	if err != nil {
		t.Fatalf("NewInviteCode: %v", err)
	}
	if err := inviteAdminRepo.CreateInviteCodes(ctx, []*domainAuth.InviteCode{e2eCode}); err != nil {
		t.Fatalf("CreateInviteCodes: %v", err)
	}
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), `DELETE FROM invite_redemptions WHERE invite_code_id = $1`, e2eCode.ID()); err != nil {
			t.Errorf("cleanup e2e invite redemptions: %v", err)
		}
		if _, err := pool.Exec(context.Background(), `DELETE FROM invite_codes WHERE id = $1`, e2eCode.ID()); err != nil {
			t.Errorf("cleanup e2e invite code: %v", err)
		}
	})
	rec, env = callAuthed(http.MethodPost, "/api/v1/auth/invite/redeem", map[string]any{
		"code": e2eCode.Code(),
	})
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["access_status"] != "active" {
		t.Fatalf("redeem invite failed: %d %v", rec.Code, env)
	}

	rec, env = callAuthed(http.MethodGet, "/api/v1/trip", nil)
	if rec.Code != http.StatusOK || len(env["data"].(map[string]any)["days"].([]any)) != 1 {
		t.Fatalf("/trip failed: %d %v", rec.Code, env)
	}
	rec, env = callAuthed(http.MethodPatch, "/api/v1/trip", map[string]any{
		"version":    1,
		"days_count": 3,
	})
	if rec.Code != http.StatusOK || len(env["data"].(map[string]any)["days"].([]any)) != 3 {
		t.Fatalf("PATCH /trip expand failed: %d %v", rec.Code, env)
	}
	day2ID := env["data"].(map[string]any)["days"].([]any)[1].(map[string]any)["id"].(string)

	// 4. Upload cover image -> POST /api/v1/media
	mpBuf, mpCT := makeMultipartImage(t, "ramen.png", validPNG)
	upReq := httptest.NewRequest(http.MethodPost, "/api/v1/media", mpBuf)
	upReq.Header.Set("Content-Type", mpCT)
	upReq.AddCookie(sessCookie)
	rec = httptest.NewRecorder()
	router.ServeHTTP(rec, upReq)
	if rec.Code != http.StatusCreated {
		t.Fatalf("upload media failed: %d %s", rec.Code, rec.Body.String())
	}
	_ = json.Unmarshal(rec.Body.Bytes(), &env)
	mediaID := env["data"].(map[string]any)["id"].(string)

	// 5. Create unlocated food item with client UUIDv7 scheduled on Day 2
	itemID, _ := uuid.NewV7()
	rec, env = callAuthed(http.MethodPost, "/api/v1/trip/items", map[string]any{
		"id":              itemID.String(),
		"category":        "food",
		"name":            "麺屋 猪一",
		"day_id":          day2ID,
		"cover_media_id":  mediaID,
		"per_capita":      map[string]any{"amount": 1800, "currency": "JPY"},
		"estimated_spend": map[string]any{"amount": 5400, "currency": "JPY"},
		"open_slots":      []map[string]string{{"start": "11:00", "end": "14:30"}},
		"backup_locations": []map[string]any{{
			"id": "bk1", "name": "分店", "address": "京都", "lat": 35.002, "lng": 135.766, "provider": "google", "rating": 4.7,
		}},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create food failed: %d %v", rec.Code, env)
	}

	// 6. Search places -> GET /api/v1/places/search
	rec, env = callAuthed(http.MethodGet, "/api/v1/places/search?q=e2e_inoichi_"+uniq+"&lat=35.008&lng=135.762&provider=auto", nil)
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["provider_used"] != "google" {
		t.Fatalf("places search failed: %d %v", rec.Code, env)
	}

	// 7. PATCH item (swap backup -> main + reject category change 30003)
	rec, env = callAuthed(http.MethodPatch, "/api/v1/trip/items/"+itemID.String(), map[string]any{
		"version": 1, "category": "stay",
	})
	if rec.Code != http.StatusBadRequest || int(env["code"].(float64)) != CodeCategoryImmutable {
		t.Fatalf("expected 30003 on category mutation, got %d %v", rec.Code, env)
	}
	rec, env = callAuthed(http.MethodPatch, "/api/v1/trip/items/"+itemID.String(), map[string]any{
		"version": 1,
		"main_location": map[string]any{
			"name": "分店", "address": "京都", "lat": 35.002, "lng": 135.766, "provider": "google",
		},
		"backup_locations": []any{},
	})
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["main_location"].(map[string]any)["timezone"] != "Asia/Tokyo" {
		t.Fatalf("patch main_location failed: %d %v", rec.Code, env)
	}

	// 8. Expand trip to 5 days -> create 3-night stay -> delete middle day -> clear day via batch-schedule(null)
	rec, env = callAuthed(http.MethodPatch, "/api/v1/trip", map[string]any{"version": 2, "days_count": 5})
	if rec.Code != http.StatusOK {
		t.Fatalf("expand 5 days failed: %d %v", rec.Code, env)
	}
	days5 := env["data"].(map[string]any)["days"].([]any)
	d1 := days5[0].(map[string]any)["id"].(string)
	d2 := days5[1].(map[string]any)["id"].(string)
	d4 := days5[3].(map[string]any)["id"].(string)

	rec, env = callAuthed(http.MethodPost, "/api/v1/trip/items", map[string]any{
		"category": "stay", "name": "Kyoto Inn", "day_id": d1, "checkout_day_id": d4,
		"estimated_spend": map[string]any{"amount": 60000, "currency": "JPY", "stay_mode": "nightly", "nightly_amounts": []float64{20000, 20000, 20000}},
	})
	if rec.Code != http.StatusCreated {
		t.Fatalf("create stay failed: %d %v", rec.Code, env)
	}
	stayID := env["data"].(map[string]any)["id"].(string)

	rec, env = callAuthed(http.MethodDelete, "/api/v1/trip/days/"+d2, nil)
	if rec.Code != http.StatusOK || len(env["data"].(map[string]any)["days"].([]any)) != 4 {
		t.Fatalf("delete middle day failed: %d %v", rec.Code, env)
	}

	rec, env = callAuthed(http.MethodPost, "/api/v1/trip/items/batch-schedule", map[string]any{
		"target_day_id": nil, "item_ids": []string{stayID},
	})
	if rec.Code != http.StatusOK {
		t.Fatalf("batch-schedule null clear failed: %d %v", rec.Code, env)
	}

	// 9. GET /api/v1/fx-rates (only rates_to_cny, no base_currency/source)
	rec, env = callAuthed(http.MethodGet, "/api/v1/fx-rates", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("fx-rates failed: %d %v", rec.Code, env)
	}
	fxData := env["data"].(map[string]any)
	if _, hasBase := fxData["base_currency"]; hasBase {
		t.Fatalf("fx-rates must not expose base_currency")
	}
	if _, hasSource := fxData["source"]; hasSource {
		t.Fatalf("fx-rates must not expose source")
	}
	if len(fxData["rates_to_cny"].(map[string]any)) != 7 {
		t.Fatalf("expected 7 rates_to_cny, got %v", fxData)
	}

	// 10. POST /api/v1/auth/logout -> subsequent GET /trip returns 401 (20001)
	rec, env = callAuthed(http.MethodPost, "/api/v1/auth/logout", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("logout failed: %d %v", rec.Code, env)
	}
	rec, env = callAuthed(http.MethodGet, "/api/v1/trip", nil)
	if rec.Code != http.StatusUnauthorized || int(env["code"].(float64)) != CodeUnauthorized {
		t.Fatalf("expected 401 (20001) after logout, got %d %v", rec.Code, env)
	}
}

func TestWaitlistRedeemAndTripAccessE2E(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:6432/spotway?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := postgres.NewPool(ctx, dsn, 10)
	if err != nil {
		t.Skipf("postgres/pgbouncer unavailable at %s: %v", dsn, err)
	}
	t.Cleanup(pool.Close)

	uniq := uuid.NewString()[:8]
	upperUniq := strings.ToUpper(uniq)
	userEmail, _ := domainAuth.NewEmail("wait-e2e-" + uniq + "@spotway.app")
	t.Cleanup(func() {
		if _, err := pool.Exec(context.Background(), `DELETE FROM users WHERE email = $1`, userEmail.String()); err != nil {
			t.Errorf("cleanup e2e user %s: %v", userEmail.String(), err)
		}
	})

	oauthProvider := &stubOAuthProvider{
		profile: domainAuth.OAuthIdentityProfile{
			Provider:       domainAuth.ProviderGitHub,
			ProviderUserID: "wait-e2e-" + uniq,
			ProviderLogin:  "wait-e2e-" + uniq,
			DisplayName:    "林屿 排队",
			VerifiedEmail:  userEmail,
			AvatarURL:      "https://avatars.example/wait.png",
		},
	}

	authRepo := postgres.NewAuthRepository(pool)
	inviteAdminRepo := postgres.NewInviteAdminRepository(pool)
	tripRepo := postgres.NewTripRepository(pool)
	mediaRepo := postgres.NewMediaRepository(pool)
	fxRepo := postgres.NewFxRepository(pool)

	tz, err := infraplace.NewTZFResolver()
	if err != nil {
		t.Fatalf("NewTZFResolver: %v", err)
	}

	authSvc := appauth.NewService(authRepo, oauthProvider, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "waitlist-e2e-state-secret-32byte",
	})
	tripSvc := apptrip.NewService(tripRepo, mediaRepo, nil, tz)
	mediaSvc := appmedia.NewService(mediaRepo, nil)
	placeSvc := appplace.NewService(nil, nil, postgres.NewPlaceCacheRepository(pool), tz)
	fxSvc := appfx.NewService(fxRepo, nil)

	router := NewRouter(RouterDeps{
		Health:        NewHealthHandler(pool),
		Auth:          NewAuthHandler(authSvc, false),
		Trip:          NewTripHandler(tripSvc),
		Media:         NewMediaHandler(mediaSvc),
		Place:         NewPlaceHandler(placeSvc),
		Fx:            NewFxHandler(fxSvc),
		AllowedOrigin: "http://localhost:3000",
	})

	doOAuthLogin := func() *http.Cookie {
		t.Helper()
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/login", nil))
		if rec.Code != http.StatusFound {
			t.Fatalf("login failed: %d", rec.Code)
		}
		loc, _ := url.Parse(rec.Header().Get("Location"))
		var stateCookie *http.Cookie
		for _, c := range rec.Result().Cookies() {
			if c.Name == OAuthStateCookieName {
				stateCookie = c
			}
		}
		reqCB := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?code=gho_ok&state="+url.QueryEscape(loc.Query().Get("state")), nil)
		reqCB.AddCookie(stateCookie)
		rec = httptest.NewRecorder()
		router.ServeHTTP(rec, reqCB)
		if rec.Code != http.StatusFound {
			t.Fatalf("callback failed: %d %s", rec.Code, rec.Body.String())
		}
		for _, c := range rec.Result().Cookies() {
			if c.Name == SessionCookieName {
				return c
			}
		}
		t.Fatalf("missing session cookie")
		return nil
	}

	call := func(cookie *http.Cookie, method, path string, body any) (*httptest.ResponseRecorder, map[string]any) {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req := httptest.NewRequest(method, path, &buf)
		req.Header.Set("Content-Type", "application/json")
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		var env map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &env)
		return rec, env
	}

	// 1. OAuth login -> waitlisted user with default Day 1 trip already in DB
	sess1 := doOAuthLogin()
	rec, env := call(sess1, http.MethodGet, "/api/v1/auth/me", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /auth/me failed: %d %v", rec.Code, env)
	}
	meData := env["data"].(map[string]any)
	if meData["access_status"] != "waitlisted" {
		t.Fatalf("expected waitlisted, got %v", meData)
	}
	if _, hasAct := meData["activated_at"]; hasAct {
		t.Fatalf("/auth/me must NOT include activated_at: %v", meData)
	}

	// 2. All workspace endpoints (including 302 media redirect) blocked with JSON 403/20005
	for _, tc := range []struct{ method, path string }{
		{http.MethodGet, "/api/v1/trip"},
		{http.MethodGet, "/api/v1/media/00000000-0000-0000-0000-000000000001"},
		{http.MethodPost, "/api/v1/media"},
		{http.MethodGet, "/api/v1/places/search?q=kyoto"},
		{http.MethodGet, "/api/v1/fx-rates"},
	} {
		rec, env = call(sess1, tc.method, tc.path, nil)
		if rec.Code != http.StatusForbidden || int(env["code"].(float64)) != CodeInviteRequired {
			t.Fatalf("%s %s: expected 403/20005, got %d %v", tc.method, tc.path, rec.Code, env)
		}
	}

	// 3. Waitlisted user can logout cleanly
	rec, env = call(sess1, http.MethodPost, "/api/v1/auth/logout", nil)
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["logged_out"] != true {
		t.Fatalf("waitlisted logout failed: %d %v", rec.Code, env)
	}

	// 4. Re-login -> test invalid (400/20006), expired (400/20007), then valid mixed-case whitespace code (200)
	sess2 := doOAuthLogin()
	now := time.Now().UTC()
	past := now.Add(-time.Hour)
	future := now.Add(24 * time.Hour)
	expiredCode, _ := domainAuth.NewInviteCode("SPOT-EXP-"+upperUniq, 1, &past, "expired", now)
	validCode, _ := domainAuth.NewInviteCode("SPOT-GO-"+upperUniq, 1, &future, "valid", now)
	if err := inviteAdminRepo.CreateInviteCodes(ctx, []*domainAuth.InviteCode{expiredCode, validCode}); err != nil {
		t.Fatalf("seed invite codes: %v", err)
	}
	t.Cleanup(func() {
		for _, id := range []uuid.UUID{expiredCode.ID(), validCode.ID()} {
			if _, err := pool.Exec(context.Background(), `DELETE FROM invite_redemptions WHERE invite_code_id = $1`, id); err != nil {
				t.Errorf("cleanup waitlist invite redemptions %s: %v", id, err)
			}
			if _, err := pool.Exec(context.Background(), `DELETE FROM invite_codes WHERE id = $1`, id); err != nil {
				t.Errorf("cleanup waitlist invite code %s: %v", id, err)
			}
		}
	})

	rec, env = call(sess2, http.MethodPost, "/api/v1/auth/invite/redeem", map[string]any{"code": "SPOT-NONE-9999"})
	if rec.Code != http.StatusBadRequest || int(env["code"].(float64)) != CodeInviteCodeInvalid {
		t.Fatalf("expected 400/20006 for invalid code, got %d %v", rec.Code, env)
	}

	rec, env = call(sess2, http.MethodPost, "/api/v1/auth/invite/redeem", map[string]any{"code": expiredCode.Code()})
	if rec.Code != http.StatusBadRequest || int(env["code"].(float64)) != CodeInviteCodeUnavailable {
		t.Fatalf("expected 400/20007 for expired code, got %d %v", rec.Code, env)
	}

	rec, env = call(sess2, http.MethodPost, "/api/v1/auth/invite/redeem", map[string]any{
		"code": "  " + strings.ToLower(validCode.Code()) + " \t",
	})
	if rec.Code != http.StatusOK || int(env["code"].(float64)) != 0 {
		t.Fatalf("expected 200 on valid redeem, got %d %v", rec.Code, env)
	}
	redeemData := env["data"].(map[string]any)
	if len(redeemData) != 1 || redeemData["access_status"] != "active" {
		t.Fatalf("expected minimal data {access_status:active}, got %v", redeemData)
	}

	// 5. Same session (no re-login) immediately unlocks GET /api/v1/trip with default Day 1
	rec, env = call(sess2, http.MethodGet, "/api/v1/trip", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 on /trip right after redeem, got %d %v", rec.Code, env)
	}
	days := env["data"].(map[string]any)["days"].([]any)
	if len(days) != 1 {
		t.Fatalf("expected default Day 1 trip immediately available, got %d days", len(days))
	}
}

func TestGiteeOAuthAndCrossProviderAccountLinkE2E(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:6432/spotway?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := postgres.NewPool(ctx, dsn, 10)
	if err != nil {
		t.Skipf("postgres/pgbouncer unavailable at %s: %v", dsn, err)
	}
	t.Cleanup(pool.Close)

	uniq := uuid.NewString()[:8]
	upperUniq := strings.ToUpper(uniq)
	sharedEmail, _ := domainAuth.NewEmail("cross-e2e-" + uniq + "@spotway.app")
	newGiteeEmail, _ := domainAuth.NewEmail("gitee-only-" + uniq + "@spotway.app")

	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE email = ANY($1)`, []string{
			sharedEmail.String(),
			newGiteeEmail.String(),
		})
	})

	// Real GiteeClient backed by an offline httptest Gitee OAuth + OpenAPI v5 server
	giteeUpstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/oauth/token":
			_ = r.ParseForm()
			code := r.PostForm.Get("code")
			_ = json.NewEncoder(w).Encode(map[string]any{
				"access_token": "gitee_tok_" + code,
				"token_type":   "bearer",
			})
		case "/api/v5/user":
			switch r.Header.Get("Authorization") {
			case "Bearer gitee_tok_linked_user":
				_ = json.NewEncoder(w).Encode(map[string]any{
					"id":         700001,
					"login":      "linked-gitee-" + uniq,
					"name":       "林屿 Gitee",
					"avatar_url": "https://gitee.com/assets/no_portrait.png",
				})
			case "Bearer gitee_tok_fresh_user":
				_ = json.NewEncoder(w).Encode(map[string]any{
					"id":         700002,
					"login":      "fresh-gitee-" + uniq,
					"name":       "新旅人",
					"avatar_url": "https://foruda.gitee.com/avatar/fresh.png",
				})
			default:
				w.WriteHeader(http.StatusUnauthorized)
			}
		case "/api/v5/emails":
			switch r.Header.Get("Authorization") {
			case "Bearer gitee_tok_linked_user":
				_ = json.NewEncoder(w).Encode([]map[string]any{
					{"email": "700001+linked@user.noreply.gitee.com", "state": "confirmed", "scope": []string{"committed"}},
					{"email": sharedEmail.String(), "state": "confirmed", "scope": []string{"primary", "committed"}},
				})
			case "Bearer gitee_tok_fresh_user":
				_ = json.NewEncoder(w).Encode([]map[string]any{
					{"email": newGiteeEmail.String(), "state": "confirmed", "scope": "primary"},
				})
			default:
				w.WriteHeader(http.StatusUnauthorized)
			}
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer giteeUpstream.Close()

	ghRealAvatar := "https://avatars.githubusercontent.com/u/700001?v=4"
	ghProvider := &stubNamedOAuthProvider{
		authBase: "https://github.com/login/oauth/authorize",
		profile: domainAuth.OAuthIdentityProfile{
			Provider:       domainAuth.ProviderGitHub,
			ProviderUserID: "gh-cross-" + uniq,
			ProviderLogin:  "linyu-gh-" + uniq,
			DisplayName:    "林屿",
			VerifiedEmail:  sharedEmail,
			AvatarURL:      ghRealAvatar,
		},
	}
	giteeClient := oauth.NewGiteeClientWithBaseURLs("gitee_cid", "gitee_sec", giteeUpstream.URL, giteeUpstream.URL+"/api/v5", giteeUpstream.Client())

	authRepo := postgres.NewAuthRepository(pool)
	inviteAdminRepo := postgres.NewInviteAdminRepository(pool)
	tripRepo := postgres.NewTripRepository(pool)
	mediaRepo := postgres.NewMediaRepository(pool)
	tz, err := infraplace.NewTZFResolver()
	if err != nil {
		t.Fatalf("NewTZFResolver: %v", err)
	}

	authSvc := appauth.NewServiceWithProviders(authRepo, map[string]domainAuth.OAuthProviderClient{
		domainAuth.ProviderGitHub: ghProvider,
		domainAuth.ProviderGitee:  giteeClient,
	}, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  "http://localhost:3000",
		OAuthStateSecret: "gitee-e2e-oauth-state-secret-32b",
	})
	tripSvc := apptrip.NewService(tripRepo, mediaRepo, nil, tz)
	router := NewRouter(RouterDeps{
		Health:        NewHealthHandler(pool),
		Auth:          NewAuthHandler(authSvc, false),
		Trip:          NewTripHandler(tripSvc),
		AllowedOrigin: "http://localhost:3000",
	})

	startLogin := func(provider string) (string, *http.Cookie) {
		t.Helper()
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/"+provider+"/login?redirect=/", nil))
		if rec.Code != http.StatusFound {
			t.Fatalf("%s login failed: %d %s", provider, rec.Code, rec.Body.String())
		}
		loc, _ := url.Parse(rec.Header().Get("Location"))
		for _, c := range rec.Result().Cookies() {
			if c.Name == OAuthStateCookieName {
				return loc.Query().Get("state"), c
			}
		}
		t.Fatalf("missing state cookie for %s", provider)
		return "", nil
	}

	completeLogin := func(provider, code, state string, stateCookie *http.Cookie) *http.Cookie {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/api/v1/auth/"+provider+"/callback?code="+url.QueryEscape(code)+"&state="+url.QueryEscape(state), nil)
		req.AddCookie(stateCookie)
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		if rec.Code != http.StatusFound || rec.Header().Get("Location") != "http://localhost:3000/" {
			t.Fatalf("%s callback failed: %d loc=%q", provider, rec.Code, rec.Header().Get("Location"))
		}
		for _, c := range rec.Result().Cookies() {
			if c.Name == SessionCookieName {
				return c
			}
		}
		t.Fatalf("missing session cookie for %s", provider)
		return nil
	}

	call := func(cookie *http.Cookie, method, path string, body any) (*httptest.ResponseRecorder, map[string]any) {
		var buf bytes.Buffer
		if body != nil {
			_ = json.NewEncoder(&buf).Encode(body)
		}
		req := httptest.NewRequest(method, path, &buf)
		req.Header.Set("Content-Type", "application/json")
		if cookie != nil {
			req.AddCookie(cookie)
		}
		rec := httptest.NewRecorder()
		router.ServeHTTP(rec, req)
		var env map[string]any
		_ = json.Unmarshal(rec.Body.Bytes(), &env)
		return rec, env
	}

	// 1. User A logs in via GitHub, redeems invite, customizes trip title
	ghState, ghStateCookie := startLogin(domainAuth.ProviderGitHub)
	ghSess := completeLogin(domainAuth.ProviderGitHub, "gh_code", ghState, ghStateCookie)

	rec, env := call(ghSess, http.MethodGet, "/api/v1/auth/me", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("github /auth/me failed: %d %v", rec.Code, env)
	}
	userAID := env["data"].(map[string]any)["id"].(string)

	invCode, _ := domainAuth.NewInviteCode("SPOT-GTE-"+upperUniq, 2, nil, "gitee e2e", time.Now().UTC())
	if err := inviteAdminRepo.CreateInviteCodes(ctx, []*domainAuth.InviteCode{invCode}); err != nil {
		t.Fatalf("CreateInviteCodes: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM invite_redemptions WHERE invite_code_id = $1`, invCode.ID())
		_, _ = pool.Exec(context.Background(), `DELETE FROM invite_codes WHERE id = $1`, invCode.ID())
	})

	rec, env = call(ghSess, http.MethodPost, "/api/v1/auth/invite/redeem", map[string]any{"code": invCode.Code()})
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["access_status"] != "active" {
		t.Fatalf("redeem invite failed: %d %v", rec.Code, env)
	}
	rec, env = call(ghSess, http.MethodPatch, "/api/v1/trip", map[string]any{"version": 1, "title": "京都秋游"})
	if rec.Code != http.StatusOK {
		t.Fatalf("PATCH /trip title failed: %d %v", rec.Code, env)
	}

	// 2. Parallel dual-tab state isolation + cross-provider Mix-Up blocked
	ghTabState, ghTabCookie := startLogin(domainAuth.ProviderGitHub)
	giteeTabState, giteeTabCookie := startLogin(domainAuth.ProviderGitee)
	if ghTabCookie.Path != "/api/v1/auth/github/callback" || giteeTabCookie.Path != "/api/v1/auth/gitee/callback" {
		t.Fatalf("expected isolated cookie paths, got gh=%q gitee=%q", ghTabCookie.Path, giteeTabCookie.Path)
	}
	mixReq := httptest.NewRequest(http.MethodGet, "/api/v1/auth/gitee/callback?code=linked_user&state="+url.QueryEscape(ghTabState), nil)
	mixReq.AddCookie(ghTabCookie)
	mixRec := httptest.NewRecorder()
	router.ServeHTTP(mixRec, mixReq)
	if mixRec.Code != http.StatusFound || mixRec.Header().Get("Location") != "http://localhost:3000/?error=oauth_state_invalid" {
		t.Fatalf("expected cross-provider mix-up redirect oauth_state_invalid, got %d %q", mixRec.Code, mixRec.Header().Get("Location"))
	}

	// 3. User A logs in via Gitee (same confirmed email, default no_portrait.png normalized to "") -> stays active, same user_id, keeps GitHub avatar & trip
	giteeSessA := completeLogin(domainAuth.ProviderGitee, "linked_user", giteeTabState, giteeTabCookie)
	rec, env = call(giteeSessA, http.MethodGet, "/api/v1/auth/me", nil)
	if rec.Code != http.StatusOK {
		t.Fatalf("gitee /auth/me failed: %d %v", rec.Code, env)
	}
	meA := env["data"].(map[string]any)
	if meA["id"] != userAID {
		t.Fatalf("expected cross-provider email merge to reuse user_id %s, got %v", userAID, meA["id"])
	}
	if meA["access_status"] != "active" {
		t.Fatalf("expected merged gitee user to remain active, got %v", meA["access_status"])
	}
	if meA["avatar_url"] != ghRealAvatar {
		t.Fatalf("expected original github avatar %q preserved against no_portrait.png, got %v", ghRealAvatar, meA["avatar_url"])
	}
	rec, env = call(giteeSessA, http.MethodGet, "/api/v1/trip", nil)
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["trip"].(map[string]any)["title"] != "京都秋游" {
		t.Fatalf("expected existing trip preserved for linked gitee session, got %d %v", rec.Code, env)
	}

	// 4. Brand-new email via Gitee -> waitlisted (403 on /trip), then redeem invite unlocks 1-day default trip
	freshState, freshCookie := startLogin(domainAuth.ProviderGitee)
	giteeSessB := completeLogin(domainAuth.ProviderGitee, "fresh_user", freshState, freshCookie)
	rec, env = call(giteeSessB, http.MethodGet, "/api/v1/auth/me", nil)
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["access_status"] != "waitlisted" {
		t.Fatalf("expected new gitee user waitlisted, got %d %v", rec.Code, env)
	}
	rec, env = call(giteeSessB, http.MethodGet, "/api/v1/trip", nil)
	if rec.Code != http.StatusForbidden || int(env["code"].(float64)) != CodeInviteRequired {
		t.Fatalf("expected 403/20005 for waitlisted gitee user, got %d %v", rec.Code, env)
	}
	rec, env = call(giteeSessB, http.MethodPost, "/api/v1/auth/invite/redeem", map[string]any{"code": invCode.Code()})
	if rec.Code != http.StatusOK || env["data"].(map[string]any)["access_status"] != "active" {
		t.Fatalf("redeem invite for gitee user B failed: %d %v", rec.Code, env)
	}
	rec, env = call(giteeSessB, http.MethodGet, "/api/v1/trip", nil)
	if rec.Code != http.StatusOK || len(env["data"].(map[string]any)["days"].([]any)) != 1 {
		t.Fatalf("expected 1 default trip day for new gitee user, got %d %v", rec.Code, env)
	}
}

func TestCLIAuthE2E_HandshakeBearerTripMediaAndRevoke(t *testing.T) {
	dsn := os.Getenv("TEST_DATABASE_URL")
	if dsn == "" {
		dsn = "postgres://spotway:spotway_dev@localhost:6432/spotway?sslmode=disable"
	}
	ctx := context.Background()
	pool, err := postgres.NewPool(ctx, dsn, 10)
	if err != nil {
		t.Skipf("postgres/pgbouncer unavailable at %s: %v", dsn, err)
	}
	t.Cleanup(pool.Close)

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

	tz, err := infraplace.NewTZFResolver()
	if err != nil {
		t.Fatalf("NewTZFResolver: %v", err)
	}

	uniq := uuid.NewString()[:8]
	userEmail, _ := domainAuth.NewEmail("cli-e2e-" + uniq + "@spotway.app")
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM users WHERE email = $1`, userEmail.String())
	})

	oauthProvider := &stubOAuthProvider{
		profile: domainAuth.OAuthIdentityProfile{
			Provider:       domainAuth.ProviderGitHub,
			ProviderUserID: "cli-e2e-" + uniq,
			ProviderLogin:  "cli-e2e-" + uniq,
			DisplayName:    "林屿 CLI",
			VerifiedEmail:  userEmail,
			AvatarURL:      "https://avatars.example/cli.png",
		},
	}

	authRepo := postgres.NewAuthRepository(pool)
	cliAuthRepo := postgres.NewCLIAuthRepository(pool)
	tripRepo := postgres.NewTripRepository(pool)
	mediaRepo := postgres.NewMediaRepository(pool)

	const frontendOrigin = "http://localhost:3000"
	authSvc := appauth.NewService(authRepo, oauthProvider, appauth.Config{
		AppBaseURL:       "http://localhost:8080",
		FrontendBaseURL:  frontendOrigin,
		OAuthStateSecret: "cli-e2e-oauth-state-secret-32-by!",
	})
	cliAuthSvc := appauth.NewCLIAuthService(cliAuthRepo, appauth.CLIConfig{
		FrontendBaseURL: frontendOrigin,
	})
	tripSvc := apptrip.NewService(tripRepo, mediaRepo, store, tz)
	mediaSvc := appmedia.NewService(mediaRepo, store)

	router := NewRouter(RouterDeps{
		Auth:          NewAuthHandler(authSvc, false).WithCLIAuth(cliAuthSvc),
		Trip:          NewTripHandler(tripSvc),
		Media:         NewMediaHandler(mediaSvc),
		AllowedOrigin: frontendOrigin,
	})

	// 1. Browser OAuth login + invite code activation
	loginRec := httptest.NewRecorder()
	router.ServeHTTP(loginRec, httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/login?redirect=%2Fcli-auth", nil))
	if loginRec.Code != http.StatusFound {
		t.Fatalf("oauth login expected 302, got %d", loginRec.Code)
	}
	loc, _ := url.Parse(loginRec.Header().Get("Location"))
	stateNonce := loc.Query().Get("state")
	var stateCookie *http.Cookie
	for _, c := range loginRec.Result().Cookies() {
		if c.Name == OAuthStateCookieName {
			stateCookie = c
		}
	}
	cbReq := httptest.NewRequest(http.MethodGet, "/api/v1/auth/github/callback?code=ghcode&state="+url.QueryEscape(stateNonce), nil)
	cbReq.AddCookie(stateCookie)
	cbRec := httptest.NewRecorder()
	router.ServeHTTP(cbRec, cbReq)
	if cbRec.Code != http.StatusFound {
		t.Fatalf("oauth callback expected 302, got %d", cbRec.Code)
	}
	var sessionCookie *http.Cookie
	for _, c := range cbRec.Result().Cookies() {
		if c.Name == SessionCookieName {
			sessionCookie = c
		}
	}
	if sessionCookie == nil {
		t.Fatal("missing session cookie after OAuth login")
	}

	invCode, err := domainAuth.NewInviteCode("CLIE-"+strings.ToUpper(uniq), 1, nil, "cli e2e", time.Now().UTC())
	if err != nil {
		t.Fatalf("NewInviteCode: %v", err)
	}
	inviteAdminRepo := postgres.NewInviteAdminRepository(pool)
	if err := inviteAdminRepo.CreateInviteCodes(ctx, []*domainAuth.InviteCode{invCode}); err != nil {
		t.Fatalf("CreateInviteCodes: %v", err)
	}
	t.Cleanup(func() {
		_, _ = pool.Exec(context.Background(), `DELETE FROM invite_redemptions WHERE invite_code_id = $1`, invCode.ID())
		_, _ = pool.Exec(context.Background(), `DELETE FROM invite_codes WHERE id = $1`, invCode.ID())
	})

	redeemReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/invite/redeem", strings.NewReader(`{"code":"`+invCode.Code()+`"}`))
	redeemReq.AddCookie(sessionCookie)
	redeemRec := httptest.NewRecorder()
	router.ServeHTTP(redeemRec, redeemReq)
	if redeemRec.Code != http.StatusOK {
		t.Fatalf("redeem invite failed: %d %s", redeemRec.Code, redeemRec.Body.String())
	}

	// 2. CLI POST /api/v1/auth/cli/start
	const (
		rfcVerifier  = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
		rfcChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	)
	startRec := httptest.NewRecorder()
	router.ServeHTTP(startRec, httptest.NewRequest(
		http.MethodPost,
		"/api/v1/auth/cli/start",
		strings.NewReader(`{"device_name":"MacBook-E2E","callback_url":"http://127.0.0.1:54321/callback","state":"q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM","code_challenge":"`+rfcChallenge+`"}`),
	))
	if startRec.Code != http.StatusCreated {
		t.Fatalf("cli start failed: %d %s", startRec.Code, startRec.Body.String())
	}
	var startEnv struct {
		Data appauth.StartCLIAuthResult `json:"data"`
	}
	_ = json.Unmarshal(startRec.Body.Bytes(), &startEnv)
	reqID := startEnv.Data.RequestID

	// 3. Browser GET /api/v1/auth/cli/requests/{id} and POST /approve
	getReq := httptest.NewRequest(http.MethodGet, "/api/v1/auth/cli/requests/"+reqID, nil)
	getReq.AddCookie(sessionCookie)
	getRec := httptest.NewRecorder()
	router.ServeHTTP(getRec, getReq)
	if getRec.Code != http.StatusOK || !strings.Contains(getRec.Body.String(), `"status":"pending"`) {
		t.Fatalf("cli get request failed: %d %s", getRec.Code, getRec.Body.String())
	}

	appReq := httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/requests/"+reqID+"/approve", nil)
	appReq.AddCookie(sessionCookie)
	appReq.Header.Set("Origin", frontendOrigin)
	appReq.Header.Set("Sec-Fetch-Site", "same-origin")
	appRec := httptest.NewRecorder()
	router.ServeHTTP(appRec, appReq)
	if appRec.Code != http.StatusOK {
		t.Fatalf("cli approve failed: %d %s", appRec.Code, appRec.Body.String())
	}
	var appEnv struct {
		Data appauth.ApproveCLIAuthResult `json:"data"`
	}
	_ = json.Unmarshal(appRec.Body.Bytes(), &appEnv)
	cbURL, _ := url.Parse(appEnv.Data.RedirectURL)
	authCode := cbURL.Query().Get("code")

	// 4. CLI POST /api/v1/auth/cli/token
	tokBody, _ := json.Marshal(map[string]string{
		"request_id":    reqID,
		"code":          authCode,
		"code_verifier": rfcVerifier,
	})
	tokRec := httptest.NewRecorder()
	router.ServeHTTP(tokRec, httptest.NewRequest(http.MethodPost, "/api/v1/auth/cli/token", bytes.NewReader(tokBody)))
	if tokRec.Code != http.StatusOK {
		t.Fatalf("cli token exchange failed: %d %s", tokRec.Code, tokRec.Body.String())
	}
	var tokEnv struct {
		Data appauth.ExchangeCLITokenResult `json:"data"`
	}
	_ = json.Unmarshal(tokRec.Body.Bytes(), &tokEnv)
	bearer := tokEnv.Data.AccessToken
	sessionID := tokEnv.Data.Session.ID

	// 5. Bearer accesses GET /api/v1/trip, POST /api/v1/media, GET /api/v1/media/{id}
	tripReq := httptest.NewRequest(http.MethodGet, "/api/v1/trip", nil)
	tripReq.Header.Set("Authorization", "Bearer "+bearer)
	tripRec := httptest.NewRecorder()
	router.ServeHTTP(tripRec, tripReq)
	if tripRec.Code != http.StatusOK {
		t.Fatalf("Bearer GET /trip failed: %d %s", tripRec.Code, tripRec.Body.String())
	}

	// Minimal 1x1 PNG upload via Bearer
	pngBytes := []byte{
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
	var mpBuf bytes.Buffer
	boundary := "spotwayclie2e"
	mpBuf.WriteString("--" + boundary + "\r\nContent-Disposition: form-data; name=\"file\"; filename=\"dot.png\"\r\nContent-Type: image/png\r\n\r\n")
	mpBuf.Write(pngBytes)
	mpBuf.WriteString("\r\n--" + boundary + "--\r\n")
	upReq := httptest.NewRequest(http.MethodPost, "/api/v1/media", &mpBuf)
	upReq.Header.Set("Content-Type", "multipart/form-data; boundary="+boundary)
	upReq.Header.Set("Authorization", "Bearer "+bearer)
	upRec := httptest.NewRecorder()
	router.ServeHTTP(upRec, upReq)
	if upRec.Code != http.StatusCreated {
		t.Fatalf("Bearer POST /media failed: %d %s", upRec.Code, upRec.Body.String())
	}
	var upEnv struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	_ = json.Unmarshal(upRec.Body.Bytes(), &upEnv)

	medGetReq := httptest.NewRequest(http.MethodGet, "/api/v1/media/"+upEnv.Data.ID, nil)
	medGetReq.Header.Set("Authorization", "Bearer "+bearer)
	medGetRec := httptest.NewRecorder()
	router.ServeHTTP(medGetRec, medGetReq)
	if medGetRec.Code != http.StatusFound || !strings.Contains(medGetRec.Header().Get("Location"), "X-Amz-Signature") {
		t.Fatalf("Bearer GET /media/{id} expected 302 presigned URL, got %d loc=%q", medGetRec.Code, medGetRec.Header().Get("Location"))
	}

	// 6. GET /sessions, DELETE /sessions/{id} + idempotent repeat revoke, then 401/20001
	sessReq := httptest.NewRequest(http.MethodGet, "/api/v1/auth/cli/sessions", nil)
	sessReq.Header.Set("Authorization", "Bearer "+bearer)
	sessRec := httptest.NewRecorder()
	router.ServeHTTP(sessRec, sessReq)
	if sessRec.Code != http.StatusOK || !strings.Contains(sessRec.Body.String(), `"is_current":true`) {
		t.Fatalf("Bearer GET /sessions failed: %d %s", sessRec.Code, sessRec.Body.String())
	}

	delReq := httptest.NewRequest(http.MethodDelete, "/api/v1/auth/cli/sessions/"+sessionID, nil)
	delReq.Header.Set("Authorization", "Bearer "+bearer)
	delRec := httptest.NewRecorder()
	router.ServeHTTP(delRec, delReq)
	if delRec.Code != http.StatusOK || !strings.Contains(delRec.Body.String(), `"revoked":true`) {
		t.Fatalf("DELETE /sessions failed: %d %s", delRec.Code, delRec.Body.String())
	}

	// Repeat revoke via browser cookie is idempotent 200
	delAgainReq := httptest.NewRequest(http.MethodDelete, "/api/v1/auth/cli/sessions/"+sessionID, nil)
	delAgainReq.AddCookie(sessionCookie)
	delAgainRec := httptest.NewRecorder()
	router.ServeHTTP(delAgainRec, delAgainReq)
	if delAgainRec.Code != http.StatusOK {
		t.Fatalf("idempotent repeat DELETE /sessions failed: %d %s", delAgainRec.Code, delAgainRec.Body.String())
	}

	// Revoked Bearer token immediately returns 401/20001
	afterReq := httptest.NewRequest(http.MethodGet, "/api/v1/trip", nil)
	afterReq.Header.Set("Authorization", "Bearer "+bearer)
	afterRec := httptest.NewRecorder()
	router.ServeHTTP(afterRec, afterReq)
	var afterEnv apiResponse
	_ = json.Unmarshal(afterRec.Body.Bytes(), &afterEnv)
	if afterRec.Code != http.StatusUnauthorized || afterEnv.Code != CodeUnauthorized {
		t.Fatalf("revoked Bearer expected 401/20001, got %d/%d", afterRec.Code, afterEnv.Code)
	}

	// 7. Cleanup methods execute cleanly with zero errors
	if _, err := cliAuthSvc.PurgeCLIAuthRequestsBatch(ctx, 1000); err != nil {
		t.Fatalf("PurgeCLIAuthRequestsBatch failed: %v", err)
	}
	if _, err := cliAuthSvc.PurgeExpiredCLITokensBatch(ctx, 1000); err != nil {
		t.Fatalf("PurgeExpiredCLITokensBatch failed: %v", err)
	}
}
