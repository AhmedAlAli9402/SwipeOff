package db

import (
	"context"
	"fmt"
	"sort"

	"github.com/jackc/pgx/v5"
)

// PrimaryImageReport summarises what a repair run found and did.
type PrimaryImageReport struct {
	Restaurants int // restaurants examined
	Healthy     int // already consistent, left alone

	// Faults found. A restaurant can exhibit more than one.
	DanglingPrimary   int // primary_image_url named a row that does not exist
	FlagDisagreed     int // the is_primary row was not the one named by the restaurant
	MultiplePrimary   int // more than one row flagged is_primary
	PrimaryUnselected int // the primary row was hidden from the app
	NoPrimaryFlagged  int // images exist but none was flagged
	NoImagesLeft      int // primary named something, but no images remain

	Repaired int  // restaurants changed (or that would change, in a dry run)
	Applied  bool // false for a dry run
}

func (r PrimaryImageReport) String() string {
	return fmt.Sprintf(
		"examined %d restaurants: %d healthy, %d repaired\n"+
			"  dangling primary_image_url : %d\n"+
			"  is_primary on a wrong row  : %d\n"+
			"  several rows flagged       : %d\n"+
			"  primary hidden from the app: %d\n"+
			"  images but none flagged    : %d\n"+
			"  no images left             : %d",
		r.Restaurants, r.Healthy, r.Repaired,
		r.DanglingPrimary, r.FlagDisagreed, r.MultiplePrimary,
		r.PrimaryUnselected, r.NoPrimaryFlagged, r.NoImagesLeft)
}

type repairImage struct {
	id         string
	url        string
	isPrimary  bool
	isSelected bool
	sortOrder  int
}

// RepairPrimaryImages restores the primary-image invariants the rest of the
// code relies on:
//
//   - exactly one restaurant_image row per restaurant has is_primary
//   - that row's url equals restaurant.primary_image_url
//   - a primary row is always is_selected
//
// The photo classifier used to delete every image row and reinsert only the
// food images, dropping the row for a logo or signage primary it had just
// chosen. That left restaurant.primary_image_url naming an image that no longer
// existed, while a different row carried the is_primary flag. The classifier is
// fixed, but rows damaged before that stay damaged: /admin/fix-images cannot
// see the fault, because it iterates the rows that exist and a dangling primary
// is not one of them.
//
// The original primary is unrecoverable — it was deleted — so the best
// surviving image is promoted instead, using the same order promoteNewPrimary
// falls back to. Re-running the classifier afterwards will pick a better one.
//
// Everything happens in a single transaction, so a failure leaves the database
// untouched rather than half-repaired. With apply=false nothing is written and
// the report describes what would change.
func (s *Store) RepairPrimaryImages(ctx context.Context, apply bool) (PrimaryImageReport, error) {
	report := PrimaryImageReport{Applied: apply}

	tx, err := s.Pool.Begin(ctx)
	if err != nil {
		return report, fmt.Errorf("begin: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	rows, err := tx.Query(ctx, `
		select r.id::text, r.primary_image_url,
		       i.id::text, i.url, i.is_primary, i.is_selected, i.sort_order
		from restaurant r
		left join restaurant_image i on i.restaurant_id = r.id
		order by r.id, i.sort_order asc
	`)
	if err != nil {
		return report, fmt.Errorf("load restaurants: %w", err)
	}

	type entry struct {
		primaryURL *string
		images     []repairImage
	}
	byRestaurant := map[string]*entry{}
	var order []string

	for rows.Next() {
		var rID string
		var primaryURL *string
		var imgID, imgURL *string
		var isPrimary, isSelected *bool
		var sortOrder *int
		if err := rows.Scan(&rID, &primaryURL, &imgID, &imgURL, &isPrimary, &isSelected, &sortOrder); err != nil {
			rows.Close()
			return report, fmt.Errorf("scan: %w", err)
		}
		e, ok := byRestaurant[rID]
		if !ok {
			e = &entry{primaryURL: primaryURL}
			byRestaurant[rID] = e
			order = append(order, rID)
		}
		// A left join yields one all-null image row for a restaurant with none.
		if imgID != nil && imgURL != nil {
			e.images = append(e.images, repairImage{
				id: *imgID, url: *imgURL, isPrimary: *isPrimary,
				isSelected: *isSelected, sortOrder: *sortOrder,
			})
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return report, fmt.Errorf("load restaurants: %w", err)
	}

	for _, rID := range order {
		e := byRestaurant[rID]
		report.Restaurants++

		desired, faults := diagnosePrimary(e.primaryURL, e.images)
		if faults == 0 {
			report.Healthy++
			continue
		}
		countFaults(&report, faults)
		report.Repaired++

		if !apply {
			continue
		}
		if err := applyPrimaryRepair(ctx, tx, rID, desired); err != nil {
			return report, fmt.Errorf("repair restaurant %s: %w", rID, err)
		}
	}

	if apply {
		if err := tx.Commit(ctx); err != nil {
			return report, fmt.Errorf("commit: %w", err)
		}
	}
	return report, nil
}

// Fault bits, so one restaurant can report several problems.
const (
	faultDangling = 1 << iota
	faultFlagDisagreed
	faultMultiplePrimary
	faultPrimaryUnselected
	faultNoneFlagged
	faultNoImages
)

func countFaults(r *PrimaryImageReport, faults int) {
	if faults&faultDangling != 0 {
		r.DanglingPrimary++
	}
	if faults&faultFlagDisagreed != 0 {
		r.FlagDisagreed++
	}
	if faults&faultMultiplePrimary != 0 {
		r.MultiplePrimary++
	}
	if faults&faultPrimaryUnselected != 0 {
		r.PrimaryUnselected++
	}
	if faults&faultNoneFlagged != 0 {
		r.NoPrimaryFlagged++
	}
	if faults&faultNoImages != 0 {
		r.NoImagesLeft++
	}
}

// diagnosePrimary decides which image should be primary and reports what is
// wrong with the current state. A nil desired result means the restaurant has
// no image that can be shown and its primary should be cleared.
//
// Only selected images are eligible. is_selected = false is how a photo Google
// has stopped serving is taken out of circulation (MarkPhotoUnavailable), and
// this used to promote such a row and force it back to selected, putting the
// dead photo on the card again.
//
// Split out from the database work so the decision can be tested directly.
func diagnosePrimary(primaryURL *string, images []repairImage) (desired *repairImage, faults int) {
	if len(images) == 0 {
		if primaryURL != nil {
			return nil, faultNoImages
		}
		return nil, 0
	}

	sorted := make([]repairImage, len(images))
	copy(sorted, images)
	sort.SliceStable(sorted, func(i, j int) bool { return sorted[i].sortOrder < sorted[j].sortOrder })

	flagged := 0
	for _, img := range sorted {
		if img.isPrimary {
			flagged++
		}
	}
	if flagged > 1 {
		faults |= faultMultiplePrimary
	}
	if flagged == 0 {
		faults |= faultNoneFlagged
	}

	// Prefer the row the restaurant already names, so a healthy restaurant is
	// never reshuffled. Duplicate URLs were possible before 0004 added the
	// (restaurant_id, url) unique index; the lowest sort_order wins.
	if primaryURL != nil {
		named := false
		for i := range sorted {
			if sorted[i].url != *primaryURL {
				continue
			}
			named = true
			if sorted[i].isSelected {
				chosen := &sorted[i]
				if !chosen.isPrimary {
					faults |= faultFlagDisagreed
				}
				return chosen, faults
			}
		}
		if named {
			// The named primary was hidden; replace it below.
			faults |= faultPrimaryUnselected
		} else {
			// Named an image that is not there any more.
			faults |= faultDangling
		}
	} else if flagged > 0 {
		faults |= faultFlagDisagreed
	}

	// Fall back to the already-flagged row if there is exactly one and it is
	// selected, otherwise the first selected by sort order — the same order
	// promoteNewPrimary falls back to.
	if flagged == 1 {
		for i := range sorted {
			if sorted[i].isPrimary && sorted[i].isSelected {
				return &sorted[i], faults
			}
		}
	}
	for i := range sorted {
		if sorted[i].isSelected {
			return &sorted[i], faults
		}
	}
	// Every image is hidden: nothing can be shown, so clear the primary.
	faults |= faultPrimaryUnselected
	return nil, faults
}

func applyPrimaryRepair(ctx context.Context, tx pgx.Tx, restaurantID string, desired *repairImage) error {
	if desired == nil {
		if _, err := tx.Exec(ctx,
			`update restaurant_image set is_primary = false where restaurant_id = $1`, restaurantID); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `update restaurant set primary_image_url = null where id = $1`, restaurantID)
		return err
	}
	if _, err := tx.Exec(ctx,
		`update restaurant_image set is_primary = false where restaurant_id = $1 and id <> $2`,
		restaurantID, desired.id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx,
		`update restaurant_image set is_primary = true where id = $1`,
		desired.id); err != nil {
		return err
	}
	_, err := tx.Exec(ctx,
		`update restaurant set primary_image_url = $2 where id = $1`,
		restaurantID, desired.url)
	return err
}
