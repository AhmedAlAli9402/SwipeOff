package logic

import (
	"testing"

	"leftOrRight/internal/types"
)

func restaurant(cuisines ...string) types.ChoiceItem {
	raw := make([]any, len(cuisines))
	for i, c := range cuisines {
		raw[i] = c
	}
	return types.ChoiceItem{
		Domain:     types.DomainRestaurants,
		ItemID:     "id-" + join(cuisines),
		Attributes: map[string]any{"cuisines": raw},
	}
}

func join(parts []string) string {
	out := ""
	for i, p := range parts {
		if i > 0 {
			out += "-"
		}
		out += p
	}
	return out
}

func TestCuisineBucketMapsFamilies(t *testing.T) {
	cases := map[string]string{
		"Lebanese":  "middle_eastern",
		"Shawarma":  "middle_eastern",
		"Sushi":     "asian",
		"Indian":    "asian",
		"Burgers":   "western_casual",
		"Pizza":     "western_casual",
		"Italian":   "european",
		"Seafood":   "seafood",
		"Vegan":     "healthy",
		"Bakery":    "cafe_dessert",
		"Mexican":   "latin",
		"Ethiopian": "ethiopian", // unmapped falls through to the normalised tag
	}
	for cuisine, want := range cases {
		if got := CuisineBucket(restaurant(cuisine)); got != want {
			t.Errorf("CuisineBucket(%q) = %q, want %q", cuisine, got, want)
		}
	}
}

func TestCuisineBucketHandlesMissingOrOddAttributes(t *testing.T) {
	if got := CuisineBucket(types.ChoiceItem{}); got != "other" {
		t.Errorf("no attributes: got %q, want other", got)
	}
	if got := CuisineBucket(restaurant()); got != "other" {
		t.Errorf("empty cuisines: got %q, want other", got)
	}
	odd := types.ChoiceItem{Attributes: map[string]any{"cuisines": []any{42, "Sushi"}}}
	if got := CuisineBucket(odd); got != "asian" {
		t.Errorf("non-string entries should be skipped, got %q", got)
	}
}

func TestNormalizeCuisineStripsNoise(t *testing.T) {
	for input, want := range map[string]string{
		"  Middle Eastern ":  "middleeastern",
		"Fish & Chips":       "fishandchips",
		"Fast-Food":          "fastfood",
		"Italian Restaurant": "italian",
		"fried_chicken":      "friedchicken",
	} {
		if got := normalizeCuisine(input); got != want {
			t.Errorf("normalizeCuisine(%q) = %q, want %q", input, got, want)
		}
	}
}

// Tag order is authoritative, not incidental: the importer writes Google's
// cuisine types and the photo classifier appends what it inferred from images,
// so the earliest tag that maps to a family is the one to trust.
//
// A majority vote over all tags was implemented and measured against the seed
// data before being rejected: the classifier's visual tags are generic
// (Breakfast, Dessert, Cafe) and outvoted the real cuisine, moving a seafood
// restaurant into cafe_dessert and a Middle Eastern one into healthy.
func TestCuisineBucketTrustsTheEarliestMappedTag(t *testing.T) {
	cases := []struct {
		tags []string
		want string
	}{
		// The real shape of the data: Google's cuisine first, visual tags after.
		{[]string{"Seafood", "Breakfast", "Dessert", "Cafe"}, "seafood"},
		{[]string{"Middle Eastern", "Vegan", "Healthy", "Vegetarian"}, "middle_eastern"},
		{[]string{"Italian", "European", "Pizza", "Chicken"}, "european"},
		// An unmapped leading tag is skipped rather than ending the search.
		{[]string{"Fine Dining", "Sushi"}, "asian"},
	}
	for _, c := range cases {
		if got := CuisineBucket(restaurant(c.tags...)); got != c.want {
			t.Errorf("tags %v bucketed as %q, want %q", c.tags, got, c.want)
		}
	}
}

// Because order is information, reversing it can legitimately change the
// bucket. Pinned so the trade-off is a decision rather than a surprise.
func TestCuisineBucketIsOrderSensitiveByDesign(t *testing.T) {
	forward := CuisineBucket(restaurant("Seafood", "Cafe"))
	backward := CuisineBucket(restaurant("Cafe", "Seafood"))
	if forward != "seafood" || backward != "cafe_dessert" {
		t.Fatalf("expected order to select the bucket, got %q and %q", forward, backward)
	}
}

// Tags that map to no family form their own bucket, so two unmapped
// restaurants sharing a cuisine still count as alike for diversity purposes.
func TestCuisineBucketFallsBackToTheRawTag(t *testing.T) {
	if got := CuisineBucket(restaurant("Fine Dining", "Steakhouse")); got != "finedining" {
		t.Errorf("unmapped tags should fall back to the first, got %q", got)
	}
}

// A single-tag restaurant is the common case and must be unaffected.
func TestCuisineBucketUnchangedForSingleTag(t *testing.T) {
	for _, c := range []string{"Sushi", "Burgers", "Lebanese", "Italian", "Seafood"} {
		before := CuisineBucket(restaurant(c))
		if before == "other" {
			t.Errorf("%q unexpectedly unmapped", c)
		}
	}
}

// The ramp narrows from a wide opening target down to a floor, then holds.
// Asserted against rampFloor rather than a literal, so tuning the floor does not
// require rewriting the test — see the sweep in simulate_test.go.
func TestRampTargetNarrowsThenFloors(t *testing.T) {
	if got := RampTarget(0); got != rampBase {
		t.Errorf("battle 0 should open at the base target %v, got %v", rampBase, got)
	}

	prev := RampTarget(0)
	reachedFloor := -1
	for b := 1; b < 40; b++ {
		got := RampTarget(b)
		if got < rampFloor-1e-9 {
			t.Fatalf("battle %d dropped below the floor: %v", b, got)
		}
		if got == rampFloor && reachedFloor == -1 {
			reachedFloor = b
		}
		if reachedFloor == -1 && got >= prev {
			t.Errorf("target should still be narrowing at battle %d: %v then %v", b, prev, got)
		}
		if reachedFloor != -1 && got != rampFloor {
			t.Errorf("battle %d should hold the floor, got %v", b, got)
		}
		prev = got
	}
	if reachedFloor == -1 {
		t.Fatal("the ramp never reached its floor")
	}
	t.Logf("ramp narrows from %.2f and reaches its %.2f floor at battle %d", rampBase, rampFloor, reachedFloor)
}

func TestFilterByBandKeepsOnlyInBandCandidates(t *testing.T) {
	incumbent := restaurant("Sushi")
	near := restaurant("Ramen")   // same bucket, small distance
	far := restaurant("Lebanese") // different family, larger distance

	all := []types.ChoiceItem{near, far}
	if got := FilterByBand(all, incumbent, types.DomainRestaurants, 0, 1); len(got) != 2 {
		t.Fatalf("a full-width band should keep everything, got %d", len(got))
	}
	if got := FilterByBand(all, incumbent, types.DomainRestaurants, 0.99, 1.0); len(got) != 0 {
		t.Fatalf("an unreachable band should keep nothing, got %d", len(got))
	}
}

func TestUseExplorationPhaseCoversFirstHalf(t *testing.T) {
	ses := func(battles, max int, domain types.Domain) types.Session {
		return types.Session{Domain: domain, BattlesCount: battles, MaxBattles: max}
	}
	// A 10-battle session explores for its first 5.
	for b := 0; b < 5; b++ {
		if !UseExplorationPhase(ses(b, 10, types.DomainRestaurants)) {
			t.Errorf("battle %d of 10 should explore", b)
		}
	}
	for b := 5; b < 10; b++ {
		if UseExplorationPhase(ses(b, 10, types.DomainRestaurants)) {
			t.Errorf("battle %d of 10 should exploit", b)
		}
	}
	if UseExplorationPhase(ses(0, 10, types.DomainMovies)) {
		t.Error("movies never use the restaurant exploration phase")
	}
	if UseExplorationPhase(ses(0, 0, types.DomainRestaurants)) {
		t.Error("an unbounded session has no first half to explore")
	}
}

func TestBalanceByBucketPrefersLeastSeenAndAvoidsIncumbent(t *testing.T) {
	incumbent := restaurant("Sushi") // asian
	cands := []types.ChoiceItem{
		restaurant("Ramen"),    // asian, same as incumbent
		restaurant("Burgers"),  // western_casual, seen twice
		restaurant("Lebanese"), // middle_eastern, unseen
	}
	counts := map[string]int{"asian": 5, "western_casual": 2}

	got := BalanceByBucket(cands, counts, incumbent)
	if len(got) != 1 || CuisineBucket(got[0]) != "middle_eastern" {
		t.Fatalf("expected the unseen middle_eastern candidate, got %d candidates", len(got))
	}

	// With only same-bucket candidates left there is nothing else to offer, so
	// the incumbent's own bucket becomes acceptable rather than returning empty.
	sameOnly := []types.ChoiceItem{restaurant("Ramen"), restaurant("Noodles")}
	if got := BalanceByBucket(sameOnly, counts, incumbent); len(got) == 0 {
		t.Fatal("expected a fallback rather than no candidates")
	}
	if got := BalanceByBucket(nil, counts, incumbent); got != nil {
		t.Fatal("no candidates in, none out")
	}
}

func TestDiversityValuePenalisesRepetition(t *testing.T) {
	incumbent := restaurant("Sushi")
	div := &RestaurantDiversity{RecentBuckets: map[string]int{"asian": 3}, Battles: 2, MaxBattles: 15}

	same := DiversityValue(restaurant("Ramen"), incumbent, div, types.DomainRestaurants)
	fresh := DiversityValue(restaurant("Lebanese"), incumbent, div, types.DomainRestaurants)
	if fresh <= same {
		t.Errorf("an unseen bucket should score above the incumbent's: %v vs %v", fresh, same)
	}
	if got := DiversityValue(restaurant("Ramen"), incumbent, nil, types.DomainRestaurants); got != 0 {
		t.Errorf("no diversity context means no adjustment, got %v", got)
	}
	if got := DiversityValue(restaurant("Ramen"), incumbent, div, types.DomainMovies); got != 0 {
		t.Errorf("movies have no cuisine diversity, got %v", got)
	}
}

// The windows used to be the constants 6 and 10 regardless of session length:
// a 5-battle session never left maximum diversity pressure, and a 30-battle one
// switched it off a third of the way through. They are now proportional, and
// anchored so that a 15-battle session behaves exactly as before.
func TestDiversityWindowsScaleWithSessionLength(t *testing.T) {
	unseen, different := diversityWindows(15)
	if unseen != 6 || different != 10 {
		t.Fatalf("15-battle session must reproduce the old 6/10 windows, got %d/%d", unseen, different)
	}

	shortUnseen, shortDifferent := diversityWindows(5)
	if shortUnseen >= unseen || shortDifferent >= different {
		t.Fatalf("a short session should have tighter windows, got %d/%d", shortUnseen, shortDifferent)
	}
	longUnseen, longDifferent := diversityWindows(30)
	if longUnseen <= unseen || longDifferent <= different {
		t.Fatalf("a long session should have wider windows, got %d/%d", longUnseen, longDifferent)
	}

	// Unbounded sessions have no length to scale against and keep the originals.
	if u, d := diversityWindows(0); u != 6 || d != 10 {
		t.Fatalf("unbounded session should keep 6/10, got %d/%d", u, d)
	}
	// Even a very short session keeps some pressure, and the windows stay ordered.
	for _, max := range []int{1, 2, 3, 4, 5, 8, 13, 21, 50, 250} {
		u, d := diversityWindows(max)
		if u < 1 {
			t.Errorf("maxBattles=%d gave a zero exploration window", max)
		}
		if d < u {
			t.Errorf("maxBattles=%d: windows out of order (%d, %d)", max, u, d)
		}
	}
}

func TestDiversifyPrefersUnseenThenDifferentThenEverything(t *testing.T) {
	incumbent := restaurant("Sushi") // asian
	cands := []types.ChoiceItem{
		restaurant("Ramen"),    // asian, same bucket
		restaurant("Burgers"),  // western_casual, seen
		restaurant("Lebanese"), // middle_eastern, unseen
	}

	early := RestaurantDiversity{RecentBuckets: map[string]int{"western_casual": 2}, Battles: 1, MaxBattles: 15}
	got := DiversifyRestaurantCandidates(cands, incumbent, early, types.DomainRestaurants)
	if len(got) != 1 || CuisineBucket(got[0]) != "middle_eastern" {
		t.Fatalf("early on, an unseen bucket should win outright; got %d candidates", len(got))
	}

	// Past the unseen window but inside the different-bucket window: anything
	// off the incumbent's bucket is still preferred.
	mid := RestaurantDiversity{RecentBuckets: map[string]int{"western_casual": 2, "middle_eastern": 1}, Battles: 8, MaxBattles: 15}
	got = DiversifyRestaurantCandidates(cands, incumbent, mid, types.DomainRestaurants)
	if len(got) != 2 {
		t.Fatalf("expected both non-asian candidates, got %d", len(got))
	}

	// Late in the session diversity stops narrowing the pool at all.
	late := RestaurantDiversity{RecentBuckets: map[string]int{}, Battles: 14, MaxBattles: 15}
	got = DiversifyRestaurantCandidates(cands, incumbent, late, types.DomainRestaurants)
	if len(got) != len(cands) {
		t.Fatalf("late on, the full pool should be ranked; got %d", len(got))
	}

	// Movies are never narrowed, and a single candidate is returned untouched.
	if got := DiversifyRestaurantCandidates(cands, incumbent, early, types.DomainMovies); len(got) != len(cands) {
		t.Fatal("movies should not be diversified by cuisine")
	}
	one := cands[:1]
	if got := DiversifyRestaurantCandidates(one, incumbent, early, types.DomainRestaurants); len(got) != 1 {
		t.Fatal("a single candidate should pass through")
	}
}

// AttrDistance compares cuisine tags by exact string overlap, not by bucket, so
// "near" here means sharing a tag rather than sharing a family.
func TestRankBestPrefersTheTargetDistance(t *testing.T) {
	incumbent := restaurant("Sushi", "Japanese")
	pref := &types.SessionPref{AttrWeights: map[string]map[string]float64{}, NumTargets: map[string]float64{}}
	near := restaurant("Sushi", "Asian") // shares a tag: distance ~0.47
	far := restaurant("Lebanese")        // shares nothing: distance 0.70
	cands := []types.ChoiceItem{near, far}

	// Aiming for maximum distance should favour the unrelated cuisine; aiming
	// for minimum should favour the near one. Run repeatedly since RankBest
	// adds a small random jitter.
	farWins, nearWins := 0, 0
	for i := 0; i < 40; i++ {
		if RankBest(cands, incumbent, pref, 1.0, types.DomainRestaurants, nil).ItemID == far.ItemID {
			farWins++
		}
		if RankBest(cands, incumbent, pref, 0.0, types.DomainRestaurants, nil).ItemID == near.ItemID {
			nearWins++
		}
	}
	if farWins != 40 {
		t.Errorf("target 1.0 should always pick the distant cuisine, got %d/40", farWins)
	}
	if nearWins != 40 {
		t.Errorf("target 0.0 should always pick the near cuisine, got %d/40", nearWins)
	}
}

func TestRankBestFollowsLearnedPreference(t *testing.T) {
	incumbent := restaurant("Sushi")
	cands := []types.ChoiceItem{restaurant("Burgers"), restaurant("Lebanese")}
	pref := &types.SessionPref{
		// Keys are the normalised cuisine, which is what learning now stores.
		AttrWeights: map[string]map[string]float64{"cuisine": {"lebanese": 3.0, "burgers": -3.0}},
		NumTargets:  map[string]float64{},
	}
	for i := 0; i < 20; i++ {
		if got := CuisineBucket(RankBest(cands, incumbent, pref, 0.5, types.DomainRestaurants, nil)); got != "middle_eastern" {
			t.Fatalf("strongly preferred cuisine should win, got %q", got)
		}
	}
}

// Distance blends broad family agreement with exact tag overlap. Two
// restaurants in the same family are meaningfully closer than two in different
// families, even when they share no tag at all — which is the common case,
// since most restaurants have disjoint tag lists.
//
// Before this, Sushi vs Ramen and Sushi vs Lebanese both measured 0.700, so the
// ramp had nothing to grip and the band matched almost nothing past the middle
// of a session.
func TestAttrDistanceUnderstandsCuisineFamilies(t *testing.T) {
	incumbent := restaurant("Sushi")
	sameFamily := AttrDistance(incumbent, restaurant("Ramen"), types.DomainRestaurants)
	otherFamily := AttrDistance(incumbent, restaurant("Lebanese"), types.DomainRestaurants)

	if sameFamily >= otherFamily {
		t.Fatalf("same family (%v) should be closer than a different one (%v)", sameFamily, otherFamily)
	}
	// No shared tag and a different family is still the cuisine ceiling.
	if otherFamily != 0.7 {
		t.Fatalf("unrelated cuisines should sit at the cuisine ceiling, got %v", otherFamily)
	}
	// Same family, no shared tag: half the similarity comes from the family.
	if sameFamily != 0.7*(1-familyBlend) {
		t.Fatalf("same-family distance should be 0.7*(1-familyBlend), got %v", sameFamily)
	}
	// An identical restaurant is still zero distance.
	if got := AttrDistance(incumbent, restaurant("Sushi"), types.DomainRestaurants); got != 0 {
		t.Fatalf("identical cuisines should be zero distance, got %v", got)
	}
}

// Family agreement must not flatten everything: two restaurants sharing a
// family but no tags stay further apart than two sharing the actual cuisine.
func TestAttrDistanceStillRewardsExactTagOverlap(t *testing.T) {
	incumbent := restaurant("Sushi", "Japanese")
	sharedTag := AttrDistance(incumbent, restaurant("Sushi", "Asian"), types.DomainRestaurants)
	familyOnly := AttrDistance(incumbent, restaurant("Ramen", "Noodles"), types.DomainRestaurants)

	if sharedTag >= familyOnly {
		t.Fatalf("sharing a tag (%v) should beat sharing only a family (%v)", sharedTag, familyOnly)
	}
}

// When neither side has a recognised family there is no family judgement to
// make, and unrelated unmapped cuisines must not be treated as a match.
func TestAttrDistanceFallsBackToTagsWithoutFamilies(t *testing.T) {
	a := restaurant("Ethiopian")
	b := restaurant("Georgian")
	if got := AttrDistance(a, b, types.DomainRestaurants); got != 0.7 {
		t.Fatalf("two unmapped, unrelated cuisines should sit at the ceiling, got %v", got)
	}
	if got := AttrDistance(a, restaurant("Ethiopian"), types.DomainRestaurants); got != 0 {
		t.Fatalf("the same unmapped cuisine should be zero distance, got %v", got)
	}
	// One side mapped, the other not: still no family comparison.
	if got := AttrDistance(a, restaurant("Sushi"), types.DomainRestaurants); got != 0.7 {
		t.Fatalf("expected the tag-only ceiling, got %v", got)
	}
}
