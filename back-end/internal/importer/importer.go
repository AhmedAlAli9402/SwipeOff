package importer

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"leftOrRight/internal/googlebudget"
)

// Config holds the import configuration.
type Config struct {
	APIKey       string
	Pool         *pgxpool.Pool
	Limit        int // 0 = unlimited
	Exhaustive   bool
	SkipExisting bool
	SeenFilePath string  // "" = auto-detect
	MaxResults   int     // 1-20, default 20
	RadiusMeters float64 // default 12000
	DefaultCity  string  // default "Manama"
	// SearchCenters and TextQueries replace the built-in Bahrain sweep when
	// set. Nearby Search uses only the first center unless the run is
	// exhaustive or limited.
	SearchCenters []SearchCenter
	TextQueries   []string
}

// Result is the final import summary.
type Result struct {
	Imported    int            `json:"imported"`
	Images      int            `json:"images"`
	Skipped     int            `json:"skipped"`
	SkipDetails map[string]int `json:"skipDetails"`
	ImportedIDs []string       `json:"importedIds"`
}

type searchNearbyResponse struct {
	Places []place `json:"places"`
}

type searchTextResponse struct {
	Places        []place `json:"places"`
	NextPageToken string  `json:"nextPageToken"`
}

type place struct {
	ID                 string             `json:"id"`
	DisplayName        placeName          `json:"displayName"`
	Rating             float64            `json:"rating"`
	PrimaryType        string             `json:"primaryType"`
	PrimaryTypeName    placeName          `json:"primaryTypeDisplayName"`
	Types              []string           `json:"types"`
	PriceLevel         string             `json:"priceLevel"`
	FormattedAddress   string             `json:"formattedAddress"`
	ShortFormattedAddr string             `json:"shortFormattedAddress"`
	WebsiteURI         string             `json:"websiteUri"`
	AddressComponents  []addressComponent `json:"addressComponents"`
	Location           location           `json:"location"`
	Photos             []photo            `json:"photos"`
}

type placeName struct {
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

// SearchCenter is a point Nearby Search sweeps around.
type SearchCenter struct {
	Name      string
	Latitude  float64
	Longitude float64
}

// Run executes the Google Places restaurant import. progress receives log lines.
func Run(ctx context.Context, cfg Config, progress func(string)) (Result, error) {
	if cfg.MaxResults <= 0 || cfg.MaxResults > 20 {
		cfg.MaxResults = 20
	}
	if cfg.RadiusMeters <= 0 {
		cfg.RadiusMeters = 12000
	}
	if cfg.DefaultCity == "" {
		cfg.DefaultCity = "Manama"
	}

	seenPath := cfg.SeenFilePath
	if seenPath == "" {
		seenPath = resolveSeenRestaurantsPath()
	}

	seenNameKeys, err := loadSeenRestaurantNameKeys(seenPath)
	if err != nil {
		return Result{}, err
	}
	progress(fmt.Sprintf("Loaded %d previously seen restaurant names from %s", len(seenNameKeys), seenPath))

	client := googlebudget.Client(20 * time.Second)
	nearbyEndpoint := "https://places.googleapis.com/v1/places:searchNearby"
	textEndpoint := "https://places.googleapis.com/v1/places:searchText"

	searchCenters := cfg.SearchCenters
	if len(searchCenters) == 0 {
		searchCenters = defaultBahrainSearchCenters()
	}
	useExpandedSearch := cfg.Exhaustive || cfg.Limit > 0
	if !useExpandedSearch && len(searchCenters) > 1 {
		searchCenters = searchCenters[:1]
	}

	counts := map[string]int{
		"missing_id_or_name":    0,
		"duplicate_place":       0,
		"duplicate_branch":      0,
		"type_excluded":         0,
		"outside_bahrain":       0,
		"previously_seen":       0,
		"existing_db":           0,
		"existing_check_failed": 0,
		"invalid_name":          0,
		"save_failed":           0,
	}

	importedRestaurants := 0
	importedImages := 0
	importedIDs := make([]string, 0)
	importedNameKeys := make(map[string]string)
	seenPlaceIDs := make(map[string]struct{})

	// result snapshots what has been committed so far. Every exit returns it,
	// including errors and cancellation: each restaurant is saved in its own
	// transaction as the run goes, so a run that fails part-way has still
	// written rows, and returning an empty Result hid which ones.
	result := func() Result {
		skipped := 0
		for _, v := range counts {
			skipped += v
		}
		return Result{
			Imported:    importedRestaurants,
			Images:      importedImages,
			Skipped:     skipped,
			SkipDetails: counts,
			ImportedIDs: importedIDs,
		}
	}

	reachedLimit := func() bool {
		return cfg.Limit > 0 && importedRestaurants >= cfg.Limit
	}
	// Set when Google refuses for the day's request budget: every further
	// call would fail too, so the run stops as if cancelled.
	budgetSpent := false
	cancelled := func() bool {
		return ctx.Err() != nil || budgetSpent
	}

	processPlace := func(p place, importSource string) {
		if reachedLimit() || cancelled() {
			return
		}
		progress(fmt.Sprintf("Restaurant: %s (ID: %s, Rating: %.1f)", p.DisplayName.Text, p.ID, p.Rating))

		if strings.TrimSpace(p.ID) == "" || strings.TrimSpace(p.DisplayName.Text) == "" {
			counts["missing_id_or_name"]++
			progress("  Skipped: missing id or name")
			return
		}
		if _, ok := seenPlaceIDs[p.ID]; ok {
			counts["duplicate_place"]++
			progress("  Skipped duplicate Google place in this import run")
			return
		}
		seenPlaceIDs[p.ID] = struct{}{}

		if skip, reason := shouldSkipPlace(p); skip {
			counts["type_excluded"]++
			progress("  Skipped excluded place: " + reason)
			return
		}
		if skip, reason := shouldSkipOutsideBahrain(p); skip {
			counts["outside_bahrain"]++
			progress("  Skipped outside Bahrain: " + reason)
			return
		}
		nameKey := normalizeRestaurantNameKey(p.DisplayName.Text)
		if nameKey == "" {
			counts["invalid_name"]++
			progress("  Skipped: name could not be normalized")
			return
		}
		if existingID, ok := importedNameKeys[nameKey]; ok {
			counts["duplicate_branch"]++
			progress(fmt.Sprintf("  Skipped duplicate branch for name_key=%s existing_restaurant_id=%s", nameKey, existingID))
			return
		}
		if _, ok := seenNameKeys[nameKey]; ok {
			counts["previously_seen"]++
			progress(fmt.Sprintf("  Skipped previously seen restaurant name_key=%s", nameKey))
			return
		}
		if cfg.SkipExisting {
			existingID, exists, lookupErr := findExistingRestaurantID(ctx, cfg.Pool, p.ID, nameKey)
			if lookupErr != nil {
				counts["existing_check_failed"]++
				progress("  Existing check failed: " + lookupErr.Error())
				return
			}
			if exists {
				counts["existing_db"]++
				importedNameKeys[nameKey] = existingID
				progress(fmt.Sprintf("  Skipped existing restaurant_id=%s name_key=%s", existingID, nameKey))
				_ = appendSeenRestaurant(seenPath, seenNameKeys, nameKey, p.DisplayName.Text, p.ID)
				return
			}
		}

		detail, detailErr := fetchPlaceDetails(ctx, client, cfg.APIKey, p.ID)
		if detailErr != nil {
			if ctx.Err() != nil {
				return
			}
			if errors.Is(detailErr, googlebudget.ErrExhausted) {
				budgetSpent = true
				return
			}
			progress("  Place Details failed; using Nearby Search data only: " + detailErr.Error())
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
		city := cfg.DefaultCity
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
			ctx, cfg.Pool,
			p.DisplayName.Text, price, cuisines, city, attributes, photoURLs, p.ID, nameKey,
		)
		if saveErr != nil {
			counts["save_failed"]++
			progress("  Save failed: " + saveErr.Error())
			return
		}

		importedRestaurants++
		importedImages += savedImageCount
		importedIDs = append(importedIDs, restaurantID)
		importedNameKeys[nameKey] = restaurantID
		_ = appendSeenRestaurant(seenPath, seenNameKeys, nameKey, p.DisplayName.Text, p.ID)
		progress(fmt.Sprintf("  Saved restaurant_id=%s photos=%d", restaurantID, savedImageCount))
	}

	if useExpandedSearch {
		textQueries := cfg.TextQueries
		if len(textQueries) == 0 {
			textQueries = defaultBahrainTextSearchQueries()
		}
		progress(fmt.Sprintf("Running Text Search coverage with %d queries.", len(textQueries)))
		for _, query := range textQueries {
			if reachedLimit() || cancelled() {
				break
			}
			pageToken := ""
			for page := 1; ; page++ {
				if reachedLimit() || cancelled() {
					break
				}
				progress(fmt.Sprintf("Text Search: %q page=%d", query, page))
				found, fetchErr := fetchTextSearchRestaurants(ctx, client, cfg.APIKey, textEndpoint, query, cfg.MaxResults, pageToken)
				if fetchErr != nil {
					return result(), fetchErr
				}
				for _, p := range found.Places {
					if cancelled() {
						break
					}
					processPlace(p, "text_search:"+query)
				}
				if reachedLimit() || cancelled() || strings.TrimSpace(found.NextPageToken) == "" {
					break
				}
				pageToken = found.NextPageToken
			}
		}
	}

	for _, center := range searchCenters {
		if reachedLimit() || cancelled() {
			break
		}
		progress(fmt.Sprintf("Nearby Search: %s (%.4f, %.4f) radius=%.0fm", center.Name, center.Latitude, center.Longitude, cfg.RadiusMeters))
		nearby, fetchErr := fetchNearbyRestaurants(ctx, client, cfg.APIKey, nearbyEndpoint, cfg.MaxResults, cfg.RadiusMeters, center)
		if fetchErr != nil {
			return result(), fetchErr
		}
		for _, p := range nearby.Places {
			if cancelled() {
				break
			}
			if reachedLimit() {
				progress(fmt.Sprintf("Reached import limit (%d), stopping.", cfg.Limit))
				break
			}
			processPlace(p, "nearby_search:"+center.Name)
		}
	}
	if err := ctx.Err(); err != nil {
		progress("Import stopped by user.")
		return result(), err
	}
	if budgetSpent {
		progress("Import stopped: the daily Google request budget is spent (GOOGLE_DAILY_REQUEST_LIMIT).")
		return result(), googlebudget.ErrExhausted
	}

	r := result()
	progress(fmt.Sprintf("Import completed: restaurants=%d images=%d skipped=%d", r.Imported, r.Images, r.Skipped))
	return r, nil
}

func fetchNearbyRestaurants(ctx context.Context, client *http.Client, apiKey, endpoint string, maxResults int, radiusMeters float64, center SearchCenter) (searchNearbyResponse, error) {
	body := []byte(fmt.Sprintf(`{
		"includedTypes": ["restaurant"],
		"maxResultCount": %d,
		"locationRestriction": {
			"circle": {
				"center": {"latitude": %.6f, "longitude": %.6f},
				"radius": %.1f
			}
		}
	}`, maxResults, center.Latitude, center.Longitude, radiusMeters))

	req, err := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewBuffer(body))
	if err != nil {
		return searchNearbyResponse{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Goog-Api-Key", apiKey)
	req.Header.Set("X-Goog-FieldMask",
		"places.id,places.displayName,places.rating,places.primaryType,places.primaryTypeDisplayName,places.types,places.priceLevel,places.formattedAddress,places.shortFormattedAddress,places.addressComponents,places.location,places.photos.name,places.photos.widthPx,places.photos.heightPx",
	)
	resp, err := client.Do(req)
	if err != nil {
		return searchNearbyResponse{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var errBody map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&errBody)
		out, _ := json.MarshalIndent(errBody, "", "  ")
		return searchNearbyResponse{}, fmt.Errorf("google places search failed for %s: %s %s", center.Name, resp.Status, string(out))
	}
	var result searchNearbyResponse
	return result, json.NewDecoder(resp.Body).Decode(&result)
}

func fetchTextSearchRestaurants(ctx context.Context, client *http.Client, apiKey, endpoint, query string, pageSize int, pageToken string) (searchTextResponse, error) {
	body := map[string]any{
		"textQuery":    query,
		"pageSize":     pageSize,
		"includedType": "restaurant",
		"regionCode":   "BH",
		"languageCode": "en",
		"locationRestriction": map[string]any{
			"rectangle": map[string]any{
				"low":  map[string]float64{"latitude": 25.55, "longitude": 50.30},
				"high": map[string]float64{"latitude": 26.35, "longitude": 50.85},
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
	req, err := http.NewRequestWithContext(ctx, "POST", endpoint, bytes.NewBuffer(payload))
	if err != nil {
		return searchTextResponse{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Goog-Api-Key", apiKey)
	req.Header.Set("X-Goog-FieldMask",
		"places.id,places.displayName,places.rating,places.primaryType,places.primaryTypeDisplayName,places.types,places.priceLevel,places.formattedAddress,places.shortFormattedAddress,places.addressComponents,places.location,places.photos.name,places.photos.widthPx,places.photos.heightPx,nextPageToken",
	)
	resp, err := client.Do(req)
	if err != nil {
		return searchTextResponse{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var errBody map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&errBody)
		out, _ := json.MarshalIndent(errBody, "", "  ")
		return searchTextResponse{}, fmt.Errorf("google text search failed for %q: %s %s", query, resp.Status, string(out))
	}
	var result searchTextResponse
	return result, json.NewDecoder(resp.Body).Decode(&result)
}

func fetchPlaceDetails(ctx context.Context, client *http.Client, apiKey, placeID string) (place, error) {
	detailsURL := "https://places.googleapis.com/v1/places/" + url.PathEscape(placeID)
	req, err := http.NewRequestWithContext(ctx, "GET", detailsURL, nil)
	if err != nil {
		return place{}, err
	}
	req.Header.Set("X-Goog-Api-Key", apiKey)
	req.Header.Set("X-Goog-FieldMask", "id,websiteUri,photos.name,photos.widthPx,photos.heightPx")
	resp, err := client.Do(req)
	if err != nil {
		return place{}, err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		var errBody map[string]any
		_ = json.NewDecoder(resp.Body).Decode(&errBody)
		out, _ := json.MarshalIndent(errBody, "", "  ")
		return place{}, fmt.Errorf("google place details failed for %s: %s %s", placeID, resp.Status, string(out))
	}
	var result place
	return result, json.NewDecoder(resp.Body).Decode(&result)
}

func mergeUniquePhotos(primary, secondary []photo) []photo {
	merged := make([]photo, 0, len(primary)+len(secondary))
	seen := make(map[string]struct{})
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

func pickPhotoCandidates(photos []photo) []photo {
	limit := 20
	if len(photos) < limit {
		limit = len(photos)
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

func resolveSeenRestaurantsPath() string {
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

func appendSeenRestaurant(path string, seen map[string]struct{}, nameKey, displayName, googlePlaceID string) error {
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
	_, err = file.WriteString(line)
	if err != nil {
		return err
	}
	seen[nameKey] = struct{}{}
	return nil
}

var nonASCIIAlnumPattern = regexp.MustCompile(`[^a-z0-9]+`)

func normalizeRestaurantNameKey(name string) string {
	name = strings.ToLower(strings.TrimSpace(name))
	replacer := strings.NewReplacer(
		"&", " and ", "+", " and ", "'", "", "’", "", "`", "",
		".", " ", ",", " ", "-", " ", "_", " ",
		"(", " ", ")", " ", "[", " ", "]", " ",
		"{", " ", "}", " ", "/", " ", "\\", " ",
		":", " ", ";", " ", "|", " ",
	)
	name = replacer.Replace(name)
	name = nonASCIIAlnumPattern.ReplaceAllString(name, " ")
	return strings.Join(strings.Fields(name), " ")
}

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

func isWithinBahrainBounds(lat, lng float64) bool {
	return lat >= 25.55 && lat <= 26.35 && lng >= 50.30 && lng <= 50.85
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
		for _, tag := range cuisineTagsByGoogleType[strings.ToLower(strings.TrimSpace(googleType))] {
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

func mapPriceLevel(level string) *string {
	var v string
	switch strings.TrimSpace(level) {
	case "PRICE_LEVEL_INEXPENSIVE":
		v = "$"
	case "PRICE_LEVEL_MODERATE":
		v = "$$"
	case "PRICE_LEVEL_EXPENSIVE":
		v = "$$$"
	case "PRICE_LEVEL_VERY_EXPENSIVE":
		v = "$$$$"
	default:
		return nil
	}
	return &v
}

func buildGooglePhotoProxyURL(photoName string, maxHeightPx int) string {
	q := url.Values{}
	q.Set("name", photoName)
	if maxHeightPx > 0 {
		q.Set("maxHeightPx", strconv.Itoa(maxHeightPx))
	}
	return "/google-places/photo?" + q.Encode()
}

func findExistingRestaurantID(ctx context.Context, pool *pgxpool.Pool, googlePlaceID, nameKey string) (string, bool, error) {
	var restaurantID string
	err := pool.QueryRow(ctx, `
		select id from restaurant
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
	ctx context.Context, pool *pgxpool.Pool,
	name string, price *string, cuisines []string, city string,
	attributes map[string]any, photoURLs []string,
	googlePlaceID, nameKey string,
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
		select id from restaurant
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
		// Merge rather than replace: keys written by other tools, such as the
		// classifier's photo_classification, live in the same column and were
		// wiped by every re-import.
		_, err = tx.Exec(ctx, `
			update restaurant set name=$2, price=$3, cuisines=$4, city=$5,
			  attributes = coalesce(attributes, '{}'::jsonb) || $6::jsonb
			where id=$1
		`, restaurantID, name, price, cuisines, city, string(attrJSON))
		if err != nil {
			return "", 0, err
		}
	}

	// Images are only ever added here. This used to delete every image of a
	// matched restaurant and insert the fresh list, which threw away the ones a
	// person had curated, resurrected photos already hidden as dead, and reset
	// the lifecycle columns so the next fix-images run re-checked (and re-billed)
	// everything. Existing rows now keep their flags; a URL already present is
	// left alone by the (restaurant_id, url) unique index.
	var nextOrder int
	if err := tx.QueryRow(ctx,
		`select coalesce(max(sort_order) + 1, 0) from restaurant_image where restaurant_id = $1`,
		restaurantID).Scan(&nextOrder); err != nil {
		return "", 0, err
	}

	saved := 0
	seenURLs := make(map[string]struct{}, len(photoURLs))
	for _, u := range photoURLs {
		if strings.TrimSpace(u) == "" {
			continue
		}
		if _, dup := seenURLs[u]; dup {
			continue
		}
		seenURLs[u] = struct{}{}
		tag, err := tx.Exec(ctx, `
			insert into restaurant_image (restaurant_id, url, is_primary, sort_order)
			values ($1, $2, false, $3)
			on conflict (restaurant_id, url) do nothing
		`, restaurantID, u, nextOrder)
		if err != nil {
			return "", saved, err
		}
		if tag.RowsAffected() == 1 {
			saved++
			nextOrder++
		}
	}

	// Pick a primary only when the restaurant has no usable one: the first
	// selected image in sort order, which for a new restaurant is the first
	// photo Google returned, as before.
	var hasPrimary bool
	if err := tx.QueryRow(ctx, `
		select exists (
		  select 1 from restaurant r
		  join restaurant_image i on i.restaurant_id = r.id and i.url = r.primary_image_url
		  where r.id = $1 and i.is_selected
		)`, restaurantID).Scan(&hasPrimary); err != nil {
		return "", saved, err
	}
	if !hasPrimary {
		var primary string
		err := tx.QueryRow(ctx, `
			select url from restaurant_image
			where restaurant_id = $1 and is_selected
			order by sort_order, url limit 1`, restaurantID).Scan(&primary)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return "", saved, err
		}
		if primary != "" {
			if _, err := tx.Exec(ctx,
				`update restaurant_image set is_primary = (url = $2) where restaurant_id = $1`,
				restaurantID, primary); err != nil {
				return "", saved, err
			}
			if _, err := tx.Exec(ctx,
				`update restaurant set primary_image_url = $2 where id = $1`,
				restaurantID, primary); err != nil {
				return "", saved, err
			}
		}
	}

	return restaurantID, saved, tx.Commit(ctx)
}

func defaultBahrainSearchCenters() []SearchCenter {
	return []SearchCenter{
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

func defaultBahrainTextSearchQueries() []string {
	areas := []string{
		"Bahrain", "Manama Bahrain", "Adliya Bahrain", "Juffair Bahrain",
		"Seef Bahrain", "Muharraq Bahrain", "Amwaj Islands Bahrain",
		"Busaiteen Bahrain", "Riffa Bahrain", "Isa Town Bahrain",
		"Hamad Town Bahrain", "A'ali Bahrain", "Saar Bahrain",
		"Janabiyah Bahrain", "Budaiya Bahrain", "Sanabis Bahrain",
		"Tubli Bahrain", "Sitra Bahrain", "Zallaq Bahrain", "Hoora Bahrain",
	}
	countrywideCategories := []string{
		"restaurants", "cafe", "fast food restaurant", "burger restaurant",
		"grill restaurant", "barbecue restaurant", "seafood restaurant",
		"pizza restaurant", "sushi restaurant", "shawarma restaurant",
		"kebab restaurant", "Indian restaurant", "Chinese restaurant",
		"Japanese restaurant", "Thai restaurant", "Lebanese restaurant",
		"Middle Eastern restaurant", "breakfast restaurant", "bakery",
		"dessert restaurant", "fried chicken restaurant", "steakhouse",
		"noodle restaurant", "sandwich shop",
	}

	queries := make([]string, 0)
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
