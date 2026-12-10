package http

import (
	"hash/fnv"
	"log/slog"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"sync"
	"time"
)

type tokenBucket struct {
	tokens     float64
	lastRefill time.Time
	lastSeen   time.Time
}

type UserRateLimiter struct {
	mu           sync.Mutex
	buckets      map[string]*tokenBucket
	limitPerMin  float64
	refillPerSec float64
	lastCleanup  time.Time
}

func NewUserRateLimiter(limitPerMin int) *UserRateLimiter {
	if limitPerMin <= 0 {
		limitPerMin = 30
	}
	now := time.Now()
	return &UserRateLimiter{
		buckets:      make(map[string]*tokenBucket),
		limitPerMin:  float64(limitPerMin),
		refillPerSec: float64(limitPerMin) / 60.0,
		lastCleanup:  now,
	}
}

func (l *UserRateLimiter) Allow(key string, now time.Time) bool {
	l.mu.Lock()
	defer l.mu.Unlock()

	if now.Sub(l.lastCleanup) > 5*time.Minute {
		for k, b := range l.buckets {
			if now.Sub(b.lastSeen) > 10*time.Minute {
				delete(l.buckets, k)
			}
		}
		l.lastCleanup = now
	}

	b, ok := l.buckets[key]
	if !ok {
		b = &tokenBucket{
			tokens:     l.limitPerMin,
			lastRefill: now,
			lastSeen:   now,
		}
		l.buckets[key] = b
	}

	elapsed := now.Sub(b.lastRefill).Seconds()
	if elapsed > 0 {
		b.tokens += elapsed * l.refillPerSec
		if b.tokens > l.limitPerMin {
			b.tokens = l.limitPerMin
		}
		b.lastRefill = now
	}
	b.lastSeen = now

	if b.tokens < 1.0 {
		return false
	}
	b.tokens -= 1.0
	return true
}

func (l *UserRateLimiter) Middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := r.RemoteAddr
		if u, ok := CurrentUserFromContext(r.Context()); ok {
			key = u.ID().String()
		}
		if !l.Allow(key, time.Now()) {
			writeBusinessError(w, CodeRateLimited, "")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func WithUserRateLimit(limitPerMin int) func(http.Handler) http.Handler {
	return NewUserRateLimiter(limitPerMin).Middleware
}

const (
	rateLimiterShardCount    = 64
	rateLimiterMaxPerShard   = 256
	rateLimiterIdleTTL       = 10 * time.Minute
	rateLimiterSweepInterval = 2 * time.Minute
	rateLimiterRebuildLow    = 32
)

// valueBucket is pointer-free to minimize GC scanning on 512mb VMs.
type valueBucket struct {
	tokens       float64
	lastRefillNs int64
	lastSeenNs   int64
}

type rateShard struct {
	mu          sync.Mutex
	buckets     map[string]valueBucket
	peakSize    int
	lastSweepNs int64
}

type ShardedRateLimiter struct {
	shards       [rateLimiterShardCount]rateShard
	limitPerMin  float64
	refillPerSec float64
}

func NewShardedRateLimiter(limitPerMin int) *ShardedRateLimiter {
	if limitPerMin <= 0 {
		limitPerMin = 10
	}
	nowNs := time.Now().UnixNano()
	l := &ShardedRateLimiter{
		limitPerMin:  float64(limitPerMin),
		refillPerSec: float64(limitPerMin) / 60.0,
	}
	for i := range l.shards {
		l.shards[i].buckets = make(map[string]valueBucket)
		l.shards[i].lastSweepNs = nowNs
	}
	return l
}

func (l *ShardedRateLimiter) shardFor(key string) *rateShard {
	h := fnv.New64a()
	_, _ = h.Write([]byte(key))
	return &l.shards[h.Sum64()&(rateLimiterShardCount-1)]
}

func (l *ShardedRateLimiter) Allow(key string, now time.Time) bool {
	s := l.shardFor(key)
	nowNs := now.UnixNano()

	s.mu.Lock()
	defer s.mu.Unlock()

	if nowNs-s.lastSweepNs > int64(rateLimiterSweepInterval) {
		evictExpiredFromShard(s, nowNs)
		s.lastSweepNs = nowNs
	}

	b, ok := s.buckets[key]
	if !ok {
		if len(s.buckets) >= rateLimiterMaxPerShard {
			evictExpiredFromShard(s, nowNs)
		}
		if len(s.buckets) >= rateLimiterMaxPerShard {
			evictOldestFromShard(s)
		}
		b = valueBucket{
			tokens:       l.limitPerMin,
			lastRefillNs: nowNs,
			lastSeenNs:   nowNs,
		}
	} else if elapsedSec := float64(nowNs-b.lastRefillNs) / 1e9; elapsedSec > 0 {
		b.tokens += elapsedSec * l.refillPerSec
		if b.tokens > l.limitPerMin {
			b.tokens = l.limitPerMin
		}
		b.lastRefillNs = nowNs
	}
	b.lastSeenNs = nowNs

	allowed := false
	if b.tokens >= 1.0 {
		b.tokens -= 1.0
		allowed = true
	}
	s.buckets[key] = b
	if len(s.buckets) > s.peakSize {
		s.peakSize = len(s.buckets)
	}
	return allowed
}

func (l *ShardedRateLimiter) TotalBuckets() int {
	total := 0
	for i := range l.shards {
		l.shards[i].mu.Lock()
		total += len(l.shards[i].buckets)
		l.shards[i].mu.Unlock()
	}
	return total
}

func evictExpiredFromShard(s *rateShard, nowNs int64) {
	cutoff := nowNs - int64(rateLimiterIdleTTL)
	for k, b := range s.buckets {
		if b.lastSeenNs < cutoff {
			delete(s.buckets, k)
		}
	}
	if s.peakSize >= rateLimiterMaxPerShard/2 && len(s.buckets) <= rateLimiterRebuildLow {
		rebuilt := make(map[string]valueBucket, len(s.buckets))
		for k, b := range s.buckets {
			rebuilt[k] = b
		}
		s.buckets = rebuilt
		s.peakSize = len(rebuilt)
	}
}

func evictOldestFromShard(s *rateShard) {
	var oldestKey string
	var oldestSeen int64
	first := true
	for k, b := range s.buckets {
		if first || b.lastSeenNs < oldestSeen {
			oldestKey = k
			oldestSeen = b.lastSeenNs
			first = false
		}
	}
	if !first {
		delete(s.buckets, oldestKey)
	}
}

func normalizeClientIP(raw string) string {
	s := strings.TrimSpace(raw)
	if s == "" {
		return "unknown"
	}
	if host, _, err := net.SplitHostPort(s); err == nil {
		s = host
	}
	s = strings.Trim(s, "[]")
	addr, err := netip.ParseAddr(s)
	if err != nil {
		return s
	}
	addr = addr.Unmap()
	if addr.Is6() {
		return netip.PrefixFrom(addr, 64).Masked().String()
	}
	return addr.String()
}

func extractClientIP(r *http.Request, trustEdgeHeaders bool) string {
	if trustEdgeHeaders {
		if edgeIP := strings.TrimSpace(r.Header.Get("X-Edge-Client-IP")); edgeIP != "" {
			return normalizeClientIP(edgeIP)
		}
		if cfIP := strings.TrimSpace(r.Header.Get("CF-Connecting-IP")); cfIP != "" {
			slog.Warn("missing X-Edge-Client-IP header; falling back to CF-Connecting-IP")
			return normalizeClientIP(cfIP)
		}
		slog.Warn("missing X-Edge-Client-IP and CF-Connecting-IP headers; falling back to RemoteAddr")
	}
	return normalizeClientIP(r.RemoteAddr)
}

func WithIPRateLimit(limitPerMin int, trustEdgeHeaders bool) func(http.Handler) http.Handler {
	limiter := NewShardedRateLimiter(limitPerMin)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			key := extractClientIP(r, trustEdgeHeaders)
			if !limiter.Allow(key, time.Now()) {
				writeBusinessError(w, CodeRateLimited, "")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}

type globalRateLimiter struct {
	mu           sync.Mutex
	tokens       float64
	limitPerMin  float64
	refillPerSec float64
	lastRefill   time.Time
}

func newGlobalRateLimiter(limitPerMin int) *globalRateLimiter {
	if limitPerMin <= 0 {
		limitPerMin = 120
	}
	return &globalRateLimiter{
		tokens:       float64(limitPerMin),
		limitPerMin:  float64(limitPerMin),
		refillPerSec: float64(limitPerMin) / 60.0,
		lastRefill:   time.Now(),
	}
}

func (g *globalRateLimiter) Allow(now time.Time) bool {
	g.mu.Lock()
	defer g.mu.Unlock()
	if elapsed := now.Sub(g.lastRefill).Seconds(); elapsed > 0 {
		g.tokens += elapsed * g.refillPerSec
		if g.tokens > g.limitPerMin {
			g.tokens = g.limitPerMin
		}
		g.lastRefill = now
	}
	if g.tokens < 1.0 {
		return false
	}
	g.tokens -= 1.0
	return true
}

func WithGlobalRateLimit(limitPerMin int) func(http.Handler) http.Handler {
	limiter := newGlobalRateLimiter(limitPerMin)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if !limiter.Allow(time.Now()) {
				writeBusinessError(w, CodeRateLimited, "")
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
