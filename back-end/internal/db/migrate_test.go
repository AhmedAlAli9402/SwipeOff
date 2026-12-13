package db

import (
	"context"
	"fmt"
	"os"
	"strings"
	"sync"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// These tests need a real Postgres: the whole point is that the migrations run
// correctly against a live server, which no amount of mocking would establish.
// Set TEST_DATABASE_URL to a server the test may create scratch databases on.
// CI provides one; locally, docker run -e POSTGRES_PASSWORD=... postgres:15.
func adminURL(t *testing.T) string {
	t.Helper()
	url := strings.TrimSpace(os.Getenv("TEST_DATABASE_URL"))
	if url == "" {
		t.Skip("TEST_DATABASE_URL not set; skipping migration integration tests")
	}
	return url
}

var dbCounter struct {
	sync.Mutex
	n int
}

// newTestDB creates an empty database of its own so tests cannot interfere.
func newTestDB(t *testing.T) *Store {
	t.Helper()
	ctx := context.Background()
	base := adminURL(t)

	admin, err := pgxpool.New(ctx, base)
	if err != nil {
		t.Fatalf("connect admin: %v", err)
	}
	defer admin.Close()

	dbCounter.Lock()
	dbCounter.n++
	name := fmt.Sprintf("lor_mig_%d_%d", os.Getpid(), dbCounter.n)
	dbCounter.Unlock()

	if _, err := admin.Exec(ctx, `drop database if exists `+name); err != nil {
		t.Fatalf("drop %s: %v", name, err)
	}
	if _, err := admin.Exec(ctx, `create database `+name); err != nil {
		t.Fatalf("create %s: %v", name, err)
	}

	store, err := New(ctx, replaceDBName(base, name))
	if err != nil {
		t.Fatalf("connect %s: %v", name, err)
	}
	t.Cleanup(func() {
		store.Close()
		cleanup, err := pgxpool.New(context.Background(), base)
		if err != nil {
			return
		}
		defer cleanup.Close()
		_, _ = cleanup.Exec(context.Background(), `drop database if exists `+name+` with (force)`)
	})
	return store
}

func replaceDBName(url, name string) string {
	base, query, hasQuery := strings.Cut(url, "?")
	trimmed := strings.TrimRight(base, "/")
	if idx := strings.LastIndex(trimmed, "/"); idx != -1 {
		trimmed = trimmed[:idx]
	}
	out := trimmed + "/" + name
	if hasQuery {
		out += "?" + query
	}
	return out
}

func columnExists(t *testing.T, s *Store, table, column string) bool {
	t.Helper()
	var exists bool
	err := s.Pool.QueryRow(context.Background(), `
		select exists (
			select 1 from information_schema.columns
			where table_name = $1 and column_name = $2
		)`, table, column).Scan(&exists)
	if err != nil {
		t.Fatalf("check %s.%s: %v", table, column, err)
	}
	return exists
}

func appliedVersions(t *testing.T, s *Store) []int {
	t.Helper()
	rows, err := s.Pool.Query(context.Background(), `select version from schema_migrations order by version`)
	if err != nil {
		t.Fatalf("read schema_migrations: %v", err)
	}
	defer rows.Close()
	var out []int
	for rows.Next() {
		var v int
		if err := rows.Scan(&v); err != nil {
			t.Fatal(err)
		}
		out = append(out, v)
	}
	return out
}

// The headline case: a brand new database must come up complete, with no
// runtime ALTER TABLE needed to make the session queries work.
func TestMigrateFreshDatabase(t *testing.T) {
	store := newTestDB(t)
	ctx := context.Background()

	ran, err := store.Migrate(ctx)
	if err != nil {
		t.Fatalf("migrate: %v", err)
	}

	all, err := LoadMigrations()
	if err != nil {
		t.Fatal(err)
	}
	if len(ran) != len(all) {
		t.Fatalf("expected all %d migrations to run, got %v", len(all), ran)
	}

	// max_battles is the column that did not exist in the old init script and
	// was being created from inside a failing request.
	if !columnExists(t, store, "decision_session", "max_battles") {
		t.Fatal("decision_session.max_battles missing after migrate")
	}
	for _, c := range []string{"last_checked_at", "is_manually_curated", "is_selected", "caption"} {
		if !columnExists(t, store, "restaurant_image", c) {
			t.Fatalf("restaurant_image.%s missing after migrate", c)
		}
	}
	if !columnExists(t, store, "restaurant", "photos_refreshed_at") {
		t.Fatal("restaurant.photos_refreshed_at missing after migrate")
	}

	// The views the read path depends on must be queryable.
	for _, view := range []string{"choice_restaurant", "choice_movie"} {
		if _, err := store.Pool.Exec(ctx, `select 1 from `+view+` limit 1`); err != nil {
			t.Fatalf("view %s not usable: %v", view, err)
		}
	}
}

// A session must be creatable immediately after migrating. This is the exact
// failure the runtime ALTER TABLE existed to paper over.
func TestCreateSessionWorksOnFreshDatabase(t *testing.T) {
	store := newTestDB(t)
	ctx := context.Background()
	if _, err := store.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}

	ses, err := store.CreateSession(ctx, "", "restaurants", 30, 12)
	if err != nil {
		t.Fatalf("CreateSession on a freshly migrated database: %v", err)
	}
	if ses.MaxBattles != 12 || ses.TimerSeconds != 30 {
		t.Fatalf("session did not round-trip its limits: %+v", ses)
	}
	if ses.InviteCode == "" {
		t.Fatal("expected an invite code")
	}
}

func TestMigrateIsIdempotent(t *testing.T) {
	store := newTestDB(t)
	ctx := context.Background()

	first, err := store.Migrate(ctx)
	if err != nil {
		t.Fatalf("first migrate: %v", err)
	}
	second, err := store.Migrate(ctx)
	if err != nil {
		t.Fatalf("second migrate: %v", err)
	}
	if len(second) != 0 {
		t.Fatalf("second run should be a no-op, applied %v", second)
	}
	if got := len(appliedVersions(t, store)); got != len(first) {
		t.Fatalf("expected %d recorded migrations, got %d", len(first), got)
	}
}

// Simulates a database created before max_battles existed: baseline applied and
// recorded, later migrations not. This is the state every existing environment
// is actually in.
func TestMigrateConvergesLegacyDatabase(t *testing.T) {
	store := newTestDB(t)
	ctx := context.Background()

	all, err := LoadMigrations()
	if err != nil {
		t.Fatal(err)
	}
	baseline := all[0]

	if _, err := store.Pool.Exec(ctx, baseline.SQL); err != nil {
		t.Fatalf("apply baseline directly: %v", err)
	}
	if _, err := store.Pool.Exec(ctx, `
		create table if not exists schema_migrations (
			version int primary key, name text not null,
			checksum text not null, applied_at timestamptz not null default now()
		)`); err != nil {
		t.Fatal(err)
	}
	if _, err := store.Pool.Exec(ctx,
		`insert into schema_migrations (version, name, checksum) values ($1,$2,$3)`,
		baseline.Version, baseline.Name, baseline.Checksum); err != nil {
		t.Fatal(err)
	}

	if columnExists(t, store, "decision_session", "max_battles") {
		t.Fatal("precondition failed: legacy database should not have max_battles")
	}

	ran, err := store.Migrate(ctx)
	if err != nil {
		t.Fatalf("migrate legacy: %v", err)
	}
	if len(ran) != len(all)-1 {
		t.Fatalf("expected the %d post-baseline migrations, got %v", len(all)-1, ran)
	}
	if !columnExists(t, store, "decision_session", "max_battles") {
		t.Fatal("max_battles still missing after converging a legacy database")
	}
	if _, err := store.CreateSession(ctx, "", "movies", 30, 5); err != nil {
		t.Fatalf("CreateSession after converging: %v", err)
	}
}

// Re-running the baseline over an existing schema must not build a second copy
// of every index under a different name.
func TestBaselineDoesNotDuplicateIndexes(t *testing.T) {
	store := newTestDB(t)
	ctx := context.Background()

	if _, err := store.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	count := func() int {
		var n int
		if err := store.Pool.QueryRow(ctx,
			`select count(*) from pg_indexes where schemaname = 'public'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := count()

	all, err := LoadMigrations()
	if err != nil {
		t.Fatal(err)
	}
	if _, err := store.Pool.Exec(ctx, all[0].SQL); err != nil {
		t.Fatalf("re-apply baseline: %v", err)
	}

	if after := count(); after != before {
		t.Fatalf("re-applying the baseline changed the index count: %d -> %d", before, after)
	}
}

// Editing a migration after it has shipped is a mistake that would otherwise
// only surface as two environments quietly diverging.
func TestMigrateDetectsModifiedMigration(t *testing.T) {
	store := newTestDB(t)
	ctx := context.Background()

	if _, err := store.Migrate(ctx); err != nil {
		t.Fatalf("migrate: %v", err)
	}
	if _, err := store.Pool.Exec(ctx,
		`update schema_migrations set checksum = 'deadbeef' where version = 1`); err != nil {
		t.Fatal(err)
	}

	_, err := store.Migrate(ctx)
	if err == nil {
		t.Fatal("expected a checksum mismatch to be reported")
	}
	if !strings.Contains(err.Error(), "modified after being applied") {
		t.Fatalf("unexpected error: %v", err)
	}
}

// Two instances starting together must not both try to apply the same
// migration; the advisory lock serialises them.
func TestMigrateIsSafeConcurrently(t *testing.T) {
	store := newTestDB(t)
	ctx := context.Background()

	const racers = 4
	var wg sync.WaitGroup
	errs := make([]error, racers)
	counts := make([]int, racers)

	for i := 0; i < racers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			ran, err := store.Migrate(ctx)
			errs[i], counts[i] = err, len(ran)
		}(i)
	}
	wg.Wait()

	total := 0
	for i, err := range errs {
		if err != nil {
			t.Fatalf("racer %d failed: %v", i, err)
		}
		total += counts[i]
	}

	all, err := LoadMigrations()
	if err != nil {
		t.Fatal(err)
	}
	if total != len(all) {
		t.Fatalf("each migration should be applied exactly once across all racers, got %d for %d migrations", total, len(all))
	}
}

func TestLoadMigrationsOrdersAndParses(t *testing.T) {
	all, err := LoadMigrations()
	if err != nil {
		t.Fatalf("LoadMigrations: %v", err)
	}
	if len(all) == 0 {
		t.Fatal("no migrations were embedded")
	}
	for i, m := range all {
		if i > 0 && m.Version <= all[i-1].Version {
			t.Fatalf("migrations out of order: %s after %s", m, all[i-1])
		}
		if m.Name == "" || m.SQL == "" || len(m.Checksum) != 64 {
			t.Fatalf("migration %d not fully loaded: %+v", m.Version, m)
		}
	}
	if all[0].Version != 1 || all[0].Name != "baseline" {
		t.Fatalf("expected 0001_baseline first, got %s", all[0])
	}
}

func TestParseMigrationNameRejectsMalformed(t *testing.T) {
	for _, bad := range []string{
		"baseline.sql",      // no version
		"0001.sql",          // no name
		"abc_baseline.sql",  // non-numeric version
		"0000_baseline.sql", // version must be above zero
		"_baseline.sql",     // empty version
	} {
		if _, _, err := parseMigrationName(bad); err == nil {
			t.Fatalf("expected %q to be rejected", bad)
		}
	}
	v, name, err := parseMigrationName("0012_add_widgets.sql")
	if err != nil || v != 12 || name != "add_widgets" {
		t.Fatalf("got (%d, %q, %v)", v, name, err)
	}
}
