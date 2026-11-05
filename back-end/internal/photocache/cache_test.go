package photocache

import (
	"os"
	"path/filepath"
	"sync"
	"testing"
	"time"
)

func newTestCache(t *testing.T, ttl time.Duration, maxBytes int64) *Cache {
	t.Helper()
	c, err := New(t.TempDir(), ttl, maxBytes)
	if err != nil {
		t.Fatalf("New: %v", err)
	}
	if c == nil {
		t.Fatal("expected an enabled cache")
	}
	return c
}

func TestRoundTrip(t *testing.T) {
	c := newTestCache(t, time.Minute, 1<<20)
	key := Key("places/a/photos/b", "800", "")

	if _, ok := c.Get(key); ok {
		t.Fatal("expected a miss on an empty cache")
	}

	c.Put(key, []byte("image-bytes"))

	got, ok := c.Get(key)
	if !ok {
		t.Fatal("expected a hit after Put")
	}
	if string(got) != "image-bytes" {
		t.Fatalf("got %q", got)
	}
}

// Different renditions of the same photo must not collide.
func TestKeyIncludesEveryInput(t *testing.T) {
	base := Key("places/a/photos/b", "800", "")
	if Key("places/a/photos/b", "400", "") == base {
		t.Fatal("height must affect the key")
	}
	if Key("places/a/photos/b", "800", "400") == base {
		t.Fatal("width must affect the key")
	}
	if Key("places/a/photos/c", "800", "") == base {
		t.Fatal("photo name must affect the key")
	}
	// Joining must not let one field bleed into the next.
	if Key("a", "bc") == Key("ab", "c") {
		t.Fatal("key parts must be unambiguously separated")
	}
}

func TestExpiredEntryIsAMissAndIsRemoved(t *testing.T) {
	c := newTestCache(t, 20*time.Millisecond, 1<<20)
	key := Key("stale")
	c.Put(key, []byte("old"))

	time.Sleep(40 * time.Millisecond)

	if _, ok := c.Get(key); ok {
		t.Fatal("expired entry should be a miss")
	}
	if _, err := os.Stat(c.path(key)); !os.IsNotExist(err) {
		t.Fatal("expired entry should have been removed on read")
	}
}

func TestSweepEnforcesByteBudget(t *testing.T) {
	c := newTestCache(t, time.Hour, 300)

	// Written oldest-first; the sweep should evict in that order.
	for i, name := range []string{"oldest", "middle", "newest"} {
		c.Put(Key(name), make([]byte, 200))
		if i < 2 {
			time.Sleep(10 * time.Millisecond)
		}
	}

	c.Sweep()

	if _, ok := c.Get(Key("newest")); !ok {
		t.Fatal("the newest entry should survive eviction")
	}
	if _, ok := c.Get(Key("oldest")); ok {
		t.Fatal("the oldest entry should have been evicted first")
	}
}

func TestSweepRemovesExpiredEntries(t *testing.T) {
	c := newTestCache(t, 20*time.Millisecond, 1<<20)
	c.Put(Key("gone"), []byte("x"))
	time.Sleep(40 * time.Millisecond)

	c.Sweep()

	entries, err := os.ReadDir(c.dir)
	if err != nil {
		t.Fatal(err)
	}
	if len(entries) != 0 {
		t.Fatalf("expected an empty cache dir, found %d entries", len(entries))
	}
}

func TestSweepRemovesAbandonedTempFiles(t *testing.T) {
	c := newTestCache(t, time.Hour, 1<<20)
	stale := filepath.Join(c.dir, ".tmp-interrupted")
	if err := os.WriteFile(stale, []byte("partial"), 0o644); err != nil {
		t.Fatal(err)
	}
	old := time.Now().Add(-2 * time.Hour)
	if err := os.Chtimes(stale, old, old); err != nil {
		t.Fatal(err)
	}

	c.Sweep()

	if _, err := os.Stat(stale); !os.IsNotExist(err) {
		t.Fatal("an abandoned temp file should be swept")
	}
}

// The whole point of Lock: N simultaneous viewers of one card must cost one
// upstream fetch, not N.
func TestLockSerialisesMissesForTheSameKey(t *testing.T) {
	c := newTestCache(t, time.Minute, 1<<20)
	key := Key("contended")

	var (
		wg     sync.WaitGroup
		mu     sync.Mutex
		loads  int
		misses int
	)
	for i := 0; i < 12; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, ok := c.Get(key); ok {
				return
			}
			release := c.Lock(key)
			defer release()
			if _, ok := c.Get(key); ok {
				return // another goroutine populated it while we waited
			}
			mu.Lock()
			loads++
			misses++
			mu.Unlock()
			c.Put(key, []byte("fetched"))
		}()
	}
	wg.Wait()

	if loads != 1 {
		t.Fatalf("expected exactly one upstream load, got %d", loads)
	}
	if _, ok := c.Get(key); !ok {
		t.Fatal("expected the entry to be populated")
	}
}

func TestLockDoesNotBlockDifferentKeys(t *testing.T) {
	c := newTestCache(t, time.Minute, 1<<20)

	release := c.Lock(Key("a"))
	defer release()

	done := make(chan struct{})
	go func() {
		r := c.Lock(Key("b"))
		r()
		close(done)
	}()

	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Fatal("locking a different key should not block")
	}
}

// A disabled or unusable cache must behave as a permanent miss, never a crash:
// the image proxy has to keep working without it.
func TestDisabledCacheIsSafe(t *testing.T) {
	for _, tc := range []struct {
		name     string
		dir      string
		ttl      time.Duration
		maxBytes int64
	}{
		{"empty dir", "", time.Minute, 1 << 20},
		{"zero ttl", t.TempDir(), 0, 1 << 20},
		{"zero budget", t.TempDir(), time.Minute, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			c, err := New(tc.dir, tc.ttl, tc.maxBytes)
			if err != nil {
				t.Fatalf("New: %v", err)
			}
			if c != nil {
				t.Fatal("expected a disabled cache")
			}
			// Every method must tolerate the nil receiver.
			if _, ok := c.Get("k"); ok {
				t.Fatal("a disabled cache cannot hit")
			}
			c.Put("k", []byte("x"))
			c.Lock("k")()
			c.Sweep()
			c.StartSweeper(time.Minute, nil)
		})
	}
}

func TestPutIgnoresOversizedEntries(t *testing.T) {
	c := newTestCache(t, time.Minute, 1<<30)
	key := Key("huge")

	c.Put(key, make([]byte, maxEntryBytes+1))

	if _, ok := c.Get(key); ok {
		t.Fatal("an oversized entry should not be cached")
	}
}
