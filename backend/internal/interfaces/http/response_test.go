package http

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestWriteJSON_StandardSuccessEnvelope(t *testing.T) {
	rec := httptest.NewRecorder()
	payload := map[string]any{"service": "spotway-backend", "status": "ok"}

	writeJSON(rec, http.StatusOK, payload)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected status 200, got %d", rec.Code)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json; charset=utf-8" {
		t.Fatalf("expected json content-type, got %q", ct)
	}

	var raw map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("unmarshal response: %v (body=%s)", err, rec.Body.String())
	}

	if len(raw) != 3 {
		t.Fatalf("expected exactly 3 envelope keys (code, msg, data), got %v", raw)
	}
	code, ok := raw["code"].(float64)
	if !ok || int(code) != 0 {
		t.Fatalf("expected code=0, got %#v", raw["code"])
	}
	msg, ok := raw["msg"].(string)
	if !ok || msg != "" {
		t.Fatalf("expected msg=\"\", got %#v", raw["msg"])
	}
	data, ok := raw["data"].(map[string]any)
	if !ok || data["service"] != "spotway-backend" {
		t.Fatalf("expected data payload, got %#v", raw["data"])
	}
}

func TestWriteError_All17BusinessErrorCodes(t *testing.T) {
	cases := []struct {
		name       string
		code       int
		wantStatus int
	}{
		{"invalid_argument", CodeInvalidArgument, http.StatusBadRequest},
		{"rate_limited", CodeRateLimited, http.StatusTooManyRequests},
		{"internal_error", CodeInternalError, http.StatusInternalServerError},
		{"unauthorized", CodeUnauthorized, http.StatusUnauthorized},
		{"invalid_oauth_state", CodeInvalidOAuthState, http.StatusBadRequest},
		{"forbidden", CodeForbidden, http.StatusForbidden},
		{"verified_email_required", CodeVerifiedEmailRequired, http.StatusBadRequest},
		{"not_found", CodeNotFound, http.StatusNotFound},
		{"version_conflict", CodeVersionConflict, http.StatusConflict},
		{"category_immutable", CodeCategoryImmutable, http.StatusBadRequest},
		{"domain_validation", CodeDomainValidation, http.StatusBadRequest},
		{"item_id_conflict", CodeItemIDConflict, http.StatusConflict},
		{"media_not_found", CodeMediaNotFound, http.StatusNotFound},
		{"media_too_large", CodeMediaTooLarge, http.StatusRequestEntityTooLarge},
		{"invalid_media_type", CodeInvalidMediaType, http.StatusBadRequest},
		{"place_upstream_down", CodePlaceUpstreamDown, http.StatusServiceUnavailable},
		{"invalid_coordinate", CodeInvalidCoordinate, http.StatusBadRequest},
	}

	// Verify exact integer codes from spec S32 (not tautological constants)
	expectedSpecCodes := []int{
		10001, 10002, 10500,
		20001, 20002, 20003, 20004,
		30001, 30002, 30003, 30004, 30005,
		40001, 40002, 40003,
		50001, 50002,
	}

	if len(cases) != len(expectedSpecCodes) {
		t.Fatalf("expected %d error codes, got %d", len(expectedSpecCodes), len(cases))
	}

	for i, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if tc.code != expectedSpecCodes[i] {
				t.Fatalf("expected spec code %d, got %d", expectedSpecCodes[i], tc.code)
			}
			rec := httptest.NewRecorder()
			writeBusinessError(rec, tc.code, "")

			if rec.Code != tc.wantStatus {
				t.Fatalf("code %d: expected HTTP %d, got %d", tc.code, tc.wantStatus, rec.Code)
			}

			var raw map[string]any
			if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
				t.Fatalf("unmarshal: %v", err)
			}
			if len(raw) != 3 {
				t.Fatalf("expected 3 keys (code, msg, data), got %v", raw)
			}
			if int(raw["code"].(float64)) != tc.code {
				t.Fatalf("expected code %d, got %v", tc.code, raw["code"])
			}
			msg, ok := raw["msg"].(string)
			if !ok || msg == "" {
				t.Fatalf("expected non-empty English default msg for code %d, got %#v", tc.code, raw["msg"])
			}
			for _, r := range msg {
				if r > 127 {
					t.Fatalf("expected ASCII English msg for code %d, got %q", tc.code, msg)
				}
			}
			dataVal, exists := raw["data"]
			if !exists || dataVal != nil {
				t.Fatalf("expected explicit data=null for error, got exists=%v val=%#v", exists, dataVal)
			}
		})
	}
}

func TestWriteDomainError_UnknownFallsBackTo10500(t *testing.T) {
	rec := httptest.NewRecorder()
	writeDomainError(rec, http.ErrHandlerTimeout)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected HTTP 500, got %d", rec.Code)
	}
	var raw map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &raw); err != nil {
		t.Fatalf("unmarshal: %v", err)
	}
	if int(raw["code"].(float64)) != 10500 {
		t.Fatalf("expected code 10500, got %v", raw["code"])
	}
	if raw["data"] != nil {
		t.Fatalf("expected data=null, got %#v", raw["data"])
	}
}
