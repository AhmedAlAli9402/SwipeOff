package logic

import (
	"fmt"
	"math"
	"math/rand"
	"os"
	"sort"
	"strings"
	"testing"

	"leftOrRight/internal/types"
)

// A simulation harness for the challenger selector.
//
// Score is path-dependent: its value only exists after a sequence of choices,
// so unlike AttrDistance it cannot be measured from the corpus. This drives the
// real selection functions over many sessions with a synthetic user whose
// preference is known in advance, and reports whether the algorithm finds it.
//
// The user's utility is deliberately NOT Score. If the thing being measured
// were also the ground truth, the measurement would be circular.
//
// The battle loop mirrors selectNextChallenger in internal/http/handlers.go:
// same target ramp, same band, same widening on retry, same diversity pass,
// same ranking. If that handler changes, this needs to change with it.

// The measurement runs take minutes and assert nothing — they exist to be read,
// not to gate a build. Opt in with RUN_SIMULATION=1, the same way the database
// integration tests opt in through TEST_DATABASE_URL.
func requireSimulation(t *testing.T) {
	t.Helper()
	if os.Getenv("RUN_SIMULATION") == "" {
		t.Skip("set RUN_SIMULATION=1 to run the selector simulation")
	}
}

type simRestaurant struct {
	name     string
	price    string
	cuisines []string
}

// The seeded corpus, so the simulation runs against real tag distributions
// rather than tidy invented ones.
var simCorpus = []simRestaurant{
	{"McDonald's", "$", []string{"FastFood", "Burgers"}},
	{"Healthy Calorie", "$$", []string{"Healthy", "Grill"}},
	{"KFC", "$", []string{"FastFood", "FriedChicken"}},
	{"Nando's", "$$", []string{"Portuguese", "Grill", "Chicken"}},
	{"Jasmi's", "$", []string{"FastFood", "Burgers"}},
	{"Tren Tren", "$", []string{"Traditional", "Grill"}},
	{"Tabreez Restaurant", "$$", []string{"Seafood Restaurant", "SeafoodRestaurant", "FishAndChipsRestaurant", "MiddleEasternRestaurant"}},
	{"Barbecue Town", "$", []string{"Barbecue Restaurant", "BarbecueRestaurant", "SteakHouse", "BarbecueArea"}},
	{"Coco's", "$$", []string{"Restaurant", "Food", "PointOfInterest", "Establishment"}},
	{"Sabar Ayoob Restaurant & Grills", "$", []string{"Barbecue", "Grill", "Persian", "Middle Eastern"}},
	{"Agaily & Karak", "$$", []string{"Restaurant"}},
	{"Bagh Restaurant & Café", "$$", []string{"Persian", "Middle Eastern", "Kebab", "Barbecue", "Salad", "Chicken"}},
	{"SALT", "$$", []string{"Restaurant"}},
	{"FYR", "", []string{"Tacos", "Pizza", "Chicken", "Fast Food"}},
	{"Marmaris Restaurant", "$$", []string{"Middle Eastern", "Turkish", "Mediterranean", "Grill", "Buffet", "Noodles", "Kebab", "Healthy", "Fried Chicken"}},
	{"Fatto", "$$", []string{"Italian", "European", "Pizza", "Pasta", "Chicken", "Fast Food"}},
	{"Chili's Seef Boulevard", "", []string{"American", "Fried Chicken", "Dessert", "Burgers", "Tacos"}},
	{"La Brezza Cafe", "$$", []string{"Cafe", "Pizza", "Sandwiches", "Dessert"}},
	{"AlRomansiah", "$$", []string{"Middle Eastern", "Kebab", "Chicken", "Noodles"}},
	{"Khan Baghdad", "$$", []string{"Middle Eastern", "Barbecue", "Grill", "Korean", "Asian", "Kebab", "Dessert", "Tacos"}},
	{"Biba", "", []string{"Dessert", "Breakfast", "Chicken", "Pasta"}},
	{"Café Lilou", "$$", []string{"French", "European", "Breakfast", "Cafe", "Dessert", "Sandwiches", "Tacos"}},
	{"Villa Mamas Bahrain", "$$$$", []string{"Middle Eastern", "Vegan", "Healthy", "Vegetarian", "Fine Dining"}},
	{"Zyara Restaurant", "$$", []string{"Middle Eastern"}},
	{"Nook Bahrain", "", []string{"Restaurant"}},
	{"Kadoura | seafood restaurant", "", []string{"Seafood", "Breakfast", "Dessert", "Cafe"}},
	{"Storia Restaurant BH", "", []string{"Italian", "European", "Healthy", "Vegetarian", "Pizza", "Casual", "Middle Eastern", "Fine Dining", "Mediterranean", "Korean", "Asian", "Pasta", "Chicken", "Salad"}},
	{"Sangam Restaurant - Bahrain", "", []string{"Noodles", "Bakery", "Dessert", "Chicken"}},
}

func (r simRestaurant) item() types.ChoiceItem {
	raw := make([]any, len(r.cuisines))
	for i, c := range r.cuisines {
		raw[i] = c
	}
	attrs := map[string]any{"cuisines": raw}
	if r.price != "" {
		attrs["price"] = r.price
	}
	return types.ChoiceItem{Domain: types.DomainRestaurants, ItemID: r.name, Title: r.name, Attributes: attrs}
}

// simUser has a hidden favourite cuisine family and price. Its utility is a
// plain count of matches — independent of anything the algorithm computes.
type simUser struct {
	family string
	price  string
	noise  float64 // chance of voting against its own preference
}

func (u simUser) utility(it types.ChoiceItem) float64 {
	v := 0.0
	if CuisineBucket(it) == u.family {
		v += 1.0
	}
	if p, ok := it.Attributes["price"].(string); ok && p == u.price {
		v += 0.5
	}
	return v
}

// prefers reports which of two options the user votes for.
func (u simUser) prefers(a, b types.ChoiceItem, rng *rand.Rand) types.ChoiceItem {
	ua, ub := u.utility(a), u.utility(b)
	if rng.Float64() < u.noise || ua == ub {
		if rng.Intn(2) == 0 {
			return a
		}
		return b
	}
	if ua > ub {
		return a
	}
	return b
}

type simResult struct {
	converged      bool // the final winner is in the user's favourite family
	battlesToFirst int  // battles before a favourite-family option first won, -1 if never
	winnerTags     int  // tag count of the final winner
	distinctShown  int  // distinct cuisine families offered across the session
}

// runSession plays one full session and reports what happened.
func runSession(u simUser, maxBattles int, rng *rand.Rand) simResult {
	items := make([]types.ChoiceItem, 0, len(simCorpus))
	for _, r := range simCorpus {
		items = append(items, r.item())
	}
	rng.Shuffle(len(items), func(i, j int) { items[i], items[j] = items[j], items[i] })

	pref := &types.SessionPref{AttrWeights: map[string]map[string]float64{}, NumTargets: map[string]float64{}}
	seen := map[string]bool{}
	shown := map[string]bool{}

	incumbent := items[0]
	challenger := items[1]
	seen[incumbent.ItemID], seen[challenger.ItemID] = true, true
	shown[CuisineBucket(incumbent)], shown[CuisineBucket(challenger)] = true, true

	res := simResult{battlesToFirst: -1}

	for battle := 0; battle < maxBattles; battle++ {
		winner := u.prefers(incumbent, challenger, rng)
		loser := incumbent
		if winner.ItemID == incumbent.ItemID {
			loser = challenger
		}
		pref = UpdatePreferences(pref, types.DomainRestaurants, winner, loser)
		incumbent = winner

		if res.battlesToFirst == -1 && CuisineBucket(incumbent) == u.family {
			res.battlesToFirst = battle
		}

		// --- mirrors selectNextChallenger ---
		ses := types.Session{Domain: types.DomainRestaurants, BattlesCount: battle + 1, MaxBattles: maxBattles}
		div := RestaurantDiversity{RecentBuckets: map[string]int{}, Battles: battle + 1, MaxBattles: maxBattles}
		div.RecentBuckets[CuisineBucket(incumbent)]++

		var pool []types.ChoiceItem
		for _, it := range items {
			if !seen[it.ItemID] {
				pool = append(pool, it)
			}
		}
		if len(pool) == 0 {
			break
		}

		target := RampTarget(ses.BattlesCount)
		var next types.ChoiceItem
		found := false
		width := 0.06
		for try := 0; try < 3; try++ {
			low, _ := Clamp(target-width, 0, 1)
			_, high := Clamp(target+width, 0, 1)
			filtered := FilterByBand(pool, incumbent, types.DomainRestaurants, low, high)
			filtered = DiversifyRestaurantCandidates(filtered, incumbent, div, types.DomainRestaurants)
			if len(filtered) > 0 {
				next = RankBest(filtered, incumbent, pref, target, types.DomainRestaurants, &div)
				found = true
				break
			}
			width *= 1.8
		}
		if !found { // selectNearestUnseen
			best, bestDist := pool[0], math.Inf(1)
			for _, it := range pool {
				if d := AttrDistance(incumbent, it, types.DomainRestaurants); d < bestDist {
					best, bestDist = it, d
				}
			}
			next = best
		}

		challenger = next
		seen[challenger.ItemID] = true
		shown[CuisineBucket(challenger)] = true
	}

	res.converged = CuisineBucket(incumbent) == u.family
	if cs, ok := incumbent.Attributes["cuisines"].([]any); ok {
		res.winnerTags = len(cs)
	}
	res.distinctShown = len(shown)
	return res
}

type simReport struct {
	trials        int
	converged     int
	avgBattles    float64
	avgWinnerTags float64
	avgDistinct   float64
}

func (r simReport) String() string {
	return fmt.Sprintf(
		"  converged on the user's favourite : %5.1f%%\n"+
			"  battles until it first led        : %5.1f\n"+
			"  tag count of the winner           : %5.2f  (corpus mean %.2f)\n"+
			"  distinct families shown           : %5.2f",
		float64(r.converged)/float64(r.trials)*100, r.avgBattles, r.avgWinnerTags, corpusMeanTags(), r.avgDistinct)
}

func corpusMeanTags() float64 {
	total := 0
	for _, r := range simCorpus {
		total += len(r.cuisines)
	}
	return float64(total) / float64(len(simCorpus))
}

func simulate(t *testing.T, families []string, trials, maxBattles int, seed int64) simReport {
	t.Helper()
	rng := rand.New(rand.NewSource(seed))
	rep := simReport{trials: 0}
	var battles, tags, distinct float64
	counted := 0

	for _, fam := range families {
		for i := 0; i < trials; i++ {
			u := simUser{family: fam, price: "$$", noise: 0.10}
			res := runSession(u, maxBattles, rng)
			rep.trials++
			if res.converged {
				rep.converged++
			}
			if res.battlesToFirst >= 0 {
				battles += float64(res.battlesToFirst)
				counted++
			}
			tags += float64(res.winnerTags)
			distinct += float64(res.distinctShown)
		}
	}
	if counted > 0 {
		rep.avgBattles = battles / float64(counted)
	}
	rep.avgWinnerTags = tags / float64(rep.trials)
	rep.avgDistinct = distinct / float64(rep.trials)
	return rep
}

// Baseline measurement. Run with:
//
//	go test -run TestSimulationBaseline -v ./internal/logic/
func TestSimulationBaseline(t *testing.T) {
	requireSimulation(t)
	families := []string{"middle_eastern", "asian", "western_casual", "cafe_dessert"}
	rep := simulate(t, families, 200, 12, 20260815)
	t.Logf("\n%d sessions of 12 battles, 4 different hidden preferences\n%s", rep.trials, rep)
}

// The magnitude each term contributes to RankBest, over a session. Score is
// unbounded while the others are not, so it eventually decides every pick on
// its own.
func TestSimulationTermMagnitudes(t *testing.T) {
	rng := rand.New(rand.NewSource(7))
	items := make([]types.ChoiceItem, 0, len(simCorpus))
	for _, r := range simCorpus {
		items = append(items, r.item())
	}
	u := simUser{family: "middle_eastern", price: "$$", noise: 0.0}
	pref := &types.SessionPref{AttrWeights: map[string]map[string]float64{}, NumTargets: map[string]float64{}}

	incumbent := items[0]
	t.Log("\n  battle   max|Score|   max|distance term|   max|diversity|")
	for battle := 1; battle <= 12; battle++ {
		var maxScore, maxDist, maxDiv float64
		div := &RestaurantDiversity{RecentBuckets: map[string]int{CuisineBucket(incumbent): 1}, Battles: battle, MaxBattles: 12}
		target := RampTarget(battle)
		for _, it := range items {
			maxScore = math.Max(maxScore, math.Abs(Score(it, pref)))
			maxDist = math.Max(maxDist, math.Abs(2.0*(AttrDistance(incumbent, it, types.DomainRestaurants)-target)))
			maxDiv = math.Max(maxDiv, math.Abs(DiversityValue(it, incumbent, div, types.DomainRestaurants)))
		}
		if battle%2 == 0 || battle == 1 {
			t.Logf("  %5d   %9.2f   %18.2f   %16.2f", battle, maxScore, maxDist, maxDiv)
		}
		challenger := items[rng.Intn(len(items))]
		winner := u.prefers(incumbent, challenger, rng)
		loser := incumbent
		if winner.ItemID == incumbent.ItemID {
			loser = challenger
		}
		pref = UpdatePreferences(pref, types.DomainRestaurants, winner, loser)
		incumbent = winner
	}
}

// Does a restaurant's tag count predict how often it wins? Score sums one
// weight per tag, so a verbosely-tagged restaurant collects more of it for
// reasons that have nothing to do with the user's taste.
func TestSimulationTagCountBias(t *testing.T) {
	requireSimulation(t)
	rng := rand.New(rand.NewSource(99))
	wins := map[string]int{}
	const trials = 400
	for i := 0; i < trials; i++ {
		u := simUser{family: []string{"middle_eastern", "asian", "western_casual", "cafe_dessert"}[i%4], price: "$$", noise: 0.10}
		items := make([]types.ChoiceItem, 0, len(simCorpus))
		for _, r := range simCorpus {
			items = append(items, r.item())
		}
		_ = items
		res := runSessionNamed(u, 12, rng, wins)
		_ = res
	}

	type row struct {
		name string
		tags int
		w    int
	}
	var rows []row
	for _, r := range simCorpus {
		rows = append(rows, row{r.name, len(r.cuisines), wins[r.name]})
	}
	sort.Slice(rows, func(i, j int) bool { return rows[i].tags > rows[j].tags })

	var sx, sy, sxy, sxx, syy float64
	n := float64(len(rows))
	for _, r := range rows {
		x, y := float64(r.tags), float64(r.w)
		sx += x
		sy += y
		sxy += x * y
		sxx += x * x
		syy += y * y
	}
	corr := (n*sxy - sx*sy) / (math.Sqrt(n*sxx-sx*sx) * math.Sqrt(n*syy-sy*sy))

	var b strings.Builder
	fmt.Fprintf(&b, "\n  wins by tag count over %d sessions\n", trials)
	for _, r := range rows[:6] {
		fmt.Fprintf(&b, "   %2d tags  %4d wins  %s\n", r.tags, r.w, r.name)
	}
	fmt.Fprintf(&b, "   ...\n")
	for _, r := range rows[len(rows)-4:] {
		fmt.Fprintf(&b, "   %2d tags  %4d wins  %s\n", r.tags, r.w, r.name)
	}
	fmt.Fprintf(&b, "\n  correlation(tag count, wins) = %+.3f   (0 would mean tags do not matter)", corr)
	t.Log(b.String())
}

// runSessionNamed is runSession with the final winner recorded by name.
func runSessionNamed(u simUser, maxBattles int, rng *rand.Rand, wins map[string]int) simResult {
	items := make([]types.ChoiceItem, 0, len(simCorpus))
	for _, r := range simCorpus {
		items = append(items, r.item())
	}
	rng.Shuffle(len(items), func(i, j int) { items[i], items[j] = items[j], items[i] })

	pref := &types.SessionPref{AttrWeights: map[string]map[string]float64{}, NumTargets: map[string]float64{}}
	seen := map[string]bool{}
	incumbent, challenger := items[0], items[1]
	seen[incumbent.ItemID], seen[challenger.ItemID] = true, true

	for battle := 0; battle < maxBattles; battle++ {
		winner := u.prefers(incumbent, challenger, rng)
		loser := incumbent
		if winner.ItemID == incumbent.ItemID {
			loser = challenger
		}
		pref = UpdatePreferences(pref, types.DomainRestaurants, winner, loser)
		incumbent = winner

		div := RestaurantDiversity{RecentBuckets: map[string]int{CuisineBucket(incumbent): 1}, Battles: battle + 1, MaxBattles: maxBattles}
		var pool []types.ChoiceItem
		for _, it := range items {
			if !seen[it.ItemID] {
				pool = append(pool, it)
			}
		}
		if len(pool) == 0 {
			break
		}
		target := RampTarget(battle + 1)
		width, found := 0.06, false
		var next types.ChoiceItem
		for try := 0; try < 3; try++ {
			low, _ := Clamp(target-width, 0, 1)
			_, high := Clamp(target+width, 0, 1)
			f := FilterByBand(pool, incumbent, types.DomainRestaurants, low, high)
			f = DiversifyRestaurantCandidates(f, incumbent, div, types.DomainRestaurants)
			if len(f) > 0 {
				next, found = RankBest(f, incumbent, pref, target, types.DomainRestaurants, &div), true
				break
			}
			width *= 1.8
		}
		if !found {
			best, bestDist := pool[0], math.Inf(1)
			for _, it := range pool {
				if d := AttrDistance(incumbent, it, types.DomainRestaurants); d < bestDist {
					best, bestDist = it, d
				}
			}
			next = best
		}
		challenger = next
		seen[challenger.ItemID] = true
	}
	wins[incumbent.ItemID]++
	return simResult{converged: CuisineBucket(incumbent) == u.family}
}

// Explains why bounding Score changes nothing: by the time RankBest runs, the
// pool has already been filtered by band and narrowed by diversity, so those
// two terms barely vary across the candidates it is choosing between. Score
// only orders within an already-constrained set, so its absolute magnitude is
// largely irrelevant.
func TestSimulationTermSpreadWithinFilteredPool(t *testing.T) {
	rng := rand.New(rand.NewSource(11))
	items := make([]types.ChoiceItem, 0, len(simCorpus))
	for _, r := range simCorpus {
		items = append(items, r.item())
	}
	u := simUser{family: "middle_eastern", price: "$$", noise: 0.0}
	pref := &types.SessionPref{AttrWeights: map[string]map[string]float64{}, NumTargets: map[string]float64{}}
	incumbent := items[0]
	seen := map[string]bool{incumbent.ItemID: true}

	t.Log("\n  spread (max-min) of each term across the pool RankBest actually sees")
	t.Log("  battle  pool  Score spread  distance spread  diversity spread")
	for battle := 1; battle <= 10; battle++ {
		div := &RestaurantDiversity{RecentBuckets: map[string]int{CuisineBucket(incumbent): 1}, Battles: battle, MaxBattles: 12}
		var pool []types.ChoiceItem
		for _, it := range items {
			if !seen[it.ItemID] {
				pool = append(pool, it)
			}
		}
		if len(pool) < 2 {
			break
		}
		target := RampTarget(battle)
		width := 0.06
		var filtered []types.ChoiceItem
		for try := 0; try < 3; try++ {
			low, _ := Clamp(target-width, 0, 1)
			_, high := Clamp(target+width, 0, 1)
			filtered = FilterByBand(pool, incumbent, types.DomainRestaurants, low, high)
			filtered = DiversifyRestaurantCandidates(filtered, incumbent, *div, types.DomainRestaurants)
			if len(filtered) > 0 {
				break
			}
			width *= 1.8
		}
		if len(filtered) == 0 {
			filtered = pool
		}

		spread := func(f func(types.ChoiceItem) float64) float64 {
			lo, hi := math.Inf(1), math.Inf(-1)
			for _, it := range filtered {
				v := f(it)
				lo, hi = math.Min(lo, v), math.Max(hi, v)
			}
			if math.IsInf(lo, 1) {
				return 0
			}
			return hi - lo
		}
		sScore := spread(func(it types.ChoiceItem) float64 { return Score(it, pref) })
		sDist := spread(func(it types.ChoiceItem) float64 {
			return -2.0 * math.Abs(AttrDistance(incumbent, it, types.DomainRestaurants)-target)
		})
		sDiv := spread(func(it types.ChoiceItem) float64 {
			return DiversityValue(it, incumbent, div, types.DomainRestaurants)
		})
		t.Logf("  %6d  %4d  %12.2f  %15.2f  %17.2f", battle, len(filtered), sScore, sDist, sDiv)

		challenger := filtered[rng.Intn(len(filtered))]
		winner := u.prefers(incumbent, challenger, rng)
		loser := incumbent
		if winner.ItemID == incumbent.ItemID {
			loser = challenger
		}
		pref = UpdatePreferences(pref, types.DomainRestaurants, winner, loser)
		incumbent = winner
		seen[challenger.ItemID] = true
	}
}

// Sweeps the ramp floor. The ramp drives toward 0.15, but the seeded corpus
// offers 0.385 at its 5th percentile, so the first band attempt can never match
// late in a session and only the widened retries land — two extra full scans per
// battle. Run with:
//
//	RUN_SIMULATION=1 go test -run TestSimulationRampFloorSweep -v ./internal/logic/
func TestSimulationRampFloorSweep(t *testing.T) {
	requireSimulation(t)
	families := []string{"middle_eastern", "asian", "western_casual", "cafe_dessert"}
	orig := rampFloor
	defer func() { rampFloor = orig }()

	t.Log("\n  floor | converged  battles  distinct")
	for _, f := range []float64{0.15, 0.25, 0.30, 0.35, 0.40, 0.45} {
		rampFloor = f
		rep := simulate(t, families, 150, 12, 20260815)
		t.Logf("  %.2f  |   %5.1f%%    %5.2f    %5.2f",
			f, float64(rep.converged)/float64(rep.trials)*100, rep.avgBattles, rep.avgDistinct)
	}
}

// Counts which band attempt succeeds. Each retry re-samples 120 candidates with
// `order by random()` over the whole view, so a battle that needs try3 costs
// three full scans instead of one. This is the ramp floor's real cost, and it is
// deterministic — unlike convergence, it needs no averaging over noise.
func TestSimulationBandAttemptCost(t *testing.T) {
	requireSimulation(t)
	orig := rampFloor
	defer func() { rampFloor = orig }()

	items := make([]types.ChoiceItem, 0, len(simCorpus))
	for _, r := range simCorpus {
		items = append(items, r.item())
	}

	t.Log("\n  floor | try1   try2   try3   fell through | scans per battle")
	for _, f := range []float64{0.15, 0.25, 0.30, 0.35, 0.40, 0.45} {
		rampFloor = f
		var tries [4]int
		for _, incumbent := range items {
			for battle := 1; battle <= 12; battle++ {
				div := RestaurantDiversity{
					RecentBuckets: map[string]int{CuisineBucket(incumbent): 1},
					Battles:       battle, MaxBattles: 12,
				}
				target := RampTarget(battle)
				width, landed := 0.06, 3
				for try := 0; try < 3; try++ {
					low, _ := Clamp(target-width, 0, 1)
					_, high := Clamp(target+width, 0, 1)
					f := FilterByBand(items, incumbent, types.DomainRestaurants, low, high)
					f = DiversifyRestaurantCandidates(f, incumbent, div, types.DomainRestaurants)
					if len(f) > 0 {
						landed = try
						break
					}
					width *= 1.8
				}
				tries[landed]++
			}
		}
		total := tries[0] + tries[1] + tries[2] + tries[3]
		scans := float64(tries[0]*1+tries[1]*2+tries[2]*3+tries[3]*3) / float64(total)
		t.Logf("  %.2f  | %4d   %4d   %4d   %11d | %.2f",
			f, tries[0], tries[1], tries[2], tries[3], scans)
	}
}

// Higher-trial head-to-head on the ramp floor, with confidence intervals, so a
// real quality difference can be told from sampling noise.
func TestSimulationRampFloorHeadToHead(t *testing.T) {
	requireSimulation(t)
	families := []string{"middle_eastern", "asian", "western_casual", "cafe_dessert"}
	orig := rampFloor
	defer func() { rampFloor = orig }()

	const per = 250 // 1000 sessions per floor
	t.Log("\n  convergence with 95% confidence interval")
	for _, f := range []float64{0.15, 0.40} {
		rampFloor = f
		rep := simulate(t, families, per, 12, 913371)
		p := float64(rep.converged) / float64(rep.trials)
		se := math.Sqrt(p * (1 - p) / float64(rep.trials))
		t.Logf("  floor %.2f  %5.1f%% +/- %.1f  (n=%d)  battles %.2f  distinct %.2f",
			f, p*100, se*100*1.96, rep.trials, rep.avgBattles, rep.avgDistinct)
	}
}
