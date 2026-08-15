package httpapi

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestAllowedOriginsParsing(t *testing.T) {
	t.Setenv("ALLOWED_ORIGINS", " https://app.example.com , http://localhost:3000/ ,, ")
	got := allowedOrigins()
	want := []string{"https://app.example.com", "http://localhost:3000"}
	if len(got) != len(want) {
		t.Fatalf("got %v, want %v", got, want)
	}
	for i := range want {
		if got[i] != want[i] {
			t.Fatalf("got %v, want %v (trailing slashes should be trimmed)", got, want)
		}
	}

	t.Setenv("ALLOWED_ORIGINS", "")
	if got := allowedOrigins(); got != nil {
		t.Fatalf("unset should yield nil, got %v", got)
	}
}

// Unset keeps the previous permissive behaviour rather than breaking a deployed
// client the moment this ships.
func TestCorsOriginsFallsBackToWildcard(t *testing.T) {
	if got := corsOrigins(nil); len(got) != 1 || got[0] != "*" {
		t.Fatalf("expected the wildcard when unconfigured, got %v", got)
	}
	if got := corsOrigins([]string{"https://a.example"}); got[0] != "https://a.example" {
		t.Fatalf("configured origins should be used verbatim, got %v", got)
	}
}

// The upgrade used to accept every origin, which is cross-site websocket
// hijacking: the socket has no authentication beyond IDs in the query string,
// so any page the user visited could join and vote in their room.
func TestCheckWebsocketOrigin(t *testing.T) {
	allowed := []string{"https://app.example.com", "http://localhost:3000"}
	check := checkWebsocketOrigin(allowed)

	req := func(origin string) *http.Request {
		r := httptest.NewRequest(http.MethodGet, "/ws", nil)
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		return r
	}

	for _, ok := range []string{
		"https://app.example.com",
		"https://app.example.com/", // trailing slash
		"HTTPS://APP.EXAMPLE.COM",  // scheme and host are case-insensitive
		"http://localhost:3000",
	} {
		if !check(req(ok)) {
			t.Errorf("origin %q should be allowed", ok)
		}
	}

	for _, bad := range []string{
		"https://evil.example.com",
		"http://app.example.com",       // wrong scheme
		"https://app.example.com.evil", // suffix attack
		"https://evil.com?x=https://app.example.com",
	} {
		if check(req(bad)) {
			t.Errorf("origin %q should be rejected", bad)
		}
	}

	// Native clients send no Origin at all; the header is a browser mechanism
	// and its absence is not evidence of anything.
	if !check(req("")) {
		t.Error("a missing Origin must be allowed, or the mobile app cannot connect")
	}
}

func TestCheckWebsocketOriginUnconfiguredAllowsAll(t *testing.T) {
	check := checkWebsocketOrigin(nil)
	r := httptest.NewRequest(http.MethodGet, "/ws", nil)
	r.Header.Set("Origin", "https://anything.example")
	if !check(r) {
		t.Fatal("with no origins configured the previous behaviour is kept")
	}
}

// A wrong token must be rejected, and the comparison must not short-circuit on
// the first differing byte.
func TestAdminAuthMiddleware(t *testing.T) {
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { w.WriteHeader(http.StatusOK) })
	h := adminAuthMiddleware("s3cret")(next)

	cases := map[string]int{
		"Bearer s3cret":         http.StatusOK,
		"Bearer s3cre":          http.StatusUnauthorized,
		"Bearer s3cretx":        http.StatusUnauthorized,
		"Bearer wrong":          http.StatusUnauthorized,
		"Bearer ":               http.StatusUnauthorized,
		"":                      http.StatusUnauthorized,
		"s3cret":                http.StatusUnauthorized,
		"ADMIN_TOKEN=s3cret":    http.StatusUnauthorized,
		"Bearer ADMIN_TOKEN=s3": http.StatusUnauthorized,
	}
	for header, want := range cases {
		rec := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, "/admin/stats", nil)
		if header != "" {
			r.Header.Set("Authorization", header)
		}
		h.ServeHTTP(rec, r)
		if rec.Code != want {
			t.Errorf("Authorization %q: got %d, want %d", header, rec.Code, want)
		}
	}
}
