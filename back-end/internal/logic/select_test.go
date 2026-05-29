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
