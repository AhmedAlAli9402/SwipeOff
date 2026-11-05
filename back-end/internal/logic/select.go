package logic

import (
	"leftOrRight/internal/types"
	"math"
)

// prefKey is the key a cuisine is stored under in the learned preferences.
//
// The raw tag was used directly, so a vote for a restaurant tagged
// "Middle Eastern" taught nothing about one tagged "MiddleEasternRestaurant" —
// the same cuisine written the two ways the importer and the photo classifier
// each produce. Preference was fragmented across spellings. AttrDistance was
// already fixed for this; this is the same normalisation applied to learning.
//
// Genres are left alone: they come from a controlled vocabulary.
func prefKey(cuisine string) string {
	if n := normalizeCuisine(cuisine); n != "" {
		return n
	}
	return cuisine
}

// Score is a weighted utility from the session's learned preferences.
//
// The categorical weights here accumulate without bound — UpdatePreferences
// adds ±0.5 per matching tag every battle with no decay — and by battle 8 the
// raw sum reaches ~13 against a distance term bounded at 2. That looks like
// preference drowning out everything else, and squashing it with tanh was
// implemented and measured before being reverted: across 1000 simulated
// sessions per configuration it was slightly WORSE (68.3% convergence
// unbounded, 64.3% and 65.6% for two bounded settings) and left the variety
// shown to the user unchanged.
//
// The reason is that magnitude is the wrong thing to look at. By the time
// RankBest runs, FilterByBand has already constrained distance and
// DiversifyRestaurantCandidates has already narrowed by cuisine family, so
// those two act as filters rather than as competing terms. Measured across the
// pool RankBest actually sees, Score's spread is 1.4–2.2 against a distance
// spread of 0.72 and a diversity spread of 1.00 — comparable, not dominant.
//
// See TestSimulationTermSpreadWithinFilteredPool in simulate_test.go. Please
// re-run that harness before attempting this again.
func Score(option types.ChoiceItem, sp *types.SessionPref) float64 {
	s := 0.0
	w := sp.AttrWeights
	t := sp.NumTargets

	// Restaurants: price + cuisines
	if pv, ok := option.Attributes["price"].(string); ok {
		s += w["price"][pv]
	}
	if cs, ok := option.Attributes["cuisines"].([]any); ok {
		for _, v := range cs {
			if sv, ok := v.(string); ok {
				s += w["cuisine"][prefKey(sv)]
			}
		}
	}

	// Movies: genres + numeric closeness to targets
	if gs, ok := option.Attributes["genres"].([]any); ok {
		for _, v := range gs {
			if sv, ok := v.(string); ok {
				s += w["genre"][sv]
			}
		}
	}
	if y, ok := num(option.Attributes["year"]); ok && t["year"] != 0 {
		s += -0.12 * math.Abs(y-t["year"])
	}
	if mr, ok := num(option.Attributes["rating"]); ok && t["movie_rating"] != 0 {
		s += -0.10 * math.Abs(mr-t["movie_rating"])
	}
	if rt, ok := num(option.Attributes["runtime_min"]); ok && t["runtime_min"] != 0 {
		s += -0.08 * math.Abs(rt-t["runtime_min"])
	}
	return s
}

// Attribute distance (0..1) between items, per-domain
func AttrDistance(a, b types.ChoiceItem, domain types.Domain) float64 {
	d := 0.0
	switch domain {
	case types.DomainRestaurants:
		d += 0.7 * (1 - cuisineSimilarity(a.Attributes["cuisines"], b.Attributes["cuisines"]))
		d += 0.3 * (priceGap(a.Attributes["price"], b.Attributes["price"]) / 3.0)
	case types.DomainMovies:
		ag := toSet(a.Attributes["genres"])
		bg := toSet(b.Attributes["genres"])
		d += 0.7 * (1 - jaccard(ag, bg))
		y1, _ := num(a.Attributes["year"])
		y2, _ := num(b.Attributes["year"])
		d += 0.3 * normAbsDiff(y1, y2, 50) // normalize over ~50 years
	}
	if d < 0 {
		d = 0
	}
	if d > 1 {
		d = 1
	}
	return d
}

// familyBlend splits the cuisine similarity between broad family agreement and
// exact tag overlap. At 0.5 the two count equally.
//
// Tag overlap alone is too sparse to be useful: most restaurants share no tag
// at all, so a sushi place and a ramen place scored the same distance as a
// sushi place and a shawarma place — the maximum. Family alone is too coarse,
// since it would call any two Asian restaurants identical. Blending keeps the
// fine signal where tags do overlap while giving same-family pairs a
// mid-range distance instead of the ceiling.
//
// 0.5 was chosen by sweeping the value over every pair in the seeded corpus and
// counting how many candidates the selector's distance band actually matches.
// See the commit that introduced this for the numbers.
const familyBlend = 0.5

// cuisineSimilarity scores how alike two restaurants' cuisines are, from 0
// (nothing in common) to 1 (the same).
func cuisineSimilarity(aCuisines, bCuisines any) float64 {
	tagSim := jaccard(toCuisineSet(aCuisines), toCuisineSet(bCuisines))

	af, bf := toFamilySet(aCuisines), toFamilySet(bCuisines)
	if len(af) == 0 || len(bf) == 0 {
		// At least one side has no tag we recognise, so there is no family
		// judgement to make and the raw tags are all we have. Note this is not
		// the same as an empty-vs-empty comparison, which jaccard treats as a
		// match.
		return tagSim
	}
	return familyBlend*jaccard(af, bf) + (1-familyBlend)*tagSim
}

// toFamilySet reduces a restaurant's tags to the broad families they belong to,
// discarding any tag that maps to none. A restaurant spanning two families
// keeps both, so partial overlap is measurable.
func toFamilySet(v any) map[string]struct{} {
	out := map[string]struct{}{}
	if arr, ok := v.([]any); ok {
		for _, x := range arr {
			s, ok := x.(string)
			if !ok {
				continue
			}
			if f := bucketForCuisine(s); f != "" {
				out[f] = struct{}{}
			}
		}
	}
	return out
}

// toCuisineSet builds the tag set used to measure how alike two restaurants
// are, normalising each tag first.
//
// The raw tags are compared as exact strings, and they are not written in a
// consistent style: Google contributes types like "MiddleEasternRestaurant"
// while the photo classifier contributes "Middle Eastern", and a single
// restaurant can carry both "Seafood Restaurant" and "SeafoodRestaurant".
// Comparing those verbatim meant two Middle Eastern restaurants scored the
// maximum possible cuisine distance from each other, and duplicate spellings
// inflated the union, pushing the distance up further still.
//
// normalizeCuisine is the same function CuisineBucket already uses, so the
// distance metric and the diversity rules now agree on when two tags mean the
// same thing. Tags that normalise to nothing (a bare "Restaurant") are dropped
// rather than kept as an empty key.
func toCuisineSet(v any) map[string]struct{} {
	out := map[string]struct{}{}
	if arr, ok := v.([]any); ok {
		for _, x := range arr {
			s, ok := x.(string)
			if !ok {
				continue
			}
			if n := normalizeCuisine(s); n != "" {
				out[n] = struct{}{}
			}
		}
	}
	return out
}

func toSet(v any) map[string]struct{} {
	out := map[string]struct{}{}
	if arr, ok := v.([]any); ok {
		for _, x := range arr {
			if s, ok := x.(string); ok {
				out[s] = struct{}{}
			}
		}
	}
	return out
}
func jaccard(a, b map[string]struct{}) float64 {
	if len(a) == 0 && len(b) == 0 {
		return 1
	}
	inter := 0
	for k := range a {
		if _, ok := b[k]; ok {
			inter++
		}
	}
	union := len(a) + len(b) - inter
	if union == 0 {
		return 1
	}
	return float64(inter) / float64(union)
}
func priceGap(a, b any) float64 {
	ord := func(x any) int {
		s, ok := x.(string)
		if !ok {
			return 0
		}
		switch s {
		case "$":
			return 1
		case "$$":
			return 2
		case "$$$":
			return 3
		case "$$$$":
			return 4
		default:
			return 0
		}
	}
	pa, pb := ord(a), ord(b)
	if pa == 0 || pb == 0 {
		return 0.0
	}
	if pa > pb {
		return float64(pa - pb)
	}
	return float64(pb - pa)
}
func normAbsDiff(a, b, span float64) float64 {
	if span <= 0 {
		return 0
	}
	return math.Min(1, math.Abs(a-b)/span)
}
