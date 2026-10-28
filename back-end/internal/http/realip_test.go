package httpapi

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"testing"
)

func mustTrusted(t *testing.T, raw string) []netip.Prefix {
	t.Helper()
	t.Setenv("TRUSTED_PROXIES", raw)
	p, err := trustedProxies()
	if err != nil {
		t.Fatal(err)
	}
	return p
}

func resolvedKey(trusted []netip.Prefix, remote string, xff ...string) string {
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	req.RemoteAddr = remote
	for _, h := range xff {
		req.Header.Add("X-Forwarded-For", h)
	}
	var got string
	realIP(trusted)(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		got = clientKey(r)
	})).ServeHTTP(httptest.NewRecorder(), req)
	return got
}

func TestRealIPResolution(t *testing.T) {
	lb := mustTrusted(t, "10.0.0.0/8, 192.0.2.7")

	cases := []struct {
		name    string
		trusted []netip.Prefix
		remote  string
		xff     []string
		want    string
	}{
		{"no proxies configured ignores the header", nil, "203.0.113.5:4000", []string{"1.1.1.1"}, "203.0.113.5"},
		{"untrusted peer cannot claim another address", lb, "203.0.113.5:4000", []string{"1.1.1.1"}, "203.0.113.5"},
		{"trusted peer supplies the client", lb, "10.1.2.3:4000", []string{"198.51.100.9"}, "198.51.100.9"},
		{"single trusted IP entry", lb, "192.0.2.7:4000", []string{"198.51.100.9"}, "198.51.100.9"},
		{"client-written prefix is ignored", lb, "10.1.2.3:4000", []string{"6.6.6.6, 198.51.100.9"}, "198.51.100.9"},
		{"chained trusted hops are skipped", lb, "10.1.2.3:4000", []string{"198.51.100.9, 10.9.9.9"}, "198.51.100.9"},
		{"repeated headers are read as one list", lb, "10.1.2.3:4000", []string{"6.6.6.6", "198.51.100.9"}, "198.51.100.9"},
		{"garbage stops the walk at the last vouched hop", lb, "10.1.2.3:4000", []string{"not-an-ip, 10.9.9.9"}, "10.9.9.9"},
		{"trusted peer without a header stays as is", lb, "10.1.2.3:4000", nil, "10.1.2.3"},
		{"ipv6 peer", lb, "[2001:db8::1]:4000", []string{"1.1.1.1"}, "2001:db8::1"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if got := resolvedKey(tc.trusted, tc.remote, tc.xff...); got != tc.want {
				t.Fatalf("got %q, want %q", got, tc.want)
			}
		})
	}
}

func TestTrustedProxiesRejectsGarbage(t *testing.T) {
	for _, bad := range []string{"10.0.0.0/33", "lb.internal", "10.0.0.1,nope"} {
		t.Setenv("TRUSTED_PROXIES", bad)
		if _, err := trustedProxies(); err == nil {
			t.Errorf("TRUSTED_PROXIES=%q should be rejected", bad)
		}
	}
}

// The attack the change exists to stop: a fresh spoofed X-Forwarded-For per
// request used to get a fresh rate-limit bucket per request.
func TestSpoofedForwardedForCannotEscapeRateLimit(t *testing.T) {
	limiter := newRateLimiter(1, 3)
	h := realIP(nil)(limiter.middleware(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {})))

	allowed := 0
	for i := 0; i < 20; i++ {
		req := httptest.NewRequest(http.MethodGet, "/google-places/photo", nil)
		req.RemoteAddr = "203.0.113.5:4000"
		req.Header.Set("X-Forwarded-For", fmt.Sprintf("10.0.%d.%d", i/250, i%250))
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		if rec.Code == http.StatusOK {
			allowed++
		}
	}
	if allowed > 3 {
		t.Fatalf("%d requests got through a burst of 3 by rotating X-Forwarded-For", allowed)
	}
}
