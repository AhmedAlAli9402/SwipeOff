package httpapi

import (
	"errors"
	"testing"

	"leftOrRight/internal/types"
)

func validInput() types.BattleFinishInput {
	return types.BattleFinishInput{
		SessionID: "11111111-1111-1111-1111-111111111111",
		Domain:    types.DomainRestaurants,
		LeftID:    "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
		RightID:   "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb",
		WinnerID:  "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa",
		TimeMs:    1200,
	}
}

func TestValidateBattleInputAcceptsEitherSideAsWinner(t *testing.T) {
	in := validInput()
	if err := validateBattleInput(in); err != nil {
		t.Fatalf("left winner rejected: %v", err)
	}
	in.WinnerID = in.RightID
	if err := validateBattleInput(in); err != nil {
		t.Fatalf("right winner rejected: %v", err)
	}
	in.Domain = types.DomainMovies
	if err := validateBattleInput(in); err != nil {
		t.Fatalf("movies domain rejected: %v", err)
	}
}

// The case that motivated the validator: a caller who knows only a session UUID
// could previously post a third item as the winner, and the loser was silently
// inferred as LeftID, poisoning that session's learned preferences.
func TestValidateBattleInputRejectsWinnerNotInBattle(t *testing.T) {
	in := validInput()
	in.WinnerID = "cccccccc-cccc-cccc-cccc-cccccccccccc"
	err := validateBattleInput(in)
	if err == nil {
		t.Fatal("expected a third-party winner to be rejected")
	}
	if !errors.Is(err, ErrInvalidBattleInput) {
		t.Fatalf("expected ErrInvalidBattleInput, got %v", err)
	}
}

func TestValidateBattleInputRejectsMalformed(t *testing.T) {
	cases := map[string]func(*types.BattleFinishInput){
		"empty session":     func(in *types.BattleFinishInput) { in.SessionID = "" },
		"blank session":     func(in *types.BattleFinishInput) { in.SessionID = "   " },
		"unknown domain":    func(in *types.BattleFinishInput) { in.Domain = "restaurants " },
		"empty domain":      func(in *types.BattleFinishInput) { in.Domain = "" },
		"empty left":        func(in *types.BattleFinishInput) { in.LeftID = "" },
		"empty right":       func(in *types.BattleFinishInput) { in.RightID = "" },
		"same both sides":   func(in *types.BattleFinishInput) { in.RightID = in.LeftID },
		"empty winner":      func(in *types.BattleFinishInput) { in.WinnerID = "" },
		"negative duration": func(in *types.BattleFinishInput) { in.TimeMs = -1 },
	}
	for name, mutate := range cases {
		t.Run(name, func(t *testing.T) {
			in := validInput()
			mutate(&in)
			err := validateBattleInput(in)
			if err == nil {
				t.Fatal("expected rejection")
			}
			if !errors.Is(err, ErrInvalidBattleInput) {
				t.Fatalf("expected ErrInvalidBattleInput, got %v", err)
			}
		})
	}
}
