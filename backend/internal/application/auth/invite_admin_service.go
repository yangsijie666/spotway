package auth

import (
	"context"
	"errors"
	"strings"
	"time"

	domain "github.com/yangsijie666/spotway/backend/internal/domain/auth"
)

const (
	MaxBatchCreateInviteCodes = 1000
	DefaultListInviteLimit    = 50
	MaxListInviteLimit        = 200
	maxRandomConflictRetries  = 5
)

type CreateInviteCodesCommand struct {
	Count      int
	MaxUses    int
	ExpiresAt  *time.Time
	CustomCode string
	Note       string
}

// InviteAdminService orchestrates offline operational invite management without online OAuth dependencies.
type InviteAdminService struct {
	repo domain.InviteAdminRepository
	now  func() time.Time
}

func NewInviteAdminService(repo domain.InviteAdminRepository) *InviteAdminService {
	return &InviteAdminService{
		repo: repo,
		now:  func() time.Time { return time.Now().UTC() },
	}
}

func (s *InviteAdminService) CreateInviteCodes(ctx context.Context, cmd CreateInviteCodesCommand) ([]*domain.InviteCode, error) {
	if cmd.Count < 1 || cmd.Count > MaxBatchCreateInviteCodes {
		return nil, domain.ErrInviteCodeInvalid
	}
	if cmd.MaxUses < 1 {
		return nil, domain.ErrInviteCodeInvalid
	}

	custom := strings.TrimSpace(cmd.CustomCode)
	now := s.now()
	if custom != "" {
		if cmd.Count > 1 {
			return nil, domain.ErrInviteCodeInvalid
		}
		code, err := domain.NewInviteCode(custom, cmd.MaxUses, cmd.ExpiresAt, cmd.Note, now)
		if err != nil {
			return nil, err
		}
		batch := []*domain.InviteCode{code}
		if err := s.repo.CreateInviteCodes(ctx, batch); err != nil {
			return nil, err
		}
		return batch, nil
	}

	for attempt := 0; attempt <= maxRandomConflictRetries; attempt++ {
		batch, err := generateUniqueInviteBatch(cmd.Count, cmd.MaxUses, cmd.ExpiresAt, cmd.Note, s.now())
		if err != nil {
			return nil, err
		}
		err = s.repo.CreateInviteCodes(ctx, batch)
		if err == nil {
			return batch, nil
		}
		if !errors.Is(err, domain.ErrInviteCodeConflict) {
			return nil, err
		}
	}
	return nil, domain.ErrInviteCodeConflict
}

func generateUniqueInviteBatch(count, maxUses int, expiresAt *time.Time, note string, now time.Time) ([]*domain.InviteCode, error) {
	batch := make([]*domain.InviteCode, 0, count)
	seen := make(map[string]struct{}, count)
	for len(batch) < count {
		raw, err := domain.GenerateRandomInviteCode()
		if err != nil {
			return nil, err
		}
		if _, dup := seen[raw]; dup {
			continue
		}
		ic, err := domain.NewInviteCode(raw, maxUses, expiresAt, note, now)
		if err != nil {
			return nil, err
		}
		seen[raw] = struct{}{}
		batch = append(batch, ic)
	}
	return batch, nil
}

func (s *InviteAdminService) ListInviteCodes(ctx context.Context, filter domain.InviteCodeListFilter) ([]domain.InviteCodeSummary, error) {
	status := strings.ToLower(strings.TrimSpace(filter.Status))
	switch status {
	case "", "all",
		string(domain.InviteCodeStatusActive),
		string(domain.InviteCodeStatusExhausted),
		string(domain.InviteCodeStatusExpired),
		string(domain.InviteCodeStatusRevoked):
	default:
		return nil, domain.ErrInviteCodeInvalid
	}

	limit := filter.Limit
	if limit < 0 || limit > MaxListInviteLimit {
		return nil, domain.ErrInviteCodeInvalid
	}
	if limit == 0 {
		limit = DefaultListInviteLimit
	}

	return s.repo.ListInviteCodes(ctx, domain.InviteCodeListFilter{
		Status: status,
		Limit:  limit,
	})
}

func (s *InviteAdminService) RevokeInviteCode(ctx context.Context, rawCode string) (*domain.InviteCode, error) {
	normalized, err := domain.NormalizeInviteCode(rawCode)
	if err != nil {
		return nil, err
	}
	return s.repo.RevokeInviteCode(ctx, normalized)
}
