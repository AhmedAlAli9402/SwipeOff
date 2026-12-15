package db

import (
	"context"
	"testing"
)

func TestCaptionFromFileName(t *testing.T) {
	cases := []struct {
		in, want string
	}{
		{"tren--tren/Beef--Kabab.jpg", "Beef Kabab"},
		{"Beef--Kabab.jpg", "Beef Kabab"},
		{"/assets/images/restaurants/nando's/Thigh--And--Mighty.jpg", "Thigh And Mighty"},
		{"Pitas.jpg", "Pitas"},
		{"Beef--Mushroom--Platter.JPEG", "Beef Mushroom Platter"},
		// Some seed files are lower case.
		{"macdonalds/big--mac.jpg", "Big Mac"},
		{"sheesh--tawook.jpg", "Sheesh Tawook"},
		// Only the first letter is touched.
		{"Special--J.jpg", "Special J"},
		{"McFlurry--Oreo.jpg", "McFlurry Oreo"},
		// Whitespace is trimmed and collapsed, including around "--".
		{"  Greek -- Salad .jpg", "Greek Salad"},
		{"Orange----Chicken.jpg", "Orange Chicken"},
		// Single hyphens and underscores are not word separators in the seeds.
		{"Thigh-and-mighty.jpg", "Thigh-and-mighty"},
		{"fish_fillet.jpg", "Fish_fillet"},
		// Percent-encoded names, as they may appear in a URL.
		{"Quinoa%20Salad.jpg", "Quinoa Salad"},
		{`KFC\Nuggets.jpg`, "Nuggets"},
		{"no-extension", "No-extension"},
		{"شاورما--دجاج.jpg", "شاورما دجاج"},
		{"", ""},
		{".jpg", ""},
		{"--.jpg", ""},
		{"dir/", ""},
	}
	for _, c := range cases {
		if got := CaptionFromFileName(c.in); got != c.want {
			t.Errorf("CaptionFromFileName(%q) = %q, want %q", c.in, got, c.want)
		}
	}
}

func TestSeedDishCaption(t *testing.T) {
	cases := []struct {
		url    string
		want   string
		wantOK bool
	}{
		{"/assets/images/restaurants/tren--tren/Beef--Kabab.jpg", "Beef Kabab", true},
		{"/assets/images/restaurants/nando's/Pitas.jpg", "Pitas", true},
		{"/assets/images/restaurants/KFC/Chicken--Fillet.jpg?v=2", "Chicken Fillet", true},
		// A cover/logo image sits directly in restaurants/: not a dish.
		{"/assets/images/restaurants/kfc.jpg", "", false},
		{"/assets/images/restaurants/tren-tren.jpg", "", false},
		// Google Places photos are never captioned from their name.
		{"/google-places/photo?maxHeightPx=800&name=places%2FP1%2Fphotos%2FAbc", "", false},
		{"https://example.com/food/Beef--Kabab.jpg", "", false},
		{"/assets/images/movies/dune.jpg", "", false},
		// Deeper nesting is not the seed layout.
		{"/assets/images/restaurants/a/b/Dish.jpg", "", false},
		{"/assets/images/restaurants//Dish.jpg", "", false},
		{"/assets/images/restaurants/KFC/", "", false},
		{"/assets/images/restaurants/KFC/.jpg", "", false},
	}
	for _, c := range cases {
		got, ok := SeedDishCaption(c.url)
		if got != c.want || ok != c.wantOK {
			t.Errorf("SeedDishCaption(%q) = %q, %v; want %q, %v", c.url, got, ok, c.want, c.wantOK)
		}
	}
}

func TestNormalizeCaption(t *testing.T) {
	cases := []struct {
		in   string
		want *string
	}{
		{"", nil},
		{"   \t\n ", nil},
		{"Beef Kabab", strptr("Beef Kabab")},
		{"  Beef \n  Kabab  ", strptr("Beef Kabab")},
	}
	for _, c := range cases {
		got := NormalizeCaption(c.in)
		switch {
		case got == nil && c.want == nil:
		case got == nil || c.want == nil || *got != *c.want:
			t.Errorf("NormalizeCaption(%q) = %v, want %v", c.in, deref(got), deref(c.want))
		}
	}
}

func deref(s *string) any {
	if s == nil {
		return nil
	}
	return *s
}

// The backfill must fill only empty captions on seed dish images, and leave
// Google photos, cover images and admin-entered captions alone.
func TestBackfillSeedCaptions(t *testing.T) {
	store := newTestDB(t)
	ctx := context.Background()
	if _, err := store.Migrate(ctx); err != nil {
		t.Fatal(err)
	}

	var rid string
	if err := store.Pool.QueryRow(ctx,
		`insert into restaurant (name) values ('Tren Tren') returning id::text`).Scan(&rid); err != nil {
		t.Fatal(err)
	}
	type row struct {
		url     string
		caption *string
		primary bool
	}
	rows := []row{
		{"/assets/images/restaurants/tren-tren.jpg", nil, true},
		{"/assets/images/restaurants/tren--tren/Beef--Kabab.jpg", nil, false},
		{"/assets/images/restaurants/tren--tren/sheesh--tawook.jpg", strptr("  "), false},
		{"/assets/images/restaurants/tren--tren/Meat--Tikka.jpg", strptr("Chef's Tikka"), false},
		{"/google-places/photo?name=places%2FP1%2Fphotos%2FX&maxHeightPx=800", nil, false},
	}
	for i, r := range rows {
		if _, err := store.Pool.Exec(ctx, `
			insert into restaurant_image (restaurant_id, url, is_primary, sort_order, caption)
			values ($1, $2, $3, $4, $5)`, rid, r.url, r.primary, i, r.caption); err != nil {
			t.Fatal(err)
		}
	}

	n, err := BackfillSeedCaptions(ctx, store.Pool, false)
	if err != nil {
		t.Fatal(err)
	}
	if n != 2 {
		t.Fatalf("dry run counted %d, want 2", n)
	}
	if got := captionByURL(t, store, rid)[rows[1].url]; got != nil {
		t.Fatalf("dry run wrote caption %q", *got)
	}

	if n, err = BackfillSeedCaptions(ctx, store.Pool, true); err != nil || n != 2 {
		t.Fatalf("backfill = %d, %v; want 2, nil", n, err)
	}
	got := captionByURL(t, store, rid)
	want := map[string]any{
		rows[0].url: nil,
		rows[1].url: "Beef Kabab",
		rows[2].url: "Sheesh Tawook",
		rows[3].url: "Chef's Tikka",
		rows[4].url: nil,
	}
	for u, w := range want {
		if deref(got[u]) != w {
			t.Errorf("caption of %s = %v, want %v", u, deref(got[u]), w)
		}
	}

	if n, err = BackfillSeedCaptions(ctx, store.Pool, true); err != nil || n != 0 {
		t.Fatalf("second backfill = %d, %v; want 0, nil", n, err)
	}
}

// Admin edits: omitting the caption keeps it, "" clears it, and the list
// returns nil rather than "" for an uncaptioned image.
func TestAdminImageCaptionRoundTrip(t *testing.T) {
	store := newTestDB(t)
	ctx := context.Background()
	if _, err := store.Migrate(ctx); err != nil {
		t.Fatal(err)
	}
	var rid string
	if err := store.Pool.QueryRow(ctx,
		`insert into restaurant (name) values ('KFC') returning id::text`).Scan(&rid); err != nil {
		t.Fatal(err)
	}

	img, err := store.AdminAddRestaurantImage(ctx, rid, "/x/Nuggets.jpg", false, true, 0, strptr("  Hot   Nuggets "))
	if err != nil {
		t.Fatal(err)
	}
	if deref(img.Caption) != "Hot Nuggets" {
		t.Fatalf("added caption = %v, want normalised", deref(img.Caption))
	}

	// An older client that knows nothing of captions.
	if err := store.AdminUpdateRestaurantImage(ctx, img.ID, img.URL, false, true, 1, nil); err != nil {
		t.Fatal(err)
	}
	if c := onlyImage(t, store, rid).Caption; deref(c) != "Hot Nuggets" {
		t.Fatalf("caption after update without one = %v, want it kept", deref(c))
	}

	if err := store.AdminUpdateRestaurantImage(ctx, img.ID, img.URL, false, true, 1, strptr("Nuggets")); err != nil {
		t.Fatal(err)
	}
	if c := onlyImage(t, store, rid).Caption; deref(c) != "Nuggets" {
		t.Fatalf("caption = %v, want Nuggets", deref(c))
	}

	if err := store.AdminUpdateRestaurantImage(ctx, img.ID, img.URL, false, true, 1, strptr("   ")); err != nil {
		t.Fatal(err)
	}
	if c := onlyImage(t, store, rid).Caption; c != nil {
		t.Fatalf("caption = %q, want cleared to nil", *c)
	}
	selected, err := store.ListSelectedRestaurantImages(ctx, rid, 7)
	if err != nil || len(selected) != 1 || selected[0].Caption != nil {
		t.Fatalf("ListSelectedRestaurantImages = %+v, %v; want one uncaptioned image", selected, err)
	}
}

func onlyImage(t *testing.T, s *Store, restaurantID string) AdminRestaurantImage {
	t.Helper()
	imgs, err := s.AdminListRestaurantImages(context.Background(), restaurantID)
	if err != nil {
		t.Fatal(err)
	}
	if len(imgs) != 1 {
		t.Fatalf("got %d images, want 1", len(imgs))
	}
	return imgs[0]
}

func captionByURL(t *testing.T, s *Store, restaurantID string) map[string]*string {
	t.Helper()
	rows, err := s.Pool.Query(context.Background(),
		`select url, caption from restaurant_image where restaurant_id = $1`, restaurantID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	out := map[string]*string{}
	for rows.Next() {
		var u string
		var c *string
		if err := rows.Scan(&u, &c); err != nil {
			t.Fatal(err)
		}
		out[u] = c
	}
	return out
}
