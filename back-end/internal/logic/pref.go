package logic

import "leftOrRight/internal/types"

// Attribute-only updates: bump enum/set weights for winner; nudge movie numeric targets.
func UpdatePreferences(sp *types.SessionPref, domain types.Domain, winner, loser types.ChoiceItem) *types.SessionPref {
	if sp.AttrWeights == nil {
		sp.AttrWeights = map[string]map[string]float64{}
	}
	if sp.NumTargets == nil {
		sp.NumTargets = map[string]float64{}
	}

	bump := func(attr, val string, delta float64) {
		if _, ok := sp.AttrWeights[attr]; !ok {
			sp.AttrWeights[attr] = map[string]float64{}
		}
		sp.AttrWeights[attr][val] += delta
	}
	const delta = 0.5
	const eta = 0.10

	switch domain {
	case types.DomainRestaurants:
		if v, ok := winner.Attributes["price"].(string); ok {
			bump("price", v, +delta)
		}
		if v, ok := loser.Attributes["price"].(string); ok {
			bump("price", v, -delta)
		}
		// Keyed on the normalised cuisine so learning transfers between the
		// spellings the importer and the classifier each produce. See prefKey.
		if arr, ok := winner.Attributes["cuisines"].([]any); ok {
			for _, x := range arr {
				if s, ok := x.(string); ok {
					bump("cuisine", prefKey(s), +delta)
				}
			}
		}
		if arr, ok := loser.Attributes["cuisines"].([]any); ok {
			for _, x := range arr {
				if s, ok := x.(string); ok {
					bump("cuisine", prefKey(s), -delta)
				}
			}
		}
	case types.DomainMovies:
		if arr, ok := winner.Attributes["genres"].([]any); ok {
			for _, x := range arr {
				if s, ok := x.(string); ok {
					bump("genre", s, +delta)
				}
			}
		}
		if arr, ok := loser.Attributes["genres"].([]any); ok {
			for _, x := range arr {
				if s, ok := x.(string); ok {
					bump("genre", s, -delta)
				}
			}
		}
		if y, ok := num(winner.Attributes["year"]); ok {
			sp.NumTargets["year"] = blend(sp.NumTargets["year"], y, eta)
		}
		if r, ok := num(winner.Attributes["rating"]); ok {
			sp.NumTargets["movie_rating"] = blend(sp.NumTargets["movie_rating"], r, eta)
		}
		if rt, ok := num(winner.Attributes["runtime_min"]); ok {
			sp.NumTargets["runtime_min"] = blend(sp.NumTargets["runtime_min"], rt, eta)
		}
	}
	return sp
}

func num(v any) (float64, bool) {
	switch t := v.(type) {
	case float64:
		return t, true
	case int:
		return float64(t), true
	case int32:
		return float64(t), true
	case int64:
		return float64(t), true
	default:
		return 0, false
	}
}
func blend(old, val, eta float64) float64 {
	if old == 0 {
		return val
	}
	return (1-eta)*old + eta*val
}
