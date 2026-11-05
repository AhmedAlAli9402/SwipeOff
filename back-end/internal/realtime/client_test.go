package realtime

import (
	"net/http"
	"net/http/httptest"
	"runtime"
	"strings"
	"testing"
	"time"

	"github.com/gorilla/websocket"

	"leftOrRight/internal/types"
)

// newTestRoom builds a Room without a database. Only the client bookkeeping
// paths are exercised here, and those never touch the store.
func newTestRoom() *Room {
	return &Room{
		session:      types.Session{ID: "session-under-test"},
		members:      make(map[string]types.SessionMember),
		clients:      make(map[string]*Client),
		voteTallies:  make(map[string]string),
		phase:        "idle",
		timerSeconds: 30,
		lastActive:   time.Now(),
	}
}

// harness runs a single websocket server for the whole test, so goroutine counts
// stay meaningful across many dials.
type harness struct {
	srv     *httptest.Server
	room    *Room
	clients chan *Client
}

func newHarness(t *testing.T) *harness {
	t.Helper()

	h := &harness{room: newTestRoom(), clients: make(chan *Client, 128)}
	upgrader := websocket.Upgrader{CheckOrigin: func(*http.Request) bool { return true }}

	h.srv = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		memberID := r.URL.Query().Get("memberId")
		conn, err := upgrader.Upgrade(w, r, nil)
		if err != nil {
			t.Errorf("upgrade: %v", err)
			return
		}
		// Mirrors AddClient: the newest connection for a member replaces any
		// earlier one under the same ID.
		c := NewClient(conn, memberID, h.room)
		h.room.mu.Lock()
		h.room.clients[memberID] = c
		h.room.mu.Unlock()
		h.clients <- c
		c.Listen()
	}))
	t.Cleanup(h.srv.Close)
	return h
}

func (h *harness) dial(t *testing.T, memberID string) (*Client, *websocket.Conn) {
	t.Helper()

	url := "ws" + strings.TrimPrefix(h.srv.URL, "http") + "?memberId=" + memberID
	peer, _, err := websocket.DefaultDialer.Dial(url, nil)
	if err != nil {
		t.Fatalf("dial: %v", err)
	}

	select {
	case c := <-h.clients:
		return c, peer
	case <-time.After(5 * time.Second):
		t.Fatal("timed out waiting for server-side client")
		return nil, nil
	}
}

func settleGoroutines() int {
	var n int
	for i := 0; i < 40; i++ {
		runtime.GC()
		time.Sleep(25 * time.Millisecond)
		n = runtime.NumGoroutine()
	}
	return n
}

// A disconnect used to leak one goroutine per client forever, because cleanup
// closed the connection but never signalled writePump, which sat parked on
// `for msg := range c.send` on a channel nobody ever closed.
func TestClientCleanupDoesNotLeakWritePump(t *testing.T) {
	h := newHarness(t)

	// Warm up so the first dial's lazy transport setup is not counted.
	warm, warmPeer := h.dial(t, "warmup")
	warm.cleanup()
	_ = warmPeer.Close()

	baseline := settleGoroutines()

	const rounds = 25
	for i := 0; i < rounds; i++ {
		c, peer := h.dial(t, "member-1")
		c.cleanup()
		_ = peer.Close()
	}

	after := settleGoroutines()

	// Before the fix this grew by one writePump per round. Allow a small margin
	// for runtime/transport bookkeeping.
	if after > baseline+5 {
		t.Fatalf("goroutines leaked: baseline %d, after %d rounds %d", baseline, rounds, after)
	}

	h.room.mu.Lock()
	remaining := len(h.room.clients)
	h.room.mu.Unlock()
	if remaining != 0 {
		t.Fatalf("expected no clients registered, got %d", remaining)
	}
}

// cleanup runs from several places (the read loop, a failed write, a full send
// buffer), sometimes concurrently for the same client. It must be idempotent —
// a second close of c.done would panic.
func TestClientCleanupIsIdempotent(t *testing.T) {
	h := newHarness(t)
	c, peer := h.dial(t, "member-1")
	defer peer.Close()

	done := make(chan struct{})
	for i := 0; i < 8; i++ {
		go func() {
			c.cleanup()
			done <- struct{}{}
		}()
	}
	for i := 0; i < 8; i++ {
		select {
		case <-done:
		case <-time.After(5 * time.Second):
			t.Fatal("concurrent cleanup did not finish")
		}
	}
}

// Enqueue must never panic after cleanup: broadcastLocked can race with a
// disconnect, which is why c.send is deliberately never closed.
func TestEnqueueAfterCleanupIsSafe(t *testing.T) {
	h := newHarness(t)
	c, peer := h.dial(t, "member-1")
	defer peer.Close()

	c.cleanup()
	for i := 0; i < 100; i++ {
		c.Enqueue([]byte(`{"type":"noop"}`))
	}
}

// A reconnecting member installs a new Client under the same member ID. The old
// client's cleanup must not evict the new one from the room.
func TestRemoveClientIgnoresSupersededClient(t *testing.T) {
	h := newHarness(t)

	stale, stalePeer := h.dial(t, "member-1")
	defer stalePeer.Close()

	fresh, freshPeer := h.dial(t, "member-1")
	defer freshPeer.Close()

	stale.cleanup()

	h.room.mu.Lock()
	got, ok := h.room.clients["member-1"]
	h.room.mu.Unlock()

	if !ok {
		t.Fatal("stale client's cleanup evicted the live client")
	}
	if got != fresh {
		t.Fatal("registered client is not the most recent one")
	}
}

// broadcastLocked holds the room lock while enqueueing, so a client that is not
// draining must be dropped rather than allowed to block every other client.
//
// The client is built directly, without starting writePump, so the send buffer
// fills deterministically. Driving this through a real socket would depend on OS
// buffer sizes absorbing the writes, which is not something a test can rely on.
func TestBroadcastDropsStalledClient(t *testing.T) {
	h := newHarness(t)
	_, peer := h.dial(t, "draining")
	defer peer.Close()

	stalled := &Client{
		conn:     peer,
		memberID: "stalled",
		room:     h.room,
		send:     make(chan []byte, 8),
		done:     make(chan struct{}),
	}
	h.room.mu.Lock()
	h.room.clients["stalled"] = stalled
	h.room.mu.Unlock()

	// Nothing drains stalled.send, so this overruns its buffer.
	for i := 0; i < 64; i++ {
		h.room.broadcastEvent("room.state", map[string]any{"n": i})
	}

	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		h.room.mu.Lock()
		_, still := h.room.clients["stalled"]
		h.room.mu.Unlock()
		if !still {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("stalled client was never dropped")
}

func TestIdleSinceRequiresBothEmptyAndStale(t *testing.T) {
	room := newTestRoom()

	if room.idleSince(time.Hour) {
		t.Fatal("a freshly created room should not be considered idle")
	}

	room.mu.Lock()
	room.lastActive = time.Now().Add(-2 * time.Hour)
	room.mu.Unlock()

	if !room.idleSince(time.Hour) {
		t.Fatal("an empty room past its TTL should be idle")
	}

	h := newHarness(t)
	c, peer := h.dial(t, "member-1")
	defer peer.Close()
	defer c.cleanup()

	h.room.mu.Lock()
	h.room.lastActive = time.Now().Add(-2 * time.Hour)
	h.room.mu.Unlock()

	if h.room.idleSince(time.Hour) {
		t.Fatal("a room with a connected client must never be evicted")
	}
}
