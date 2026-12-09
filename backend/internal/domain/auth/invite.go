package auth

import (
	"crypto/rand"
	"math/big"
	"strings"
	"time"

	"github.com/google/uuid"
)

type InviteCodeStatus string

const (
	InviteCodeStatusActive    InviteCodeStatus = "active"
	InviteCodeStatusExhausted InviteCodeStatus = "exhausted"
	InviteCodeStatusExpired   InviteCodeStatus = "expired"
	InviteCodeStatusRevoked   InviteCodeStatus = "revoked"
)

// 31-character unambiguous alphabet (excludes 0, O, 1, I, L).
const inviteCodeAlphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"

var inviteCodeAlphabetLen = big.NewInt(int64(len(inviteCodeAlphabet)))

// InviteCode represents a single-use or multi-use invitation code aggregate root.
type InviteCode struct {
	id        uuid.UUID
	code      string
	maxUses   int
	usedCount int
	expiresAt *time.Time
	revokedAt *time.Time
	note      string
	createdAt time.Time
}

// InviteCodeListFilter filters invite codes for offline admin listing.
type InviteCodeListFilter struct {
	Status string
	Limit  int
}

// InviteCodeSummary is the offline admin read model pairing an InviteCode with recent redeemer emails.
type InviteCodeSummary struct {
	Code            *InviteCode
	RecentRedeemers []string
}

func NormalizeInviteCode(raw string) (string, error) {
	code := strings.ToUpper(strings.TrimSpace(raw))
	if len(code) < 4 || len(code) > 32 {
		return "", ErrInviteCodeInvalid
	}
	for i := 0; i < len(code); i++ {
		ch := code[i]
		isUpper := ch >= 'A' && ch <= 'Z'
		isDigit := ch >= '0' && ch <= '9'
		if !isUpper && !isDigit && ch != '-' {
			return "", ErrInviteCodeInvalid
		}
	}
	return code, nil
}

func GenerateRandomInviteCode() (string, error) {
	var buf [14]byte
	copy(buf[0:5], "SPOT-")
	buf[9] = '-'

	positions := [8]int{5, 6, 7, 8, 10, 11, 12, 13}
	for _, pos := range positions {
		n, err := rand.Int(rand.Reader, inviteCodeAlphabetLen)
		if err != nil {
			return "", err
		}
		buf[pos] = inviteCodeAlphabet[n.Int64()]
	}
	return string(buf[:]), nil
}

func NewInviteCode(rawCode string, maxUses int, expiresAt *time.Time, note string, now time.Time) (*InviteCode, error) {
	code, err := NormalizeInviteCode(rawCode)
	if err != nil {
		return nil, err
	}
	if maxUses < 1 {
		return nil, ErrInviteCodeInvalid
	}
	if now.IsZero() {
		now = time.Now().UTC()
	}
	id, err := uuid.NewV7()
	if err != nil {
		id = uuid.New()
	}
	return &InviteCode{
		id:        id,
		code:      code,
		maxUses:   maxUses,
		usedCount: 0,
		expiresAt: copyUTCPtr(expiresAt),
		revokedAt: nil,
		note:      normalizeInviteNote(note),
		createdAt: now.UTC(),
	}, nil
}

func RehydrateInviteCode(
	id uuid.UUID,
	rawCode string,
	maxUses int,
	usedCount int,
	expiresAt *time.Time,
	revokedAt *time.Time,
	note string,
	createdAt time.Time,
) (*InviteCode, error) {
	if id == uuid.Nil {
		return nil, ErrInviteCodeInvalid
	}
	code, err := NormalizeInviteCode(rawCode)
	if err != nil {
		return nil, err
	}
	if maxUses < 1 || usedCount < 0 || usedCount > maxUses {
		return nil, ErrInviteCodeInvalid
	}
	return &InviteCode{
		id:        id,
		code:      code,
		maxUses:   maxUses,
		usedCount: usedCount,
		expiresAt: copyUTCPtr(expiresAt),
		revokedAt: copyUTCPtr(revokedAt),
		note:      normalizeInviteNote(note),
		createdAt: createdAt.UTC(),
	}, nil
}

func normalizeInviteNote(note string) string {
	n := strings.TrimSpace(note)
	runes := []rune(n)
	if len(runes) > 120 {
		n = string(runes[:120])
	}
	return n
}

func copyUTCPtr(src *time.Time) *time.Time {
	if src == nil {
		return nil
	}
	t := src.UTC()
	return &t
}

func (c *InviteCode) ID() uuid.UUID         { return c.id }
func (c *InviteCode) Code() string          { return c.code }
func (c *InviteCode) MaxUses() int          { return c.maxUses }
func (c *InviteCode) UsedCount() int        { return c.usedCount }
func (c *InviteCode) ExpiresAt() *time.Time { return copyUTCPtr(c.expiresAt) }
func (c *InviteCode) RevokedAt() *time.Time { return copyUTCPtr(c.revokedAt) }
func (c *InviteCode) Note() string          { return c.note }
func (c *InviteCode) CreatedAt() time.Time  { return c.createdAt }

func (c *InviteCode) StatusAt(now time.Time) InviteCodeStatus {
	if now.IsZero() {
		now = time.Now().UTC()
	}
	now = now.UTC()
	if c.revokedAt != nil {
		return InviteCodeStatusRevoked
	}
	if c.expiresAt != nil && !now.Before(*c.expiresAt) {
		return InviteCodeStatusExpired
	}
	if c.usedCount >= c.maxUses {
		return InviteCodeStatusExhausted
	}
	return InviteCodeStatusActive
}

func (c *InviteCode) ValidateRedeemableAt(now time.Time) error {
	if c.StatusAt(now) != InviteCodeStatusActive {
		return ErrInviteCodeUnavailable
	}
	return nil
}
