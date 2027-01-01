package httpapi

import (
	"testing"
	"time"

	"leftOrRight/internal/types"
)

func item(id string) types.ChoiceItem { return types.ChoiceItem{ItemID: id} }

func bothOutcomes() map[string]previewedPick {
	return map[string]previewedPick{
		"L": {loserID: "R", challenger: item("left-next")},
		"R": {loserID: "L", challenger: item("right-next")},
	}
}

func TestNextPickServesThePredictionOnce(t *testing.T) {
	c := newNextPickCache(time.Minute, 10)
	c.Put("s", 3, "L", "R", bothOutcomes())

	got, ok := c.Take("s", 3, "R", "L")
	if !ok || got.ItemID != "right-next" {
		t.Fatalf("Take = %q, %v; want right-next", got.ItemID, ok)
	}
	// The battle is resolved: neither outcome is served again.
	if _, ok := c.Take("s", 3, "L", "R"); ok {
		t.Fatal("second Take for the same battle: want a miss")
	}
}

func TestNextPickMisses(t *testing.T) {
	cases := []struct {
		name            string
		session         string
		battles         int
		winner, loser   string
		wantMissMessage string
	}{
		{"another session", "other", 3, "L", "R", "a different session"},
		{"a battle committed in between", "s", 4, "L", "R", "a later battle count"},
		{"a winner not on screen", "s", 3, "X", "R", "an unknown winner"},
		{"a different loser", "s", 3, "L", "X", "a different pair"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			c := newNextPickCache(time.Minute, 10)
			c.Put("s", 3, "L", "R", bothOutcomes())
			if got, ok := c.Take(tc.session, tc.battles, tc.winner, tc.loser); ok {
				t.Fatalf("got %q for %s; want a miss", got.ItemID, tc.wantMissMessage)
			}
		})
	}
}

// A preview of a battle the player already swiped away can land after the
// battle that replaced it has been counted, sharing its count. It must not
// displace the prediction for the battle on screen.
func TestNextPickStalePreviewOfAnotherPairDoesNotDisplace(t *testing.T) {
	c := newNextPickCache(time.Minute, 10)
	c.Put("s", 3, "L", "C", map[string]previewedPick{
		"L": {loserID: "C", challenger: item("on-screen-next")},
	})
	// The stale preview: the pair before, L against R, arriving late.
	c.Put("s", 3, "L", "R", bothOutcomes())

	got, ok := c.Take("s", 3, "L", "C")
	if !ok || got.ItemID != "on-screen-next" {
		t.Fatalf("Take = %q, %v; want the on-screen battle's prediction", got.ItemID, ok)
	}
}

// Which side each item was on does not matter to the pair.
func TestNextPickPairIgnoresSides(t *testing.T) {
	c := newNextPickCache(time.Minute, 10)
	c.Put("s", 3, "R", "L", bothOutcomes())
	if got, ok := c.Take("s", 3, "L", "R"); !ok || got.ItemID != "left-next" {
		t.Fatalf("Take = %q, %v; want left-next", got.ItemID, ok)
	}
}

func TestNextPickExpires(t *testing.T) {
	c := newNextPickCache(-time.Second, 10) // already expired when stored
	c.Put("s", 3, "L", "R", bothOutcomes())
	if _, ok := c.Take("s", 3, "L", "R"); ok {
		t.Fatal("expired prediction: want a miss")
	}
}

// A challenger that is one of the pair would put an item against itself.
func TestNextPickRefusesTheWinnerOrLoserAsChallenger(t *testing.T) {
	for _, id := range []string{"L", "R", ""} {
		c := newNextPickCache(time.Minute, 10)
		c.Put("s", 3, "L", "R", map[string]previewedPick{"L": {loserID: "R", challenger: item(id)}})
		if _, ok := c.Take("s", 3, "L", "R"); ok {
			t.Fatalf("challenger %q: want a miss", id)
		}
	}
}

func TestNextPickLatestPreviewWins(t *testing.T) {
	c := newNextPickCache(time.Minute, 10)
	c.Put("s", 3, "L", "R", bothOutcomes())
	c.Put("s", 3, "L", "R", map[string]previewedPick{"L": {loserID: "R", challenger: item("newer")}})
	if got, ok := c.Take("s", 3, "L", "R"); !ok || got.ItemID != "newer" {
		t.Fatalf("Take = %q, %v; want the newer prediction", got.ItemID, ok)
	}
}

func TestNextPickBoundsItsSize(t *testing.T) {
	c := newNextPickCache(time.Minute, 2)
	c.Put("a", 1, "L", "R", bothOutcomes())
	c.Put("b", 1, "L", "R", bothOutcomes())
	c.Put("c", 1, "L", "R", bothOutcomes()) // full of live entries: not stored
	if len(c.entries) != 2 {
		t.Fatalf("entries = %d, want 2", len(c.entries))
	}
	if _, ok := c.Take("c", 1, "L", "R"); ok {
		t.Fatal("a prediction past the bound must not be stored")
	}

	// Expired entries make room.
	c = newNextPickCache(-time.Second, 2)
	c.Put("a", 1, "L", "R", bothOutcomes())
	c.Put("b", 1, "L", "R", bothOutcomes())
	c.ttl = time.Minute
	c.Put("c", 1, "L", "R", bothOutcomes())
	if _, ok := c.Take("c", 1, "L", "R"); !ok {
		t.Fatal("expired entries should have been dropped to store the new one")
	}
}

func TestNextPickNilCacheIsANoOp(t *testing.T) {
	var c *nextPickCache
	c.Put("s", 3, "L", "R", bothOutcomes())
	if _, ok := c.Take("s", 3, "L", "R"); ok {
		t.Fatal("nil cache: want a miss")
	}
}

// The preview learns from each hypothetical winner on a copy; the profile it
// read must not change, or the second outcome would learn from the first.
func TestClonePrefIsDeep(t *testing.T) {
	orig := &types.SessionPref{
		SessionID:   "s",
		AttrWeights: map[string]map[string]float64{"price": {"$": 1}},
		NumTargets:  map[string]float64{"year": 2000},
	}
	cp := clonePref(orig)
	cp.AttrWeights["price"]["$"] = 9
	cp.AttrWeights["cuisine"] = map[string]float64{"Thai": 1}
	cp.NumTargets["year"] = 1990

	if orig.AttrWeights["price"]["$"] != 1 || len(orig.AttrWeights) != 1 || orig.NumTargets["year"] != 2000 {
		t.Fatalf("original changed: %+v", orig)
	}
	if cp.SessionID != "s" {
		t.Fatalf("SessionID = %q, want s", cp.SessionID)
	}
	if clonePref(nil) == nil {
		t.Fatal("clonePref(nil) must return an empty profile")
	}
}
