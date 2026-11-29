package importer

import (
	"encoding/json"
	"net/http"
	"strings"
)

// PhotoGone reports whether a non-2xx answer from Google's Places photo media
// endpoint means the stored photo name no longer works and should be replaced.
//
// Google does not answer an expired photo name with 404 or 410. It answers 400
// INVALID_ARGUMENT, "The photo resource in the request is invalid. Please
// retrieve it from Places API endpoints." (observed in November 2026 on every
// photo imported months earlier). Only 404 and 410 used to count as gone, so
// expired photos were never repaired: each view asked Google again and got the
// same 400. A 400 can also mean our own request was malformed, so it counts
// only with that message.
func PhotoGone(status int, body []byte) bool {
	switch status {
	case http.StatusNotFound, http.StatusGone:
		return true
	case http.StatusBadRequest:
		var e struct {
			Error struct {
				Status  string `json:"status"`
				Message string `json:"message"`
			} `json:"error"`
		}
		if json.Unmarshal(body, &e) != nil {
			return false
		}
		return e.Error.Status == "INVALID_ARGUMENT" &&
			strings.Contains(strings.ToLower(e.Error.Message), "photo resource")
	}
	return false
}

// isGooglePhotoURL reports whether an image URL goes through our Google photo
// proxy, as opposed to a bundled asset or an uploaded image.
func isGooglePhotoURL(u string) bool {
	return strings.Contains(u, "/google-places/photo")
}
