package db

import (
	"context"
	"errors"
	"sort"
	"testing"

	"github.com/jackc/pgx/v5"

	"leftOrRight/internal/types"
)

func seedCuisineRestaurant(t *testing.T, s *Store, name, price string, cuisines ...string) string {
	t.Helper()
	var id string
	if err := s.Pool.QueryRow(context.Background(),
		`insert into restaurant (name, price, cuisines) values ($1, $2::price_bucket, $3) returning id::text`,
		name, price, cuisines).Scan(&id); err != nil {
		t.Fatalf("insert restaurant: %v", err)
	}
	return id
}

func choiceIDs(items []types.ChoiceItem) []string {
	out := make([]string, 0, len(items))
	for _, it := range items {
		out = append(out, it.ItemID)
	}
	sort.Strings(out)
	return out
}

func TestListRestaurantsDessertFilter(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	seedCuisineRestaurant(t, store, "burger", "$", "Burgers")
	seedCuisineRestaurant(t, store, "Bakehouse", "$", "Bakery")
	seedCuisineRestaurant(t, store, "cafe one", "$$", "Specialty Cafe")

	all, err := store.ListRestaurants(ctx, false)
	if err != nil {
		t.Fatal(err)
	}
	if len(all) != 3 || all[0].Name != "Bakehouse" || all[1].Name != "burger" || all[2].Name != "cafe one" {
		t.Fatalf("all restaurants, by name ignoring case: got %+v", all)
	}

	desserts, err := store.ListRestaurants(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	if len(desserts) != 2 || desserts[0].Name != "Bakehouse" || desserts[1].Name != "cafe one" {
		t.Fatalf("dessert restaurants: got %+v", desserts)
	}
}

func TestLoadPickDataSkipsSeenAndExcluded(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	a := seedCuisineRestaurant(t, store, "a", "$", "Burgers")
	b := seedCuisineRestaurant(t, store, "b", "$", "Pizza")
	c := seedCuisineRestaurant(t, store, "c", "$", "Sushi")
	d := seedCuisineRestaurant(t, store, "d", "$", "Indian")
	session := seedSession(t, store).ID
	if err := store.MarkSeen(ctx, session, types.DomainRestaurants, b); err != nil {
		t.Fatal(err)
	}

	got, err := store.LoadPickData(ctx, session, types.DomainRestaurants, a)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{c, d}
	sort.Strings(want)
	if ids := choiceIDs(got.Candidates); len(ids) != 2 || ids[0] != want[0] || ids[1] != want[1] {
		t.Fatalf("got %v, want %v", ids, want)
	}
	if len(got.SeenCuisines) != 1 || got.SeenCuisines[0][0] != "Pizza" {
		t.Fatalf("seen cuisines = %v, want just Pizza", got.SeenCuisines)
	}

	if none, err := store.LoadPickData(ctx, session, types.DomainRestaurants); err != nil || len(none.Candidates) != 3 {
		t.Fatalf("no exclusions: got %d candidates, err %v; want the three unseen", len(none.Candidates), err)
	}
	if movies, err := store.LoadPickData(ctx, session, types.DomainMovies, a); err != nil ||
		len(movies.Candidates) != 0 || movies.SeenCuisines != nil || movies.RecentCuisines != nil {
		t.Fatalf("movies: got %+v, err %v; want nothing, and no restaurant history", movies, err)
	}
	if _, err := store.LoadPickData(ctx, session, types.Domain("books"), a); err == nil {
		t.Fatal("unknown domain: want an error")
	}
}

func TestGetChoicePair(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	a := seedCuisineRestaurant(t, store, "a", "$", "Burgers")
	b := seedCuisineRestaurant(t, store, "b", "$$", "Pizza")

	left, right, err := store.GetChoicePair(ctx, types.DomainRestaurants, b, a)
	if err != nil {
		t.Fatal(err)
	}
	if left.ItemID != b || left.Title != "b" || right.ItemID != a || right.Title != "a" {
		t.Fatalf("got %s/%s, want b then a", left.Title, right.Title)
	}
	missing := newUUID(t, store)
	if _, err := store.Pool.Exec(ctx, `delete from restaurant where id = $1`, missing); err != nil {
		t.Fatal(err)
	}
	if _, _, err := store.GetChoicePair(ctx, types.DomainRestaurants, a, missing); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("one missing: err = %v, want pgx.ErrNoRows", err)
	}
}

func TestSessionForBattleReportsMembership(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	ses := seedSession(t, store)

	got, hasMembers, err := store.SessionForBattle(ctx, ses.ID)
	if err != nil || got.ID != ses.ID || got.Domain != types.DomainRestaurants || got.MaxBattles != 10 || hasMembers {
		t.Fatalf("solo session: got %+v members=%t err=%v", got, hasMembers, err)
	}
	if _, err := store.CreateMember(ctx, ses.ID, "Guest"); err != nil {
		t.Fatal(err)
	}
	if _, hasMembers, err := store.SessionForBattle(ctx, ses.ID); err != nil || !hasMembers {
		t.Fatalf("after a join: members=%t err=%v, want true", hasMembers, err)
	}
	if _, _, err := store.SessionForBattle(ctx, "00000000-0000-0000-0000-000000000000"); !errors.Is(err, pgx.ErrNoRows) {
		t.Fatalf("unknown session: err = %v, want pgx.ErrNoRows", err)
	}
}

func TestRandomRestaurantHonoursDessertFilter(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	seedCuisineRestaurant(t, store, "burger", "$", "Burgers")
	bakery := seedCuisineRestaurant(t, store, "bakery", "$", "Bakery")

	for i := 0; i < 10; i++ {
		got, err := store.RandomRestaurant(ctx, true)
		if err != nil {
			t.Fatal(err)
		}
		if got.ItemID != bakery {
			t.Fatalf("dessert pick %d: got %s, want the bakery", i, got.Title)
		}
	}
}

func TestRestaurantOpponentOrdering(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	first := seedCuisineRestaurant(t, store, "first", "$", "Burgers")
	sameCuisine := seedCuisineRestaurant(t, store, "same cuisine", "$$$$", "Burgers")
	otherCheap := seedCuisineRestaurant(t, store, "other cheap", "$", "Sushi")
	seedCuisineRestaurant(t, store, "other pricey", "$$$$", "Sushi")

	similar, err := store.RestaurantOpponent(ctx, first, false, true)
	if err != nil {
		t.Fatal(err)
	}
	if similar.ItemID != sameCuisine {
		t.Fatalf("prefer similar: got %s", similar.Title)
	}

	// A contrasting cuisine first, then the closest price.
	contrast, err := store.RestaurantOpponent(ctx, first, false, false)
	if err != nil {
		t.Fatal(err)
	}
	if contrast.ItemID != otherCheap {
		t.Fatalf("prefer contrast: got %s", contrast.Title)
	}

	if _, err := store.RestaurantOpponent(ctx, first, true, false); err == nil {
		t.Fatal("dessert only with no dessert places: want no rows")
	}
}

// The recent window is the last four battles; older ones count only as seen.
func TestPickDataCuisineHistory(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	indian := seedCuisineRestaurant(t, store, "indian", "$", "Indian")
	burger := seedCuisineRestaurant(t, store, "burger", "$", "Burgers")
	pizza := seedCuisineRestaurant(t, store, "pizza", "$", "Pizza")
	session := seedSession(t, store).ID

	// One old battle with the Indian place, then four burger-vs-pizza ones.
	if _, err := store.Pool.Exec(ctx, `
		insert into battle_vote (session_id, domain, left_item_id, right_item_id, winner_item_id, decided_at)
		select $1::uuid, 'restaurants'::decision_domain, $2::uuid, $3::uuid, $2::uuid, now() - interval '1 hour'
		union all
		select $1::uuid, 'restaurants'::decision_domain, $3::uuid, $4::uuid, $4::uuid, now() - make_interval(mins => g)
		from generate_series(1, 4) g
	`, session, indian, burger, pizza); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{indian, burger} {
		if err := store.MarkSeen(ctx, session, types.DomainRestaurants, id); err != nil {
			t.Fatal(err)
		}
	}

	data, err := store.LoadPickData(ctx, session, types.DomainRestaurants)
	if err != nil {
		t.Fatal(err)
	}
	if len(data.RecentCuisines) != 8 {
		t.Fatalf("recent: got %d entries, want both sides of the last four battles", len(data.RecentCuisines))
	}
	for _, cuisines := range data.RecentCuisines {
		if cuisines[0] == "Indian" {
			t.Fatal("the fifth battle back must be outside the recent window")
		}
	}
	if len(data.SeenCuisines) != 2 {
		t.Fatalf("seen: got %v, want two restaurants", data.SeenCuisines)
	}
}

// A preview reads ahead of its battle, so it counts the pair on screen as the
// latest battle: the same recent window the real pick sees once the battle is
// recorded, and neither side of the pair offered as a challenger.
func TestLoadPreviewPickDataCountsThePairOnScreen(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	indian := seedCuisineRestaurant(t, store, "indian", "$", "Indian")
	burger := seedCuisineRestaurant(t, store, "burger", "$", "Burgers")
	pizza := seedCuisineRestaurant(t, store, "pizza", "$", "Pizza")
	sushi := seedCuisineRestaurant(t, store, "sushi", "$", "Sushi")
	thai := seedCuisineRestaurant(t, store, "thai", "$", "Thai")
	session := seedSession(t, store).ID

	// Four past battles: the oldest with the Indian place, then three
	// burger-vs-pizza ones. Sushi against Thai is on screen.
	if _, err := store.Pool.Exec(ctx, `
		insert into battle_vote (session_id, domain, left_item_id, right_item_id, winner_item_id, decided_at)
		select $1::uuid, 'restaurants'::decision_domain, $2::uuid, $3::uuid, $2::uuid, now() - interval '1 hour'
		union all
		select $1::uuid, 'restaurants'::decision_domain, $3::uuid, $4::uuid, $4::uuid, now() - make_interval(mins => g)
		from generate_series(1, 3) g
	`, session, indian, burger, pizza); err != nil {
		t.Fatal(err)
	}
	for _, id := range []string{indian, burger, pizza, sushi, thai} {
		if err := store.MarkSeen(ctx, session, types.DomainRestaurants, id); err != nil {
			t.Fatal(err)
		}
	}
	extra := seedCuisineRestaurant(t, store, "extra", "$", "Mexican")

	data, err := store.LoadPreviewPickData(ctx, session, types.DomainRestaurants, sushi, thai)
	if err != nil {
		t.Fatal(err)
	}
	if ids := choiceIDs(data.Candidates); len(ids) != 1 || ids[0] != extra {
		t.Fatalf("candidates = %v, want only the unseen %s", ids, extra)
	}
	if len(data.RecentCuisines) != 8 {
		t.Fatalf("recent: got %d entries, want the pair plus both sides of the three latest battles", len(data.RecentCuisines))
	}
	counts := map[string]int{}
	for _, cuisines := range data.RecentCuisines {
		counts[cuisines[0]]++
	}
	if counts["Indian"] != 0 {
		t.Fatal("the fourth battle back must drop out of the window the pair joins")
	}
	if counts["Sushi"] != 1 || counts["Thai"] != 1 || counts["Burgers"] != 3 || counts["Pizza"] != 3 {
		t.Fatalf("recent cuisines = %v, want the pair once and the three latest battles", counts)
	}
}
