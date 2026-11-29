package importer

import (
	"context"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

func gphoto(name string) string {
	return buildGooglePhotoProxyURL("places/P/photos/"+name, 800)
}

func primaryURL(t *testing.T, pool *pgxpool.Pool, id string) string {
	t.Helper()
	var u *string
	if err := pool.QueryRow(context.Background(), `select primary_image_url from restaurant where id=$1`, id).Scan(&u); err != nil {
		t.Fatal(err)
	}
	if u == nil {
		return ""
	}
	return *u
}

// checkPrimary asserts the primary invariant: restaurant.primary_image_url
// names the one image marked primary, and that image is on show.
func checkPrimary(t *testing.T, pool *pgxpool.Pool, id string) {
	t.Helper()
	want := primaryURL(t, pool, id)
	n := 0
	for u, r := range images(t, pool, id) {
		if !r.primary {
			continue
		}
		n++
		if u != want || !r.selected {
			t.Fatalf("primary row %q (selected=%t) does not match primary_image_url %q", u, r.selected, want)
		}
	}
	if (want == "") != (n == 0) || n > 1 {
		t.Fatalf("%d primary rows for primary_image_url %q", n, want)
	}
}

// newPlace adds a restaurant of its own: the upsert helper always uses one place
// ID, so a second call would update the first restaurant.
func newPlace(t *testing.T, pool *pgxpool.Pool, placeID string, urls ...string) string {
	t.Helper()
	id, _, err := upsertRestaurantWithImages(context.Background(), pool, "Place "+placeID, nil, []string{"Cafe"},
		"Manama", map[string]any{"google_place_id": placeID}, urls, placeID, "place "+placeID)
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func reconcile(t *testing.T, pool *pgxpool.Pool, id string, fresh ...string) RefreshResult {
	t.Helper()
	res, err := reconcileGooglePhotos(context.Background(), pool, id, fresh)
	if err != nil {
		t.Fatal(err)
	}
	return res
}

func TestRefreshReplacesExpiredGooglePhotos(t *testing.T) {
	pool := migratedPool(t)
	id, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, gphoto("old1"), gphoto("old2"), "/assets/menu.jpg")

	res := reconcile(t, pool, id, gphoto("new1"), gphoto("new2"))

	if res.Fresh != 2 || res.Added != 2 || res.Hidden != 2 || res.NewPrimary != gphoto("new1") {
		t.Fatalf("result %+v; want 2 added, 2 hidden, new1 primary", res)
	}
	imgs := images(t, pool, id)
	for _, u := range []string{gphoto("old1"), gphoto("old2")} {
		if r, ok := imgs[u]; !ok || r.selected {
			t.Fatalf("%s: present=%t selected=%t; old photos are hidden, not deleted", u, ok, r.selected)
		}
	}
	for _, u := range []string{gphoto("new1"), gphoto("new2"), "/assets/menu.jpg"} {
		if !imgs[u].selected {
			t.Fatalf("%s should be on show", u)
		}
	}
	checkPrimary(t, pool, id)

	// Running again with the same list changes nothing.
	if again := reconcile(t, pool, id, gphoto("new1"), gphoto("new2")); again.Added != 0 || again.Hidden != 0 || again.NewPrimary != "" {
		t.Fatalf("second run %+v; want no changes", again)
	}
}

func TestRefreshKeepsNonGoogleAndCuratedPrimaries(t *testing.T) {
	pool := migratedPool(t)
	ctx := context.Background()

	bundled, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, "/assets/logo.jpg", gphoto("old"))
	if res := reconcile(t, pool, bundled, gphoto("new")); res.NewPrimary != "" || primaryURL(t, pool, bundled) != "/assets/logo.jpg" {
		t.Fatalf("a bundled primary must be kept: %+v", res)
	}
	checkPrimary(t, pool, bundled)

	curated := newPlace(t, pool, "PLACE2", gphoto("picked"), gphoto("other"))
	if _, err := pool.Exec(ctx, `update restaurant_image set is_manually_curated = true where restaurant_id=$1 and url=$2`,
		curated, gphoto("picked")); err != nil {
		t.Fatal(err)
	}
	res := reconcile(t, pool, curated, gphoto("new"))
	imgs := images(t, pool, curated)
	if res.Hidden != 1 || !imgs[gphoto("picked")].selected || imgs[gphoto("other")].selected {
		t.Fatalf("result %+v, images %+v; a hand-picked photo stays, the other goes", res, imgs)
	}
	if primaryURL(t, pool, curated) != gphoto("picked") {
		t.Fatalf("a hand-picked primary must be kept; primary is %q, result %+v", primaryURL(t, pool, curated), res)
	}
	checkPrimary(t, pool, curated)
}

func TestRefreshWithNoPhotosChangesNothing(t *testing.T) {
	pool := migratedPool(t)
	id, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, gphoto("old"))
	if res := reconcile(t, pool, id); res.Hidden != 0 || res.Added != 0 {
		t.Fatalf("result %+v; an empty list from Google must not hide anything", res)
	}
	if !images(t, pool, id)[gphoto("old")].selected {
		t.Fatal("the old photo must stay on show")
	}
}

func TestRefreshCapsPhotosOnShowAndReusesSpares(t *testing.T) {
	pool := migratedPool(t)
	ctx := context.Background()
	id, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, gphoto("old"), gphoto("spare"))
	if _, err := pool.Exec(ctx, `update restaurant_image set is_selected = false where restaurant_id=$1 and url=$2`,
		id, gphoto("spare")); err != nil {
		t.Fatal(err)
	}

	fresh := []string{gphoto("spare")}
	for _, n := range []string{"n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"} {
		fresh = append(fresh, gphoto(n))
	}
	res := reconcile(t, pool, id, fresh...)

	imgs := images(t, pool, id)
	shown := 0
	for _, r := range imgs {
		if r.selected {
			shown++
		}
	}
	if shown != maxAutoSelected || res.Added != 8 {
		t.Fatalf("%d on show, %d added; want %d on show and the rest kept as spares", shown, res.Added, maxAutoSelected)
	}
	if !imgs[gphoto("spare")].selected || res.NewPrimary != gphoto("spare") {
		t.Fatalf("a hidden photo Google lists first comes back and leads: %+v", res)
	}
	checkPrimary(t, pool, id)
}

// When kept photos fill every slot, the new primary is one of them, never a
// hidden image.
func TestRefreshPromotesAKeptPhotoWhenThereIsNoRoom(t *testing.T) {
	pool := migratedPool(t)
	urls := []string{gphoto("old")}
	for _, n := range []string{"a", "b", "c", "d", "e", "f", "g"} {
		urls = append(urls, "/assets/"+n+".jpg")
	}
	id, _ := upsert(t, pool, map[string]any{"google_place_id": "PLACE1"}, urls...)

	res := reconcile(t, pool, id, gphoto("new"))

	if res.NewPrimary != "/assets/a.jpg" || images(t, pool, id)[gphoto("new")].selected {
		t.Fatalf("result %+v; want a kept photo promoted and the new one held as a spare", res)
	}
	checkPrimary(t, pool, id)
}
