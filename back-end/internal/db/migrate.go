package db

import (
	"context"
	"crypto/sha256"
	"embed"
	"encoding/hex"
	"fmt"
	"io/fs"
	"sort"
	"strconv"
	"strings"
)

//go:embed migrations/*.sql
var migrationFS embed.FS

// advisoryLockKey guards the migration run. Two instances starting at once will
// serialise on it rather than both trying to apply the same migration; the
// second finds the work already recorded and does nothing.
const advisoryLockKey int64 = 8264113

// Migration is one numbered SQL file, embedded at build time so a deployed
// binary carries its own schema and cannot be run against the wrong files.
type Migration struct {
	Version  int
	Name     string
	SQL      string
	Checksum string
}

func (m Migration) String() string {
	return fmt.Sprintf("%04d_%s", m.Version, m.Name)
}

// LoadMigrations reads and orders the embedded migrations, rejecting anything
// malformed or duplicated rather than silently skipping it.
func LoadMigrations() ([]Migration, error) {
	entries, err := fs.ReadDir(migrationFS, "migrations")
	if err != nil {
		return nil, fmt.Errorf("read migrations dir: %w", err)
	}

	migrations := make([]Migration, 0, len(entries))
	seen := make(map[int]string, len(entries))

	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		version, name, err := parseMigrationName(entry.Name())
		if err != nil {
			return nil, err
		}
		if prev, dup := seen[version]; dup {
			return nil, fmt.Errorf("duplicate migration version %d: %s and %s", version, prev, entry.Name())
		}
		seen[version] = entry.Name()

		body, err := migrationFS.ReadFile("migrations/" + entry.Name())
		if err != nil {
			return nil, fmt.Errorf("read %s: %w", entry.Name(), err)
		}
		sum := sha256.Sum256(body)
		migrations = append(migrations, Migration{
			Version:  version,
			Name:     name,
			SQL:      string(body),
			Checksum: hex.EncodeToString(sum[:]),
		})
	}

	sort.Slice(migrations, func(i, j int) bool { return migrations[i].Version < migrations[j].Version })
	return migrations, nil
}

// parseMigrationName splits "0002_session_limits.sql" into 2 and
// "session_limits".
func parseMigrationName(filename string) (int, string, error) {
	base := strings.TrimSuffix(filename, ".sql")
	prefix, name, found := strings.Cut(base, "_")
	if !found || prefix == "" || name == "" {
		return 0, "", fmt.Errorf("migration %q must be named <version>_<name>.sql", filename)
	}
	version, err := strconv.Atoi(prefix)
	if err != nil {
		return 0, "", fmt.Errorf("migration %q has a non-numeric version: %w", filename, err)
	}
	if version <= 0 {
		return 0, "", fmt.Errorf("migration %q must have a version above zero", filename)
	}
	return version, name, nil
}

// Migrate brings the database up to date and returns the migrations it applied.
//
// Each migration runs in its own transaction together with the row recording
// it, so a failure leaves the database on the last version that fully
// succeeded rather than half-way through one. Already-applied migrations have
// their checksum verified: editing a migration after it has shipped is a
// mistake that would otherwise go unnoticed until two environments diverged.
func (s *Store) Migrate(ctx context.Context) ([]string, error) {
	migrations, err := LoadMigrations()
	if err != nil {
		return nil, err
	}

	conn, err := s.Pool.Acquire(ctx)
	if err != nil {
		return nil, fmt.Errorf("acquire connection: %w", err)
	}
	defer conn.Release()

	if _, err := conn.Exec(ctx, `select pg_advisory_lock($1)`, advisoryLockKey); err != nil {
		return nil, fmt.Errorf("acquire migration lock: %w", err)
	}
	defer func() {
		// Uses a fresh context: the caller's may already be cancelled, and the
		// lock must still be released on this connection before it goes back.
		_, _ = conn.Exec(context.WithoutCancel(ctx), `select pg_advisory_unlock($1)`, advisoryLockKey)
	}()

	if _, err := conn.Exec(ctx, `
		create table if not exists schema_migrations (
			version    int primary key,
			name       text        not null,
			checksum   text        not null,
			applied_at timestamptz not null default now()
		)
	`); err != nil {
		return nil, fmt.Errorf("create schema_migrations: %w", err)
	}

	type record struct {
		name     string
		checksum string
	}
	applied := make(map[int]record)
	rows, err := conn.Query(ctx, `select version, name, checksum from schema_migrations`)
	if err != nil {
		return nil, fmt.Errorf("read schema_migrations: %w", err)
	}
	for rows.Next() {
		var v int
		var r record
		if err := rows.Scan(&v, &r.name, &r.checksum); err != nil {
			rows.Close()
			return nil, fmt.Errorf("scan schema_migrations: %w", err)
		}
		applied[v] = r
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read schema_migrations: %w", err)
	}

	var ran []string
	for _, m := range migrations {
		if prev, ok := applied[m.Version]; ok {
			if prev.checksum != m.Checksum {
				return ran, fmt.Errorf(
					"migration %s was modified after being applied (recorded %s, now %s); "+
						"add a new migration instead of editing an applied one",
					m, shortSum(prev.checksum), shortSum(m.Checksum))
			}
			continue
		}

		tx, err := conn.Begin(ctx)
		if err != nil {
			return ran, fmt.Errorf("begin %s: %w", m, err)
		}
		// Sent over the simple protocol, via the transaction's own connection.
		// A migration file holds many statements, and pgx's normal Exec path
		// prepares the string as a single statement, which rejects anything
		// with more than one.
		if _, err := tx.Conn().PgConn().Exec(ctx, m.SQL).ReadAll(); err != nil {
			_ = tx.Rollback(ctx)
			return ran, fmt.Errorf("apply %s: %w", m, err)
		}
		if _, err := tx.Exec(ctx,
			`insert into schema_migrations (version, name, checksum) values ($1, $2, $3)`,
			m.Version, m.Name, m.Checksum,
		); err != nil {
			_ = tx.Rollback(ctx)
			return ran, fmt.Errorf("record %s: %w", m, err)
		}
		if err := tx.Commit(ctx); err != nil {
			return ran, fmt.Errorf("commit %s: %w", m, err)
		}
		ran = append(ran, m.String())
	}

	return ran, nil
}

// shortSum abbreviates a checksum for error messages without assuming its
// length: a value read back from the database may be anything at all.
func shortSum(sum string) string {
	if len(sum) > 12 {
		return sum[:12]
	}
	return sum
}
