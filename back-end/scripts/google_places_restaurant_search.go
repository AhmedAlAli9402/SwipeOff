package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"sort"

	"github.com/joho/godotenv"
)

type searchNearbyResponse struct {
	Places []place `json:"places"`
}

type place struct {
	ID          string  `json:"id"`
	DisplayName name    `json:"displayName"`
	Rating      float64 `json:"rating"`
	Photos      []photo `json:"photos"`
}

type name struct {
	Text string `json:"text"`
}

type photo struct {
	Name     string `json:"name"`
	WidthPx  int    `json:"widthPx"`
	HeightPx int    `json:"heightPx"`
}

type scoredPhoto struct {
	Photo       photo
	Index       int
	Score       int
	AspectRatio float64
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func scorePhoto(p photo, photoIndex int) (int, float64) {
	score := 0
	width := p.WidthPx
	height := p.HeightPx

	aspectRatio := 0.0
	if height > 0 {
		aspectRatio = float64(width) / float64(height)
	}

	if width > 1000 {
		score += 2
	}
	if width > height {
		score += 2
	}
	if photoIndex < 3 {
		score += 3
	}
	if aspectRatio > 1.2 {
		score += 1
	}

	return score, aspectRatio
}

func pickBestPhotos(photos []photo) []scoredPhoto {
	limit := min(10, len(photos))
	if limit == 0 {
		return nil
	}

	candidates := make([]scoredPhoto, 0, limit)
	for i := 0; i < limit; i++ {
		p := photos[i]
		if p.Name == "" {
			continue
		}
		score, aspect := scorePhoto(p, i)
		candidates = append(candidates, scoredPhoto{
			Photo:       p,
			Index:       i,
			Score:       score,
			AspectRatio: aspect,
		})
	}

	sort.SliceStable(candidates, func(i, j int) bool {
		if candidates[i].Score != candidates[j].Score {
			return candidates[i].Score > candidates[j].Score
		}
		return candidates[i].Index < candidates[j].Index
	})

	if len(candidates) > 5 {
		candidates = candidates[:5]
	}
	return candidates
}

func main() {
	// Best effort: load back-end/.env when running from repo root or back-end dir.
	_ = godotenv.Load()
	_ = godotenv.Load(".env")
	_ = godotenv.Load("back-end/.env")

	apiKey := os.Getenv("GOOGLE_PLACES_API_KEY")
	if apiKey == "" {
		log.Fatal("GOOGLE_PLACES_API_KEY is not set")
	}
	url := "https://places.googleapis.com/v1/places:searchNearby"

	body := []byte(`{
		"includedTypes": ["restaurant"],
		"maxResultCount": 10,
		"locationRestriction": {
			"circle": {
				"center": {
					"latitude": 26.2235,
					"longitude": 50.5876
				},
				"radius": 50000.0
			}
		}
	}`)

	req, err := http.NewRequest("POST", url, bytes.NewBuffer(body))
	if err != nil {
		log.Fatal(err)
	}

	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-Goog-Api-Key", apiKey)
	req.Header.Set(
		"X-Goog-FieldMask",
		"places.id,places.displayName,places.rating,places.photos.name,places.photos.widthPx,places.photos.heightPx",
	)

	client := &http.Client{}
	resp, err := client.Do(req)
	if err != nil {
		log.Fatal(err)
	}
	defer resp.Body.Close()

	respBody, err := io.ReadAll(resp.Body)
	if err != nil {
		log.Fatal(err)
	}

	fmt.Println("Status:", resp.Status)
	if resp.StatusCode < http.StatusOK || resp.StatusCode >= http.StatusMultipleChoices {
		fmt.Println(string(respBody))
		return
	}

	var result searchNearbyResponse
	if err := json.Unmarshal(respBody, &result); err != nil {
		log.Fatal(err)
	}

	for _, p := range result.Places {
		fmt.Printf("Restaurant: %s (ID: %s, Rating: %.1f)\n", p.DisplayName.Text, p.ID, p.Rating)

		bestPhotos := pickBestPhotos(p.Photos)
		if len(bestPhotos) == 0 {
			fmt.Println("  No photos available")
			continue
		}

		fmt.Printf("  Selected %d best photos (from up to first 10)\n", len(bestPhotos))
		for _, sp := range bestPhotos {
			imageURL := fmt.Sprintf(
				"https://places.googleapis.com/v1/%s/media?maxHeightPx=800&key=%s",
				sp.Photo.Name,
				apiKey,
			)
			fmt.Printf(
				"  Image #%d score=%d size=%dx%d aspect=%.2f\n",
				sp.Index,
				sp.Score,
				sp.Photo.WidthPx,
				sp.Photo.HeightPx,
				sp.AspectRatio,
			)
			fmt.Println("  Image URL:", imageURL)

			imageResp, err := client.Get(imageURL)
			if err != nil {
				fmt.Println("  Failed to fetch image:", err)
				continue
			}

			imageBytes, readErr := io.ReadAll(imageResp.Body)
			_ = imageResp.Body.Close()
			if readErr != nil {
				fmt.Println("  Failed to read image:", readErr)
				continue
			}

			fmt.Println("  Image status:", imageResp.Status)
			fmt.Println("  Downloaded image bytes:", len(imageBytes))
		}
	}
}
