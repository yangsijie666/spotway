package main

import (
	"bytes"
	"context"
	"encoding/json"
	"strings"
	"testing"
	"time"

	appauth "github.com/yangsijie666/spotway/backend/internal/application/auth"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

type cliMemInviteRepo struct {
	codes     map[string]*domain.InviteCode
	redeemers map[string][]string
	lastLimit int
}

func newCLIMemInviteRepo() *cliMemInviteRepo {
	return &cliMemInviteRepo{
		codes:     map[string]*domain.InviteCode{},
		redeemers: map[string][]string{},
	}
}

func (r *cliMemInviteRepo) CreateInviteCodes(_ context.Context, codes []*domain.InviteCode) error {
	for _, c := range codes {
		if _, exists := r.codes[c.Code()]; exists {
			return domain.ErrInviteCodeConflict
		}
	}
	for _, c := range codes {
		r.codes[c.Code()] = c
	}
	return nil
}

func (r *cliMemInviteRepo) ListInviteCodes(_ context.Context, filter domain.InviteCodeListFilter) ([]domain.InviteCodeSummary, error) {
	r.lastLimit = filter.Limit
	now := time.Now().UTC()
	out := make([]domain.InviteCodeSummary, 0, len(r.codes))
	for _, c := range r.codes {
		if filter.Status != "" && filter.Status != "all" && string(c.StatusAt(now)) != filter.Status {
			continue
		}
		out = append(out, domain.InviteCodeSummary{
			Code:            c,
			RecentRedeemers: r.redeemers[c.Code()],
		})
		if len(out) >= filter.Limit {
			break
		}
	}
	return out, nil
}

func (r *cliMemInviteRepo) RevokeInviteCode(_ context.Context, normalizedCode string) (*domain.InviteCode, error) {
	c, ok := r.codes[normalizedCode]
	if !ok {
		return nil, domain.ErrInviteCodeNotFound
	}
	now := time.Now().UTC()
	rev, err := domain.RehydrateInviteCode(c.ID(), c.Code(), c.MaxUses(), c.UsedCount(), c.ExpiresAt(), &now, c.Note(), c.CreatedAt())
	if err != nil {
		return nil, err
	}
	r.codes[normalizedCode] = rev
	return rev, nil
}

func TestParseExpiresIn(t *testing.T) {
	if d, ok, err := parseExpiresIn(""); err != nil || ok || d != 0 {
		t.Fatalf("empty input: expected (0, false, nil), got (%v, %v, %v)", d, ok, err)
	}
	if d, ok, err := parseExpiresIn("72h"); err != nil || !ok || d != 72*time.Hour {
		t.Fatalf("72h: expected 72h, got (%v, %v, %v)", d, ok, err)
	}
	if d, ok, err := parseExpiresIn("30d"); err != nil || !ok || d != 30*24*time.Hour {
		t.Fatalf("30d: expected 720h, got (%v, %v, %v)", d, ok, err)
	}
	for _, bad := range []string{"0d", "-1d", "-2h", "0h", "abc", "1.5d"} {
		if _, _, err := parseExpiresIn(bad); err == nil {
			t.Fatalf("expected error for %q", bad)
		}
	}
}

func TestCLI_CreateListRevoke_BoundsTableAndJSON(t *testing.T) {
	repo := newCLIMemInviteRepo()
	svc := appauth.NewInviteAdminService(repo)
	ctx := context.Background()

	// 1. Missing or unknown subcommand -> non-zero exit
	var out, errBuf bytes.Buffer
	if code := run(ctx, svc, nil, &out, &errBuf); code == 0 {
		t.Fatalf("expected non-zero exit when subcommand missing")
	}
	if code := run(ctx, svc, []string{"unknown"}, &out, &errBuf); code == 0 {
		t.Fatalf("expected non-zero exit for unknown subcommand")
	}

	// 2. Create custom code with 30d expiry in JSON mode
	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"create", "--code", "spot-beta-01", "--max-uses", "5", "--expires-in", "30d", "--note", "early-access", "--json"}, &out, &errBuf); code != 0 {
		t.Fatalf("create custom failed (code=%d): %s", code, errBuf.String())
	}
	var created []map[string]any
	if err := json.Unmarshal(out.Bytes(), &created); err != nil {
		t.Fatalf("unmarshal create json: %v (raw=%s)", err, out.String())
	}
	if len(created) != 1 || created[0]["code"] != "SPOT-BETA-01" || int(created[0]["max_uses"].(float64)) != 5 {
		t.Fatalf("unexpected create json output: %v", created)
	}
	if created[0]["expires_at"] == nil {
		t.Fatalf("expected non-nil expires_at for --expires-in 30d")
	}

	// 3. Custom code with --count > 1 rejected (non-zero exit)
	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"create", "--code", "SPOT-DUP-02", "--count", "2"}, &out, &errBuf); code == 0 {
		t.Fatalf("expected non-zero exit for --code with --count > 1")
	}

	// 4. --count 1001 rejected; --count 1000 allowed (table mode)
	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"create", "--count", "1001"}, &out, &errBuf); code == 0 {
		t.Fatalf("expected non-zero exit for --count 1001")
	}
	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"create", "--count", "1000", "--note", "batch-1000"}, &out, &errBuf); code != 0 {
		t.Fatalf("expected --count 1000 to succeed, got code=%d err=%s", code, errBuf.String())
	}
	if !strings.Contains(out.String(), "SPOT-") {
		t.Fatalf("expected table output containing SPOT- codes")
	}

	// 5. List: default limit 50, max limit 200, >200 rejected; table and JSON include recent redeemers
	repo.redeemers["SPOT-BETA-01"] = []string{"alice@spotway.app", "bob@spotway.app"}

	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"list", "--limit", "201"}, &out, &errBuf); code == 0 {
		t.Fatalf("expected non-zero exit for --limit 201")
	}

	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"list", "--status", "active", "--limit", "200"}, &out, &errBuf); code != 0 {
		t.Fatalf("list table failed (code=%d): %s", code, errBuf.String())
	}
	if repo.lastLimit != 200 {
		t.Fatalf("expected repo limit 200, got %d", repo.lastLimit)
	}

	// Force filter to find our custom code in JSON mode by clearing 1000 randoms first
	onlyBeta := repo.codes["SPOT-BETA-01"]
	repo.codes = map[string]*domain.InviteCode{"SPOT-BETA-01": onlyBeta}

	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"list", "--status", "all"}, &out, &errBuf); code != 0 {
		t.Fatalf("list table failed: %s", errBuf.String())
	}
	if !strings.Contains(out.String(), "alice@spotway.app") || !strings.Contains(out.String(), "SPOT-BETA-01") {
		t.Fatalf("expected table output to show SPOT-BETA-01 and recent redeemer email, got:\n%s", out.String())
	}

	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"list", "--json"}, &out, &errBuf); code != 0 {
		t.Fatalf("list json failed: %s", errBuf.String())
	}
	var listed []map[string]any
	if err := json.Unmarshal(out.Bytes(), &listed); err != nil {
		t.Fatalf("unmarshal list json: %v", err)
	}
	if len(listed) != 1 || len(listed[0]["recent_redeemers"].([]any)) != 2 {
		t.Fatalf("expected recent_redeemers in list json, got %v", listed)
	}

	// 6. Revoke: missing --code rejected; valid --code revokes and prints JSON/table
	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"revoke"}, &out, &errBuf); code == 0 {
		t.Fatalf("expected non-zero exit for revoke without --code")
	}

	out.Reset()
	errBuf.Reset()
	if code := run(ctx, svc, []string{"revoke", "--code", "spot-beta-01", "--json"}, &out, &errBuf); code != 0 {
		t.Fatalf("revoke failed (code=%d): %s", code, errBuf.String())
	}
	var revoked map[string]any
	if err := json.Unmarshal(out.Bytes(), &revoked); err != nil {
		t.Fatalf("unmarshal revoke json: %v", err)
	}
	if revoked["code"] != "SPOT-BETA-01" || revoked["status"] != "revoked" || revoked["revoked_at"] == nil {
		t.Fatalf("unexpected revoke json output: %v", revoked)
	}
}
