package httpapi

import (
	"context"
	"encoding/json"
	"net/http"
	"time"
)

// healthProbeTimeout bounds the readiness check's database ping. A probe that
// hangs is worse than one that fails, since orchestrators treat a timeout as an
// outage anyway but take longer to notice.
const healthProbeTimeout = 2 * time.Second

// getHealthz is liveness: the process is running and able to serve. It
// deliberately does not touch the database — a liveness probe that fails on a
// database blip gets the container killed and restarted, which fixes nothing
// and drops every websocket room with it.
func (s *Server) getHealthz(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

// getReadyz is readiness: this instance can serve real traffic, which means the
// database is reachable. A load balancer should stop sending requests here when
// this fails, without restarting anything.
func (s *Server) getReadyz(w http.ResponseWriter, r *http.Request) {
	ctx, cancel := context.WithTimeout(r.Context(), healthProbeTimeout)
	defer cancel()

	if s.store == nil || s.store.Pool == nil {
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"status": "unavailable", "reason": "no database configured",
		})
		return
	}
	if err := s.store.Pool.Ping(ctx); err != nil {
		logf("readyz: database ping failed: %v", err)
		// The reason is deliberately vague; this endpoint is unauthenticated.
		writeJSON(w, http.StatusServiceUnavailable, map[string]string{
			"status": "unavailable", "reason": "database unreachable",
		})
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"status": "ready"})
}

func writeJSON(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(body)
}
