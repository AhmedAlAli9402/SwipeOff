package httpapi

import (
	"sync"
	"time"
)

// recentSet remembers keys for a bounded window. It is used to suppress
// repeated work for the same input — a dead photo that is still being requested
// should trigger one repair, not one per view.
//
// Entries are pruned opportunistically on write, so the set stays proportional
// to the number of distinct keys seen within the window rather than growing for
// the process lifetime.
type recentSet struct {
	window time.Duration

	mu   sync.Mutex
	seen map[string]time.Time
}

func newRecentSet(window time.Duration) *recentSet {
	return &recentSet{window: window, seen: make(map[string]time.Time)}
}

// Add records key and reports whether it was newly added. A key still inside
// the window returns false.
func (r *recentSet) Add(key string) bool {
	if r == nil {
		return true
	}
	now := time.Now()

	r.mu.Lock()
	defer r.mu.Unlock()

	if at, ok := r.seen[key]; ok && now.Sub(at) < r.window {
		return false
	}
	// Opportunistic prune; cheap because it only runs when something new
	// arrives, and the map is bounded by distinct keys per window.
	for k, at := range r.seen {
		if now.Sub(at) >= r.window {
			delete(r.seen, k)
		}
	}
	r.seen[key] = now
	return true
}

// Has reports whether key was added within the window, without recording it.
func (r *recentSet) Has(key string) bool {
	if r == nil {
		return false
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	at, ok := r.seen[key]
	return ok && time.Since(at) < r.window
}
