package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"log"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/joho/godotenv"
)

type searchNearbyResponse struct {
	Places []place `json:"places"`
}

type searchTextResponse struct {
	Places        []place `json:"places"`
	NextPageToken string  `json:"nextPageToken"`
}

type place struct {
	ID                 string             `json:"id"`
	DisplayName        name               `json:"displayName"`
	Rating             float64            `json:"rating"`
	PrimaryType        string             `json:"primaryType"`
	PrimaryTypeName    name               `json:"primaryTypeDisplayName"`
	Types              []string           `json:"types"`
	PriceLevel         string             `json:"priceLevel"`
	FormattedAddress   string             `json:"formattedAddress"`
	ShortFormattedAddr string             `json:"shortFormattedAddress"`
	WebsiteURI         string             `json:"websiteUri"`
	AddressComponents  []addressComponent `json:"addressComponents"`
	Location           location           `json:"location"`
	Photos             []photo            `json:"photos"`
}

type name struct {
	Text string `json:"text"`
}

type addressComponent struct {
	LongText  string   `json:"longText"`
	ShortText string   `json:"shortText"`
	Types     []string `json:"types"`
}

type location struct {
	Latitude  float64 `json:"latitude"`
	Longitude float64 `json:"longitude"`
}

type photo struct {
	Name     string `json:"name"`
	WidthPx  int    `json:"widthPx"`
	HeightPx int    `json:"heightPx"`
}

type searchCenter struct {
	Name      string
	Latitude  float64
	Longitude float64
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func pickPhotoCandidates(photos []photo) []photo {
	limit := min(20, len(photos))
	if limit == 0 {
		return nil
	}

	candidates := make([]photo, 0, limit)
	for i := 0; i < limit; i++ {
		p := photos[i]
		if p.Name == "" {
			continue
		}
		candidates = append(candidates, p)
	}
	return candidates
}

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

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, databaseURL)
	if err != nil {
		log.Fatal(err)
	}
	defer pool.Close()

	nearbyEndpoint := "https://places.googleapis.com/v1/places:searchNearby"
	textEndpoint := "https://places.googleapis.com/v1/places:searchText"
	maxResults := 20
	if raw := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_MAX_RESULTS")); raw != "" {
		if parsed, parseErr := strconv.Atoi(raw); parseErr == nil && parsed > 0 && parsed <= 20 {
			maxResults = parsed
		}
	}
	queryRadiusMeters := 12000.0
	if raw := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_RADIUS_METERS")); raw != "" {
		if parsed, parseErr := strconv.ParseFloat(raw, 64); parseErr == nil && parsed > 0 {
			queryRadiusMeters = parsed
		}
	}
	defaultCity := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_CITY"))
	if defaultCity == "" {
		defaultCity = "Manama"
	}

	client := &http.Client{Timeout: 20 * time.Second}
	searchCenters := loadSearchCenters()
	useExpandedSearch := *exhaustive || *importLimit > 0
	if !useExpandedSearch && len(searchCenters) > 1 {
		searchCenters = searchCenters[:1]
	}
	if *importLimit > 0 && len(searchCenters) > 1 && queryRadiusMeters > 20000 {
		fmt.Printf("Warning: GOOGLE_PLACES_RADIUS_METERS=%.0f may overlap Saudi results during the Bahrain center sweep.\n", queryRadiusMeters)
	}
	seenRestaurantsPath := resolveSeenRestaurantsPath()
	seenNameKeys, err := loadSeenRestaurantNameKeys(seenRestaurantsPath)
	if err != nil {
		log.Fatal(err)
	}
	fmt.Printf("Loaded %d previously seen restaurant names from %s\n", len(seenNameKeys), seenRestaurantsPath)

	importedRestaurants := 0
	importedImages := 0
	missingIDOrNamePlaces := 0
	duplicatePlaceIDPlaces := 0
	typeExcludedPlaces := 0
	outsideBahrainPlaces := 0
	invalidNamePlaces := 0
	duplicateBranchPlaces := 0
	previouslySeenPlaces := 0
	existingDBPlaces := 0
	existingCheckFailedPlaces := 0
	saveFailedPlaces := 0
	importedRestaurantIDs := make([]string, 0, maxResults)
	importedNameKeys := make(map[string]string)
	seenPlaceIDs := make(map[string]struct{})

	reachedLimit := func() bool {
		return *importLimit > 0 && importedRestaurants >= *importLimit
	}

	processPlace := func(p place, importSource string) {
		if reachedLimit() {
			return
		}

		fmt.Printf("Restaurant: %s (ID: %s, Rating: %.1f)\n", p.DisplayName.Text, p.ID, p.Rating)

		if strings.TrimSpace(p.ID) == "" || strings.TrimSpace(p.DisplayName.Text) == "" {
			missingIDOrNamePlaces++
			fmt.Println("  Skipped: missing id or name")
			return
		}
		if _, ok := seenPlaceIDs[p.ID]; ok {
			duplicatePlaceIDPlaces++
			fmt.Println("  Skipped duplicate Google place in this import run")
			return
		}
		seenPlaceIDs[p.ID] = struct{}{}
		if skip, reason := shouldSkipPlace(p); skip {
			typeExcludedPlaces++
			fmt.Printf("  Skipped excluded place: %s\n", reason)
			return
		}
		if skip, reason := shouldSkipOutsideBahrain(p); skip {
			outsideBahrainPlaces++
			fmt.Printf("  Skipped outside Bahrain: %s\n", reason)
			return
		}
		nameKey := normalizeRestaurantNameKey(p.DisplayName.Text)
		if nameKey == "" {
			invalidNamePlaces++
			fmt.Println("  Skipped: name could not be normalized")
			return
		}
		if existingID, ok := importedNameKeys[nameKey]; ok {
			duplicateBranchPlaces++
			fmt.Printf("  Skipped duplicate branch for name_key=%s existing_restaurant_id=%s\n", nameKey, existingID)
			return
		}
		if _, ok := seenNameKeys[nameKey]; ok {
			previouslySeenPlaces++
			fmt.Printf("  Skipped previously seen restaurant name_key=%s\n", nameKey)
			return
		}
		if *skipExisting {
			existingID, exists, lookupErr := findExistingRestaurantID(ctx, pool, p.ID, nameKey)
			if lookupErr != nil {
				existingCheckFailedPlaces++
				fmt.Println("  Existing check failed:", lookupErr)
				return
			}
			if exists {
				existingDBPlaces++
				importedNameKeys[nameKey] = existingID
				fmt.Printf("  Skipped existing restaurant_id=%s name_key=%s\n", existingID, nameKey)
				if err := appendSeenRestaurant(seenRestaurantsPath, seenNameKeys, nameKey, p.DisplayName.Text, p.ID); err != nil {
					fmt.Println("  Failed to update seen restaurants file:", err)
				}
				return
			}
		}

		detail, detailErr := fetchPlaceDetails(client, apiKey, p.ID)
		if detailErr != nil {
			fmt.Println("  Place Details failed; using Nearby Search data only:", detailErr)
		}
		mergedPhotos := mergeUniquePhotos(p.Photos, detail.Photos)
		websiteURI := strings.TrimSpace(detail.WebsiteURI)

		photoCandidates := pickPhotoCandidates(mergedPhotos)
		photoURLs := make([]string, 0, len(photoCandidates))
		for _, candidate := range photoCandidates {
			photoURLs = append(photoURLs, buildGooglePhotoProxyURL(candidate.Name, 800))
		}
		cuisines := buildCuisineTags(p)
		price := mapPriceLevel(p.PriceLevel)
		city := defaultCity
		if strings.TrimSpace(p.ShortFormattedAddr) != "" {
			city = p.ShortFormattedAddr
		}
		attributes := map[string]any{
			"google_place_id":                  p.ID,
			"google_primary_type":              p.PrimaryType,
			"google_primary_type_display_name": p.PrimaryTypeName.Text,
			"google_types":                     p.Types,
			"google_import_source":             importSource,
			"restaurant_name_key":              nameKey,
			"source":                           "google_places",
			"rating":                           p.Rating,
		}
		if websiteURI != "" {
			attributes["website_uri"] = websiteURI
		}

		restaurantID, savedImageCount, saveErr := upsertRestaurantWithImages(
			ctx,
			pool,
			p.DisplayName.Text,
			price,
			cuisines,
			city,
			attributes,
			photoURLs,
			p.ID,
			nameKey,
		)
		if saveErr != nil {
			saveFailedPlaces++
			fmt.Println("  Save failed:", saveErr)
			return
		}

		importedRestaurants++
		importedImages += savedImageCount
		importedRestaurantIDs = append(importedRestaurantIDs, restaurantID)
		importedNameKeys[nameKey] = restaurantID
		if err := appendSeenRestaurant(seenRestaurantsPath, seenNameKeys, nameKey, p.DisplayName.Text, p.ID); err != nil {
			fmt.Println("  Failed to update seen restaurants file:", err)
		}
		fmt.Printf("  Saved restaurant_id=%s photos=%d\n", restaurantID, savedImageCount)
	}

	if useExpandedSearch {
		textQueries := loadTextSearchQueries()
		fmt.Printf("Running Text Search coverage with %d queries.\n", len(textQueries))
		for _, query := range textQueries {
			if reachedLimit() {
				break
			}

			pageToken := ""
			for page := 1; ; page++ {
				if reachedLimit() {
					break
				}

				fmt.Printf("Text Search: %q page=%d page_size=%d\n", query, page, maxResults)
				result, fetchErr := fetchTextSearchRestaurants(client, apiKey, textEndpoint, query, maxResults, pageToken)
				if fetchErr != nil {
					log.Fatal(fetchErr)
				}
				for _, p := range result.Places {
					processPlace(p, "text_search:"+query)
				}
				if reachedLimit() || strings.TrimSpace(result.NextPageToken) == "" {
					break
				}
				pageToken = result.NextPageToken
			}
		}
	}

	for _, center := range searchCenters {
		if reachedLimit() {
			break
		}

		fmt.Printf("Nearby Search: %s (%.4f, %.4f) radius=%.0fm max_results=%d\n", center.Name, center.Latitude, center.Longitude, queryRadiusMeters, maxResults)
		result, fetchErr := fetchNearbyRestaurants(client, apiKey, nearbyEndpoint, maxResults, queryRadiusMeters, center)
		if fetchErr != nil {
			log.Fatal(fetchErr)
		}

		for _, p := range result.Places {
			if reachedLimit() {
				fmt.Printf("Reached import limit (%d), stopping.\n", *importLimit)
				break
			}
			processPlace(p, "nearby_search:"+center.Name)
		}
	}

	if *importLimit > 0 && importedRestaurants < *importLimit {
		if useExpandedSearch {
			fmt.Printf("Import limit not reached: imported %d of %d after Text Search coverage and %d Nearby centers.\n", importedRestaurants, *importLimit, len(searchCenters))
		} else {
			fmt.Printf("Import limit not reached: imported %d of %d after searching %d Nearby centers.\n", importedRestaurants, *importLimit, len(searchCenters))
		}
	}

	skippedPlaces := missingIDOrNamePlaces +
		duplicatePlaceIDPlaces +
		typeExcludedPlaces +
		outsideBahrainPlaces +
		invalidNamePlaces +
		duplicateBranchPlaces +
		previouslySeenPlaces +
		existingDBPlaces +
		existingCheckFailedPlaces +
		saveFailedPlaces
	fmt.Printf(
		"\nImport completed: restaurants=%d images=%d skipped=%d\n",
		importedRestaurants,
		importedImages,
		skippedPlaces,
	)
	fmt.Printf(
		"Skip summary: missing_id_or_name=%d duplicate_place=%d duplicate_branch=%d type_excluded=%d outside_bahrain=%d previously_seen=%d existing_db=%d existing_check_failed=%d invalid_name=%d save_failed=%d\n",
		missingIDOrNamePlaces,
		duplicatePlaceIDPlaces,
		duplicateBranchPlaces,
		typeExcludedPlaces,
		outsideBahrainPlaces,
		previouslySeenPlaces,
		existingDBPlaces,
		existingCheckFailedPlaces,
		invalidNamePlaces,
		saveFailedPlaces,
	)

	if *classifyPhotos {
		if err := runPhotoClassifier(importedRestaurantIDs); err != nil {
			log.Fatal(err)
		}
	}
}

func fetchNearbyRestaurants(
	client *http.Client,
	apiKey string,
	endpoint string,
	maxResults int,
	queryRadiusMeters float64,
	center searchCenter,
) (searchNearbyResponse, error) {
	body := []byte(fmt.Sprintf(`{
		"includedTypes": ["restaurant"],
		"maxResultCount": %d,
		"locationRestriction": {
			"circle": {
				"center": {
					"latitude": %.6f,
					"longitude": %.6f
				},
				"radius": %.1f
			}
		}
	}`, maxResults, center.Latitude, center.Longitude, queryRadiusMeters))

	req, err := http.NewRequest("POST", endpoint, bytes.NewBuffer(body))
	if err != nil {
		return searchNearbyResponse{}, err
	}

	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Goog-Api-Key", apiKey)
	req.Header.Set(
		"X-Goog-FieldMask",
		"places.id,places.displayName,places.rating,places.primaryType,places.primaryTypeDisplayName,places.types,places.priceLevel,places.formattedAddress,places.shortFormattedAddress,places.addressComponents,places.location,places.photos.name,places.photos.widthPx,places.photos.heightPx",
	)

	resp, err := client.Do(req)
	if err != nil {
		return searchNearbyResponse{}, err
	}
	defer resp.Body.Close()

	fmt.Println("Status:", resp.Status)
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		var errBody map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&errBody)
		out, _ := json.MarshalIndent(errBody, "", "  ")
		fmt.Println(string(out))
		return searchNearbyResponse{}, fmt.Errorf("google places search failed for %s: %s", center.Name, resp.Status)
	}

	var result searchNearbyResponse
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return searchNearbyResponse{}, err
	}
	return result, nil
}

func fetchTextSearchRestaurants(
	client *http.Client,
	apiKey string,
	endpoint string,
	query string,
	pageSize int,
	pageToken string,
) (searchTextResponse, error) {
	body := map[string]any{
		"textQuery":    query,
		"pageSize":     pageSize,
		"includedType": "restaurant",
		"regionCode":   "BH",
		"languageCode": "en",
		"locationRestriction": map[string]any{
			"rectangle": map[string]any{
				"low": map[string]float64{
					"latitude":  25.55,
					"longitude": 50.30,
				},
				"high": map[string]float64{
					"latitude":  26.35,
					"longitude": 50.85,
				},
			},
		},
	}
	if strings.TrimSpace(pageToken) != "" {
		body["pageToken"] = pageToken
	}

	payload, err := json.Marshal(body)
	if err != nil {
		return searchTextResponse{}, err
	}

	req, err := http.NewRequest("POST", endpoint, bytes.NewBuffer(payload))
	if err != nil {
		return searchTextResponse{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Goog-Api-Key", apiKey)
	req.Header.Set(
		"X-Goog-FieldMask",
		"places.id,places.displayName,places.rating,places.primaryType,places.primaryTypeDisplayName,places.types,places.priceLevel,places.formattedAddress,places.shortFormattedAddress,places.addressComponents,places.location,places.photos.name,places.photos.widthPx,places.photos.heightPx,nextPageToken",
	)

	resp, err := client.Do(req)
	if err != nil {
		return searchTextResponse{}, err
	}
	defer resp.Body.Close()

	fmt.Println("Status:", resp.Status)
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		var errBody map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&errBody)
		out, _ := json.MarshalIndent(errBody, "", "  ")
		fmt.Println(string(out))
		return searchTextResponse{}, fmt.Errorf("google text search failed for %q: %s", query, resp.Status)
	}

	var result searchTextResponse
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return searchTextResponse{}, err
	}
	return result, nil
}

func fetchPlaceDetails(client *http.Client, apiKey string, placeID string) (place, error) {
	detailsURL := "https://places.googleapis.com/v1/places/" + url.PathEscape(placeID)
	req, err := http.NewRequest("GET", detailsURL, nil)
	if err != nil {
		return place{}, err
	}
	req.Header.Set("X-Goog-Api-Key", apiKey)
	req.Header.Set(
		"X-Goog-FieldMask",
		"id,websiteUri,photos.name,photos.widthPx,photos.heightPx",
	)

	resp, err := client.Do(req)
	if err != nil {
		return place{}, err
	}
	defer resp.Body.Close()

	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		var errBody map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&errBody)
		out, _ := json.MarshalIndent(errBody, "", "  ")
		return place{}, fmt.Errorf("google place details failed for %s: %s %s", placeID, resp.Status, string(out))
	}

	var result place
	if err := json.NewDecoder(resp.Body).Decode(&result); err != nil {
		return place{}, err
	}
	return result, nil
}

func mergeUniquePhotos(primary []photo, secondary []photo) []photo {
	merged := make([]photo, 0, len(primary)+len(secondary))
	seen := make(map[string]struct{}, len(primary)+len(secondary))
	add := func(p photo) {
		name := strings.TrimSpace(p.Name)
		if name == "" {
			return
		}
		if _, ok := seen[name]; ok {
			return
		}
		seen[name] = struct{}{}
		p.Name = name
		merged = append(merged, p)
	}

	for _, p := range primary {
		add(p)
	}
	for _, p := range secondary {
		add(p)
	}
	return merged
}

func loadSearchCenters() []searchCenter {
	if raw := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_SEARCH_CENTERS")); raw != "" {
		centers := parseSearchCenters(raw)
		if len(centers) > 0 {
			return centers
		}
		fmt.Println("GOOGLE_PLACES_SEARCH_CENTERS was set but no valid centers were parsed; using defaults.")
	}
	return defaultBahrainSearchCenters()
}

func loadTextSearchQueries() []string {
	if raw := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_TEXT_QUERIES")); raw != "" {
		queries := parseSemicolonList(raw)
		if len(queries) > 0 {
			return queries
		}
		fmt.Println("GOOGLE_PLACES_TEXT_QUERIES was set but no valid queries were parsed; using defaults.")
	}
	return defaultBahrainTextSearchQueries()
}

func resolveSeenRestaurantsPath() string {
	if raw := strings.TrimSpace(os.Getenv("GOOGLE_PLACES_SEEN_RESTAURANTS_FILE")); raw != "" {
		return raw
	}
	if _, err := os.Stat("scripts"); err == nil {
		return filepath.Join("scripts", "google_places_seen_restaurants.txt")
	}
	return filepath.Join("back-end", "scripts", "google_places_seen_restaurants.txt")
}

func loadSeenRestaurantNameKeys(path string) (map[string]struct{}, error) {
	seen := make(map[string]struct{})
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return seen, nil
		}
		return nil, err
	}

	for _, rawLine := range strings.Split(string(data), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		fields := strings.Split(line, "\t")
		nameKey := strings.TrimSpace(fields[0])
		if nameKey == "" {
			continue
		}
		seen[nameKey] = struct{}{}
	}
	return seen, nil
}

func appendSeenRestaurant(path string, seen map[string]struct{}, nameKey string, displayName string, googlePlaceID string) error {
	nameKey = strings.TrimSpace(nameKey)
	if nameKey == "" {
		return nil
	}
	if _, ok := seen[nameKey]; ok {
		return nil
	}
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}

	file, err := os.OpenFile(path, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return err
	}
	defer file.Close()

	line := strings.Join([]string{
		nameKey,
		strings.ReplaceAll(strings.TrimSpace(displayName), "\t", " "),
		strings.TrimSpace(googlePlaceID),
		time.Now().Format(time.RFC3339),
	}, "\t") + "\n"
	if _, err := file.WriteString(line); err != nil {
		return err
	}
	seen[nameKey] = struct{}{}
	return nil
}

func parseSearchCenters(raw string) []searchCenter {
	chunks := strings.Split(raw, ";")
	centers := make([]searchCenter, 0, len(chunks))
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
		centers = append(centers, searchCenter{
			Name:      name,
			Latitude:  lat,
			Longitude: lng,
		})
	}
	return centers
}

func defaultBahrainSearchCenters() []searchCenter {
	return []searchCenter{
		{Name: "Manama", Latitude: 26.2235, Longitude: 50.5876},
		{Name: "Muharraq", Latitude: 26.2572, Longitude: 50.6119},
		{Name: "Seef", Latitude: 26.2386, Longitude: 50.5364},
		{Name: "Riffa", Latitude: 26.1290, Longitude: 50.5550},
		{Name: "Isa Town", Latitude: 26.1736, Longitude: 50.5478},
		{Name: "Hamad Town", Latitude: 26.1153, Longitude: 50.5069},
		{Name: "Sitra", Latitude: 26.1547, Longitude: 50.6206},
		{Name: "Budaiya", Latitude: 26.2154, Longitude: 50.4500},
		{Name: "Zallaq", Latitude: 26.0522, Longitude: 50.4837},
	}
}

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

func defaultBahrainTextSearchQueries() []string {
	areas := []string{
		"Bahrain",
		"Manama Bahrain",
		"Adliya Bahrain",
		"Juffair Bahrain",
		"Seef Bahrain",
		"Muharraq Bahrain",
		"Amwaj Islands Bahrain",
		"Busaiteen Bahrain",
		"Riffa Bahrain",
		"Isa Town Bahrain",
		"Hamad Town Bahrain",
		"A'ali Bahrain",
		"Saar Bahrain",
		"Janabiyah Bahrain",
		"Budaiya Bahrain",
		"Sanabis Bahrain",
		"Tubli Bahrain",
		"Sitra Bahrain",
		"Zallaq Bahrain",
		"Hoora Bahrain",
	}
	countrywideCategories := []string{
		"restaurants",
		"cafe",
		"fast food restaurant",
		"burger restaurant",
		"grill restaurant",
		"barbecue restaurant",
		"seafood restaurant",
		"pizza restaurant",
		"sushi restaurant",
		"shawarma restaurant",
		"kebab restaurant",
		"Indian restaurant",
		"Chinese restaurant",
		"Japanese restaurant",
		"Thai restaurant",
		"Lebanese restaurant",
		"Middle Eastern restaurant",
		"breakfast restaurant",
		"bakery",
		"dessert restaurant",
		"fried chicken restaurant",
		"steakhouse",
		"noodle restaurant",
		"sandwich shop",
	}

	queries := make([]string, 0, len(areas)*2+len(countrywideCategories))
	seen := make(map[string]struct{})
	add := func(query string) {
		query = strings.TrimSpace(query)
		if query == "" {
			return
		}
		key := strings.ToLower(query)
		if _, ok := seen[key]; ok {
			return
		}
		seen[key] = struct{}{}
		queries = append(queries, query)
	}

	for _, area := range areas {
		add("restaurants in " + area)
		add("cafes in " + area)
	}
	for _, category := range countrywideCategories {
		add(category + " in Bahrain")
	}
	return queries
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

func mapPriceLevel(level string) *string {
	switch strings.TrimSpace(level) {
	case "PRICE_LEVEL_INEXPENSIVE":
		v := "$"
		return &v
	case "PRICE_LEVEL_MODERATE":
		v := "$$"
		return &v
	case "PRICE_LEVEL_EXPENSIVE":
		v := "$$$"
		return &v
	case "PRICE_LEVEL_VERY_EXPENSIVE":
		v := "$$$$"
		return &v
	default:
		return nil
	}
}

func normalizeRestaurantNameKey(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	replacer := strings.NewReplacer(
		"&", " and ",
		"+", " and ",
		"'", "",
		"’", "",
		"`", "",
		".", " ",
		",", " ",
		"-", " ",
		"_", " ",
		"(", " ",
		")", " ",
		"[", " ",
		"]", " ",
		"{", " ",
		"}", " ",
		"/", " ",
		"\\", " ",
		":", " ",
		";", " ",
		"|", " ",
	)
	name = replacer.Replace(name)
	name = nonASCIIAlnumPattern.ReplaceAllString(name, " ")
	return strings.Join(strings.Fields(name), " ")
}

var nonASCIIAlnumPattern = regexp.MustCompile(`[^a-z0-9]+`)

var excludedPrimaryTypes = map[string]string{
	"bar":             "primary type is bar",
	"business_center": "primary type is business center",
	"night_club":      "primary type is night club",
	"pub":             "primary type is pub",
	"shopping_mall":   "primary type is shopping mall",
}

var excludedAnyTypes = map[string]string{
	"bed_and_breakfast": "place type is lodging",
	"campground":        "place type is lodging",
	"guest_house":       "place type is lodging",
	"hostel":            "place type is lodging",
	"hotel":             "place type is hotel",
	"lodging":           "place type is lodging",
	"motel":             "place type is lodging",
	"resort_hotel":      "place type is hotel",
	"rv_park":           "place type is lodging",
}

func shouldSkipPlace(p place) (bool, string) {
	primaryType := strings.ToLower(strings.TrimSpace(p.PrimaryType))
	if reason, ok := excludedPrimaryTypes[primaryType]; ok {
		return true, reason
	}
	if reason, ok := excludedAnyTypes[primaryType]; ok {
		return true, reason
	}
	for _, rawType := range p.Types {
		placeType := strings.ToLower(strings.TrimSpace(rawType))
		if reason, ok := excludedAnyTypes[placeType]; ok {
			return true, reason
		}
	}
	return false, ""
}

func shouldSkipOutsideBahrain(p place) (bool, string) {
	for _, component := range p.AddressComponents {
		for _, componentType := range component.Types {
			if componentType != "country" {
				continue
			}
			countryCode := strings.ToUpper(strings.TrimSpace(component.ShortText))
			if countryCode == "BH" {
				return false, ""
			}
			if countryCode != "" {
				return true, "country is " + countryCode
			}
			countryName := strings.ToLower(strings.TrimSpace(component.LongText))
			if countryName == "bahrain" {
				return false, ""
			}
			if countryName != "" {
				return true, "country is " + component.LongText
			}
		}
	}

	if p.Location.Latitude == 0 && p.Location.Longitude == 0 {
		return false, ""
	}
	if !isWithinBahrainBounds(p.Location.Latitude, p.Location.Longitude) {
		return true, fmt.Sprintf("location %.5f,%.5f is outside Bahrain bounds", p.Location.Latitude, p.Location.Longitude)
	}
	return false, ""
}

func isWithinBahrainBounds(latitude, longitude float64) bool {
	return latitude >= 25.55 &&
		latitude <= 26.35 &&
		longitude >= 50.30 &&
		longitude <= 50.85
}

var cuisineTagsByGoogleType = map[string][]string{
	"afghani_restaurant":        {"Afghan", "Middle Eastern"},
	"african_restaurant":        {"African"},
	"american_restaurant":       {"American"},
	"arab_restaurant":           {"Middle Eastern"},
	"argentinian_restaurant":    {"Argentinian", "Latin American", "Grill"},
	"asian_restaurant":          {"Asian"},
	"bagel_shop":                {"Bakery", "Cafe"},
	"bakery":                    {"Bakery", "Cafe"},
	"bar":                       {"Bar"},
	"bar_and_grill":             {"Bar", "Grill"},
	"barbecue_restaurant":       {"Barbecue", "Grill"},
	"brazilian_restaurant":      {"Brazilian", "Latin American", "Grill"},
	"breakfast_restaurant":      {"Breakfast", "Cafe"},
	"brunch_restaurant":         {"Breakfast", "Cafe"},
	"buffet_restaurant":         {"Buffet"},
	"cafe":                      {"Cafe"},
	"cafeteria":                 {"Cafe"},
	"cajun_restaurant":          {"Cajun", "American"},
	"candy_store":               {"Dessert"},
	"caribbean_restaurant":      {"Caribbean", "Latin American"},
	"cat_cafe":                  {"Cafe"},
	"chicken_restaurant":        {"Chicken", "Casual"},
	"chicken_wings_restaurant":  {"Chicken", "Fast Food", "Casual"},
	"chinese_restaurant":        {"Chinese", "Asian"},
	"chocolate_factory":         {"Dessert"},
	"chocolate_shop":            {"Dessert"},
	"cocktail_bar":              {"Bar"},
	"coffee_shop":               {"Cafe"},
	"confectionery":             {"Dessert"},
	"creole_restaurant":         {"Creole", "American"},
	"creperie":                  {"French", "Dessert", "Cafe"},
	"deli":                      {"Deli", "Sandwiches"},
	"dessert_restaurant":        {"Dessert"},
	"dim_sum_restaurant":        {"Chinese", "Asian"},
	"diner":                     {"American", "Casual"},
	"dog_cafe":                  {"Cafe"},
	"donut_shop":                {"Dessert", "Bakery"},
	"falafel_restaurant":        {"Middle Eastern", "Vegetarian"},
	"fast_food_restaurant":      {"Fast Food", "Casual"},
	"filipino_restaurant":       {"Filipino", "Asian"},
	"fine_dining_restaurant":    {"Fine Dining"},
	"fish_and_chips_restaurant": {"Seafood", "Fast Food", "Casual"},
	"food_court":                {"Casual"},
	"french_restaurant":         {"French", "European"},
	"fried_chicken_restaurant":  {"Chicken", "Fast Food", "Casual"},
	"german_restaurant":         {"German", "European"},
	"greek_restaurant":          {"Greek", "Mediterranean"},
	"gyro_restaurant":           {"Greek", "Mediterranean", "Casual"},
	"hamburger_restaurant":      {"Burgers", "Fast Food", "American"},
	"hawaiian_restaurant":       {"Hawaiian", "American"},
	"health_food_restaurant":    {"Healthy"},
	"hot_dog_restaurant":        {"Hot Dogs", "Fast Food", "American"},
	"hot_pot_restaurant":        {"Hot Pot", "Asian"},
	"ice_cream_shop":            {"Dessert"},
	"indian_restaurant":         {"Indian", "Asian"},
	"indonesian_restaurant":     {"Indonesian", "Asian"},
	"irish_pub":                 {"Pub", "Bar"},
	"italian_restaurant":        {"Italian", "European"},
	"jamaican_restaurant":       {"Jamaican", "Caribbean"},
	"japanese_restaurant":       {"Japanese", "Asian"},
	"juice_shop":                {"Juice", "Healthy"},
	"kebab_shop":                {"Middle Eastern", "Grill", "Casual"},
	"korean_restaurant":         {"Korean", "Asian"},
	"latin_american_restaurant": {"Latin American"},
	"lebanese_restaurant":       {"Lebanese", "Middle Eastern", "Mediterranean"},
	"malaysian_restaurant":      {"Malaysian", "Asian"},
	"mediterranean_restaurant":  {"Mediterranean"},
	"mexican_restaurant":        {"Mexican", "Latin American"},
	"middle_eastern_restaurant": {"Middle Eastern"},
	"noodle_shop":               {"Noodles", "Asian"},
	"pakistani_restaurant":      {"Pakistani", "Asian"},
	"pancake_restaurant":        {"Breakfast", "Cafe"},
	"patisserie":                {"Bakery", "Dessert", "Cafe"},
	"peruvian_restaurant":       {"Peruvian", "Latin American"},
	"persian_restaurant":        {"Persian", "Middle Eastern"},
	"pho_restaurant":            {"Vietnamese", "Asian", "Noodles"},
	"pizza_restaurant":          {"Pizza", "Italian", "Casual"},
	"poke_bar":                  {"Poke", "Seafood", "Healthy"},
	"pub":                       {"Pub", "Bar"},
	"ramen_restaurant":          {"Ramen", "Japanese", "Asian", "Noodles"},
	"salad_shop":                {"Healthy", "Vegetarian"},
	"sandwich_shop":             {"Sandwiches", "Casual"},
	"seafood_restaurant":        {"Seafood"},
	"shawarma_restaurant":       {"Middle Eastern", "Grill", "Casual"},
	"soul_food_restaurant":      {"Soul Food", "American"},
	"southern_restaurant":       {"Southern", "American"},
	"spanish_restaurant":        {"Spanish", "European", "Mediterranean"},
	"sports_bar":                {"Bar", "Casual"},
	"steak_house":               {"Steakhouse", "Grill"},
	"sushi_restaurant":          {"Sushi", "Japanese", "Asian"},
	"taco_restaurant":           {"Mexican", "Latin American", "Casual"},
	"tapas_restaurant":          {"Spanish", "Mediterranean"},
	"tea_house":                 {"Cafe"},
	"tex_mex_restaurant":        {"Mexican", "Latin American", "American"},
	"thai_restaurant":           {"Thai", "Asian"},
	"turkish_restaurant":        {"Turkish", "Middle Eastern", "Mediterranean", "Grill"},
	"vegan_restaurant":          {"Vegan", "Healthy"},
	"vegetarian_restaurant":     {"Vegetarian", "Healthy"},
	"vietnamese_restaurant":     {"Vietnamese", "Asian"},
	"waffle_restaurant":         {"Breakfast", "Cafe"},
	"wine_bar":                  {"Bar"},
}

func buildCuisineTags(p place) []string {
	seen := make(map[string]struct{})
	out := make([]string, 0, 6)

	add := func(tag string) {
		tag = strings.TrimSpace(tag)
		if tag == "" {
			return
		}
		if _, ok := seen[tag]; ok {
			return
		}
		seen[tag] = struct{}{}
		out = append(out, tag)
	}

	addGoogleType := func(googleType string) {
		normalizedType := strings.ToLower(strings.TrimSpace(googleType))
		for _, tag := range cuisineTagsByGoogleType[normalizedType] {
			add(tag)
		}
	}

	addGoogleType(p.PrimaryType)
	for _, t := range p.Types {
		addGoogleType(t)
	}

	if len(out) == 0 {
		add("Restaurant")
	}

	return out
}

func findExistingRestaurantID(
	ctx context.Context,
	pool *pgxpool.Pool,
	googlePlaceID string,
	nameKey string,
) (string, bool, error) {
	var restaurantID string
	err := pool.QueryRow(ctx, `
		select id
		from restaurant
		where attributes->>'restaurant_name_key' = $1
		   or attributes->>'google_place_id' = $2
		   or trim(regexp_replace(regexp_replace(lower(name), '&|\+', ' and ', 'g'), '[^a-z0-9]+', ' ', 'g')) = $1
		limit 1
	`, nameKey, googlePlaceID).Scan(&restaurantID)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", false, nil
	}
	if err != nil {
		return "", false, err
	}
	return restaurantID, true, nil
}

func upsertRestaurantWithImages(
	ctx context.Context,
	pool *pgxpool.Pool,
	name string,
	price *string,
	cuisines []string,
	city string,
	attributes map[string]any,
	photoURLs []string,
	googlePlaceID string,
	nameKey string,
) (string, int, error) {
	tx, err := pool.Begin(ctx)
	if err != nil {
		return "", 0, err
	}
	defer tx.Rollback(ctx)

	attrJSON, err := json.Marshal(attributes)
	if err != nil {
		return "", 0, err
	}

	var restaurantID string
	err = tx.QueryRow(ctx, `
		select id
		from restaurant
		where attributes->>'restaurant_name_key' = $1
		   or attributes->>'google_place_id' = $2
		   or trim(regexp_replace(regexp_replace(lower(name), '&|\+', ' and ', 'g'), '[^a-z0-9]+', ' ', 'g')) = $1
		limit 1
	`, nameKey, googlePlaceID).Scan(&restaurantID)

	if err != nil {
		if !errors.Is(err, pgx.ErrNoRows) {
			return "", 0, err
		}
		err = tx.QueryRow(ctx, `
			insert into restaurant (name, price, cuisines, city, primary_image_url, attributes)
			values ($1, $2, $3, $4, null, $5::jsonb)
			returning id
		`, name, price, cuisines, city, string(attrJSON)).Scan(&restaurantID)
		if err != nil {
			return "", 0, err
		}
	} else {
		_, err = tx.Exec(ctx, `
			update restaurant
			set name = $2,
			    price = $3,
			    cuisines = $4,
			    city = $5,
			    attributes = $6::jsonb
			where id = $1
		`, restaurantID, name, price, cuisines, city, string(attrJSON))
		if err != nil {
			return "", 0, err
		}
	}

	_, err = tx.Exec(ctx, `delete from restaurant_image where restaurant_id = $1`, restaurantID)
	if err != nil {
		return "", 0, err
	}

	saved := 0
	primary := ""
	for idx, url := range photoURLs {
		if strings.TrimSpace(url) == "" {
			continue
		}
		isPrimary := idx == 0
		_, err = tx.Exec(ctx, `
			insert into restaurant_image (restaurant_id, url, is_primary, sort_order)
			values ($1, $2, $3, $4)
		`, restaurantID, url, isPrimary, idx)
		if err != nil {
			return "", saved, err
		}
		if isPrimary {
			primary = url
		}
		saved++
	}

	_, err = tx.Exec(ctx, `
		update restaurant
		set primary_image_url = $2
		where id = $1
	`, restaurantID, primary)
	if err != nil {
		return "", saved, err
	}

	if err := tx.Commit(ctx); err != nil {
		return "", saved, err
	}
	return restaurantID, saved, nil
}

func buildGooglePhotoProxyURL(photoName string, maxHeightPx int) string {
	q := url.Values{}
	q.Set("name", photoName)
	if maxHeightPx > 0 {
		q.Set("maxHeightPx", strconv.Itoa(maxHeightPx))
	}
	return "/google-places/photo?" + q.Encode()
}
