// Package photocache is a bounded, TTL'd on-disk cache for proxied images.
//
// It exists because every restaurant card the app renders resolves through
// /google-places/photo, and each miss is a billed Google Places Photo request.
// Caching the bytes turns repeat views into local reads and, as a side effect,
// makes an expired Google photo name invisible for anything already cached.
//
// Every operation degrades to a miss rather than an error: a cache that cannot
// read or write its directory must never take the image proxy down with it.
package photocache

import (
	"crypto/sha256"
	"encoding/hex"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
)

// maxEntryBytes skips caching anything implausibly large for a photo.
const maxEntryBytes = 8 << 20 // 8 MiB

type Cache struct {
	dir      string
	ttl      time.Duration
	maxBytes int64

	mu       sync.Mutex
	inflight map[string]chan struct{}
}

// New prepares a cache rooted at dir. A zero or negative ttl or maxBytes
// disables the cache, as does an unusable directory; in both cases New returns
// a nil *Cache, which every method tolerates.
func New(dir string, ttl time.Duration, maxBytes int64) (*Cache, error) {
	if strings.TrimSpace(dir) == "" || ttl <= 0 || maxBytes <= 0 {
		return nil, nil
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return &Cache{
		dir:      dir,
		ttl:      ttl,
		maxBytes: maxBytes,
		inflight: make(map[string]chan struct{}),
	}, nil
}

// Key derives a filesystem-safe key. Callers must include every input that
// changes the bytes — the photo name and the requested dimensions — so that two
// different renditions never collide.
func Key(parts ...string) string {
	sum := sha256.Sum256([]byte(strings.Join(parts, "\x00")))
	return hex.EncodeToString(sum[:])
}

func (c *Cache) path(key string) string {
	return filepath.Join(c.dir, key)
}

// Get returns the cached bytes for key. A miss, an expired entry, or any read
// error all report false.
func (c *Cache) Get(key string) ([]byte, bool) {
	if c == nil {
		return nil, false
	}
	path := c.path(key)
	info, err := os.Stat(path)
	if err != nil || info.IsDir() {
		return nil, false
	}
	if time.Since(info.ModTime()) > c.ttl {
		_ = os.Remove(path)
		return nil, false
	}
	data, err := os.ReadFile(path)
	if err != nil || len(data) == 0 {
		return nil, false
	}
	return data, true
}

// Put stores data under key. Writes go to a temp file and are renamed into
// place, so a concurrent reader never observes a partial image.
func (c *Cache) Put(key string, data []byte) {
	if c == nil || len(data) == 0 || len(data) > maxEntryBytes {
		return
	}
	tmp, err := os.CreateTemp(c.dir, ".tmp-*")
	if err != nil {
		return
	}
	tmpName := tmp.Name()
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
		return
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return
	}
	if err := os.Rename(tmpName, c.path(key)); err != nil {
		_ = os.Remove(tmpName)
	}
}

// Lock serialises concurrent misses for the same key so that N simultaneous
// viewers of one restaurant card cost one Google request rather than N.
// Callers should re-check Get after acquiring, since the winner will have
// populated the entry.
//
// The returned release is idempotent, so a caller can free the lock as soon as
// the entry is stored — before streaming to the client — and still `defer` it
// for the error paths. Holding it across the response would let one slow client
// stall every other viewer of the same image.
func (c *Cache) Lock(key string) func() {
	if c == nil {
		return func() {}
	}
	for {
		c.mu.Lock()
		wait, busy := c.inflight[key]
		if !busy {
			done := make(chan struct{})
			c.inflight[key] = done
			c.mu.Unlock()
			var once sync.Once
			return func() {
				once.Do(func() {
					c.mu.Lock()
					delete(c.inflight, key)
					c.mu.Unlock()
					close(done)
				})
			}
		}
		c.mu.Unlock()
		<-wait
	}
}

// Sweep removes expired entries, then oldest-first until the cache fits its
// byte budget.
func (c *Cache) Sweep() {
	if c == nil {
		return
	}
	entries, err := os.ReadDir(c.dir)
	if err != nil {
		return
	}

	type item struct {
		path string
		mod  time.Time
		size int64
	}
	var items []item
	var total int64

	for _, e := range entries {
		if e.IsDir() {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		path := filepath.Join(c.dir, e.Name())
		// Sweep abandoned temp files from interrupted writes too.
		if strings.HasPrefix(e.Name(), ".tmp-") {
			if time.Since(info.ModTime()) > time.Hour {
				_ = os.Remove(path)
			}
			continue
		}
		if time.Since(info.ModTime()) > c.ttl {
			_ = os.Remove(path)
			continue
		}
		items = append(items, item{path: path, mod: info.ModTime(), size: info.Size()})
		total += info.Size()
	}

	if total <= c.maxBytes {
		return
	}
	sort.Slice(items, func(i, j int) bool { return items[i].mod.Before(items[j].mod) })
	for _, it := range items {
		if total <= c.maxBytes {
			return
		}
		if err := os.Remove(it.path); err == nil {
			total -= it.size
		}
	}
}

// StartSweeper runs Sweep on an interval until stop is closed.
func (c *Cache) StartSweeper(interval time.Duration, stop <-chan struct{}) {
	if c == nil || interval <= 0 {
		return
	}
	go func() {
		ticker := time.NewTicker(interval)
		defer ticker.Stop()
		c.Sweep()
		for {
			select {
			case <-ticker.C:
				c.Sweep()
			case <-stop:
				return
			}
		}
	}()
}
