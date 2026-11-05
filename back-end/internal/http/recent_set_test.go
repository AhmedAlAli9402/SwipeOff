package httpapi

import (
	"sync"
	"testing"
	"time"
)

// The point of the set: a dead photo still being requested triggers one repair,
// not one per view.
func TestRecentSetSuppressesRepeats(t *testing.T) {
	set := newRecentSet(time.Minute)

	if !set.Add("places/a/photos/b") {
		t.Fatal("first sighting should be reported")
	}
	for i := 0; i < 50; i++ {
		if set.Add("places/a/photos/b") {
			t.Fatal("a key inside the window must not be reported again")
		}
	}
}

func TestRecentSetDistinguishesKeys(t *testing.T) {
	set := newRecentSet(time.Minute)

	if !set.Add("a") || !set.Add("b") {
		t.Fatal("distinct keys must each be reported once")
	}
	if set.Add("a") || set.Add("b") {
		t.Fatal("neither key should be reported twice")
	}
}

func TestRecentSetForgetsAfterWindow(t *testing.T) {
	set := newRecentSet(20 * time.Millisecond)

	if !set.Add("k") {
		t.Fatal("first sighting should be reported")
	}
	time.Sleep(40 * time.Millisecond)
	if !set.Add("k") {
		t.Fatal("the key should be reportable again once the window has passed")
	}
}

// Entries must not accumulate for the life of the process.
func TestRecentSetPrunesExpiredEntries(t *testing.T) {
	set := newRecentSet(20 * time.Millisecond)

	for i := 0; i < 100; i++ {
		set.Add(string(rune('a' + i%26)))
	}
	time.Sleep(40 * time.Millisecond)
	// One new key triggers the opportunistic prune of everything expired.
	set.Add("trigger")

	set.mu.Lock()
	size := len(set.seen)
	set.mu.Unlock()

	if size != 1 {
		t.Fatalf("expected expired entries to be pruned, %d remain", size)
	}
}

// Add is called from the image proxy, which is concurrent by nature; exactly
// one caller may win for a given key.
func TestRecentSetIsRaceFreeAndAdmitsOneWinner(t *testing.T) {
	set := newRecentSet(time.Minute)

	var (
		wg      sync.WaitGroup
		mu      sync.Mutex
		winners int
	)
	for i := 0; i < 64; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if set.Add("contended") {
				mu.Lock()
				winners++
				mu.Unlock()
			}
		}()
	}
	wg.Wait()

	if winners != 1 {
		t.Fatalf("expected exactly one winner, got %d", winners)
	}
}

func TestRecentSetNilIsSafe(t *testing.T) {
	var set *recentSet
	if !set.Add("k") {
		t.Fatal("a nil set should not suppress work")
	}
}
