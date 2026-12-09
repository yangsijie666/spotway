package http

import (
	"net/http"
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
