package db

import (
	"context"
	"fmt"
	"net/url"
	"path"
	"strings"
	"unicode"
	"unicode/utf8"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

// MaxCaptionLength caps an admin-entered caption, in characters. Captions are
// a dish name shown under a photo, not a description.
const MaxCaptionLength = 120

// seedDishPrefix is where the bundled seed images are served from. Images
// directly under it (kfc.jpg) are a restaurant's cover or logo; images one
// directory further down (KFC/Chicken--Fillet.jpg) are individual dishes.
const seedDishPrefix = "/assets/images/restaurants/"

// NormalizeCaption trims a caption and collapses runs of whitespace to one
// space. It returns nil for a caption that is empty once trimmed, so that a
// blank never reaches the database or the API as "".
func NormalizeCaption(s string) *string {
	out := strings.Join(strings.Fields(s), " ")
	if out == "" {
		return nil
	}
	return &out
}

// captionUpdate turns an optional caption from a request into the pair the
// update queries take: whether to touch the column, and the value to store.
func captionUpdate(caption *string) (set bool, value *string) {
	if caption == nil {
		return false, nil
	}
	return true, NormalizeCaption(*caption)
}

// CaptionFromFileName derives a dish name from a seed image's file name:
// "tren--tren/Beef--Kabab.jpg" becomes "Beef Kabab". The seed assets separate
// words with "--" (single hyphens and underscores only appear in directory and
// cover-image names, which are never captioned), so only "--" is treated as a
// space. Each word's first letter is upper-cased, because some files are
// written in lower case ("big--mac.jpg"); the rest of the word is left as
// written. Returns "" when nothing usable remains.
func CaptionFromFileName(name string) string {
	name = strings.ReplaceAll(name, "\\", "/")
	if name == "" || strings.HasSuffix(name, "/") {
		return "" // a directory, not a file
	}
	base := path.Base(name)
	if unescaped, err := url.PathUnescape(base); err == nil {
		base = unescaped
	}
	base = strings.TrimSuffix(base, path.Ext(base))
	base = strings.ReplaceAll(base, "--", " ")

	words := strings.Fields(base)
	for i, w := range words {
		r, size := utf8.DecodeRuneInString(w)
		words[i] = string(unicode.ToUpper(r)) + w[size:]
	}
	return strings.Join(words, " ")
}

// SeedDishCaption returns the caption for a bundled seed dish image, and false
// for anything else: Google Places photos, uploaded URLs, and the cover/logo
// images that sit directly under /assets/images/restaurants/.
func SeedDishCaption(imageURL string) (string, bool) {
	p := imageURL
	if u, err := url.Parse(imageURL); err == nil {
		p = u.Path
	}
	rest, ok := strings.CutPrefix(p, seedDishPrefix)
	if !ok {
		return "", false
	}
	dir, file, found := strings.Cut(rest, "/")
	if !found || dir == "" || file == "" || strings.Contains(file, "/") {
		return "", false
	}
	caption := CaptionFromFileName(file)
	return caption, caption != ""
}

// captionQuerier is satisfied by both a pool and a transaction, so the seed
// command can backfill inside the transaction that loaded the data.
type captionQuerier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// BackfillSeedCaptions captions the bundled seed dish images that have no
// caption yet, deriving it from the file name. It never overwrites a caption
// that is already set, so an admin's edit always wins, and it is safe to run
// repeatedly. With apply=false it only counts what it would fill.
func BackfillSeedCaptions(ctx context.Context, q captionQuerier, apply bool) (int, error) {
	rows, err := q.Query(ctx, `
		select id::text, url from restaurant_image
		where (caption is null or btrim(caption) = '')
		  and url like '/assets/images/restaurants/%'
	`)
	if err != nil {
		return 0, fmt.Errorf("load uncaptioned seed images: %w", err)
	}
	type pending struct{ id, caption string }
	var todo []pending
	for rows.Next() {
		var id, u string
		if err := rows.Scan(&id, &u); err != nil {
			rows.Close()
			return 0, fmt.Errorf("scan: %w", err)
		}
		if c, ok := SeedDishCaption(u); ok {
			todo = append(todo, pending{id, c})
		}
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return 0, fmt.Errorf("load uncaptioned seed images: %w", err)
	}

	if !apply {
		return len(todo), nil
	}
	filled := 0
	for _, p := range todo {
		// Re-checked in the update so a caption set since the read survives.
		tag, err := q.Exec(ctx, `
			update restaurant_image set caption = $2
			where id = $1 and (caption is null or btrim(caption) = '')
		`, p.id, p.caption)
		if err != nil {
			return filled, fmt.Errorf("caption image %s: %w", p.id, err)
		}
		filled += int(tag.RowsAffected())
	}
	return filled, nil
}
