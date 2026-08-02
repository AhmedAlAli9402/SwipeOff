package httpapi

import (
	"encoding/json"
	"testing"
)

func candidates(t *testing.T, raw string) []any {
	t.Helper()
	var out []any
	if err := json.Unmarshal([]byte(raw), &out); err != nil {
		t.Fatalf("bad fixture: %v", err)
	}
	return out
}

func allPresent(urls ...string) map[string]struct{} {
	set := map[string]struct{}{}
	for _, u := range urls {
		set[u] = struct{}{}
	}
	return set
}

func defaultThresholds() brandThresholds {
	return brandThresholds{
		logo:     defaultLogoThreshold,
		signage:  defaultSignageThreshold,
		exterior: defaultExteriorThreshold,
	}
}

// The current classifier emits separate "logo" and "signage" scores. The Go
// reader only understood the older combined "logo_or_signage" key, so it found
// nothing at all for anything classified by the current script.
func TestSelectBrandURLReadsCurrentSchema(t *testing.T) {
	cands := candidates(t, `[
		{"url":"food.jpg",  "scores":{"food":0.98,"logo":0.00,"signage":0.00,"exterior":0.00}},
		{"url":"logo.jpg",  "scores":{"food":0.01,"logo":0.62,"signage":0.10,"exterior":0.02}},
		{"url":"front.jpg", "scores":{"food":0.00,"logo":0.01,"signage":0.02,"exterior":0.71}}
	]`)

	got := selectBrandURL(cands, defaultThresholds(), allPresent("food.jpg", "logo.jpg", "front.jpg"))
	if got != "logo.jpg" {
		t.Fatalf("expected logo.jpg, got %q", got)
	}
}

// Seeded rows were written by an older classifier using one combined score on a
// different scale, so they keep the original cut-off.
func TestSelectBrandURLReadsLegacySchema(t *testing.T) {
	cands := candidates(t, `[
		{"url":"interior.jpg","scores":{"food":0.01,"logo_or_signage":0.00,"exterior":0.11}},
		{"url":"sign.jpg",    "scores":{"food":0.00,"logo_or_signage":0.80,"exterior":0.19}}
	]`)

	got := selectBrandURL(cands, defaultThresholds(), allPresent("interior.jpg", "sign.jpg"))
	if got != "sign.jpg" {
		t.Fatalf("expected sign.jpg, got %q", got)
	}

	// A weak legacy score must not be promoted just because the newer, lower
	// per-label thresholds would have accepted it.
	weak := candidates(t, `[{"url":"weak.jpg","scores":{"logo_or_signage":0.30,"exterior":0.02}}]`)
	if got := selectBrandURL(weak, defaultThresholds(), allPresent("weak.jpg")); got != "" {
		t.Fatalf("expected legacy score below %v to be rejected, got %q", legacyBrandThreshold, got)
	}
}

func TestSelectBrandURLFallsBackToExterior(t *testing.T) {
	cands := candidates(t, `[
		{"url":"food.jpg", "scores":{"food":0.95,"logo":0.01,"signage":0.01,"exterior":0.03}},
		{"url":"front.jpg","scores":{"food":0.02,"logo":0.05,"signage":0.04,"exterior":0.66}}
	]`)

	got := selectBrandURL(cands, defaultThresholds(), allPresent("food.jpg", "front.jpg"))
	if got != "front.jpg" {
		t.Fatalf("expected exterior fallback front.jpg, got %q", got)
	}
}

// Nothing clears a threshold: return "" so promoteNewPrimary's sort_order
// fallback runs instead of forcing a poor choice.
func TestSelectBrandURLReturnsEmptyWhenNothingQualifies(t *testing.T) {
	cands := candidates(t, `[
		{"url":"a.jpg","scores":{"food":0.90,"logo":0.02,"signage":0.01,"exterior":0.05}},
		{"url":"b.jpg","scores":{"food":0.80,"logo":0.03,"signage":0.02,"exterior":0.09}}
	]`)

	if got := selectBrandURL(cands, defaultThresholds(), allPresent("a.jpg", "b.jpg")); got != "" {
		t.Fatalf("expected no selection, got %q", got)
	}
}

// A candidate whose row was deleted (an expired Google photo) must never be
// promoted — restaurant.primary_image_url would point at a nonexistent image.
func TestSelectBrandURLSkipsDeletedImages(t *testing.T) {
	cands := candidates(t, `[
		{"url":"gone.jpg","scores":{"logo":0.90,"signage":0.10,"exterior":0.01}},
		{"url":"kept.jpg","scores":{"logo":0.35,"signage":0.05,"exterior":0.01}}
	]`)

	got := selectBrandURL(cands, defaultThresholds(), allPresent("kept.jpg"))
	if got != "kept.jpg" {
		t.Fatalf("expected the surviving image kept.jpg, got %q", got)
	}

	if got := selectBrandURL(cands, defaultThresholds(), allPresent()); got != "" {
		t.Fatalf("expected no selection when every candidate is gone, got %q", got)
	}
}

// Audits written by the classifier carry the thresholds that run used, so the
// two sides cannot drift apart.
func TestThresholdsFromAudit(t *testing.T) {
	var pc map[string]any
	if err := json.Unmarshal([]byte(`{"thresholds":{"logo":0.44,"signage":0.33,"exterior":0.22}}`), &pc); err != nil {
		t.Fatal(err)
	}
	thr := thresholdsFromAudit(pc)
	if thr.logo != 0.44 || thr.signage != 0.33 || thr.exterior != 0.22 {
		t.Fatalf("audit thresholds not applied: %+v", thr)
	}

	// Older audits have no thresholds block and must fall back to the defaults.
	fallback := thresholdsFromAudit(map[string]any{})
	if fallback != defaultThresholds() {
		t.Fatalf("expected defaults for a legacy audit, got %+v", fallback)
	}

	// A stricter recorded threshold must actually reject what the default accepts.
	cands := candidates(t, `[{"url":"logo.jpg","scores":{"logo":0.30,"signage":0.05,"exterior":0.01}}]`)
	if got := selectBrandURL(cands, defaultThresholds(), allPresent("logo.jpg")); got != "logo.jpg" {
		t.Fatalf("default threshold should accept 0.30, got %q", got)
	}
	if got := selectBrandURL(cands, thr, allPresent("logo.jpg")); got != "" {
		t.Fatalf("recorded threshold 0.44 should reject 0.30, got %q", got)
	}
}
