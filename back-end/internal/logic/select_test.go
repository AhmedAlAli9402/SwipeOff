package logic

import (
	"testing"

	"leftOrRight/internal/types"
)

func TestAttrDistanceRestaurantMissingPriceDoesNotPanic(t *testing.T) {
	a := types.ChoiceItem{
		Domain: types.DomainRestaurants,
		Attributes: map[string]any{
			"cuisines": []any{"Seafood"},
			"price":    "$$",
		},
	}
	b := types.ChoiceItem{
		Domain: types.DomainRestaurants,
		Attributes: map[string]any{
			"cuisines": []any{"Seafood"},
			"price":    nil,
		},
	}

	got := AttrDistance(a, b, types.DomainRestaurants)
	if got != 0 {
		t.Fatalf("expected identical cuisine with missing price to have zero distance, got %v", got)
	}
}

func TestPriceGapNonStringValues(t *testing.T) {
	tests := []struct {
		name string
		a    any
		b    any
		want float64
	}{
		{name: "nil left", a: nil, b: "$$", want: 0},
		{name: "nil right", a: "$$", b: nil, want: 0},
		{name: "non string", a: 2, b: "$$$", want: 0},
		{name: "valid strings", a: "$", b: "$$$", want: 2},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := priceGap(tt.a, tt.b); got != tt.want {
				t.Fatalf("priceGap(%v, %v) = %v, want %v", tt.a, tt.b, got, tt.want)
			}
		})
	}
}

// Cuisine tags arrive in inconsistent styles: Google contributes types like
// "MiddleEasternRestaurant" and the photo classifier contributes
// "Middle Eastern". Compared verbatim, two Middle Eastern restaurants scored
// the maximum possible cuisine distance from each other.
func TestAttrDistanceMatchesEquivalentCuisineSpellings(t *testing.T) {
	googleStyle := types.ChoiceItem{Attributes: map[string]any{
		"cuisines": []any{"MiddleEasternRestaurant"}, "price": "$$",
	}}
	classifierStyle := types.ChoiceItem{Attributes: map[string]any{
		"cuisines": []any{"Middle Eastern"}, "price": "$$",
	}}

	if got := AttrDistance(googleStyle, classifierStyle, types.DomainRestaurants); got != 0 {
		t.Fatalf("the same cuisine written two ways should be zero distance, got %v", got)
	}

	// And the pairing that motivated this: a real seed row against a peer.
	tabreez := types.ChoiceItem{Attributes: map[string]any{
		"cuisines": []any{"Seafood Restaurant", "SeafoodRestaurant", "FishAndChipsRestaurant", "MiddleEasternRestaurant"},
		"price":    "$$",
	}}
	marmaris := types.ChoiceItem{Attributes: map[string]any{
		"cuisines": []any{"Middle Eastern", "Turkish", "Mediterranean", "Grill"},
		"price":    "$$",
	}}
	got := AttrDistance(tabreez, marmaris, types.DomainRestaurants)
	if got >= 0.7 {
		t.Fatalf("two Middle Eastern restaurants should not sit at maximum cuisine distance, got %v", got)
	}
}

// A restaurant carrying the same cuisine twice in different styles used to have
// an inflated tag count, which lowered every Jaccard score it took part in and
// pushed its distances up.
func TestAttrDistanceCollapsesDuplicateSpellings(t *testing.T) {
	duplicated := types.ChoiceItem{Attributes: map[string]any{
		"cuisines": []any{"Seafood Restaurant", "SeafoodRestaurant"}, "price": "$$",
	}}
	single := types.ChoiceItem{Attributes: map[string]any{
		"cuisines": []any{"Seafood"}, "price": "$$",
	}}

	if got := AttrDistance(duplicated, single, types.DomainRestaurants); got != 0 {
		t.Fatalf("duplicate spellings of one cuisine should collapse, got %v", got)
	}
	if n := len(toCuisineSet(duplicated.Attributes["cuisines"])); n != 1 {
		t.Fatalf("expected one distinct cuisine, got %d", n)
	}
}

// A bare "Restaurant" tag says nothing about the food and normalises to
// nothing, so it must not act as a shared cuisine.
func TestCuisineSetDropsUninformativeTags(t *testing.T) {
	if n := len(toCuisineSet([]any{"Restaurant"})); n != 0 {
		t.Fatalf("a bare Restaurant tag should contribute nothing, got %d entries", n)
	}
	generic := types.ChoiceItem{Attributes: map[string]any{"cuisines": []any{"Restaurant"}, "price": "$$"}}
	sushi := types.ChoiceItem{Attributes: map[string]any{"cuisines": []any{"Sushi"}, "price": "$$"}}
	if got := AttrDistance(generic, sushi, types.DomainRestaurants); got != 0.7 {
		t.Fatalf("a generic tag should share nothing with a real cuisine, got %v", got)
	}
}

// Movies are untouched: genres come from a controlled vocabulary and are still
// compared verbatim.
func TestAttrDistanceLeavesMovieGenresAlone(t *testing.T) {
	a := types.ChoiceItem{Attributes: map[string]any{"genres": []any{"Science Fiction"}, "year": 2000.0}}
	b := types.ChoiceItem{Attributes: map[string]any{"genres": []any{"ScienceFiction"}, "year": 2000.0}}
	if got := AttrDistance(a, b, types.DomainMovies); got != 0.7 {
		t.Fatalf("movie genres should still compare exactly, got %v", got)
	}
}
