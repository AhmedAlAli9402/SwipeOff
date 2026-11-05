package db

import (
	"context"
	"testing"
	"time"
)

func TestListImagesDueForCheckSkipsRecentlyVerified(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	id := seedRestaurant(t, store, "Fresh", strptr("a.jpg"), []repairImage{
		img("", "a.jpg", true, true, 0),
		img("", "b.jpg", false, true, 1),
		img("", "c.jpg", false, true, 2),
	})

	// Never checked: everything is due.
	due, err := store.ListImagesDueForCheck(ctx, id, 7*24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if len(due) != 3 {
		t.Fatalf("expected all 3 unchecked images to be due, got %d", len(due))
	}

	// Verify two of them.
	ids := []string{due[0].ID, due[1].ID}
	if err := store.MarkImagesChecked(ctx, ids); err != nil {
		t.Fatal(err)
	}
	due, err = store.ListImagesDueForCheck(ctx, id, 7*24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if len(due) != 1 {
		t.Fatalf("expected only the unverified image to remain due, got %d", len(due))
	}

	// A shorter freshness window brings them back.
	due, err = store.ListImagesDueForCheck(ctx, id, time.Nanosecond)
	if err != nil {
		t.Fatal(err)
	}
	if len(due) != 3 {
		t.Fatalf("a stale window should make everything due again, got %d", len(due))
	}
}

// The sweep deletes what it cannot verify, so images a human picked must never
// reach it.
func TestListImagesDueForCheckExcludesCurated(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	id := seedRestaurant(t, store, "Curated", strptr("a.jpg"), []repairImage{
		img("", "a.jpg", true, true, 0),
		img("", "hand-picked.jpg", false, true, 1),
	})
	if _, err := store.Pool.Exec(ctx,
		`update restaurant_image set is_manually_curated = true where url = 'hand-picked.jpg'`); err != nil {
		t.Fatal(err)
	}

	due, err := store.ListImagesDueForCheck(ctx, id, time.Nanosecond)
	if err != nil {
		t.Fatal(err)
	}
	for _, d := range due {
		if d.URL == "hand-picked.jpg" {
			t.Fatal("a curated image must never be offered to the sweep")
		}
	}
	if len(due) != 1 {
		t.Fatalf("expected only the uncurated image, got %d", len(due))
	}
}

// Never-checked images come first: they are the ones we know least about.
func TestListImagesDueForCheckOrdersUncheckedFirst(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	id := seedRestaurant(t, store, "Order", strptr("a.jpg"), []repairImage{
		img("", "a.jpg", true, true, 0),
		img("", "b.jpg", false, true, 1),
	})
	if _, err := store.Pool.Exec(ctx,
		`update restaurant_image set last_checked_at = now() - interval '30 days' where url = 'a.jpg'`); err != nil {
		t.Fatal(err)
	}

	due, err := store.ListImagesDueForCheck(ctx, id, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if len(due) != 2 || due[0].URL != "b.jpg" {
		t.Fatalf("expected the never-checked image first, got %+v", due)
	}
}

func TestPhotoRefreshStamping(t *testing.T) {
	store := migratedStore(t)
	ctx := context.Background()

	id := seedRestaurant(t, store, "Stamp", nil, nil)

	n, err := store.CountRestaurantsNeedingRefresh(ctx, 24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("a never-refreshed restaurant should need attention, got %d", n)
	}

	if err := store.MarkPhotosRefreshed(ctx, id); err != nil {
		t.Fatal(err)
	}
	n, err = store.CountRestaurantsNeedingRefresh(ctx, 24*time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	if n != 0 {
		t.Fatalf("expected nothing stale after stamping, got %d", n)
	}

	// A tighter staleness window makes it due again, which is what lets the
	// dashboard ask "what needs updating?" rather than guess.
	n, err = store.CountRestaurantsNeedingRefresh(ctx, time.Nanosecond)
	if err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("expected it to be stale again, got %d", n)
	}
}

func TestMarkImagesCheckedIgnoresAnEmptyList(t *testing.T) {
	store := migratedStore(t)
	if err := store.MarkImagesChecked(context.Background(), nil); err != nil {
		t.Fatalf("an empty list should be a no-op, got %v", err)
	}
}
