package httpapi

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/go-chi/chi/v5/middleware"
)

// A panic in any handler must become a 500, not take the process down. There
// was no recovery anywhere in the tree, and this codebase had a live panic in
// the realtime hub.
func TestRecovererTurnsAPanicIntoA500(t *testing.T) {
	r := chi.NewRouter()
	r.Use(middleware.RequestID, middleware.Recoverer)
	r.Get("/boom", func(http.ResponseWriter, *http.Request) {
		panic("handler exploded")
	})

	rec := httptest.NewRecorder()
	// If recovery were missing this call would panic out of the test.
	r.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/boom", nil))

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected 500, got %d", rec.Code)
	}
	if strings.Contains(rec.Body.String(), "handler exploded") {
		t.Fatal("the panic message must not be sent to the client")
	}
}

func TestBodyLimitRejectsOversizedRequests(t *testing.T) {
	const limit = 1024
	h := withBodyLimit(limit)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if _, err := io.ReadAll(r.Body); err != nil {
			http.Error(w, "too large", http.StatusRequestEntityTooLarge)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))

	small := httptest.NewRequest(http.MethodPost, "/x", strings.NewReader(strings.Repeat("a", 100)))
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, small)
	if rec.Code != http.StatusOK {
		t.Fatalf("a small body should pass, got %d", rec.Code)
	}

	big := httptest.NewRequest(http.MethodPost, "/x", strings.NewReader(strings.Repeat("a", limit*4)))
	rec = httptest.NewRecorder()
	h.ServeHTTP(rec, big)
	if rec.Code != http.StatusRequestEntityTooLarge {
		t.Fatalf("an oversized body should be rejected, got %d", rec.Code)
	}
}

// The websocket upgrade hijacks the connection rather than reading a request
// body, so it must not be wrapped.
func TestBodyLimitSkipsWebsocketUpgrade(t *testing.T) {
	var readErr error
	h := withBodyLimit(16)(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, readErr = io.ReadAll(r.Body)
		w.WriteHeader(http.StatusOK)
	}))
	oversized := strings.Repeat("x", 128)

	h.ServeHTTP(httptest.NewRecorder(),
		httptest.NewRequest(http.MethodGet, "/ws?sessionId=a", strings.NewReader(oversized)))
	if readErr != nil {
		t.Fatalf("the websocket path must not be limited, got %v", readErr)
	}

	h.ServeHTTP(httptest.NewRecorder(),
		httptest.NewRequest(http.MethodPost, "/sessions", strings.NewReader(oversized)))
	if readErr == nil {
		t.Fatal("ordinary routes should be limited")
	}
}

func TestIsWebsocketPath(t *testing.T) {
	for path, want := range map[string]bool{
		"/ws":          true,
		"/ws/":         true,
		"/ws/anything": true,
		"/wsfoo":       false,
		"/sessions":    false,
		"/admin/stats": false,
	} {
		if got := isWebsocketPath(path); got != want {
			t.Errorf("isWebsocketPath(%q) = %v, want %v", path, got, want)
		}
	}
}

// The access log must not record query strings: they carry session and member
// IDs, which are the only thing standing in for authentication on several
// routes, and logs are copied around far more freely than databases.
func TestAccessLogOmitsQueryString(t *testing.T) {
	var logged []string
	orig := logf
	logf = func(format string, args ...any) {
		logged = append(logged, fmt.Sprintf(format, args...))
	}
	defer func() { logf = orig }()

	h := accessLog(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusOK)
	}))
	h.ServeHTTP(httptest.NewRecorder(),
		httptest.NewRequest(http.MethodGet, "/ws?sessionId=secret-session&memberId=secret-member", nil))

	if len(logged) != 1 {
		t.Fatalf("expected one log line, got %d", len(logged))
	}
	line := logged[0]
	for _, secret := range []string{"secret-session", "secret-member", "sessionId"} {
		if strings.Contains(line, secret) {
			t.Fatalf("log line leaked %q: %s", secret, line)
		}
	}
	if !strings.Contains(line, "/ws") {
		t.Fatalf("expected the path to be logged, got: %s", line)
	}
}

func TestAccessLogRecordsStatus(t *testing.T) {
	var line string
	orig := logf
	logf = func(format string, args ...any) { line = fmt.Sprintf(format, args...) }
	defer func() { logf = orig }()

	h := accessLog(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "nope", http.StatusTeapot)
	}))
	h.ServeHTTP(httptest.NewRecorder(), httptest.NewRequest(http.MethodGet, "/x", nil))

	if !strings.Contains(line, "418") {
		t.Fatalf("expected the status in the log line, got: %s", line)
	}
}
