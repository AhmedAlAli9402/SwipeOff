package httpapi

import (
	"context"
	"io"
	"net/http"
	"strings"
	"testing"
)

type stubTransport struct {
	status  int
	body    string
	err     error
	lastURL string
}

func (s *stubTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	s.lastURL = req.URL.String()
	if s.err != nil {
		return nil, s.err
	}
	return &http.Response{
		StatusCode: s.status,
		Body:       io.NopCloser(strings.NewReader(s.body)),
		Header:     make(http.Header),
		Request:    req,
	}, nil
}

const proxyURL = "/google-places/photo?maxHeightPx=800&name=places%2FabC%2Fphotos%2Fxyz"

func probeWith(t *testing.T, status int, err error) (photoProbe, *stubTransport) {
	t.Helper()
	tr := &stubTransport{status: status, err: err}
	client := &http.Client{Transport: tr}
	return checkGooglePhoto(context.Background(), client, "test-key", proxyURL), tr
}

// adminFixImages deletes every image reported as missing, so only a definitive
// "gone" may return exists=false. Anything else keeps the image.
func TestCheckGooglePhotoOnlyDeletesOnDefinitiveGone(t *testing.T) {
	gone := []int{http.StatusNotFound, http.StatusGone}
	for _, status := range gone {
		probe, _ := probeWith(t, status, nil)
		if probe.exists {
			t.Fatalf("status %d should be treated as gone", status)
		}
		if !probe.conclusive() {
			t.Fatalf("status %d should be conclusive", status)
		}
	}

	// A transient or ambiguous response must never cost us an image. Before this
	// change every one of these deleted it.
	keep := []int{
		http.StatusBadRequest,
		http.StatusForbidden,
		http.StatusTooManyRequests,
		http.StatusInternalServerError,
		http.StatusBadGateway,
		http.StatusServiceUnavailable,
		http.StatusGatewayTimeout,
	}
	for _, status := range keep {
		probe, _ := probeWith(t, status, nil)
		if !probe.exists {
			t.Fatalf("status %d must not delete the image", status)
		}
		if probe.conclusive() {
			t.Fatalf("status %d should be reported as inconclusive", status)
		}
		if probe.status != status {
			t.Fatalf("status %d not surfaced, got %d", status, probe.status)
		}
	}
}

// Google answers an expired photo name with this 400, not 404 or 410. Any
// other 400 still keeps the image.
func TestCheckGooglePhotoTreatsAnExpiredNameAsGone(t *testing.T) {
	expired := &stubTransport{status: http.StatusBadRequest, body: `{"error":{"code":400,` +
		`"message":"The photo resource in the request is invalid. Please retrieve it from Places API endpoints.",` +
		`"status":"INVALID_ARGUMENT"}}`}
	probe := checkGooglePhoto(context.Background(), &http.Client{Transport: expired}, "test-key", proxyURL)
	if probe.exists || !probe.conclusive() {
		t.Fatalf("expired name: got %+v, want a conclusive gone", probe)
	}

	other := &stubTransport{status: http.StatusBadRequest, body: `{"error":{"code":400,` +
		`"message":"Invalid value for maxHeightPx.","status":"INVALID_ARGUMENT"}}`}
	probe = checkGooglePhoto(context.Background(), &http.Client{Transport: other}, "test-key", proxyURL)
	if !probe.exists || probe.conclusive() {
		t.Fatalf("a different 400: got %+v, want the image kept", probe)
	}
}

func TestCheckGooglePhotoKeepsImageOnTransportError(t *testing.T) {
	probe, _ := probeWith(t, 0, io.ErrUnexpectedEOF)
	if !probe.exists {
		t.Fatal("a network failure must not delete the image")
	}
	if probe.conclusive() {
		t.Fatal("a network failure is never conclusive")
	}
	if probe.status != 0 {
		t.Fatalf("expected status 0 for a transport error, got %d", probe.status)
	}
}

func TestCheckGooglePhotoAcceptsLivePhoto(t *testing.T) {
	probe, _ := probeWith(t, http.StatusOK, nil)
	if !probe.exists || !probe.conclusive() {
		t.Fatalf("a 200 should be a conclusive keep, got %+v", probe)
	}
}

// The probe requests a tiny image; a 400px probe moved ~100x the bytes for the
// same billed request.
func TestCheckGooglePhotoRequestsASmallImage(t *testing.T) {
	_, tr := probeWith(t, http.StatusOK, nil)
	if !strings.Contains(tr.lastURL, "maxHeightPx=40") {
		t.Fatalf("expected a %dpx probe, got %s", photoProbeHeightPx, tr.lastURL)
	}
	if !strings.Contains(tr.lastURL, "places.googleapis.com") {
		t.Fatalf("probe should go to Google, got %s", tr.lastURL)
	}
	// The photo name must be forwarded decoded, as a path segment.
	if !strings.Contains(tr.lastURL, "places/abC/photos/xyz") {
		t.Fatalf("photo name not forwarded correctly: %s", tr.lastURL)
	}
}

func TestCheckGooglePhotoIgnoresNonProxyURLs(t *testing.T) {
	tr := &stubTransport{status: http.StatusNotFound}
	client := &http.Client{Transport: tr}

	probe := checkGooglePhoto(context.Background(), client, "test-key", "https://cdn.example.com/a.jpg")
	if !probe.exists {
		t.Fatal("non-proxy URLs are not ours to verify and must be kept")
	}
	if tr.lastURL != "" {
		t.Fatalf("no request should have been made, but hit %s", tr.lastURL)
	}
}

// A proxy URL with no name can never resolve, so it is safe to treat as gone.
func TestCheckGooglePhotoRejectsProxyURLWithoutName(t *testing.T) {
	tr := &stubTransport{status: http.StatusOK}
	client := &http.Client{Transport: tr}

	probe := checkGooglePhoto(context.Background(), client, "test-key", "/google-places/photo?maxHeightPx=800")
	if probe.exists {
		t.Fatal("a proxy URL with no photo name should be treated as gone")
	}
	if tr.lastURL != "" {
		t.Fatalf("no request should have been made, but hit %s", tr.lastURL)
	}
}
