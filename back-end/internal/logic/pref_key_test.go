package logic

import (
	"testing"

	"leftOrRight/internal/types"
)

// The importer writes Google's cuisine types and the photo classifier appends
// its own style, so the same cuisine appears as "Middle Eastern" and as
// "MiddleEasternRestaurant". Learning used the raw tag as its key, so a vote for
// one taught nothing about the other.
func TestPreferenceTransfersBetweenSpellings(t *testing.T) {
	googleStyle := restaurant("MiddleEasternRestaurant")
	classifierStyle := restaurant("Middle Eastern")
	unrelated := restaurant("Sushi")

	pref := &types.SessionPref{AttrWeights: map[string]map[string]float64{}, NumTargets: map[string]float64{}}
	pref = UpdatePreferences(pref, types.DomainRestaurants, googleStyle, unrelated)

	// Learning from one spelling must move the other's score.
	if got := Score(classifierStyle, pref); got <= 0 {
		t.Fatalf("a vote for %q should raise the score of %q, got %v",
			"MiddleEasternRestaurant", "Middle Eastern", got)
	}
	if Score(classifierStyle, pref) != Score(googleStyle, pref) {
		t.Fatalf("the two spellings should score identically: %v vs %v",
			Score(classifierStyle, pref), Score(googleStyle, pref))
	}
	// The loser's cuisine still moves the other way.
	if got := Score(unrelated, pref); got >= 0 {
		t.Fatalf("the losing cuisine should be penalised, got %v", got)
	}
}

// Weights are stored under one key per cuisine, not one per spelling.
func TestPreferenceKeysAreNormalised(t *testing.T) {
	pref := &types.SessionPref{AttrWeights: map[string]map[string]float64{}, NumTargets: map[string]float64{}}
	pref = UpdatePreferences(pref, types.DomainRestaurants,
		restaurant("Seafood Restaurant", "SeafoodRestaurant"), restaurant("Sushi"))

	cuisines := pref.AttrWeights["cuisine"]
	if _, ok := cuisines["seafood"]; !ok {
		t.Fatalf("expected a normalised seafood key, got %v", cuisines)
	}
	for k := range cuisines {
		if k != normalizeCuisine(k) {
			t.Errorf("key %q is not normalised", k)
		}
	}
}

// An unmapped tag that normalises to nothing must still get a usable key rather
// than collapsing every such cuisine into one bucket.
func TestPrefKeyFallsBackToTheRawTag(t *testing.T) {
	if got := prefKey("Restaurant"); got != "Restaurant" {
		t.Fatalf("a tag that normalises away should keep its raw key, got %q", got)
	}
	if got := prefKey("Middle Eastern"); got != "middleeastern" {
		t.Fatalf("got %q", got)
	}
}
