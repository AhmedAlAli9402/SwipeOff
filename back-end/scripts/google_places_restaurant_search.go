// Command google_places_restaurant_search imports Bahrain restaurants from the
// Google Places API into the database. It is a command-line front end for
// internal/importer, the same import the dashboard runs; see scripts/README.md.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"os"
	"os/exec"
	"os/signal"
	"strconv"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"

	"leftOrRight/internal/importer"
)

func main() {
	importLimit := flag.Int("limit", 0, "maximum number of restaurants to import (0 = no extra limit)")
	exhaustive := flag.Bool("exhaustive", false, "run expanded Text Search and Nearby Search coverage to import as many Bahrain restaurants as possible")
	classifyPhotos := flag.Bool("classify-photos", false, "run the Python OpenCLIP photo classifier after import")
	skipExisting := flag.Bool("skip-existing", false, "skip restaurants already in the database by normalized name or Google place id")
	flag.Parse()
	if *importLimit < 0 {
		log.Fatal("limit cannot be negative")
	}

	// Best effort: load back-end/.env when running from repo root or back-end dir.
	_ = godotenv.Load()
	_ = godotenv.Load(".env")
	_ = godotenv.Load("back-end/.env")

	apiKey := os.Getenv("GOOGLE_PLACES_API_KEY")
	if apiKey == "" {
		log.Fatal("GOOGLE_PLACES_API_KEY is not set")
	}
	databaseURL := os.Getenv("DATABASE_URL")
	if databaseURL == "" {
		log.Fatal("DATABASE_URL is not set")
	}

	cfg := importer.Config{
		APIKey:        apiKey,
		Limit:         *importLimit,
		Exhaustive:    *exhaustive,
		SkipExisting:  *skipExisting,
		SeenFilePath:  strings.TrimSpace(os.Getenv("GOOGLE_PLACES_SEEN_RESTAURANTS_FILE")),
		DefaultCity:   strings.TrimSpace(os.Getenv("GOOGLE_PLACES_CITY")),
		SearchCenters: parseSearchCenters(os.Getenv("GOOGLE_PLACES_SEARCH_CENTERS")),
		TextQueries:   parseSemicolonList(os.Getenv("GOOGLE_PLACES_TEXT_QUERIES")),
	}
	if raw := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_MAX_RESULTS")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil {
			cfg.MaxResults = parsed
		}
	}
	if raw := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_RADIUS_METERS")); raw != "" {
		if parsed, err := strconv.ParseFloat(raw, 64); err == nil {
			cfg.RadiusMeters = parsed
		}
	}
	if *importLimit > 0 && cfg.RadiusMeters > 20000 {
		fmt.Printf("Warning: GOOGLE_PLACES_RADIUS_METERS=%.0f may overlap Saudi results during the Bahrain center sweep.\n", cfg.RadiusMeters)
	}

	// Ctrl-C stops the import between places; what was saved stays saved.
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt)
	defer stop()

	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()
	cfg.Pool = pool

	result, err := importer.Run(ctx, cfg, func(line string) { fmt.Println(line) })
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Skip summary: %v\n", result.SkipDetails)

	if *classifyPhotos {
		if err := runPhotoClassifier(result.ImportedIDs); err != nil {
			log.Fatal(err)
		}
	}
}

// parseSearchCenters reads "lat,lng[,name];lat,lng[,name];..." and skips
// entries that do not parse.
func parseSearchCenters(raw string) []importer.SearchCenter {
	if strings.TrimSpace(raw) == "" {
		return nil
	}
	chunks := strings.Split(raw, ";")
	centers := make([]importer.SearchCenter, 0, len(chunks))
	for idx, chunk := range chunks {
		parts := strings.Split(chunk, ",")
		if len(parts) < 2 {
			continue
		}
		lat, latErr := strconv.ParseFloat(strings.TrimSpace(parts[0]), 64)
		lng, lngErr := strconv.ParseFloat(strings.TrimSpace(parts[1]), 64)
		if latErr != nil || lngErr != nil {
			continue
		}
		name := fmt.Sprintf("custom-%d", idx+1)
		if len(parts) >= 3 && strings.TrimSpace(parts[2]) != "" {
			name = strings.TrimSpace(parts[2])
		}
		centers = append(centers, importer.SearchCenter{Name: name, Latitude: lat, Longitude: lng})
	}
	return centers
}

// parseSemicolonList splits on ";", trimming entries and dropping blanks and
// case-insensitive duplicates.
func parseSemicolonList(raw string) []string {
	chunks := strings.Split(raw, ";")
	items := make([]string, 0, len(chunks))
	seen := make(map[string]struct{}, len(chunks))
	for _, chunk := range chunks {
		item := strings.TrimSpace(chunk)
		if item == "" {
			continue
		}
		key := strings.ToLower(item)
		if _, ok := seen[key]; ok {
			continue
		}
		seen[key] = struct{}{}
		items = append(items, item)
	}
	return items
}

func runPhotoClassifier(restaurantIDs []string) error {
	if len(restaurantIDs) == 0 {
		fmt.Println("Photo classifier skipped: no restaurants were imported.")
		return nil
	}

	scriptPath := "scripts/classify_restaurant_photos.py"
	if _, err := os.Stat(scriptPath); err != nil {
		scriptPath = "back-end/scripts/classify_restaurant_photos.py"
	}

	args := []string{scriptPath}
	for _, id := range restaurantIDs {
		args = append(args, "--restaurant-id", id)
	}

	cmd := exec.Command("python3", args...)
	cmd.Stdout = os.Stdout
	cmd.Stderr = os.Stderr
	cmd.Env = os.Environ()
	return cmd.Run()
}
