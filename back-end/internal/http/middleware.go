package httpapi

import (
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5/middleware"
)

// maxBodyBytes caps request bodies. The largest legitimate body is an admin
// restaurant update with a full attributes blob, which is far below this.
const maxBodyBytes = 1 << 20 // 1 MiB

// withBodyLimit stops a single request making the server allocate without
// bound. Applied centrally rather than per-handler, because the handlers that
// forgot it were exactly the problem.
//
// Skips the websocket upgrade, whose connection is hijacked rather than read as
// a request body.
func withBodyLimit(max int64) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Body != nil && !isWebsocketPath(r.URL.Path) {
				r.Body = http.MaxBytesReader(w, r.Body, max)
			}
			next.ServeHTTP(w, r)
		})
	}
}

func isHealthPath(path string) bool {
	return path == "/healthz" || path == "/readyz"
}

func isWebsocketPath(path string) bool {
	return path == "/ws" || strings.HasPrefix(path, "/ws/")
}

// accessLog records one line per request. There was no request logging at all,
// so a failure in production left nothing behind to look at.
//
// Deliberately omits the query string: it carries session and member IDs, which
// are the only thing standing in for authentication on several routes.
func accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		// Health probes run every few seconds forever; logging them would bury
		// everything else.
		if isHealthPath(r.URL.Path) {
			next.ServeHTTP(w, r)
			return
		}
		start := time.Now()
		ww := middleware.NewWrapResponseWriter(w, r.ProtoMajor)

		next.ServeHTTP(ww, r)

		// Streaming endpoints stay open for minutes; logging them on completion
		// is still the right moment, it just reads as a long duration.
		logf("%s %s %s -> %d %dB in %s",
			middleware.GetReqID(r.Context()), r.Method, r.URL.Path,
			ww.Status(), ww.BytesWritten(), time.Since(start).Round(time.Millisecond))
	})
}

// streamingWriteDeadlineOff clears the server's write deadline for a response
// that stays open indefinitely.
//
// http.Server.WriteTimeout covers the whole response, so without this the
// server-sent-event endpoints would be cut off mid-import. Websockets are
// unaffected because the connection is hijacked.
func streamingWriteDeadlineOff(w http.ResponseWriter) {
	if rc := http.NewResponseController(w); rc != nil {
		_ = rc.SetWriteDeadline(time.Time{})
	}
}
