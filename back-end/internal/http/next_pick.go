package httpapi

import (
	"sync"
	"time"

	"leftOrRight/internal/types"
)

// nextPickCache remembers the challengers /preview-next predicted for the
// battle on screen, one per possible winner, so the battle's resolution serves
// the same one. The app preloads the photos of the predicted challengers; when
// the real pick drew again it almost never matched, and every swipe waited on
// photos nobody had fetched.
//
// It lives in memory only. A miss (another instance, a restart, an expired or
// mismatched entry) falls back to picking as usual, so it can only save work.
type nextPickCache struct {
	ttl time.Duration
	max int

	mu      sync.Mutex
	entries map[nextPickKey]nextPickEntry
}

// nextPickKey names one battle of one session: the session's battle count as
// the pick sees it, after the battle on screen is counted. A battle committed
// in between changes the count, which retires the entry.
type nextPickKey struct {
	session string
	battles int
}

type nextPickEntry struct {
	expires time.Time
	// byWinner holds the predicted challenger for each possible winner.
	byWinner map[string]previewedPick
}

type previewedPick struct {
	loserID    string
	challenger types.ChoiceItem
}

const (
	// nextPickTTL is how long a prediction stays usable. Longer than any
	// sensible round, short enough that a stale entry never outlives its use.
	nextPickTTL = 10 * time.Minute
	// nextPickMax bounds memory: one entry per active session.
	nextPickMax = 10000
)

func newNextPickCache(ttl time.Duration, max int) *nextPickCache {
	return &nextPickCache{ttl: ttl, max: max, entries: make(map[nextPickKey]nextPickEntry)}
}

// Put records the predictions for the battle that brings session to battles.
// It replaces any earlier prediction for the same battle.
func (c *nextPickCache) Put(session string, battles int, picks map[string]previewedPick) {
	if c == nil || session == "" || len(picks) == 0 {
		return
	}
	now := time.Now()
	key := nextPickKey{session: session, battles: battles}

	c.mu.Lock()
	defer c.mu.Unlock()
	if _, ok := c.entries[key]; !ok && len(c.entries) >= c.max {
		for k, e := range c.entries {
			if now.After(e.expires) {
				delete(c.entries, k)
			}
		}
		if len(c.entries) >= c.max {
			return // full of live entries; this battle just picks as usual
		}
	}
	c.entries[key] = nextPickEntry{expires: now.Add(c.ttl), byWinner: picks}
}

// Take returns the challenger predicted for this outcome and forgets the
// battle's predictions either way: a battle is resolved once.
func (c *nextPickCache) Take(session string, battles int, winnerID, loserID string) (types.ChoiceItem, bool) {
	if c == nil {
		return types.ChoiceItem{}, false
	}
	key := nextPickKey{session: session, battles: battles}

	c.mu.Lock()
	entry, ok := c.entries[key]
	delete(c.entries, key)
	c.mu.Unlock()

	if !ok || time.Now().After(entry.expires) {
		return types.ChoiceItem{}, false
	}
	pick, ok := entry.byWinner[winnerID]
	if !ok || pick.loserID != loserID {
		return types.ChoiceItem{}, false
	}
	if id := pick.challenger.ItemID; id == "" || id == winnerID || id == loserID {
		return types.ChoiceItem{}, false
	}
	return pick.challenger, true
}

// clonePref deep-copies a preference profile, so a preview can learn from a
// hypothetical outcome without touching the profile it read.
func clonePref(p *types.SessionPref) *types.SessionPref {
	if p == nil {
		return &types.SessionPref{}
	}
	out := &types.SessionPref{SessionID: p.SessionID}
	if p.AttrWeights != nil {
		out.AttrWeights = make(map[string]map[string]float64, len(p.AttrWeights))
		for attr, weights := range p.AttrWeights {
			inner := make(map[string]float64, len(weights))
			for k, v := range weights {
				inner[k] = v
			}
			out.AttrWeights[attr] = inner
		}
	}
	if p.NumTargets != nil {
		out.NumTargets = make(map[string]float64, len(p.NumTargets))
		for k, v := range p.NumTargets {
			out.NumTargets[k] = v
		}
	}
	return out
}
