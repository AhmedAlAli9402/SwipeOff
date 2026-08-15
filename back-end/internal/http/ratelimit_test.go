package httpapi

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestRateLimiterAllowsABurstThenRefills(t *testing.T) {
	now := time.Now()
	l := newRateLimiter(10, 3) // 10/s, burst 3
	l.now = func() time.Time { return now }

	for i := 0; i < 3; i++ {
		if !l.allow("client") {
			t.Fatalf("request %d should be inside the burst", i+1)
		}
	}
	if l.allow("client") {
		t.Fatal("the fourth request should be rejected")
	}

	// A tenth of a second buys exactly one token back.
	now = now.Add(100 * time.Millisecond)
	if !l.allow("client") {
		t.Fatal("a refilled token should be allowed")
	}
	if l.allow("client") {
		t.Fatal("only one token had refilled")
	}
}

func TestRateLimiterIsPerClient(t *testing.T) {
	now := time.Now()
	l := newRateLimiter(1, 1)
	l.now = func() time.Time { return now }

	if !l.allow("a") || !l.allow("b") {
		t.Fatal("separate clients must not share a bucket")
	}
	if l.allow("a") {
		t.Fatal("client a should now be limited")
	}
	if l.allow("b") {
		t.Fatal("client b should now be limited")
	}
}

func TestRateLimiterCapsAtBurst(t *testing.T) {
	now := time.Now()
	l := newRateLimiter(100, 2)
	l.now = func() time.Time { return now }

	l.allow("c")
	// Idle for a long time; the bucket must not accumulate beyond its burst.
	now = now.Add(time.Hour)
	for i := 0; i < 2; i++ {
		if !l.allow("c") {
			t.Fatalf("request %d should be inside the refilled burst", i+1)
		}
	}
	if l.allow("c") {
		t.Fatal("credit must be capped at the burst, not accumulate while idle")
	}
}

func TestRateLimiterPrunesIdleBuckets(t *testing.T) {
	now := time.Now()
	l := newRateLimiter(1, 1)
	l.now = func() time.Time { return now }

	l.allow("one")
	now = now.Add(2 * bucketIdleTTL)
	l.allow("two") // triggers the sweep

	l.mu.Lock()
	_, stillThere := l.buckets["one"]
	l.mu.Unlock()
	if stillThere {
		t.Fatal("an idle bucket should be pruned rather than kept for the process lifetime")
	}
}

func TestRateLimiterMiddlewareReturns429(t *testing.T) {
	now := time.Now()
	l := newRateLimiter(1, 1)
	l.now = func() time.Time { return now }

	h := l.middleware(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	call := func() *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodGet, "/google-places/photo", nil)
		req.RemoteAddr = "203.0.113.9:5555"
		h.ServeHTTP(rec, req)
		return rec
	}

	if got := call().Code; got != http.StatusOK {
		t.Fatalf("first call should pass, got %d", got)
	}
	rec := call()
	if rec.Code != http.StatusTooManyRequests {
		t.Fatalf("second call should be limited, got %d", rec.Code)
	}
	if rec.Header().Get("Retry-After") == "" {
		t.Error("a 429 should tell the client when to come back")
	}
}

func TestClientKeyStripsThePort(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.RemoteAddr = "198.51.100.4:41234"
	if got := clientKey(r); got != "198.51.100.4" {
		t.Fatalf("got %q, want the address without its port", got)
	}
	// Two ports from one host share a bucket, or a client could evade the limit
	// simply by opening new connections.
	r2 := httptest.NewRequest(http.MethodGet, "/", nil)
	r2.RemoteAddr = "198.51.100.4:9999"
	if clientKey(r) != clientKey(r2) {
		t.Fatal("the same host on a different port must map to the same bucket")
	}
}

// The seen-list path arrives in a request body and reaches os.OpenFile with
// O_CREATE, so it must not be able to escape its directory.
func TestResolveSeenFilePathRejectsEscapes(t *testing.T) {
	for _, bad := range []string{
		"../../etc/passwd",
		"/etc/passwd",
		"/tmp/evil.txt",
		"sub/dir/file.txt",
		"..",
		".",
		"noextension",
		"file.sql",
	} {
		if got, err := resolveSeenFilePath(bad); err == nil {
			t.Errorf("expected %q to be rejected, got %q", bad, got)
		}
	}

	got, err := resolveSeenFilePath("google_places_seen_restaurants.txt")
	if err != nil {
		t.Fatalf("a plain filename should be accepted: %v", err)
	}
	if got != "seeds/google_places_seen_restaurants.txt" {
		t.Fatalf("got %q, want it confined to the seeds directory", got)
	}

	// Empty keeps the importer's own default.
	if got, err := resolveSeenFilePath("  "); err != nil || got != "" {
		t.Fatalf("empty should pass through, got %q %v", got, err)
	}
}
