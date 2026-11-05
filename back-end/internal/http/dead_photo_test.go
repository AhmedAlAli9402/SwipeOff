package httpapi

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

// migratedStore creates a scratch database on TEST_DATABASE_URL, migrates it and
// drops it afterwards. Skips when no server is configured, like the db tests.
func migratedStore(t *testing.T) *db.Store {
	t.Helper()
	base := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if base == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping dead photo integration tests")
	}
	ctx := context.Background()
	admin, err := pgxpool.New(ctx, base)
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close()
	name := fmt.Sprintf("lor_http_%d_%d", os.Getpid(), time.Now().UnixNano())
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
	return store
}

func photoURL(photo string) string {
	return "/google-places/photo?name=" + url.QueryEscape("places/P1/photos/"+photo) + "&maxHeightPx=800"
}

type photo struct {
	name              string
	primary, selected bool
}

// seed stores a restaurant on place P1 with the given photos, in sort order.
func seed(t *testing.T, store *db.Store, photos ...photo) string {
	t.Helper()
	ctx := context.Background()
	var primary *string
	for _, p := range photos {
		if p.primary {
			u := photoURL(p.name)
			primary = &u
		}
	}
	var id string
	if err := store.Pool.QueryRow(ctx, `
		insert into restaurant (name, primary_image_url, attributes)
		values ('Test', $1, '{"google_place_id": "P1"}') returning id::text`, primary).Scan(&id); err != nil {
		t.Fatal(err)
	}
	for i, p := range photos {
		addPhoto(t, store, id, p, i)
	}
	return id
}

func addPhoto(t *testing.T, store *db.Store, restaurantID string, p photo, order int) {
	t.Helper()
	if _, err := store.Pool.Exec(context.Background(), `
		insert into restaurant_image (restaurant_id, url, is_primary, is_selected, sort_order)
		values ($1, $2, $3, $4, $5)`, restaurantID, photoURL(p.name), p.primary, p.selected, order); err != nil {
		t.Fatal(err)
	}
}

type photoState struct {
	primary, selected bool
}

func photoStates(t *testing.T, store *db.Store, restaurantID string) (string, map[string]photoState) {
	t.Helper()
	ctx := context.Background()
	var primary *string
	if err := store.Pool.QueryRow(ctx, `select primary_image_url from restaurant where id = $1`, restaurantID).Scan(&primary); err != nil {
		t.Fatal(err)
	}
	rows, err := store.Pool.Query(ctx, `select url, is_primary, is_selected from restaurant_image where restaurant_id = $1`, restaurantID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	states := map[string]photoState{}
	for rows.Next() {
		var u string
		var s photoState
		if err := rows.Scan(&u, &s.primary, &s.selected); err != nil {
			t.Fatal(err)
		}
		states[u] = s
	}
	if primary == nil {
		return "", states
	}
	return *primary, states
}

// fakeRefill stands in for Place Details: it counts calls and adds the photos
// it is given as visible images.
func fakeRefill(store *db.Store, calls *int, names ...string) func(context.Context, string, string) (int, error) {
	return func(ctx context.Context, restaurantID, placeID string) (int, error) {
		*calls++
		for i, n := range names {
			if _, err := store.Pool.Exec(ctx, `
				insert into restaurant_image (restaurant_id, url, is_selected, sort_order)
				values ($1, $2, true, $3)`, restaurantID, photoURL(n), 100+i); err != nil {
				return 0, err
			}
		}
		return len(names), nil
	}
}

func deadPhotoServer(store *db.Store) *Server {
	return &Server{store: store, photoRefills: newRecentSet(time.Hour)}
}

// Replacing a dead primary used to fall back to the first image by sort_order,
// hidden or not: usually the dead photo itself, which was then switched back on.
func TestDeadPrimaryIsReplacedByAVisiblePhoto(t *testing.T) {
	store := migratedStore(t)
	id := seed(t, store,
		photo{"dead", true, true},
		photo{"spare", false, false},
		photo{"good", false, true},
	)

	deadPhotoServer(store).handleDeadPhoto(context.Background(), "places/P1/photos/dead")

	primary, states := photoStates(t, store, id)
	if primary != photoURL("good") || !states[photoURL("good")].primary {
		t.Fatalf("primary = %q, want the visible photo", primary)
	}
	if states[photoURL("dead")].selected || states[photoURL("dead")].primary {
		t.Fatal("the dead photo was put back on show")
	}
	if states[photoURL("spare")].selected {
		t.Fatal("a hidden photo was put back on show")
	}
}

// A restaurant whose last photo died used to stay blank until someone ran
// fix-images.
func TestLastPhotoDyingRefillsTheRestaurantOnce(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	id := seed(t, store, photo{"only", true, true})

	srv := deadPhotoServer(store)
	calls := 0
	srv.refillPhotos = fakeRefill(store, &calls, "new1", "new2")

	srv.handleDeadPhoto(ctx, "places/P1/photos/only")

	if calls != 1 {
		t.Fatalf("refilled %d times, want 1", calls)
	}
	primary, states := photoStates(t, store, id)
	if primary != photoURL("new1") || !states[photoURL("new1")].primary {
		t.Fatalf("primary = %q, want the first new photo", primary)
	}
	if states[photoURL("only")].selected {
		t.Fatal("the dead photo was put back on show")
	}

	// Still short of photos, but Google was asked today already.
	srv.handleDeadPhoto(ctx, "places/P1/photos/new2")
	if calls != 1 {
		t.Fatalf("refilled %d times within the window, want 1", calls)
	}
}

func TestNoRefillWhileEnoughPhotosRemain(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()
	id := seed(t, store,
		photo{"a", true, true}, photo{"b", false, true}, photo{"c", false, true},
		photo{"d", false, true}, photo{"e", false, true}, photo{"f", false, true},
	)

	srv := deadPhotoServer(store)
	calls := 0
	srv.refillPhotos = fakeRefill(store, &calls, "new1")

	srv.handleDeadPhoto(ctx, "places/P1/photos/f")
	if calls != 0 {
		t.Fatal("a restaurant with enough photos must not cost a Place Details call")
	}

	// That death must not have used up the day's refill.
	srv.handleDeadPhoto(ctx, "places/P1/photos/e")
	if calls != 1 {
		t.Fatalf("refilled %d times once short, want 1", calls)
	}
	if _, states := photoStates(t, store, id); !states[photoURL("new1")].selected {
		t.Fatal("the refill was not stored")
	}
}

func TestPlaceIDFromPhotoName(t *testing.T) {
	for name, want := range map[string]string{
		"places/ChIJabc/photos/Xyz": "ChIJabc",
		"places/ChIJabc":            "",
		"places/a/photos/b/media":   "",
		"other/a/photos/b":          "",
	} {
		if got := placeIDFromPhotoName(name); got != want {
			t.Errorf("placeIDFromPhotoName(%q) = %q, want %q", name, got, want)
		}
	}
}
