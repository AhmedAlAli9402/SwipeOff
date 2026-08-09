package logic

import (
	"math"
	"math/rand"
	"strings"

	"leftOrRight/internal/types"
)

// This file holds the challenger-selection engine: given the current winner and
// what the session has learned, decide which option to put up against it next.
//
// It lives here rather than in the HTTP layer because every function below is
// pure. Previously they sat in internal/http alongside the handlers, which made
// them unreachable from a test without standing up a server and a database, and
// left the most behaviour-shaping code in the product effectively unverifiable.

// RestaurantDiversity summarises what the session has shown recently, so the
// selector can avoid serving the same kind of food over and over.
type RestaurantDiversity struct {
	// RecentBuckets counts how often each cuisine bucket appeared in the last
	// few battles.
	RecentBuckets map[string]int
	// Battles is how many battles this session has already resolved.
	Battles int
}

// FilterByBand keeps the candidates whose distance from the incumbent falls
// inside [low, high].
func FilterByBand(cands []types.ChoiceItem, incumbent types.ChoiceItem, domain types.Domain, low, high float64) []types.ChoiceItem {
	out := []types.ChoiceItem{}
	for _, it := range cands {
		d := AttrDistance(incumbent, it, domain)
		if d >= low && d <= high {
			out = append(out, it)
		}
	}
	return out
}

// CuisineBucket groups a restaurant's cuisine tags into one of a few broad
// families, which is what the diversity rules reason about.
func CuisineBucket(item types.ChoiceItem) string {
	cuisines, ok := item.Attributes["cuisines"].([]any)
	if !ok || len(cuisines) == 0 {
		return "other"
	}
	for _, raw := range cuisines {
		cuisine, ok := raw.(string)
		if !ok {
			continue
		}
		switch normalizeCuisine(cuisine) {
		case "bahraini", "middleeastern", "arab", "arabic", "lebanese", "turkish", "persian", "shawarma", "falafel", "grill", "kebab":
			return "middle_eastern"
		case "indian", "pakistani", "asian", "chinese", "japanese", "korean", "thai", "vietnamese", "filipino", "malaysian", "sushi", "ramen", "noodles":
			return "asian"
		case "burger", "burgers", "american", "fastfood", "friedchicken", "chicken", "pizza", "sandwich", "hotdogs":
			return "western_casual"
		case "italian", "french", "greek", "spanish", "european", "mediterranean":
			return "european"
		case "seafood", "fish", "fishandchips":
			return "seafood"
		case "healthy", "vegetarian", "vegan", "salad":
			return "healthy"
		case "cafe", "coffee", "breakfast", "brunch", "dessert", "bakery":
			return "cafe_dessert"
		case "mexican", "latinamerican", "brazilian", "peruvian", "argentinian":
			return "latin"
		}
	}
	if first, ok := cuisines[0].(string); ok && strings.TrimSpace(first) != "" {
		return normalizeCuisine(first)
	}
	return "other"
}

func normalizeCuisine(cuisine string) string {
	cuisine = strings.ToLower(strings.TrimSpace(cuisine))
	replacer := strings.NewReplacer(" ", "", "_", "", "-", "", "&", "and", "'", "")
	cuisine = replacer.Replace(cuisine)
	cuisine = strings.TrimSuffix(cuisine, "restaurant")
	return cuisine
}

// DiversityValue scores a candidate on how much variety it would add, as a term
// in the overall ranking.
func DiversityValue(item types.ChoiceItem, incumbent types.ChoiceItem, div *RestaurantDiversity, domain types.Domain) float64 {
	if div == nil || domain != types.DomainRestaurants {
		return 0
	}
	bucket := CuisineBucket(item)
	incumbentBucket := CuisineBucket(incumbent)
	recentCount := div.RecentBuckets[bucket]

	value := -0.45 * float64(recentCount)
	if bucket == incumbentBucket {
		value -= 0.55
	}
	if div.Battles < 6 && recentCount == 0 && bucket != incumbentBucket {
		value += 0.85
	}
	return value
}

// DiversifyRestaurantCandidates narrows the candidate pool towards cuisines the
// session has not seen recently, before the pool is ranked.
func DiversifyRestaurantCandidates(cands []types.ChoiceItem, incumbent types.ChoiceItem, div RestaurantDiversity, domain types.Domain) []types.ChoiceItem {
	if domain != types.DomainRestaurants || len(cands) <= 1 {
		return cands
	}
	incumbentBucket := CuisineBucket(incumbent)
	unseenBuckets := []types.ChoiceItem{}
	differentBucket := []types.ChoiceItem{}
	for _, cand := range cands {
		bucket := CuisineBucket(cand)
		if bucket != incumbentBucket {
			differentBucket = append(differentBucket, cand)
			if div.Battles < 6 && div.RecentBuckets[bucket] == 0 {
				unseenBuckets = append(unseenBuckets, cand)
			}
		}
	}
	if len(unseenBuckets) > 0 {
		return unseenBuckets
	}
	if div.Battles < 10 && len(differentBucket) > 0 {
		return differentBucket
	}
	return cands
}

// RankBest picks the highest-scoring candidate, balancing learned preference
// against how far the candidate sits from the incumbent.
//
// The global math/rand source has been seeded automatically since Go 1.20.
// Calling rand.Seed here (as this used to) replaced that with a clock-derived
// seed, so two calls landing in the same coarse tick — routine when concurrent
// group battles resolve together — produced identical sequences.
func RankBest(cands []types.ChoiceItem, incumbent types.ChoiceItem, pref *types.SessionPref, target float64, domain types.Domain, div *RestaurantDiversity) types.ChoiceItem {
	best := cands[0]
	bestVal := -1e9
	for _, it := range cands {
		sc := Score(it, pref)
		dist := AttrDistance(incumbent, it, domain)
		val := sc - 2.0*math.Abs(dist-target) + DiversityValue(it, incumbent, div, domain) + (rand.Float64() * 0.05)
		if val > bestVal {
			bestVal = val
			best = it
		}
	}
	return best
}

// UseExplorationPhase reports whether this battle should be chosen purely for
// cuisine coverage rather than from learned preference. Restaurant sessions with
// a fixed length spend their first half exploring.
func UseExplorationPhase(ses types.Session) bool {
	if ses.Domain != types.DomainRestaurants || ses.MaxBattles <= 0 {
		return false
	}
	nextBattleNumber := ses.BattlesCount + 1
	firstHalfBattleCount := (ses.MaxBattles + 1) / 2
	return nextBattleNumber <= firstHalfBattleCount
}

// BalanceByBucket returns the candidates from the least-represented cuisine
// bucket, preferring buckets different from the incumbent's. It is the pure
// core of the exploration-phase selector; the caller supplies the seen counts
// and picks among the returned candidates.
func BalanceByBucket(cands []types.ChoiceItem, bucketCounts map[string]int, incumbent types.ChoiceItem) []types.ChoiceItem {
	if len(cands) == 0 {
		return nil
	}
	incumbentBucket := CuisineBucket(incumbent)
	bestCount := int(^uint(0) >> 1)
	balanced := []types.ChoiceItem{}
	for _, cand := range cands {
		bucket := CuisineBucket(cand)
		if bucket == incumbentBucket && len(cands) > 1 {
			continue
		}
		count := bucketCounts[bucket]
		if count < bestCount {
			bestCount = count
			balanced = []types.ChoiceItem{cand}
		} else if count == bestCount {
			balanced = append(balanced, cand)
		}
	}
	if len(balanced) == 0 {
		bestCount = int(^uint(0) >> 1)
		for _, cand := range cands {
			count := bucketCounts[CuisineBucket(cand)]
			if count < bestCount {
				bestCount = count
				balanced = []types.ChoiceItem{cand}
			} else if count == bestCount {
				balanced = append(balanced, cand)
			}
		}
	}
	return balanced
}

// RampTarget is the distance from the incumbent we aim for at a given point in
// the session: start wide and exploratory, tighten towards similar options.
func RampTarget(battles int) float64 {
	// Start wide, get tighter (distance target from 0..1). Floor prevents getting too similar.
	base := 0.60
	step := 0.08
	floor := 0.15
	t := base - step*float64(battles)
	if t < floor {
		t = floor
	}
	return t
}

// Clamp returns x bounded below by lo and above by hi, as two separate values.
//
// Note the shape: callers take one half each, so neither result is fully
// clamped. Preserved as-is by the move; see Band for the intended behaviour.
func Clamp(x, lo, hi float64) (float64, float64) {
	return math.Max(lo, x), math.Min(hi, x)
}
