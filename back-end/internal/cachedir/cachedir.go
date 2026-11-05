// Package cachedir picks where the server keeps data it can rebuild but should
// not lose on every restart: fetched Google photos and Let's Encrypt
// certificates.
package cachedir

import (
	"os"
	"path/filepath"
)

// Default returns <user cache dir>/leftorright/<name>: $XDG_CACHE_HOME or
// ~/.cache on Linux. Both caches used to default to the temp directory, which
// is cleared on reboot (and is never a volume in a container), so every restart
// paid for each photo again and asked Let's Encrypt for new certificates,
// which it rate-limits. The temp directory is the fallback when there is no
// home directory.
func Default(name string) string {
	base, err := os.UserCacheDir()
	if err != nil || base == "" {
		base = os.TempDir()
	}
	return filepath.Join(base, "leftorright", name)
}
