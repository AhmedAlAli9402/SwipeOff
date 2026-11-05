package httpapi

import (
	"net/http"

	"github.com/go-chi/chi/v5/middleware"
)

// serverError records the real failure and returns a generic message.
//
// Handlers used to pass err.Error() straight to the client, which put raw pgx
// and Postgres text — table names, constraint names, column types — in front of
// unauthenticated callers. The request ID goes to both sides, so a user can
// quote it and it can be found in the log.
func serverError(w http.ResponseWriter, r *http.Request, op string, err error) {
	id := middleware.GetReqID(r.Context())
	logf("%s %s: %v", id, op, err)
	if id == "" {
		http.Error(w, "internal error", http.StatusInternalServerError)
		return
	}
	http.Error(w, "internal error (request "+id+")", http.StatusInternalServerError)
}

// upstreamError is serverError for a failure in a third-party service, so the
// status distinguishes "we broke" from "they did".
func upstreamError(w http.ResponseWriter, r *http.Request, op string, err error) {
	id := middleware.GetReqID(r.Context())
	logf("%s %s: %v", id, op, err)
	http.Error(w, "upstream service unavailable", http.StatusBadGateway)
}
