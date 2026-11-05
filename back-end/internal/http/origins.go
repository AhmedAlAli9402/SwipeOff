package httpapi

import (
	"net/http"
	"os"
	"strings"
)

// allowedOrigins is the browser origins permitted to call the API and to open a
// websocket, read from ALLOWED_ORIGINS as a comma-separated list.
//
// When it is unset the previous behaviour is kept — every origin allowed — and
// a warning is logged at startup. Defaulting to strict would silently break the
// deployed web build the moment this shipped, which is not a trade a hardening
// change should make on its own; locking it down is one environment variable
// and is documented in .env.example.
func allowedOrigins() []string {
	raw := strings.TrimSpace(os.Getenv("ALLOWED_ORIGINS"))
	if raw == "" {
		return nil
	}
	var out []string
	for _, o := range strings.Split(raw, ",") {
		if o = strings.TrimSpace(o); o != "" {
			out = append(out, strings.TrimSuffix(o, "/"))
		}
	}
	return out
}

// corsOrigins renders the list for the CORS middleware.
func corsOrigins(allowed []string) []string {
	if len(allowed) == 0 {
		return []string{"*"}
	}
	return allowed
}

// checkWebsocketOrigin decides whether a websocket upgrade may proceed.
//
// The upgrade previously accepted every origin unconditionally, which is
// cross-site websocket hijacking: the socket carries no authentication beyond a
// session and member ID in the query string, so any page a user visited could
// open one and vote in their room.
//
// A missing Origin header is allowed. Native apps do not send one, and the
// mobile client is the primary consumer; the header is a browser mechanism and
// its absence is not evidence of anything.
func checkWebsocketOrigin(allowed []string) func(*http.Request) bool {
	return func(r *http.Request) bool {
		if len(allowed) == 0 {
			return true // not configured; see allowedOrigins
		}
		origin := strings.TrimSpace(r.Header.Get("Origin"))
		if origin == "" {
			return true // native client
		}
		origin = strings.TrimSuffix(origin, "/")
		for _, a := range allowed {
			if strings.EqualFold(a, origin) {
				return true
			}
		}
		return false
	}
}
