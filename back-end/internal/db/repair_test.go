package db

import (
	"context"
	"testing"
)

// ---- pure decision tests (no database needed) ----

func img(id, url string, primary, selected bool, order int) repairImage {
	return repairImage{id: id, url: url, isPrimary: primary, isSelected: selected, sortOrder: order}
}

func strptr(s string) *string { return &s }

func TestDiagnoseHealthyRestaurantIsLeftAlone(t *testing.T) {
	images := []repairImage{
		img("1", "a.jpg", true, true, 0),
		img("2", "b.jpg", false, true, 1),
	}
	desired, faults := diagnosePrimary(strptr("a.jpg"), images)
	if faults != 0 {
		t.Fatalf("expected no faults, got %b", faults)
	}
	if desired == nil || desired.id != "1" {
		t.Fatalf("expected the existing primary to be kept")
	}
}

// The classifier bug: primary_image_url names a deleted logo, and the flag sits
// on the first food image instead.
func TestDiagnoseDanglingPrimaryPromotesBestSurvivor(t *testing.T) {
	images := []repairImage{
		img("2", "food1.jpg", true, true, 0),
		img("3", "food2.jpg", false, true, 1),
	}
	desired, faults := diagnosePrimary(strptr("deleted-logo.jpg"), images)

	if faults&faultDangling == 0 {
		t.Fatal("expected the dangling primary to be reported")
	}
	if desired == nil || desired.id != "2" {
		t.Fatalf("expected the flagged survivor to be promoted, got %+v", desired)
	}
}

func TestDiagnoseDanglingPrimaryWithNothingFlagged(t *testing.T) {
	images := []repairImage{
		img("3", "food2.jpg", false, true, 5),
		img("2", "food1.jpg", false, true, 1),
	}
	desired, faults := diagnosePrimary(strptr("gone.jpg"), images)

	if faults&faultDangling == 0 || faults&faultNoneFlagged == 0 {
		t.Fatalf("expected dangling and none-flagged, got %b", faults)
	}
	if desired == nil || desired.id != "2" {
		t.Fatalf("expected the lowest sort_order to win, got %+v", desired)
	}
}

func TestDiagnoseFlagOnTheWrongRow(t *testing.T) {
	images := []repairImage{
		img("1", "a.jpg", false, true, 0),
		img("2", "b.jpg", true, true, 1),
	}
	desired, faults := diagnosePrimary(strptr("a.jpg"), images)

	if faults&faultFlagDisagreed == 0 {
		t.Fatalf("expected a flag disagreement, got %b", faults)
	}
	if desired.id != "1" {
		t.Fatal("the url named by the restaurant should win over the stray flag")
	}
}

func TestDiagnoseMultipleFlaggedRows(t *testing.T) {
	images := []repairImage{
		img("1", "a.jpg", true, true, 0),
		img("2", "b.jpg", true, true, 1),
	}
	_, faults := diagnosePrimary(strptr("a.jpg"), images)
	if faults&faultMultiplePrimary == 0 {
		t.Fatalf("expected multiple primaries to be reported, got %b", faults)
	}
}

// is_primary must imply is_selected, or the app will not serve the card image.
// A hidden row was taken out of circulation on purpose, so the fix is to
// promote a visible one, never to un-hide it.
func TestDiagnoseHiddenPrimary(t *testing.T) {
	images := []repairImage{
		img("1", "a.jpg", true, false, 0),
		img("2", "b.jpg", false, true, 1),
	}
	desired, faults := diagnosePrimary(strptr("a.jpg"), images)
	if faults&faultPrimaryUnselected == 0 {
		t.Fatalf("expected a hidden primary to be reported, got %b", faults)
	}
	if desired == nil || desired.id != "2" {
		t.Fatalf("expected the visible image to be promoted, got %+v", desired)
	}
}

func TestDiagnoseAllImagesHiddenClearsPrimary(t *testing.T) {
	images := []repairImage{
		img("1", "a.jpg", true, false, 0),
		img("2", "b.jpg", false, false, 1),
	}
	desired, faults := diagnosePrimary(strptr("a.jpg"), images)
	if desired != nil {
		t.Fatalf("no image is visible, so none may become primary; got %+v", desired)
	}
	if faults&faultPrimaryUnselected == 0 {
		t.Fatalf("expected the hidden primary to be reported, got %b", faults)
	}
}

// The fallback used to take the first row by sort order whether or not it was
// hidden.
func TestDiagnoseFallbackSkipsHiddenRows(t *testing.T) {
	images := []repairImage{
		img("1", "dead.jpg", false, false, 0),
		img("2", "ok.jpg", false, true, 1),
	}
	desired, _ := diagnosePrimary(strptr("gone.jpg"), images)
	if desired == nil || desired.id != "2" {
		t.Fatalf("expected the first visible image, got %+v", desired)
	}
}

func TestDiagnoseNoImagesLeft(t *testing.T) {
	desired, faults := diagnosePrimary(strptr("gone.jpg"), nil)
	if faults&faultNoImages == 0 {
		t.Fatalf("expected no-images to be reported, got %b", faults)
	}
	if desired != nil {
		t.Fatal("expected the primary to be cleared")
	}
	// A restaurant that never had images is not a fault.
	if _, faults := diagnosePrimary(nil, nil); faults != 0 {
		t.Fatalf("an image-less restaurant with no primary is fine, got %b", faults)
	}
}

// Nothing constrains (restaurant_id, url), so the same URL can appear twice.
func TestDiagnosePrefersLowestSortOrderAmongDuplicateURLs(t *testing.T) {
	images := []repairImage{
		img("9", "a.jpg", false, true, 7),
		img("1", "a.jpg", false, true, 2),
	}
	desired, _ := diagnosePrimary(strptr("a.jpg"), images)
	if desired.id != "1" {
		t.Fatalf("expected the lowest sort_order duplicate, got %s", desired.id)
	}
}

// ---- integration tests against a real database ----

func seedRestaurant(t *testing.T, s *Store, name string, primary *string, images []repairImage) string {
	t.Helper()
	ctx := context.Background()
	var id string
	if err := s.Pool.QueryRow(ctx,
		`insert into restaurant (name, primary_image_url) values ($1, $2) returning id::text`,
		name, primary).Scan(&id); err != nil {
		t.Fatalf("insert restaurant: %v", err)
	}
	for _, im := range images {
		if _, err := s.Pool.Exec(ctx,
			`insert into restaurant_image (restaurant_id, url, is_primary, is_selected, sort_order)
			 values ($1, $2, $3, $4, $5)`,
			id, im.url, im.isPrimary, im.isSelected, im.sortOrder); err != nil {
			t.Fatalf("insert image: %v", err)
		}
	}
	return id
}

// checkInvariants asserts the properties the rest of the code depends on.
func checkInvariants(t *testing.T, s *Store, restaurantID string) {
	t.Helper()
	ctx := context.Background()

	var primaryURL *string
	if err := s.Pool.QueryRow(ctx, `select primary_image_url from restaurant where id = $1`, restaurantID).Scan(&primaryURL); err != nil {
		t.Fatal(err)
	}
	rows, err := s.Pool.Query(ctx,
		`select url, is_primary, is_selected from restaurant_image where restaurant_id = $1`, restaurantID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()

	flagged, total, selected := 0, 0, 0
	var flaggedURL string
	var flaggedSelected bool
	for rows.Next() {
		var url string
		var isPrimary, isSelected bool
		if err := rows.Scan(&url, &isPrimary, &isSelected); err != nil {
			t.Fatal(err)
		}
		total++
		if isSelected {
			selected++
		}
		if isPrimary {
			flagged++
			flaggedURL, flaggedSelected = url, isSelected
		}
	}

	if total == 0 || selected == 0 {
		if primaryURL != nil {
			t.Fatalf("restaurant with no visible images should have a null primary, got %q", *primaryURL)
		}
		if flagged != 0 {
			t.Fatalf("restaurant with no visible images should flag none, got %d", flagged)
		}
		return
	}
	if flagged != 1 {
		t.Fatalf("expected exactly one is_primary row, got %d", flagged)
	}
	if primaryURL == nil || *primaryURL != flaggedURL {
		t.Fatalf("primary_image_url (%v) does not match the flagged row (%q)", primaryURL, flaggedURL)
	}
	if !flaggedSelected {
		t.Fatal("the primary row must be is_selected")
	}
}

func migratedStore(t *testing.T) *Store {
	t.Helper()
	store := newTestDB(t)
	if _, err := store.Migrate(context.Background()); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	return store
}

// A dry run must report the damage without touching anything.
func TestRepairDryRunChangesNothing(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	id := seedRestaurant(t, store, "Damaged", strptr("deleted-logo.jpg"), []repairImage{
		img("", "food1.jpg", true, true, 0),
		img("", "food2.jpg", false, true, 1),
	})

	report, err := store.RepairPrimaryImages(ctx, false)
	if err != nil {
		t.Fatalf("dry run: %v", err)
	}
	if report.Repaired != 1 || report.DanglingPrimary != 1 {
		t.Fatalf("expected one dangling repair to be reported, got %+v", report)
	}
	if report.Applied {
		t.Fatal("a dry run must not report itself as applied")
	}

	var primaryURL string
	if err := store.Pool.QueryRow(ctx, `select primary_image_url from restaurant where id = $1`, id).Scan(&primaryURL); err != nil {
		t.Fatal(err)
	}
	if primaryURL != "deleted-logo.jpg" {
		t.Fatalf("a dry run must not write, but primary is now %q", primaryURL)
	}
}

func TestRepairFixesEveryFaultShape(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	dangling := seedRestaurant(t, store, "Dangling", strptr("deleted-logo.jpg"), []repairImage{
		img("", "food1.jpg", true, true, 0),
		img("", "food2.jpg", false, true, 1),
	})
	wrongFlag := seedRestaurant(t, store, "WrongFlag", strptr("a.jpg"), []repairImage{
		img("", "a.jpg", false, true, 0),
		img("", "b.jpg", true, true, 1),
	})
	several := seedRestaurant(t, store, "Several", strptr("a.jpg"), []repairImage{
		img("", "a.jpg", true, true, 0),
		img("", "b.jpg", true, true, 1),
	})
	hidden := seedRestaurant(t, store, "Hidden", strptr("a.jpg"), []repairImage{
		img("", "a.jpg", true, false, 0),
		img("", "b.jpg", false, true, 1),
	})
	orphaned := seedRestaurant(t, store, "Orphaned", strptr("gone.jpg"), nil)
	healthy := seedRestaurant(t, store, "Healthy", strptr("a.jpg"), []repairImage{
		img("", "a.jpg", true, true, 0),
		img("", "b.jpg", false, true, 1),
	})

	report, err := store.RepairPrimaryImages(ctx, true)
	if err != nil {
		t.Fatalf("repair: %v", err)
	}
	t.Logf("\n%s", report)

	if report.Restaurants != 6 {
		t.Fatalf("expected 6 restaurants examined, got %d", report.Restaurants)
	}
	if report.Healthy != 1 || report.Repaired != 5 {
		t.Fatalf("expected 1 healthy and 5 repaired, got %+v", report)
	}
	for name, got := range map[string]int{
		"dangling": report.DanglingPrimary, "wrong flag": report.FlagDisagreed,
		"several": report.MultiplePrimary, "hidden": report.PrimaryUnselected,
		"no images": report.NoImagesLeft,
	} {
		if got != 1 {
			t.Errorf("expected one %s fault, got %d", name, got)
		}
	}

	for _, id := range []string{dangling, wrongFlag, several, hidden, orphaned, healthy} {
		checkInvariants(t, store, id)
	}

	// The hidden primary was replaced, not un-hidden: it is a photo Google
	// stopped serving.
	var deadSelected bool
	var hiddenPrimary string
	if err := store.Pool.QueryRow(ctx, `
		select i.is_selected, r.primary_image_url from restaurant r
		join restaurant_image i on i.restaurant_id = r.id and i.url = 'a.jpg'
		where r.id = $1`, hidden).Scan(&deadSelected, &hiddenPrimary); err != nil {
		t.Fatal(err)
	}
	if deadSelected || hiddenPrimary != "b.jpg" {
		t.Fatalf("hidden photo selected=%v, primary=%q; want it left hidden and b.jpg promoted", deadSelected, hiddenPrimary)
	}

	// The damaged restaurant should now point at a surviving image.
	var url string
	if err := store.Pool.QueryRow(ctx, `select primary_image_url from restaurant where id = $1`, dangling).Scan(&url); err != nil {
		t.Fatal(err)
	}
	if url != "food1.jpg" {
		t.Fatalf("expected the flagged survivor to be promoted, got %q", url)
	}
}

// A healthy restaurant must come through byte-for-byte unchanged, so running
// the repair is safe even when nothing is wrong.
func TestRepairLeavesHealthyDataUntouched(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	id := seedRestaurant(t, store, "Healthy", strptr("b.jpg"), []repairImage{
		img("", "a.jpg", false, true, 0),
		img("", "b.jpg", true, true, 1),
		img("", "c.jpg", false, false, 2),
	})

	before := imageSnapshot(t, store, id)
	report, err := store.RepairPrimaryImages(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	if report.Repaired != 0 {
		t.Fatalf("healthy data should need no repair, got %+v", report)
	}
	if after := imageSnapshot(t, store, id); after != before {
		t.Fatalf("healthy data was modified:\n before %s\n after  %s", before, after)
	}
}

// Running it twice must be a no-op the second time.
func TestRepairIsIdempotent(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	seedRestaurant(t, store, "Damaged", strptr("deleted-logo.jpg"), []repairImage{
		img("", "food1.jpg", true, true, 0),
	})

	if _, err := store.RepairPrimaryImages(ctx, true); err != nil {
		t.Fatal(err)
	}
	second, err := store.RepairPrimaryImages(ctx, true)
	if err != nil {
		t.Fatal(err)
	}
	if second.Repaired != 0 {
		t.Fatalf("second run should find nothing to do, got %+v", second)
	}
}

func imageSnapshot(t *testing.T, s *Store, restaurantID string) string {
	t.Helper()
	var out string
	rows, err := s.Pool.Query(context.Background(),
		`select url, is_primary, is_selected, sort_order from restaurant_image
		 where restaurant_id = $1 order by sort_order`, restaurantID)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()
	for rows.Next() {
		var url string
		var p, s2 bool
		var o int
		if err := rows.Scan(&url, &p, &s2, &o); err != nil {
			t.Fatal(err)
		}
		out += url + "|"
		if p {
			out += "P"
		}
		if s2 {
			out += "S"
		}
		out += " "
	}
	var primary *string
	if err := s.Pool.QueryRow(context.Background(),
		`select primary_image_url from restaurant where id = $1`, restaurantID).Scan(&primary); err != nil {
		t.Fatal(err)
	}
	if primary != nil {
		out += "primary=" + *primary
	}
	return out
}
