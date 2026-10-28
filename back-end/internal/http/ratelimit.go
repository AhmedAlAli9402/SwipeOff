package httpapi

import (
	"net"
	"net/http"
	"sync"
	"time"
)

// rateLimiter is a per-client token bucket.
//
// Nothing limited request rates before this. That matters most for
// /google-places/photo, which is unauthenticated and spends a billed Google
// Places quota on every cache miss, so anyone who found the endpoint could run
// up the bill at whatever rate they liked.
type rateLimiter struct {
	rate  float64 // tokens added per second
	burst float64 // maximum tokens held

	// now is injectable so the behaviour can be tested without sleeping.
	now func() time.Time

	mu      sync.Mutex
	buckets map[string]*tokenBucket
	// lastSweep bounds how often idle buckets are pruned.
	lastSweep time.Time
}

type tokenBucket struct {
	tokens float64
	seen   time.Time
}

// bucketIdleTTL is how long an unused bucket is kept. Longer than the time it
// takes a bucket to refill, so dropping it never hands out free capacity.
const bucketIdleTTL = 10 * time.Minute

func newRateLimiter(rate, burst float64) *rateLimiter {
	return &rateLimiter{
		rate:    rate,
		burst:   burst,
		now:     time.Now,
		buckets: make(map[string]*tokenBucket),
	}
}

// allow consumes a token for key, reporting whether one was available.
func (l *rateLimiter) allow(key string) bool {
	now := l.now()

	l.mu.Lock()
	defer l.mu.Unlock()

	if now.Sub(l.lastSweep) > bucketIdleTTL {
		for k, b := range l.buckets {
			if now.Sub(b.seen) > bucketIdleTTL {
				delete(l.buckets, k)
			}
		}
		l.lastSweep = now
	}

	b, ok := l.buckets[key]
	if !ok {
		// A new client starts with a full bucket, so an ordinary burst of card
		// images on first load is not rejected.
		l.buckets[key] = &tokenBucket{tokens: l.burst - 1, seen: now}
		return true
	}

	b.tokens += now.Sub(b.seen).Seconds() * l.rate
	if b.tokens > l.burst {
		b.tokens = l.burst
	}
	b.seen = now

	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}

// middleware rejects requests over the limit with 429 and a Retry-After.
func (l *rateLimiter) middleware(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !l.allow(clientKey(r)) {
			w.Header().Set("Retry-After", "1")
			http.Error(w, "too many requests", http.StatusTooManyRequests)
			return
		}
		next.ServeHTTP(w, r)
	})
}

// clientKey identifies the caller. realIP has already resolved RemoteAddr to the
// client, trusting X-Forwarded-For only from TRUSTED_PROXIES.
func clientKey(r *http.Request) string {
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}
