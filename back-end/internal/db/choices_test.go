package db

import (
	"context"
	"sort"
	"testing"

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

func TestUnseenChoicesSkipsSeenAndExcluded(t *testing.T) {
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

	got, err := store.UnseenChoices(ctx, session, types.DomainRestaurants, a, 10)
	if err != nil {
		t.Fatal(err)
	}
	want := []string{c, d}
	sort.Strings(want)
	if ids := choiceIDs(got); len(ids) != 2 || ids[0] != want[0] || ids[1] != want[1] {
		t.Fatalf("got %v, want %v", ids, want)
	}

	if limited, err := store.UnseenChoices(ctx, session, types.DomainRestaurants, a, 1); err != nil || len(limited) != 1 {
		t.Fatalf("limit 1: got %d items, err %v", len(limited), err)
	}
	if movies, err := store.UnseenChoices(ctx, session, types.DomainMovies, a, 10); err != nil || len(movies) != 0 {
		t.Fatalf("movies: got %d items, err %v", len(movies), err)
	}
	if _, err := store.UnseenChoices(ctx, session, types.Domain("books"), a, 10); err == nil {
		t.Fatal("unknown domain: want an error")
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

func TestRestaurantCuisineHistory(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	burger := seedCuisineRestaurant(t, store, "burger", "$", "Burgers")
	sushi := seedCuisineRestaurant(t, store, "sushi", "$", "Sushi")
	pizza := seedCuisineRestaurant(t, store, "pizza", "$", "Pizza")
	session := seedSession(t, store).ID

	if _, err := store.Pool.Exec(ctx, `
		insert into battle_vote (session_id, domain, left_item_id, right_item_id, winner_item_id, decided_at)
		values ($1, 'restaurants', $2, $3, $2, now() - interval '1 minute'),
		       ($1, 'restaurants', $2, $4, $4, now())
	`, session, burger, sushi, pizza); err != nil {
		t.Fatal(err)
	}
	recent, err := store.RecentRestaurantCuisines(ctx, session, 1)
	if err != nil {
		t.Fatal(err)
	}
	if len(recent) != 2 {
		t.Fatalf("last battle: got %v, want burger and pizza", recent)
	}
	for _, cuisines := range recent {
		if len(cuisines) != 1 || (cuisines[0] != "Burgers" && cuisines[0] != "Pizza") {
			t.Fatalf("last battle: got %v, want burger and pizza", recent)
		}
	}

	for _, id := range []string{burger, sushi} {
		if err := store.MarkSeen(ctx, session, types.DomainRestaurants, id); err != nil {
			t.Fatal(err)
		}
	}
	seen, err := store.SeenRestaurantCuisines(ctx, session)
	if err != nil {
		t.Fatal(err)
	}
	if len(seen) != 2 {
		t.Fatalf("seen: got %v, want two restaurants", seen)
	}
}
