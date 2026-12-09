package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strconv"
	"strings"
	"text/tabwriter"
	"time"

	appauth "github.com/yangsijie666/spotway/backend/internal/application/auth"
	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/config"
	"github.com/yangsijie666/spotway/backend/internal/infrastructure/persistence/postgres"
)

type inviteCodeJSON struct {
	ID        string  `json:"id"`
	Code      string  `json:"code"`
	Status    string  `json:"status"`
	MaxUses   int     `json:"max_uses"`
	UsedCount int     `json:"used_count"`
	ExpiresAt *string `json:"expires_at"`
	RevokedAt *string `json:"revoked_at"`
	Note      string  `json:"note"`
	CreatedAt string  `json:"created_at"`
}

type inviteListItemJSON struct {
	inviteCodeJSON
	RecentRedeemers []string `json:"recent_redeemers"`
}

func main() {
	if len(os.Args) < 2 {
		printUsage(os.Stderr)
		os.Exit(2)
	}
	sub := strings.TrimSpace(os.Args[1])
	if sub == "-h" || sub == "--help" || sub == "help" {
		printUsage(os.Stdout)
		return
	}

	cfg := config.Load()
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	// Hardcode maxConns=1 and ignore PG_POOL_MAX_CONNS so operational CLI never competes with online pools.
	pool, err := postgres.NewPool(ctx, cfg.DatabaseURL, 1)
	if err != nil {
		fmt.Fprintf(os.Stderr, "failed to connect to database: %v\n", err)
		os.Exit(1)
	}
	defer pool.Close()

	svc := appauth.NewInviteAdminService(postgres.NewInviteAdminRepository(pool))
	os.Exit(run(ctx, svc, os.Args[1:], os.Stdout, os.Stderr))
}

func printUsage(w io.Writer) {
	fmt.Fprintln(w, "Usage: spotway-invite <create|list|revoke> [flags]")
	fmt.Fprintln(w, "Subcommands:")
	fmt.Fprintln(w, "  create  Generate one or more invite codes (--count 1..1000, --max-uses, --expires-in, --code, --note, --json)")
	fmt.Fprintln(w, "  list    List invite codes with status and recent redeemers (--status, --limit 1..200, --json)")
	fmt.Fprintln(w, "  revoke  Revoke an invite code immediately without affecting active users (--code, --json)")
}

func run(ctx context.Context, svc *appauth.InviteAdminService, args []string, stdout, stderr io.Writer) int {
	if len(args) == 0 {
		printUsage(stderr)
		return 2
	}
	var err error
	switch args[0] {
	case "create":
		err = runCreate(ctx, svc, args[1:], stdout, stderr)
	case "list":
		err = runList(ctx, svc, args[1:], stdout, stderr)
	case "revoke":
		err = runRevoke(ctx, svc, args[1:], stdout, stderr)
	default:
		fmt.Fprintf(stderr, "unknown subcommand %q\n", args[0])
		printUsage(stderr)
		return 2
	}
	if err != nil {
		fmt.Fprintf(stderr, "error: %v\n", err)
		return 1
	}
	return 0
}

func parseExpiresIn(raw string) (time.Duration, bool, error) {
	v := strings.TrimSpace(raw)
	if v == "" {
		return 0, false, nil
	}
	lower := strings.ToLower(v)
	if strings.HasSuffix(lower, "d") {
		daysStr := strings.TrimSuffix(lower, "d")
		days, err := strconv.Atoi(daysStr)
		if err != nil || days <= 0 {
			return 0, false, fmt.Errorf("invalid --expires-in days value %q", raw)
		}
		return time.Duration(days) * 24 * time.Hour, true, nil
	}
	d, err := time.ParseDuration(v)
	if err != nil || d <= 0 {
		return 0, false, fmt.Errorf("invalid --expires-in duration %q", raw)
	}
	return d, true, nil
}

func runCreate(ctx context.Context, svc *appauth.InviteAdminService, args []string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("create", flag.ContinueOnError)
	fs.SetOutput(stderr)

	count := fs.Int("count", 1, "number of invite codes to create (1..1000)")
	maxUses := fs.Int("max-uses", 1, "maximum redemptions per code (>= 1)")
	expiresIn := fs.String("expires-in", "", "optional expiry duration such as 72h or 30d")
	customCode := fs.String("code", "", "optional custom invite code (requires --count 1)")
	note := fs.String("note", "", "optional batch note")
	asJSON := fs.Bool("json", false, "output JSON")

	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() > 0 {
		return fmt.Errorf("unexpected positional arguments: %v", fs.Args())
	}

	var expiresAt *time.Time
	dur, hasExp, err := parseExpiresIn(*expiresIn)
	if err != nil {
		return err
	}
	if hasExp {
		t := time.Now().UTC().Add(dur)
		expiresAt = &t
	}

	codes, err := svc.CreateInviteCodes(ctx, appauth.CreateInviteCodesCommand{
		Count:      *count,
		MaxUses:    *maxUses,
		ExpiresAt:  expiresAt,
		CustomCode: *customCode,
		Note:       *note,
	})
	if err != nil {
		return err
	}

	now := time.Now().UTC()
	if *asJSON {
		items := make([]inviteCodeJSON, 0, len(codes))
		for _, c := range codes {
			items = append(items, toInviteCodeJSON(c, now))
		}
		return writePrettyJSON(stdout, items)
	}

	tw := tabwriter.NewWriter(stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, "CODE\tSTATUS\tMAX_USES\tEXPIRES_AT\tNOTE")
	for _, c := range codes {
		fmt.Fprintf(tw, "%s\t%s\t%d\t%s\t%s\n",
			c.Code(),
			c.StatusAt(now),
			c.MaxUses(),
			formatOptionalTime(c.ExpiresAt()),
			formatOptionalText(c.Note()),
		)
	}
	return tw.Flush()
}

func runList(ctx context.Context, svc *appauth.InviteAdminService, args []string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("list", flag.ContinueOnError)
	fs.SetOutput(stderr)

	status := fs.String("status", "all", "filter status: all|active|exhausted|expired|revoked")
	limit := fs.Int("limit", appauth.DefaultListInviteLimit, "maximum rows to return (1..200)")
	asJSON := fs.Bool("json", false, "output JSON")

	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() > 0 {
		return fmt.Errorf("unexpected positional arguments: %v", fs.Args())
	}
	if *limit <= 0 || *limit > appauth.MaxListInviteLimit {
		return fmt.Errorf("--limit must be between 1 and %d", appauth.MaxListInviteLimit)
	}

	summaries, err := svc.ListInviteCodes(ctx, domain.InviteCodeListFilter{
		Status: *status,
		Limit:  *limit,
	})
	if err != nil {
		return err
	}

	now := time.Now().UTC()
	if *asJSON {
		items := make([]inviteListItemJSON, 0, len(summaries))
		for _, s := range summaries {
			redeemers := s.RecentRedeemers
			if redeemers == nil {
				redeemers = []string{}
			}
			items = append(items, inviteListItemJSON{
				inviteCodeJSON:  toInviteCodeJSON(s.Code, now),
				RecentRedeemers: redeemers,
			})
		}
		return writePrettyJSON(stdout, items)
	}

	tw := tabwriter.NewWriter(stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, "CODE\tSTATUS\tUSED\tEXPIRES_AT\tNOTE\tRECENT_REDEEMERS")
	for _, s := range summaries {
		c := s.Code
		redeemers := "-"
		if len(s.RecentRedeemers) > 0 {
			redeemers = strings.Join(s.RecentRedeemers, ", ")
		}
		fmt.Fprintf(tw, "%s\t%s\t%d/%d\t%s\t%s\t%s\n",
			c.Code(),
			c.StatusAt(now),
			c.UsedCount(),
			c.MaxUses(),
			formatOptionalTime(c.ExpiresAt()),
			formatOptionalText(c.Note()),
			redeemers,
		)
	}
	return tw.Flush()
}

func runRevoke(ctx context.Context, svc *appauth.InviteAdminService, args []string, stdout, stderr io.Writer) error {
	fs := flag.NewFlagSet("revoke", flag.ContinueOnError)
	fs.SetOutput(stderr)

	codeFlag := fs.String("code", "", "invite code to revoke (required)")
	asJSON := fs.Bool("json", false, "output JSON")

	if err := fs.Parse(args); err != nil {
		return err
	}
	if fs.NArg() > 0 {
		return fmt.Errorf("unexpected positional arguments: %v", fs.Args())
	}
	if strings.TrimSpace(*codeFlag) == "" {
		return errors.New("--code is required")
	}

	revoked, err := svc.RevokeInviteCode(ctx, *codeFlag)
	if err != nil {
		return err
	}

	now := time.Now().UTC()
	if *asJSON {
		return writePrettyJSON(stdout, toInviteCodeJSON(revoked, now))
	}

	tw := tabwriter.NewWriter(stdout, 0, 0, 2, ' ', 0)
	fmt.Fprintln(tw, "CODE\tSTATUS\tUSED\tREVOKED_AT\tNOTE")
	fmt.Fprintf(tw, "%s\t%s\t%d/%d\t%s\t%s\n",
		revoked.Code(),
		revoked.StatusAt(now),
		revoked.UsedCount(),
		revoked.MaxUses(),
		formatOptionalTime(revoked.RevokedAt()),
		formatOptionalText(revoked.Note()),
	)
	return tw.Flush()
}

func toInviteCodeJSON(c *domain.InviteCode, now time.Time) inviteCodeJSON {
	var expStr, revStr *string
	if t := c.ExpiresAt(); t != nil {
		s := t.UTC().Format(time.RFC3339)
		expStr = &s
	}
	if t := c.RevokedAt(); t != nil {
		s := t.UTC().Format(time.RFC3339)
		revStr = &s
	}
	return inviteCodeJSON{
		ID:        c.ID().String(),
		Code:      c.Code(),
		Status:    string(c.StatusAt(now)),
		MaxUses:   c.MaxUses(),
		UsedCount: c.UsedCount(),
		ExpiresAt: expStr,
		RevokedAt: revStr,
		Note:      c.Note(),
		CreatedAt: c.CreatedAt().UTC().Format(time.RFC3339),
	}
}

func formatOptionalTime(t *time.Time) string {
	if t == nil {
		return "-"
	}
	return t.UTC().Format(time.RFC3339)
}

func formatOptionalText(s string) string {
	if strings.TrimSpace(s) == "" {
		return "-"
	}
	return s
}

func writePrettyJSON(w io.Writer, v any) error {
	enc := json.NewEncoder(w)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}
