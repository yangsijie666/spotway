package auth_test

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

func TestValidateLoopbackCallbackURL(t *testing.T) {
	valid := []struct {
		input string
		want  string
	}{
		{"http://127.0.0.1:1024/callback", "http://127.0.0.1:1024/callback"},
		{"http://127.0.0.1:54321/callback", "http://127.0.0.1:54321/callback"},
		{"http://127.0.0.1:65535/callback", "http://127.0.0.1:65535/callback"},
		{"http://[::1]:54321/callback", "http://[::1]:54321/callback"},
	}
	for _, tc := range valid {
		got, err := domain.ValidateLoopbackCallbackURL(tc.input)
		if err != nil {
			t.Fatalf("ValidateLoopbackCallbackURL(%q) unexpected error: %v", tc.input, err)
		}
		if got != tc.want {
			t.Fatalf("ValidateLoopbackCallbackURL(%q) = %q, want %q", tc.input, got, tc.want)
		}
	}

	invalid := []string{
		"",
		"https://127.0.0.1:54321/callback",
		"http://localhost:54321/callback",
		"http://evil.example:54321/callback",
		"http://127.0.0.2:54321/callback",
		"http://0.0.0.0:54321/callback",
		"http://127.0.0.1/callback",
		"http://127.0.0.1:80/callback",
		"http://127.0.0.1:1023/callback",
		"http://127.0.0.1:65536/callback",
		"http://127.0.0.1:05432/callback",
		"http://user@127.0.0.1:54321/callback",
		"http://user:pass@127.0.0.1:54321/callback",
		"http://127.0.0.1:54321/",
		"http://127.0.0.1:54321/callback/extra",
		"http://127.0.0.1:54321/admin",
		"http://127.0.0.1:54321/%63allback",
		"http://127.0.0.1:54321/callback?foo=bar",
		"http://127.0.0.1:54321/callback?",
		"http://127.0.0.1:54321/callback#frag",
		"http://127.0.0.1:54321/callback#",
		"http://127.0.0.1:54321/callback\n",
	}
	for _, raw := range invalid {
		if _, err := domain.ValidateLoopbackCallbackURL(raw); !errors.Is(err, domain.ErrCLIAuthRequestInvalid) {
			t.Errorf("ValidateLoopbackCallbackURL(%q) err = %v, want ErrCLIAuthRequestInvalid", raw, err)
		}
	}
}

func TestNormalizeDeviceName(t *testing.T) {
	got, err := domain.NormalizeDeviceName("  MacBook-Pro.local  ")
	if err != nil || got != "MacBook-Pro.local" {
		t.Fatalf("NormalizeDeviceName valid = (%q, %v), want (MacBook-Pro.local, nil)", got, err)
	}

	cjk64 := strings.Repeat("旅", 64)
	got, err = domain.NormalizeDeviceName(cjk64)
	if err != nil || got != cjk64 {
		t.Fatalf("NormalizeDeviceName 64 unicode runes failed: %v", err)
	}

	invalid := []string{
		"",
		"   ",
		strings.Repeat("a", 65),
		strings.Repeat("旅", 65),
		"MacBook\x00Pro",
		"MacBook\nPro",
		"MacBook\tPro",
		"MacBook\x7fPro",
	}
	for _, raw := range invalid {
		if _, err := domain.NormalizeDeviceName(raw); !errors.Is(err, domain.ErrCLIAuthRequestInvalid) {
			t.Errorf("NormalizeDeviceName(%q) err = %v, want ErrCLIAuthRequestInvalid", raw, err)
		}
	}
}

func TestValidateCLIState(t *testing.T) {
	valid := []string{
		strings.Repeat("a", 16),
		"q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM",
		"aA0-_" + strings.Repeat("Z", 123),
	}
	for _, raw := range valid {
		got, err := domain.ValidateCLIState(raw)
		if err != nil || got != raw {
			t.Fatalf("ValidateCLIState(%q) = (%q, %v), want (%q, nil)", raw, got, err, raw)
		}
	}

	invalid := []string{
		"",
		strings.Repeat("a", 15),
		strings.Repeat("a", 129),
		"valid_prefix_1234 with space",
		"valid_prefix_1234+plus",
		"valid_prefix_1234/slash",
		"valid_prefix_1234=",
	}
	for _, raw := range invalid {
		if _, err := domain.ValidateCLIState(raw); !errors.Is(err, domain.ErrCLIAuthRequestInvalid) {
			t.Errorf("ValidateCLIState(%q) err = %v, want ErrCLIAuthRequestInvalid", raw, err)
		}
	}
}

func TestPKCEValidationAndVerify(t *testing.T) {
	// RFC 7636 Appendix B test vector
	const (
		rfcVerifier  = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
		rfcChallenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	)

	if err := domain.ValidatePKCEChallenge(rfcChallenge); err != nil {
		t.Fatalf("ValidatePKCEChallenge valid vector err = %v", err)
	}
	if err := domain.ValidatePKCEVerifier(rfcVerifier); err != nil {
		t.Fatalf("ValidatePKCEVerifier valid vector err = %v", err)
	}
	if err := domain.ValidatePKCEVerifier("abcABC0123-._~" + strings.Repeat("x", 114)); err != nil {
		t.Fatalf("ValidatePKCEVerifier 128 unreserved chars err = %v", err)
	}
	if !domain.VerifyPKCE(rfcVerifier, rfcChallenge) {
		t.Fatal("VerifyPKCE returned false for RFC 7636 test vector")
	}
	if domain.VerifyPKCE(rfcVerifier+"a", rfcChallenge) {
		t.Fatal("VerifyPKCE returned true for mismatched verifier")
	}

	invalidChallenges := []string{
		"",
		strings.Repeat("a", 42),
		strings.Repeat("a", 44),
		strings.Repeat("a", 42) + "=",
		strings.Repeat("a", 42) + "+",
		strings.Repeat("a", 42) + "/",
		strings.Repeat("a", 42) + "!",
	}
	for _, c := range invalidChallenges {
		if err := domain.ValidatePKCEChallenge(c); !errors.Is(err, domain.ErrCLIAuthRequestInvalid) {
			t.Errorf("ValidatePKCEChallenge(%q) err = %v, want ErrCLIAuthRequestInvalid", c, err)
		}
	}

	invalidVerifiers := []string{
		"",
		strings.Repeat("a", 42),
		strings.Repeat("a", 129),
		strings.Repeat("a", 42) + " ",
		strings.Repeat("a", 42) + "=",
		strings.Repeat("a", 42) + "/",
	}
	for _, v := range invalidVerifiers {
		if err := domain.ValidatePKCEVerifier(v); !errors.Is(err, domain.ErrCLIAuthGrantInvalid) {
			t.Errorf("ValidatePKCEVerifier(%q) err = %v, want ErrCLIAuthGrantInvalid", v, err)
		}
	}
}

func TestGenerateCLIUserCode(t *testing.T) {
	const allowed = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
	seen := make(map[string]struct{}, 64)
	for i := 0; i < 64; i++ {
		code, err := domain.GenerateCLIUserCode()
		if err != nil {
			t.Fatalf("GenerateCLIUserCode error: %v", err)
		}
		if len(code) != 9 || code[4] != '-' {
			t.Fatalf("GenerateCLIUserCode format invalid: %q", code)
		}
		for idx := 0; idx < len(code); idx++ {
			if idx == 4 {
				continue
			}
			if !strings.ContainsRune(allowed, rune(code[idx])) {
				t.Fatalf("GenerateCLIUserCode contains disallowed char %q in %q", code[idx], code)
			}
		}
		seen[code] = struct{}{}
	}
	if len(seen) < 60 {
		t.Fatalf("expected high entropy user codes, got only %d unique in 64 draws", len(seen))
	}
}

func TestCLIAuthRequest_StatusAtTerminalFirstAndCallbackHost(t *testing.T) {
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	hash := strings.Repeat("a", 64)
	challenge := "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"

	req, err := domain.NewCLIAuthRequest(
		hash,
		"K7M2-P9QX",
		"MacBook-Pro.local",
		"http://127.0.0.1:54321/callback",
		"q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM",
		challenge,
		now,
	)
	if err != nil {
		t.Fatalf("NewCLIAuthRequest error: %v", err)
	}
	if req.CallbackHost() != "127.0.0.1:54321" {
		t.Fatalf("CallbackHost = %q, want 127.0.0.1:54321", req.CallbackHost())
	}
	if !req.ExpiresAt().Equal(now.Add(10 * time.Minute)) {
		t.Fatalf("ExpiresAt = %v, want %v", req.ExpiresAt(), now.Add(10*time.Minute))
	}
	if got := req.StatusAt(now.Add(9*time.Minute + 59*time.Second)); got != domain.CLIAuthRequestStatusPending {
		t.Fatalf("StatusAt before expiry = %q, want pending", got)
	}
	if got := req.StatusAt(now.Add(10 * time.Minute)); got != domain.CLIAuthRequestStatusExpired {
		t.Fatalf("StatusAt at exact expiry = %q, want expired", got)
	}

	// Terminal-first rule: approved/denied/consumed requests MUST return "used" even after expires_at
	uid := uuid.New()
	codeExp := now.Add(2 * time.Minute)
	for _, st := range []domain.CLIAuthRequestStatus{
		domain.CLIAuthRequestStatusApproved,
		domain.CLIAuthRequestStatusDenied,
		domain.CLIAuthRequestStatusConsumed,
	} {
		rehydrated, err := domain.RehydrateCLIAuthRequest(
			req.ID(),
			hash,
			"K7M2-P9QX",
			"MacBook-Pro.local",
			"http://[::1]:54321/callback",
			"q8vX2nK9pL4mR7wT1zY6bC3dF5hJ0kM",
			challenge,
			st,
			&uid,
			strings.Repeat("b", 64),
			&codeExp,
			now.Add(10*time.Minute),
			now,
		)
		if err != nil {
			t.Fatalf("RehydrateCLIAuthRequest(%q) err: %v", st, err)
		}
		if rehydrated.CallbackHost() != "[::1]:54321" {
			t.Fatalf("CallbackHost IPv6 = %q, want [::1]:54321", rehydrated.CallbackHost())
		}
		if got := rehydrated.StatusAt(now.Add(30 * time.Minute)); got != domain.CLIAuthRequestStatusUsed {
			t.Fatalf("StatusAt(%q after expiry) = %q, want used", st, got)
		}
	}
}

func TestCLIToken_Boundaries(t *testing.T) {
	now := time.Date(2026, 12, 10, 10, 0, 0, 0, time.UTC)
	uid := uuid.New()
	tok, err := domain.NewCLIToken(uid, strings.Repeat("c", 64), "MacBook-Pro.local", now)
	if err != nil {
		t.Fatalf("NewCLIToken error: %v", err)
	}
	if domain.CLITokenPrefix != "spw_" || domain.MaxActiveCLITokensPerUser != 20 {
		t.Fatalf("unexpected constants: prefix=%q max=%d", domain.CLITokenPrefix, domain.MaxActiveCLITokensPerUser)
	}
	if !tok.ExpiresAt().Equal(now.Add(90 * 24 * time.Hour)) {
		t.Fatalf("ExpiresAt = %v, want +90d", tok.ExpiresAt())
	}

	// NeedsTouch 1-hour boundary
	if tok.NeedsTouch(now.Add(59*time.Minute + 59*time.Second)) {
		t.Fatal("NeedsTouch should be false at 59m59s")
	}
	if !tok.NeedsTouch(now.Add(time.Hour)) {
		t.Fatal("NeedsTouch should be true at exact 1h")
	}

	// NeedsExpirySlide 83-day remaining threshold (7-day slide granularity)
	if tok.NeedsExpirySlide(now.Add(7 * 24 * time.Hour)) {
		t.Fatal("NeedsExpirySlide should be false when exactly 83d remain")
	}
	if !tok.NeedsExpirySlide(now.Add(7*24*time.Hour + time.Second)) {
		t.Fatal("NeedsExpirySlide should be true when less than 83d remain")
	}

	// ValidateAt active, expired, revoked
	if err := tok.ValidateAt(now.Add(89 * 24 * time.Hour)); err != nil {
		t.Fatalf("ValidateAt active err = %v", err)
	}
	if err := tok.ValidateAt(now.Add(90 * 24 * time.Hour)); !errors.Is(err, domain.ErrSessionExpired) {
		t.Fatalf("ValidateAt at expiry err = %v, want ErrSessionExpired", err)
	}
	revAt := now.Add(time.Hour)
	revoked, err := domain.RehydrateCLIToken(
		tok.ID(), uid, tok.TokenHash(), tok.DeviceName(),
		now, tok.ExpiresAt(), &revAt, now,
	)
	if err != nil {
		t.Fatalf("RehydrateCLIToken err: %v", err)
	}
	if err := revoked.ValidateAt(now.Add(2 * time.Hour)); !errors.Is(err, domain.ErrSessionRevoked) {
		t.Fatalf("ValidateAt revoked err = %v, want ErrSessionRevoked", err)
	}
}


