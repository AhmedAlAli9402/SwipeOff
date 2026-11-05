package db

import (
	"context"
	"net/url"
	"testing"
)

func proxyURL(photoName string) string {
	q := url.Values{}
	q.Set("name", photoName)
	q.Set("maxHeightPx", "800")
	return "/google-places/photo?" + q.Encode()
}

func TestPhotoNameFromProxyURL(t *testing.T) {
	cases := map[string]string{
		proxyURL("places/abc/photos/xyz"):                                       "places/abc/photos/xyz",
		"https://api.example.com" + proxyURL("places/abc/photos/q"):             "places/abc/photos/q",
		"/google-places/photo?name=places%2Fabc%2Fphotos%2Fxyz&maxHeightPx=800": "places/abc/photos/xyz",
		"https://cdn.example.com/a.jpg":                                         "",
		"/other?name=places%2Fabc%2Fphotos%2Fxyz":                               "",
		"/google-places/photo?maxHeightPx=800":                                  "",
	}
	for in, want := range cases {
		if got := photoNameFromProxyURL(in); got != want {
			t.Errorf("photoNameFromProxyURL(%q) = %q, want %q", in, got, want)
		}
	}
}

func selectedURLs(t *testing.T, s *Store, restaurantID string) map[string]bool {
	t.Helper()
	rows, err := s.Pool.Query(context.Background(),
		`select url, is_selected from restaurant_image where restaurant_id = $1`, restaurantID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]bool{}
	for rows.Next() {
		var u string
		var sel bool
		if err := rows.Scan(&u, &sel); err != nil {
			t.Fatal(err)
		}
		out[u] = sel
	}
	return out
}

// The photo name comes from an unauthenticated request. It was matched with
// LIKE, where `_` is a wildcard and any truncation matches as a prefix, so one
// crafted 404 could hide every photo a place had.
func TestMarkPhotoUnavailableMatchesOnlyTheExactPhoto(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	dead := proxyURL("places/P1/photos/dead_photo")
	keepA := proxyURL("places/P1/photos/alive_one")
	keepB := proxyURL("places/P1/photos/dead_photo_longer")
	id := seedRestaurant(t, store, "Exact", strptr(keepA), []repairImage{
		img("", keepA, true, true, 0),
		img("", dead, false, true, 1),
		img("", keepB, false, true, 2),
	})

	for _, probe := range []string{
		"places/P1/photos/_",
		"places/P1/photos/%",
		"places/P1/photos/dead",
		"places/P1/photos/d_ad_photo",
	} {
		got, _, err := store.MarkPhotoUnavailable(ctx, probe)
		if err != nil {
			t.Fatalf("%q: %v", probe, err)
		}
		if got != "" {
			t.Fatalf("%q matched restaurant %s; only an exact name may match", probe, got)
		}
	}
	for u, sel := range selectedURLs(t, store, id) {
		if !sel {
			t.Fatalf("crafted names hid %s", u)
		}
	}

	got, wasPrimary, err := store.MarkPhotoUnavailable(ctx, "places/P1/photos/dead_photo")
	if err != nil {
		t.Fatal(err)
	}
	if got != id || wasPrimary {
		t.Fatalf("got (%q, %v), want (%q, false)", got, wasPrimary, id)
	}
	sel := selectedURLs(t, store, id)
	if sel[dead] {
		t.Fatal("the named photo should be hidden")
	}
	if !sel[keepA] || !sel[keepB] {
		t.Fatal("only the named photo may be hidden")
	}
}

func TestMarkPhotoUnavailableReportsPrimary(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	primary := proxyURL("places/P2/photos/main")
	id := seedRestaurant(t, store, "Primary", strptr(primary), []repairImage{
		img("", primary, true, true, 0),
		img("", proxyURL("places/P2/photos/other"), false, true, 1),
	})

	got, wasPrimary, err := store.MarkPhotoUnavailable(ctx, "places/P2/photos/main")
	if err != nil {
		t.Fatal(err)
	}
	if got != id || !wasPrimary {
		t.Fatalf("got (%q, %v), want (%q, true)", got, wasPrimary, id)
	}
}

func TestIsKnownPhoto(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	if _, err := store.Pool.Exec(ctx, `
		insert into restaurant (name, primary_image_url, attributes)
		values ('Known', $1, '{"google_place_id": "PK"}')`,
		proxyURL("places/PK/photos/primary_only")); err != nil {
		t.Fatal(err)
	}
	var id string
	if err := store.Pool.QueryRow(ctx, `select id::text from restaurant where name = 'Known'`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Pool.Exec(ctx,
		`insert into restaurant_image (restaurant_id, url, is_selected) values ($1, $2, false)`,
		id, proxyURL("places/PK/photos/hidden_one")); err != nil {
		t.Fatal(err)
	}

	for name, want := range map[string]bool{
		"places/PK/photos/hidden_one":   true, // hidden rows still show in the dashboard
		"places/PK/photos/primary_only": true,
		"places/PK/photos/hidden":       false,
		"places/PK/photos/_":            false,
		"places/OTHER/photos/anything":  false,
		"not/a/photo/name":              false,
	} {
		got, err := store.IsKnownPhoto(ctx, name)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if got != want {
			t.Errorf("IsKnownPhoto(%q) = %v, want %v", name, got, want)
		}
	}
}
