#!/usr/bin/env python3
"""Classify imported restaurant photos with OpenCLIP.

The Go importer stores Google photo proxy URLs as candidate rows in
restaurant_image. This script downloads those candidates, scores them against
restaurant-oriented labels, then:

- sets restaurant.primary_image_url to the best logo, signage, or exterior candidate
- replaces restaurant_image rows with the best food candidates
- adds broad visual cuisine tags to restaurant.cuisines
- removes near-duplicate photos with perceptual hashing before classification
- stores an audit summary in restaurant.attributes.photo_classification
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
from dataclasses import dataclass
from io import BytesIO
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, urljoin, urlparse

import imagehash
import psycopg
import requests
import torch
from PIL import Image, ImageOps
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

try:
    import open_clip
except ImportError as exc:
    raise SystemExit(
        "Missing dependency: open_clip. Install the classifier dependencies with "
        "`pip install -r scripts/requirements-photo-classifier.txt` from back-end/."
    ) from exc


LABEL_PROMPTS: dict[str, list[str]] = {
    "food": [
        "a close up photo of restaurant food",
        "a plated meal served in a restaurant",
        "prepared dishes on a restaurant table",
        "dessert or drinks served at a restaurant",
    ],
    "logo": [
        "a clean restaurant logo",
        "a restaurant brand logo on a plain background",
        "a close up of a restaurant logo mark",
        "a graphic logo for a restaurant",
    ],
    "signage": [
        "a close up photo of a restaurant sign",
        "a storefront sign with a restaurant name",
        "a restaurant sign or brand signage",
        "a wall sign showing the name of a restaurant",
    ],
    "interior": [
        "the interior dining room of a restaurant",
        "restaurant tables and chairs inside",
        "a restaurant counter or dining area",
    ],
    "exterior": [
        "the outside exterior of a restaurant building",
        "a restaurant storefront from the street",
        "the entrance of a restaurant",
    ],
    "menu": [
        "a restaurant menu with printed text",
        "a photo of a menu board",
        "a screenshot of menu items and prices",
    ],
    "people": [
        "people dining in a restaurant",
        "restaurant staff or customers posing for a photo",
        "a group of people at a restaurant",
    ],
    "bad_quality": [
        "a blurry low quality photo",
        "a dark unclear restaurant photo",
        "a mostly blank or unusable image",
    ],
}

VISUAL_CUISINE_PROMPTS: dict[str, list[str]] = {
    "Bakery": [
        "fresh bread pastries and baked goods",
        "croissants bread or bakery pastries",
    ],
    "Barbecue": [
        "barbecue meat with sauce",
        "smoked barbecue ribs or brisket",
    ],
    "Breakfast": [
        "breakfast food with eggs pancakes or waffles",
        "a breakfast plate served in a restaurant",
    ],
    "Burgers": [
        "a hamburger with fries",
        "a cheeseburger served in a restaurant",
    ],
    "Cafe": [
        "coffee drinks and cafe food",
        "coffee cups pastries and cafe dishes",
    ],
    "Chicken": [
        "a chicken dish served in a restaurant",
        "grilled chicken on a plate",
    ],
    "Dessert": [
        "dessert cake ice cream or sweets",
        "a sweet dessert served in a restaurant",
    ],
    "Fast Food": [
        "fast food meal with fries",
        "casual fast food served on a tray",
    ],
    "Fried Chicken": [
        "fried chicken pieces",
        "crispy fried chicken meal",
    ],
    "Grill": [
        "grilled meat skewers or kebab",
        "food cooked on a grill",
    ],
    "Healthy": [
        "healthy food salad bowl or vegetables",
        "fresh healthy restaurant meal",
    ],
    "Kebab": [
        "kebab skewers with grilled meat",
        "shawarma or kebab meat platter",
    ],
    "Noodles": [
        "noodles in a bowl",
        "stir fried noodles served in a restaurant",
    ],
    "Pasta": [
        "pasta with sauce on a plate",
        "spaghetti or pasta dish",
    ],
    "Pizza": [
        "pizza with cheese and toppings",
        "a sliced pizza served in a restaurant",
    ],
    "Ramen": [
        "ramen noodle soup bowl",
        "Japanese ramen with noodles and broth",
    ],
    "Salad": [
        "fresh salad in a bowl",
        "green salad with vegetables",
    ],
    "Sandwiches": [
        "sandwich or sub with fillings",
        "a deli sandwich served in a restaurant",
    ],
    "Seafood": [
        "seafood dish with fish shrimp or crab",
        "grilled fish or shrimp on a plate",
    ],
    "Steakhouse": [
        "steak on a plate",
        "grilled steak served in a restaurant",
    ],
    "Sushi": [
        "sushi rolls on a plate",
        "Japanese sushi and sashimi",
    ],
    "Tacos": [
        "tacos with fillings",
        "Mexican tacos served on a plate",
    ],
}


# The API serves at most this many images per restaurant
# (Store.ListSelectedRestaurantImages caps the query at 7, and the dashboard
# refuses to select more than 7). The primary occupies one of those slots, so
# food images beyond the remainder are stored but left unselected: they stay
# available for curation and re-promotion without being served to the app.
SELECTED_IMAGE_LIMIT = 7


@dataclass
class Candidate:
    url: str
    sort_order: int


@dataclass
class ClassifiedPhoto:
    url: str
    sort_order: int
    top_label: str
    scores: dict[str, float]
    visual_cuisine_scores: dict[str, float]


def load_env_file(path: Path) -> None:
    if not path.exists():
        return
    for raw_line in path.read_text().splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip().strip('"').strip("'")
        if key and key not in os.environ:
            os.environ[key] = value


def load_env() -> None:
    cwd = Path.cwd()
    load_env_file(cwd / ".env")
    load_env_file(cwd / "back-end" / ".env")
    load_env_file(Path(__file__).resolve().parents[1] / ".env")


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description="Classify restaurant photo candidates with OpenCLIP.")
    parser.add_argument("--limit", type=int, default=0, help="maximum number of restaurants to process")
    parser.add_argument(
        "--restaurant-id",
        action="append",
        default=[],
        help="classify one restaurant id; can be passed more than once",
    )
    parser.add_argument("--all-sources", action="store_true", help="include non-Google-Places restaurants")
    parser.add_argument("--max-food-images", type=int, default=8, help="maximum food images to store per restaurant")
    parser.add_argument("--food-threshold", type=float, default=0.32, help="minimum OpenCLIP food score to keep")
    parser.add_argument("--duplicate-hash-distance", type=int, default=6, help="max pHash distance treated as duplicate")
    parser.add_argument("--visual-cuisine-threshold", type=float, default=0.16, help="minimum visual cuisine score to add")
    parser.add_argument(
        "--visual-cuisine-fallback-threshold",
        type=float,
        default=0.10,
        help="minimum best visual cuisine score to replace Restaurant when no tag passes the normal threshold",
    )
    parser.add_argument("--max-visual-cuisine-tags", type=int, default=4, help="maximum visual cuisine tags to merge")
    parser.add_argument("--logo-threshold", type=float, default=0.20, help="minimum OpenCLIP logo score for primary")
    parser.add_argument("--signage-threshold", type=float, default=0.18, help="minimum OpenCLIP signage score for primary")
    parser.add_argument("--exterior-threshold", type=float, default=0.16, help="minimum OpenCLIP exterior score for primary")
    parser.add_argument("--thumbnail-size", type=int, default=512, help="downloaded image max height in pixels")
    parser.add_argument("--request-timeout", type=float, default=20.0, help="image download timeout in seconds")
    parser.add_argument("--model", default="ViT-B-32", help="OpenCLIP model name")
    parser.add_argument("--pretrained", default="laion2b_s34b_b79k", help="OpenCLIP pretrained weights")
    parser.add_argument("--device", default="auto", choices=["auto", "cpu", "cuda"], help="Torch device")
    parser.add_argument("--dry-run", action="store_true", help="classify and print results without updating the DB")
    return parser


def resolve_device(raw: str) -> str:
    if raw == "auto":
        return "cuda" if torch.cuda.is_available() else "cpu"
    if raw == "cuda" and not torch.cuda.is_available():
        raise SystemExit("CUDA was requested, but torch.cuda.is_available() is false.")
    return raw


def build_text_features(
    model: Any,
    tokenizer: Any,
    device: str,
    prompts_by_label: dict[str, list[str]],
) -> tuple[torch.Tensor, list[tuple[str, str]]]:
    prompt_rows: list[tuple[str, str]] = []
    for label, prompts in prompts_by_label.items():
        for prompt in prompts:
            prompt_rows.append((label, prompt))

    text = tokenizer([prompt for _, prompt in prompt_rows]).to(device)
    with torch.no_grad():
        text_features = model.encode_text(text)
        text_features /= text_features.norm(dim=-1, keepdim=True)

    return text_features, prompt_rows


def load_clip_model(args: argparse.Namespace):
    device = resolve_device(args.device)
    model, _, preprocess = open_clip.create_model_and_transforms(
        args.model,
        pretrained=args.pretrained,
        device=device,
    )
    model.eval()
    tokenizer = open_clip.get_tokenizer(args.model)
    role_text_features, role_prompt_rows = build_text_features(model, tokenizer, device, LABEL_PROMPTS)
    cuisine_text_features, cuisine_prompt_rows = build_text_features(model, tokenizer, device, VISUAL_CUISINE_PROMPTS)

    return model, preprocess, role_text_features, role_prompt_rows, cuisine_text_features, cuisine_prompt_rows, device


def google_photo_media_url(photo_name: str) -> str:
    return f"https://places.googleapis.com/v1/{photo_name}/media"


def download_image(url: str, args: argparse.Namespace) -> Image.Image:
    api_key = os.environ.get("GOOGLE_PLACES_API_KEY", "").strip()
    headers = {"User-Agent": "LeftOrRight photo classifier"}
    params: dict[str, Any] = {}
    target_url = url

    if url.startswith("/google-places/photo"):
        parsed = urlparse(url)
        query = parse_qs(parsed.query)
        photo_name = (query.get("name") or [""])[0]
        if not photo_name:
            raise ValueError("Google photo proxy URL is missing name")
        if not api_key:
            raise ValueError("GOOGLE_PLACES_API_KEY is required for Google photo proxy URLs")
        target_url = google_photo_media_url(photo_name)
        headers["X-Goog-Api-Key"] = api_key
        params["maxHeightPx"] = str(args.thumbnail_size)
    elif url.startswith("/"):
        base_url = os.environ.get("BACKEND_BASE_URL", "http://localhost:8081").rstrip("/") + "/"
        target_url = urljoin(base_url, url.lstrip("/"))

    resp = requests.get(
        target_url,
        params=params,
        headers=headers,
        timeout=args.request_timeout,
        allow_redirects=True,
    )
    resp.raise_for_status()

    image = Image.open(BytesIO(resp.content))
    image = ImageOps.exif_transpose(image)
    return image.convert("RGB")


def find_near_duplicate(
    url: str,
    image: Image.Image,
    accepted_hashes: list[tuple[str, imagehash.ImageHash]],
    max_distance: int,
) -> tuple[bool, str, int]:
    if max_distance < 0:
        return False, "", 0

    current_hash = imagehash.phash(image)
    for accepted_url, accepted_hash in accepted_hashes:
        distance = current_hash - accepted_hash
        if distance <= max_distance:
            return True, accepted_url, distance
    accepted_hashes.append((url, current_hash))
    return False, "", 0


def score_prompt_groups(
    image_features: torch.Tensor,
    text_features: torch.Tensor,
    prompt_rows: list[tuple[str, str]],
) -> dict[str, float]:
    prompt_probs = (100.0 * image_features @ text_features.T).softmax(dim=-1).squeeze(0)
    scores = {label: 0.0 for label, _ in prompt_rows}
    for idx, (label, _) in enumerate(prompt_rows):
        scores[label] += float(prompt_probs[idx].item())
    return scores


def classify_image(
    image: Image.Image,
    model: Any,
    preprocess: Any,
    role_text_features: torch.Tensor,
    role_prompt_rows: list[tuple[str, str]],
    cuisine_text_features: torch.Tensor,
    cuisine_prompt_rows: list[tuple[str, str]],
    device: str,
) -> tuple[str, dict[str, float], dict[str, float]]:
    image_tensor = preprocess(image).unsqueeze(0).to(device)
    with torch.no_grad():
        image_features = model.encode_image(image_tensor)
        image_features /= image_features.norm(dim=-1, keepdim=True)

    scores = score_prompt_groups(image_features, role_text_features, role_prompt_rows)
    visual_cuisine_scores = score_prompt_groups(image_features, cuisine_text_features, cuisine_prompt_rows)
    top_label = max(scores, key=scores.get)
    return top_label, scores, visual_cuisine_scores


def fetch_restaurants(conn: psycopg.Connection, args: argparse.Namespace) -> list[dict[str, Any]]:
    filters = []
    params: dict[str, Any] = {}
    if args.restaurant_id:
        filters.append("r.id::text = any(%(restaurant_ids)s)")
        params["restaurant_ids"] = args.restaurant_id
    elif not args.all_sources:
        filters.append("r.attributes->>'source' = 'google_places'")

    where = f"where {' and '.join(filters)}" if filters else ""
    limit_sql = ""
    if args.limit > 0 and not args.restaurant_id:
        limit_sql = "limit %(limit)s"
        params["limit"] = args.limit

    query = f"""
        select
          r.id::text as id,
          r.name,
          r.cuisines,
          r.primary_image_url,
          coalesce(
            jsonb_agg(
              jsonb_build_object('url', ri.url, 'sort_order', ri.sort_order)
              order by ri.sort_order asc
            ) filter (where ri.id is not null),
            '[]'::jsonb
          ) as images
        from restaurant r
        join restaurant_image ri on ri.restaurant_id = r.id
        {where}
        group by r.id
        order by r.created_at desc
        {limit_sql}
    """
    with conn.cursor(row_factory=dict_row) as cur:
        cur.execute(query, params)
        return list(cur.fetchall())


def parse_candidates(raw_images: Any) -> list[Candidate]:
    images = raw_images
    if isinstance(raw_images, str):
        images = json.loads(raw_images)
    candidates = []
    for idx, row in enumerate(images or []):
        url = str(row.get("url") or "").strip()
        if not url:
            continue
        sort_order = int(row.get("sort_order") if row.get("sort_order") is not None else idx)
        candidates.append(Candidate(url=url, sort_order=sort_order))
    return candidates


def choose_primary(results: list[ClassifiedPhoto], current_primary: str | None, args: argparse.Namespace) -> str:
    if not results:
        return current_primary or ""

    brand = max(results, key=lambda item: item.scores["logo"] + item.scores["signage"])
    if brand.scores["logo"] >= args.logo_threshold or brand.scores["signage"] >= args.signage_threshold:
        return brand.url

    exterior = max(results, key=lambda item: item.scores["exterior"])
    if exterior.scores["exterior"] >= args.exterior_threshold:
        return exterior.url

    preferred_labels = ("food", "exterior")
    return max(results, key=lambda item: max(item.scores[label] for label in preferred_labels)).url


def choose_food_images(
    results: list[ClassifiedPhoto],
    primary_url: str,
    args: argparse.Namespace,
) -> list[ClassifiedPhoto]:
    selected = []
    for item in results:
        if item.url == primary_url and item.top_label in {"logo", "signage", "exterior"}:
            continue
        food = item.scores["food"]
        if food < args.food_threshold:
            continue
        if food < item.scores["menu"] or food < item.scores["bad_quality"]:
            continue
        if food < item.scores["interior"] or food < item.scores["exterior"] or food < item.scores["people"]:
            continue
        selected.append(item)

    selected.sort(key=lambda item: (-item.scores["food"], item.sort_order))
    return selected[: args.max_food_images]


@dataclass
class ImageRow:
    url: str
    is_primary: bool
    is_selected: bool
    sort_order: int


def build_image_rows(
    primary_url: str,
    food_images: list[ClassifiedPhoto],
    all_results: list[ClassifiedPhoto],
) -> list[ImageRow]:
    """Lay out the restaurant_image rows to write, primary first.

    The primary must always get a row of its own. choose_food_images drops the
    primary whenever it is a logo, signage or exterior shot, so writing only the
    food images used to delete the very image just chosen as primary — leaving
    restaurant.primary_image_url pointing at a row that no longer exists. That
    broke re-promotion (findBestBrandURL requires the URL to still be present),
    hid the primary from the fix-images health check, and marked a *different*
    image is_primary than the one recorded on the restaurant.

    The Go side maintains two invariants that this must match:
      - exactly one row has is_primary, and its url equals primary_image_url
      - is_primary implies is_selected
    """
    rows: list[ImageRow] = []
    known = {item.url for item in all_results}

    if primary_url and primary_url in known:
        rows.append(ImageRow(url=primary_url, is_primary=True, is_selected=True, sort_order=0))

    for item in food_images:
        if item.url == primary_url:
            # Already written above as the primary row.
            continue
        rows.append(
            ImageRow(
                url=item.url,
                is_primary=False,
                # The primary consumes one of the served slots; anything past the
                # limit is retained but not shown.
                is_selected=len(rows) < SELECTED_IMAGE_LIMIT,
                sort_order=len(rows),
            )
        )

    # Defensive: if the primary was somehow not among the classified results,
    # fall back to promoting the first food image so the invariants still hold.
    if rows and not any(row.is_primary for row in rows):
        rows[0].is_primary = True
        rows[0].is_selected = True

    return rows


def current_cuisines(raw_cuisines: Any) -> list[str]:
    if raw_cuisines is None:
        return []
    if isinstance(raw_cuisines, list):
        return [item for item in raw_cuisines if isinstance(item, str) and item.strip()]
    if isinstance(raw_cuisines, tuple):
        return [item for item in raw_cuisines if isinstance(item, str) and item.strip()]
    return []


def choose_visual_cuisine_tags(results: list[ClassifiedPhoto], args: argparse.Namespace) -> tuple[list[str], dict[str, float]]:
    aggregated = {tag: 0.0 for tag in VISUAL_CUISINE_PROMPTS}
    for item in results:
        food_score = item.scores["food"]
        visual_source_score = max(item.scores["food"], item.scores["menu"])
        if visual_source_score < 0.12:
            continue
        if visual_source_score < item.scores["bad_quality"] or visual_source_score < item.scores["people"]:
            continue
        for tag, score in item.visual_cuisine_scores.items():
            aggregated[tag] = max(aggregated[tag], score)

    ranked = sorted(aggregated.items(), key=lambda row: row[1], reverse=True)
    selected = [
        tag
        for tag, score in ranked
        if score >= args.visual_cuisine_threshold
    ][: args.max_visual_cuisine_tags]
    if not selected and ranked and ranked[0][1] >= args.visual_cuisine_fallback_threshold:
        selected = [ranked[0][0]]
    return selected, aggregated


def merge_cuisines(existing: list[str], visual_tags: list[str]) -> list[str]:
    merged = []
    seen = set()
    for tag in existing + visual_tags:
        normalized = tag.strip()
        if not normalized or normalized in seen:
            continue
        if normalized == "Restaurant" and visual_tags:
            continue
        seen.add(normalized)
        merged.append(normalized)
    if not merged:
        merged.append("Restaurant")
    return merged


def save_restaurant_results(
    conn: psycopg.Connection,
    restaurant: dict[str, Any],
    primary_url: str,
    food_images: list[ClassifiedPhoto],
    merged_cuisines: list[str],
    visual_cuisine_tags: list[str],
    visual_cuisine_scores: dict[str, float],
    all_results: list[ClassifiedPhoto],
    args: argparse.Namespace,
) -> None:
    audit = {
        "classified_at": dt.datetime.now(dt.UTC).isoformat(),
        "model": args.model,
        "pretrained": args.pretrained,
        # Recorded so the Go re-promotion path (promoteNewPrimary) applies the
        # same rule and the same cut-offs this run used, instead of keeping its
        # own copy that can silently drift out of step.
        "thresholds": {
            "logo": args.logo_threshold,
            "signage": args.signage_threshold,
            "exterior": args.exterior_threshold,
        },
        "primary_image_url": primary_url,
        "food_image_count": len(food_images),
        "merged_cuisines": merged_cuisines,
        "visual_cuisine_tags": visual_cuisine_tags,
        "visual_cuisine_scores": {
            key: round(value, 4)
            for key, value in sorted(visual_cuisine_scores.items(), key=lambda row: row[1], reverse=True)
        },
        "candidates": [
            {
                "url": item.url,
                "sort_order": item.sort_order,
                "top_label": item.top_label,
                "scores": {key: round(value, 4) for key, value in item.scores.items()},
                "visual_cuisine_scores": {
                    key: round(value, 4)
                    for key, value in sorted(item.visual_cuisine_scores.items(), key=lambda row: row[1], reverse=True)
                },
            }
            for item in all_results
        ],
    }

    if args.dry_run:
        print(json.dumps({"restaurant": restaurant["name"], "audit": audit}, indent=2))
        return

    rows = build_image_rows(primary_url, food_images, all_results)

    with conn.transaction():
        with conn.cursor() as cur:
            # Images a human chose in the dashboard survive a re-run. This
            # function replaces the whole image set, so without the guard a
            # second classification silently discarded every hand-picked image.
            cur.execute(
                "delete from restaurant_image "
                "where restaurant_id = %s::uuid and not is_manually_curated",
                (restaurant["id"],),
            )
            # Whatever survived the delete is curated. Two things follow: a URL
            # it already holds must not be inserted again — (restaurant_id, url)
            # is unique — and the new rows must sort after it rather than
            # colliding on sort_order.
            cur.execute(
                "select url, sort_order, is_primary from restaurant_image "
                "where restaurant_id = %s::uuid",
                (restaurant["id"],),
            )
            kept = cur.fetchall()
            kept_urls = {row[0] for row in kept}
            next_order = max((row[1] for row in kept), default=-1) + 1
            kept_primary = any(row[2] for row in kept)

            for row in rows:
                if row.url in kept_urls:
                    continue
                cur.execute(
                    """
                    insert into restaurant_image (restaurant_id, url, is_primary, is_selected, sort_order)
                    values (%s::uuid, %s, %s, %s, %s)
                    """,
                    # A curated image already carrying is_primary keeps it; the
                    # invariant is exactly one primary per restaurant.
                    (restaurant["id"], row.url, row.is_primary and not kept_primary,
                     row.is_selected, next_order),
                )
                next_order += 1

            # If a curated image is the primary, leave primary_image_url pointing
            # at it rather than overwriting a human's choice.
            if kept_primary:
                cur.execute(
                    "select url from restaurant_image "
                    "where restaurant_id = %s::uuid and is_primary limit 1",
                    (restaurant["id"],),
                )
                found = cur.fetchone()
                if found:
                    primary_url = found[0]
            cur.execute(
                """
                update restaurant
                set primary_image_url = %s,
                    cuisines = %s,
                    attributes = attributes || %s::jsonb
                where id = %s::uuid
                """,
                (primary_url, merged_cuisines, Jsonb({"photo_classification": audit}), restaurant["id"]),
            )


def process_restaurant(
    conn: psycopg.Connection,
    restaurant: dict[str, Any],
    clip_bundle: tuple[Any, Any, torch.Tensor, list[tuple[str, str]], torch.Tensor, list[tuple[str, str]], str],
    args: argparse.Namespace,
) -> None:
    model, preprocess, role_text_features, role_prompt_rows, cuisine_text_features, cuisine_prompt_rows, device = clip_bundle
    candidates = parse_candidates(restaurant["images"])
    results: list[ClassifiedPhoto] = []
    accepted_hashes: list[tuple[str, imagehash.ImageHash]] = []

    print(f"Classifying {restaurant['name']} ({len(candidates)} candidates)")
    for candidate in candidates:
        try:
            image = download_image(candidate.url, args)
            is_duplicate, duplicate_url, hash_distance = find_near_duplicate(
                candidate.url,
                image,
                accepted_hashes,
                args.duplicate_hash_distance,
            )
            if is_duplicate:
                print(
                    "  "
                    f"duplicate         hash_distance={hash_distance} "
                    f"duplicate_of={duplicate_url} url={candidate.url}"
                )
                continue
            top_label, scores, visual_cuisine_scores = classify_image(
                image,
                model,
                preprocess,
                role_text_features,
                role_prompt_rows,
                cuisine_text_features,
                cuisine_prompt_rows,
                device,
            )
            results.append(
                ClassifiedPhoto(
                    url=candidate.url,
                    sort_order=candidate.sort_order,
                    top_label=top_label,
                    scores=scores,
                    visual_cuisine_scores=visual_cuisine_scores,
                )
            )
            top_visual_cuisine = max(visual_cuisine_scores, key=visual_cuisine_scores.get)
            print(
                "  "
                f"{top_label:15s} food={scores['food']:.3f} "
                f"logo={scores['logo']:.3f} signage={scores['signage']:.3f} "
                f"exterior={scores['exterior']:.3f} cuisine={top_visual_cuisine} "
                f"url={candidate.url}"
            )
        except Exception as exc:
            print(f"  skipped url={candidate.url}: {exc}")

    if not results:
        print("  no images could be classified; leaving database rows unchanged")
        return

    primary_url = choose_primary(results, restaurant.get("primary_image_url"), args)
    food_images = choose_food_images(results, primary_url, args)
    visual_cuisine_tags, visual_cuisine_scores = choose_visual_cuisine_tags(results, args)
    merged_cuisines = merge_cuisines(current_cuisines(restaurant.get("cuisines")), visual_cuisine_tags)
    save_restaurant_results(
        conn,
        restaurant,
        primary_url,
        food_images,
        merged_cuisines,
        visual_cuisine_tags,
        visual_cuisine_scores,
        results,
        args,
    )
    print(f"  selected primary={primary_url}")
    print(f"  selected food images={len(food_images)}")
    print(f"  merged cuisines={', '.join(merged_cuisines)}")


def main() -> None:
    load_env()
    args = build_parser().parse_args()
    database_url = os.environ.get("DATABASE_URL", "").strip()
    if not database_url:
        raise SystemExit("DATABASE_URL is not set.")

    clip_bundle = load_clip_model(args)
    with psycopg.connect(database_url, autocommit=True) as conn:
        restaurants = fetch_restaurants(conn, args)
        if not restaurants:
            print("No restaurants with candidate images found.")
            return
        for restaurant in restaurants:
            process_restaurant(conn, restaurant, clip_bundle, args)


if __name__ == "__main__":
    main()
