package httpapi

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"strconv"
	"testing"
	"time"

	"leftOrRight/internal/photocache"
)

// A 1x1 GIF: small, and DetectContentType recognises it.
var gifBytes = []byte("GIF89a\x01\x00\x01\x00\x80\x00\x00\x00\x00\x00\xff\xff\xff!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;")

const testPhotoName = "places/ChIJabc/photos/Xyz123"

func serverWithCache(t *testing.T) (*Server, *photocache.Cache) {
	t.Helper()
	cache, err := photocache.New(t.TempDir(), time.Minute, 1<<20)
	if err != nil {
		t.Fatalf("cache: %v", err)
	}
	return &Server{photos: cache, deadPhotos: newRecentSet(time.Hour)}, cache
}

// The whole point of the cache: a repeat view must not reach Google. With no
// API key configured, any fall-through to the upstream path returns 500, so a
// 200 here proves the request was served locally.
func TestPhotoProxyServesFromCacheWithoutUpstream(t *testing.T) {
	t.Setenv("GOOGLE_PLACES_API_KEY", "")

	srv, cache := serverWithCache(t)
	cache.Put(photocache.Key(testPhotoName, "800", ""), gifBytes)

	req := httptest.NewRequest(http.MethodGet, "/google-places/photo?name="+testPhotoName+"&maxHeightPx=800", nil)
	rec := httptest.NewRecorder()

	srv.getGooglePlacesPhoto(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected 200 from cache, got %d (%s)", rec.Code, rec.Body.String())
	}
	if got := rec.Body.Bytes(); string(got) != string(gifBytes) {
		t.Fatalf("cached bytes not returned, got %d bytes", len(got))
	}
	if ct := rec.Header().Get("Content-Type"); ct != "image/gif" {
		t.Fatalf("expected a sniffed image content type, got %q", ct)
	}
	if rec.Header().Get("X-Photo-Cache") != "hit" {
		t.Fatal("a cache hit should be labelled")
	}
	if cc := rec.Header().Get("Cache-Control"); cc != photoCacheControl {
		t.Fatalf("expected downstream caching to be allowed, got %q", cc)
	}
	if cl := rec.Header().Get("Content-Length"); cl != strconv.Itoa(len(gifBytes)) {
		t.Fatalf("bad content length %q", cl)
	}
}

// The default request has no explicit dimensions and is stored under 800; a
// request that omits them must hit the same entry rather than re-fetching.
func TestPhotoProxyDefaultDimensionHitsSameCacheEntry(t *testing.T) {
	t.Setenv("GOOGLE_PLACES_API_KEY", "")

	srv, cache := serverWithCache(t)
	cache.Put(photocache.Key(testPhotoName, "800", ""), gifBytes)

	req := httptest.NewRequest(http.MethodGet, "/google-places/photo?name="+testPhotoName, nil)
	rec := httptest.NewRecorder()

	srv.getGooglePlacesPhoto(rec, req)

	if rec.Code != http.StatusOK {
		t.Fatalf("expected the default request to hit the 800px entry, got %d", rec.Code)
	}
}

// A different size must not be served the wrong bytes.
func TestPhotoProxyDoesNotServeAcrossSizes(t *testing.T) {
	t.Setenv("GOOGLE_PLACES_API_KEY", "")

	srv, cache := serverWithCache(t)
	cache.Put(photocache.Key(testPhotoName, "800", ""), gifBytes)

	req := httptest.NewRequest(http.MethodGet, "/google-places/photo?name="+testPhotoName+"&maxHeightPx=400", nil)
	rec := httptest.NewRecorder()

	srv.getGooglePlacesPhoto(rec, req)

	// Falls through to the upstream path, which has no API key configured.
	if rec.Code == http.StatusOK {
		t.Fatal("a different rendition must not be served from the 800px entry")
	}
}

// Validation must still run before anything is served from cache.
func TestPhotoProxyStillRejectsBadInput(t *testing.T) {
	t.Setenv("GOOGLE_PLACES_API_KEY", "")
	srv, _ := serverWithCache(t)

	for name, target := range map[string]string{
		"traversal":     "/google-places/photo?name=places/../../etc/passwd",
		"wrong shape":   "/google-places/photo?name=places/abc",
		"empty name":    "/google-places/photo?name=",
		"bad dimension": "/google-places/photo?name=" + testPhotoName + "&maxHeightPx=99999",
	} {
		t.Run(name, func(t *testing.T) {
			rec := httptest.NewRecorder()
			srv.getGooglePlacesPhoto(rec, httptest.NewRequest(http.MethodGet, target, nil))
			if rec.Code != http.StatusBadRequest {
				t.Fatalf("expected 400, got %d", rec.Code)
			}
		})
	}
}

// A disabled cache must leave the proxy working, just uncached.
func TestPhotoProxyWorksWithCacheDisabled(t *testing.T) {
	t.Setenv("GOOGLE_PLACES_API_KEY", "")
	srv := &Server{deadPhotos: newRecentSet(time.Hour)} // nil cache

	rec := httptest.NewRecorder()
	srv.getGooglePlacesPhoto(rec, httptest.NewRequest(http.MethodGet, "/google-places/photo?name="+testPhotoName, nil))

	// No panic, and it reaches the upstream path (which has no key configured).
	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("expected the uncached path to be reached, got %d", rec.Code)
	}
}

// Every distinct size used to be its own billed miss. Sizes now round up to a
// bucket, so nearby requests share the 800px entry every stored URL asks for.
func TestPhotoProxyRoundsSizesToBuckets(t *testing.T) {
	t.Setenv("GOOGLE_PLACES_API_KEY", "")
	srv, cache := serverWithCache(t)
	cache.Put(photocache.Key(testPhotoName, "800", ""), gifBytes)
	cache.Put(photocache.Key(testPhotoName, "1600", ""), gifBytes)

	for _, h := range []string{"401", "750", "800", "1601", "4800"} {
		rec := httptest.NewRecorder()
		srv.getGooglePlacesPhoto(rec, httptest.NewRequest(http.MethodGet,
			"/google-places/photo?name="+testPhotoName+"&maxHeightPx="+h, nil))
		if rec.Code != http.StatusOK {
			t.Errorf("maxHeightPx=%s should be served from a bucketed entry, got %d", h, rec.Code)
		}
	}
}

func TestNormalizePhotoDimension(t *testing.T) {
	for in, want := range map[string]string{"1": "200", "200": "200", "201": "400", "800": "800", "1599": "1600", "4800": "1600", "": ""} {
		got, ok := normalizePhotoDimension(in)
		if !ok || got != want {
			t.Errorf("normalizePhotoDimension(%q) = %q, %v; want %q", in, got, ok, want)
		}
	}
}

func proxyStatus(srv *Server) int {
	rec := httptest.NewRecorder()
	srv.getGooglePlacesPhoto(rec, httptest.NewRequest(http.MethodGet, "/google-places/photo?name="+testPhotoName, nil))
	return rec.Code
}

// With no API key configured, reaching the upstream path returns 500, so a 404
// or 503 here proves the request was refused before any billed call.
func TestPhotoProxyRefusesPhotosThatAreNotOurs(t *testing.T) {
	t.Setenv("GOOGLE_PLACES_API_KEY", "")
	srv, _ := serverWithCache(t)
	var asked string
	srv.knownPhoto = func(_ context.Context, name string) (bool, error) { asked = name; return false, nil }

	if code := proxyStatus(srv); code != http.StatusNotFound {
		t.Fatalf("unknown photo: got %d, want 404", code)
	}
	if asked != testPhotoName {
		t.Fatalf("lookup got %q", asked)
	}

	srv.knownPhoto = func(context.Context, string) (bool, error) { return true, nil }
	if code := proxyStatus(srv); code != http.StatusInternalServerError {
		t.Fatalf("known photo should reach the upstream path, got %d", code)
	}
}

func TestPhotoProxyFailsClosedWhenLookupErrors(t *testing.T) {
	t.Setenv("GOOGLE_PLACES_API_KEY", "")
	srv, _ := serverWithCache(t)
	srv.knownPhoto = func(context.Context, string) (bool, error) { return false, errors.New("db down") }

	if code := proxyStatus(srv); code != http.StatusServiceUnavailable {
		t.Fatalf("got %d, want 503", code)
	}
}

// Google's 404 was never cached, so every view of a dead photo paid for
// another billed miss.
func TestPhotoProxyRemembersMissingPhotos(t *testing.T) {
	t.Setenv("GOOGLE_PLACES_API_KEY", "")
	srv, _ := serverWithCache(t)
	srv.missingPhotos = newRecentSet(time.Hour)
	srv.knownPhoto = func(context.Context, string) (bool, error) {
		t.Fatal("a remembered 404 must not even reach the lookup")
		return false, nil
	}
	srv.missingPhotos.Add(testPhotoName)

	if code := proxyStatus(srv); code != http.StatusNotFound {
		t.Fatalf("got %d, want 404", code)
	}
}
