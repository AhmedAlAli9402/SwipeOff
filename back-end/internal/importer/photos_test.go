package importer

import (
	"net/http"
	"testing"
)

func TestPhotoGone(t *testing.T) {
	expired := `{"error":{"code":400,"message":"The photo resource in the request is invalid. Please retrieve it from Places API endpoints.","status":"INVALID_ARGUMENT"}}`
	cases := []struct {
		name   string
		status int
		body   string
		want   bool
	}{
		{"not found", http.StatusNotFound, "", true},
		{"gone", http.StatusGone, "", true},
		{"expired name", http.StatusBadRequest, expired, true},
		{"other bad request", http.StatusBadRequest, `{"error":{"message":"Invalid maxHeightPx","status":"INVALID_ARGUMENT"}}`, false},
		{"bad request, no body", http.StatusBadRequest, "", false},
		{"billing off", http.StatusForbidden, `{"error":{"message":"Permission denied on the service.","status":"PERMISSION_DENIED"}}`, false},
		{"rate limited", http.StatusTooManyRequests, "", false},
		{"server error", http.StatusInternalServerError, expired, false},
	}
	for _, tc := range cases {
		if got := PhotoGone(tc.status, []byte(tc.body)); got != tc.want {
			t.Errorf("%s: PhotoGone = %t, want %t", tc.name, got, tc.want)
		}
	}
}
