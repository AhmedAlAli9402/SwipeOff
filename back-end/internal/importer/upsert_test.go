package importer

import (
	"context"
	"fmt"
	"net/url"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"leftOrRight/internal/db"
)

// migratedPool creates a scratch database on TEST_DATABASE_URL, migrates it and
// drops it afterwards. Skips when no server is configured, like the db tests.
func migratedPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	base := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if base == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping importer integration tests")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	name := fmt.Sprintf("lor_imp_%d_%d", os.Getpid(), time.Now().UnixNano())
	if _, err := admin.Exec(ctx, "create database "+name); err != nil {
		t.Fatal(err)
	}
	u, err := url.Parse(base)
	if err != nil {
		t.Fatal(err)
	}
	u.Path = "/" + name
	store, err := db.New(ctx, u.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		store.Close()
		if a, err := pgxpool.New(context.Background(), base); err == nil {
			_, _ = a.Exec(context.Background(), "drop database if exists "+name+" with (force)")
			a.Close()
		}
	})
	if _, err := store.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	var current string
	if err := store.Pool.QueryRow(ctx, "select current_database()").Scan(&current); err != nil || current != name {
		t.Fatalf("connected to %q, want scratch database %q (%v)", current, name, err)
	}
	return store.Pool
}

type imageRow struct {
	primary, selected, curated bool
	order                      int
}

func images(t *testing.T, pool *pgxpool.Pool, restaurantID string) map[string]imageRow {
	t.Helper()
	rows, err := pool.Query(context.Background(), `
		select url, is_primary, is_selected, is_manually_curated, sort_order
		from restaurant_image where restaurant_id = $1`, restaurantID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]imageRow{}
	for rows.Next() {
		var u string
		var r imageRow
		if err := rows.Scan(&u, &r.primary, &r.selected, &r.curated, &r.order); err != nil {
			t.Fatal(err)
		}
		out[u] = r
	}
	return out
}

func upsert(t *testing.T, pool *pgxpool.Pool, attrs map[string]any, urls ...string) (string, int) {
	t.Helper()
	id, saved, err := upsertRestaurantWithImages(context.Background(), pool,
		"Test Place", nil, []string{"Cafe"}, "Manama", attrs, urls, "PLACE1", "test place")
	if err != nil {
		t.Fatal(err)
	}
	return id, saved
}

func TestUpsertNewRestaurantPicksFirstPhotoAsPrimary(t *testing.T) {
	pool := migratedPool(t)
	id, saved := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, "a", "b", "a", "c")

	if saved != 3 {
		t.Fatalf("saved %d, want 3 distinct images", saved)
	}
	imgs := images(t, pool, id)
	if !imgs["a"].primary || imgs["b"].primary || imgs["c"].primary {
		t.Fatalf("the first photo should be the only primary: %+v", imgs)
	}
	var primary string
	_ = pool.QueryRow(context.Background(), `select primary_image_url from restaurant where id=$1`, id).Scan(&primary)
	if primary != "a" {
		t.Fatalf("primary_image_url = %q, want a", primary)
	}
}

// A re-import deleted every image of a matched restaurant: curated picks were
// lost, hidden dead photos came back, and other tools' attributes were wiped.
func TestReimportKeepsWhatIsAlreadyThere(t *testing.T) {
	pool := migratedPool(t)
	ctx := context.Background()
	id, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1", "rating": 4.0}, "a", "b", "c")

	// What the rest of the system does to a restaurant between imports.
	for _, q := range []string{
		`update restaurant_image set is_manually_curated = true where url = 'c'`,
		`update restaurant_image set is_selected = false where url = 'b'`, // Google said it's gone
		`update restaurant set attributes = attributes || '{"photo_classification": {"x": 1}}' where id = '` + id + `'`,
	} {
		if _, err := pool.Exec(ctx, q); err != nil {
			t.Fatal(err)
		}
	}

	_, saved := upsert(t, pool, map[string]any{"google_place_id": "PLACE1", "rating": 4.5}, "b", "d")
	if saved != 1 {
		t.Fatalf("saved %d, want only the one new image", saved)
	}

	imgs := images(t, pool, id)
	if len(imgs) != 4 {
		t.Fatalf("want a, b, c and the new d; got %v", imgs)
	}
	if !imgs["c"].curated {
		t.Fatal("the curated flag was lost")
	}
	if imgs["b"].selected {
		t.Fatal("a photo hidden as dead was brought back")
	}
	if !imgs["a"].primary {
		t.Fatal("the existing primary should stay primary")
	}
	if imgs["d"].order <= imgs["c"].order {
		t.Fatalf("new images go after existing ones: %+v", imgs)
	}

	var rating float64
	var hasClassification bool
	if err := pool.QueryRow(ctx, `
		select (attributes->>'rating')::float, attributes ? 'photo_classification'
		from restaurant where id = $1`, id).Scan(&rating, &hasClassification); err != nil {
		t.Fatal(err)
	}
	if rating != 4.5 {
		t.Fatalf("fresh import data should still win: rating=%v", rating)
	}
	if !hasClassification {
		t.Fatal("photo_classification was wiped by the re-import")
	}
}

// A restaurant whose primary was hidden as dead gets a selected replacement.
func TestReimportReplacesAHiddenPrimary(t *testing.T) {
	pool := migratedPool(t)
	id, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, "a", "b")
	if _, err := pool.Exec(context.Background(),
		`update restaurant_image set is_selected = false where url = 'a'`); err != nil {
		t.Fatal(err)
	}

	upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, "c")

	imgs := images(t, pool, id)
	if imgs["a"].primary || !imgs["b"].primary {
		t.Fatalf("the next selected image should be promoted: %+v", imgs)
	}
}

func fakeFetch(calls *int, urls ...string) func(int) ([]string, error) {
	return func(int) ([]string, error) { *calls++; return urls, nil }
}

// Photos Google stopped serving stay as hidden rows. Counting only total rows,
// a restaurant whose photos had all died looked full and was never refilled.
func TestAppendImagesRefillsWhenEverythingIsHidden(t *testing.T) {
	pool := migratedPool(t)
	ctx := context.Background()
	id, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, "a", "b", "c", "d", "e", "f")
	if _, err := pool.Exec(ctx, `update restaurant_image set is_selected = false where restaurant_id = $1`, id); err != nil {
		t.Fatal(err)
	}

	calls := 0
	added, err := appendImages(ctx, pool, id, 5, fakeFetch(&calls, "a", "n1", "n2", "n3", "n4", "n5", "n6"))
	if err != nil {
		t.Fatal(err)
	}
	if added != MinVisibleImages {
		t.Fatalf("added %d, want %d visible replacements", added, MinVisibleImages)
	}
	imgs := images(t, pool, id)
	if imgs["a"].selected {
		t.Fatal("an existing hidden photo must not be re-added or re-shown")
	}
	visible := 0
	for _, r := range imgs {
		if r.selected {
			visible++
		}
	}
	if visible != MinVisibleImages {
		t.Fatalf("%d visible, want %d", visible, MinVisibleImages)
	}
	var refreshed bool
	_ = pool.QueryRow(ctx, `select photos_refreshed_at is not null from restaurant where id = $1`, id).Scan(&refreshed)
	if !refreshed {
		t.Fatal("photos_refreshed_at should be stamped")
	}
}

func TestAppendImagesSkipsGoogleWhenNothingIsNeeded(t *testing.T) {
	pool := migratedPool(t)
	id, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, "a", "b", "c", "d", "e")

	calls := 0
	added, err := appendImages(context.Background(), pool, id, 5, fakeFetch(&calls, "x"))
	if err != nil {
		t.Fatal(err)
	}
	if added != 0 || calls != 0 {
		t.Fatalf("added=%d fetches=%d; a full restaurant must not cost a Place Details call", added, calls)
	}
}

// Concurrent refreshes used to both decide the same images were missing and
// race on sort_order.
func TestConcurrentAppendsDoNotOverfill(t *testing.T) {
	pool := migratedPool(t)
	id, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, "a")

	errs := make(chan error, 4)
	for i := 0; i < 4; i++ {
		go func(i int) {
			urls := []string{}
			for j := 0; j < 10; j++ {
				urls = append(urls, fmt.Sprintf("g%d-%d", i, j))
			}
			calls := 0
			_, err := appendImages(context.Background(), pool, id, 5, fakeFetch(&calls, urls...))
			errs <- err
		}(i)
	}
	for i := 0; i < 4; i++ {
		if err := <-errs; err != nil {
			t.Fatal(err)
		}
	}
	imgs := images(t, pool, id)
	if len(imgs) != 5 {
		t.Fatalf("4 concurrent refreshes to a target of 5 left %d images", len(imgs))
	}
	orders := map[int]bool{}
	for _, r := range imgs {
		if orders[r.order] {
			t.Fatalf("duplicate sort_order %d: %+v", r.order, imgs)
		}
		orders[r.order] = true
	}
}
