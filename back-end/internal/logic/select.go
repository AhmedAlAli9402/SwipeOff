package logic

import (
	"leftOrRight/internal/types"
	"math"
)

// Weighted utility based on session pref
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
				s += w["cuisine"][sv]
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
		ac := toCuisineSet(a.Attributes["cuisines"])
		bc := toCuisineSet(b.Attributes["cuisines"])
		d += 0.7 * (1 - jaccard(ac, bc))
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
