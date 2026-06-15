package types

import "time"

type UUID = string

type Domain string

const (
	DomainRestaurants Domain = "restaurants"
	DomainMovies      Domain = "movies"
)

type Session struct {
	ID           UUID
	UserID       UUID
	InviteCode   string
	Domain       Domain
	Status       string
	BattlesCount int
	MaxBattles   int
	TimerSeconds int
	CreatedAt    time.Time
}

type SessionMember struct {
	ID          UUID      `json:"id"`
	SessionID   UUID      `json:"sessionId"`
	DisplayName string    `json:"displayName"`
	JoinedAt    time.Time `json:"joinedAt"`
}

type MemberVote struct {
	SessionID    UUID
	MemberID     UUID
	BattleNumber int
	Choice       string
	VotedAt      time.Time
}

type ChoiceItem struct {
	Domain       Domain         `json:"domain"`
	ItemID       UUID           `json:"itemId"`
	Title        string         `json:"title"`
	Attributes   map[string]any `json:"attributes"`
	MediaPrimary *string        `json:"mediaPrimary"` // primary image (restaurants) or poster (movies)
	MediaTrailer *string        `json:"mediaTrailer"` // trailer (movies)
}

type BattleCandidates struct {
	Left  ChoiceItem `json:"left"`
	Right ChoiceItem `json:"right"`
}

type BattleVote struct {
	SessionID   UUID
	Domain      Domain
	LeftID      UUID
	RightID     UUID
	WinnerID    UUID
	TimeMs      int
	AutoTimeout bool
}

type BattleFinishInput struct {
	SessionID   UUID   `json:"sessionId"`
	Domain      Domain `json:"domain"`
	LeftID      UUID   `json:"leftId"`
	RightID     UUID   `json:"rightId"`
	WinnerID    UUID   `json:"winnerId"`
	TimeMs      int    `json:"timeMs"`
	AutoTimeout bool   `json:"autoTimeout"`
	ForceDone   bool   `json:"forceDone"`
}

type SessionPref struct {
	SessionID   UUID
	AttrWeights map[string]map[string]float64 // e.g., price:{"$$":0.6}, cuisine:{"Italian":1.0}, genre:{"Action":0.8}
	NumTargets  map[string]float64            // e.g., year:2018, runtime_min:110
}

type BattleResponse struct {
	Done       bool              `json:"done"`
	Winner     *ChoiceItem       `json:"winner,omitempty"`
	NextBattle *BattleCandidates `json:"nextBattle,omitempty"`
}
