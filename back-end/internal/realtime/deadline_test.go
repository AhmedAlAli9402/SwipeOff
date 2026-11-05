package realtime

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"leftOrRight/internal/types"
)

// newVotingRoom returns a store-less room mid-round. If the deadline path ever
// reaches tryResolve, the nil store makes the test panic rather than pass.
func newVotingRoom() *Room {
	room := newTestRoom()
	room.phase = "voting"
	room.battleNumber = 1
	room.current = types.BattleCandidates{
		Left:  types.ChoiceItem{ItemID: "left"},
		Right: types.ChoiceItem{ItemID: "right"},
	}
	room.members["member-1"] = types.SessionMember{ID: "member-1", SessionID: room.session.ID}
	return room
}

// A room whose deadline passed with nobody connected used to force-resolve with
// zero votes, pick a random winner, commit it and start the next round, over and
// over. Every solo session had such a room.
func TestDeadlineWithNoClientsPausesInsteadOfResolving(t *testing.T) {
	room := newVotingRoom()
	room.voteTallies["member-1"] = "left"

	room.mu.Lock()
	room.armDeadlineLocked(10 * time.Millisecond)
	room.mu.Unlock()

	deadline := time.Now().Add(2 * time.Second)
	for {
		room.mu.Lock()
		paused := room.paused
		room.mu.Unlock()
		if paused {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("room never paused after its deadline passed")
		}
		time.Sleep(5 * time.Millisecond)
	}

	room.mu.Lock()
	defer room.mu.Unlock()
	if room.phase != "voting" {
		t.Fatalf("phase = %q, want the round left open as voting", room.phase)
	}
	if room.battleNumber != 1 {
		t.Fatalf("battleNumber = %d, want 1: no round may be committed", room.battleNumber)
	}
	if room.deadlineTimer != nil {
		t.Fatal("a paused room must not hold a live timer")
	}
	if room.voteTallies["member-1"] != "left" {
		t.Fatal("votes cast before the pause must be kept")
	}
}

func TestReconnectResumesPausedRound(t *testing.T) {
	room := newVotingRoom()
	room.paused = true
	room.voteTallies["member-1"] = "right"
	room.deadline = time.Now().Add(-time.Minute)

	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}
	added := make(chan error, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			added <- err
			return
		}
		added <- room.AddClient(context.Background(), "member-1", conn)
	}))
	defer srv.Close()
	defer room.close()

	peer, _, err := websocket.DefaultDialer.Dial("ws"+strings.TrimPrefix(srv.URL, "http"), nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}
	defer peer.Close()
	if err := <-added; err != nil {
		t.Fatalf("AddClient: %v", err)
	}

	room.mu.Lock()
	defer room.mu.Unlock()
	if room.paused {
		t.Fatal("room should resume once a client attaches")
	}
	if room.deadlineTimer == nil || !room.deadline.After(time.Now()) {
		t.Fatal("resumed round needs a fresh deadline and a live timer")
	}
	if room.battleNumber != 1 {
		t.Fatalf("battleNumber = %d, want 1: resuming must not count a new round", room.battleNumber)
	}
	if room.voteTallies["member-1"] != "right" {
		t.Fatal("votes cast before the pause must survive the resume")
	}
}
