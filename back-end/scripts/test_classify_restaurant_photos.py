#!/usr/bin/env python3
"""Tests for the pure helpers in classify_restaurant_photos.py.

Run with `python3 scripts/test_classify_restaurant_photos.py` from back-end/.
No test framework or extra dependencies required; the classifier's heavy imports
(torch, open_clip, PIL, psycopg) are stubbed so the module can be imported on a
machine that has not installed them.
"""

from __future__ import annotations

import sys
import types
from pathlib import Path

for name in (
    "imagehash",
    "psycopg",
    "psycopg.rows",
    "psycopg.types",
    "psycopg.types.json",
    "requests",
    "torch",
    "open_clip",
    "PIL",
    "PIL.Image",
    "PIL.ImageOps",
):
    sys.modules.setdefault(name, types.ModuleType(name))
sys.modules["psycopg.rows"].dict_row = object
sys.modules["psycopg.types.json"].Jsonb = object
sys.modules["PIL"].Image = types.ModuleType("Image")
sys.modules["PIL"].ImageOps = types.ModuleType("ImageOps")

sys.path.insert(0, str(Path(__file__).resolve().parent))
import classify_restaurant_photos as m  # noqa: E402


def photo(url: str, label: str) -> m.ClassifiedPhoto:
    return m.ClassifiedPhoto(url=url, sort_order=0, top_label=label, scores={}, visual_cuisine_scores={})


def check_invariants(rows: list[m.ImageRow], primary_url: str) -> None:
    """The invariants the Go side maintains and relies on."""
    primaries = [r for r in rows if r.is_primary]
    assert len(primaries) == 1, f"expected exactly one primary, got {len(primaries)}"
    assert primaries[0].is_selected, "is_primary must imply is_selected"
    assert primaries[0].url == primary_url, (
        f"restaurant.primary_image_url ({primary_url}) must match the is_primary row "
        f"({primaries[0].url})"
    )
    assert [r.sort_order for r in rows] == list(range(len(rows))), "sort_order must be dense and ordered"
    assert len({r.url for r in rows}) == len(rows), "no duplicate urls"
    assert sum(r.is_selected for r in rows) <= m.SELECTED_IMAGE_LIMIT, "selected count exceeds the served cap"


def test_logo_primary_survives() -> None:
    """The regression: choose_food_images drops a logo primary, so writing only
    the food images used to delete the very image chosen as primary."""
    all_results = [photo("logo.jpg", "logo")] + [photo(f"f{i}.jpg", "food") for i in range(8)]
    food = [p for p in all_results if p.top_label == "food"]

    rows = m.build_image_rows("logo.jpg", food, all_results)

    assert any(r.url == "logo.jpg" for r in rows), "the primary must keep a row of its own"
    assert len(rows) == 9, "no classified image should be dropped"
    check_invariants(rows, "logo.jpg")


def test_food_primary_not_duplicated() -> None:
    all_results = [photo(f"f{i}.jpg", "food") for i in range(5)]
    rows = m.build_image_rows("f0.jpg", all_results, all_results)

    assert [r.url for r in rows].count("f0.jpg") == 1
    assert rows[0].url == "f0.jpg"
    check_invariants(rows, "f0.jpg")


def test_overflow_is_stored_but_unselected() -> None:
    all_results = [photo("logo.jpg", "logo")] + [photo(f"f{i}.jpg", "food") for i in range(10)]
    food = [p for p in all_results if p.top_label == "food"]

    rows = m.build_image_rows("logo.jpg", food, all_results)

    assert len(rows) == 11, "overflow images stay in the table for curation"
    assert sum(r.is_selected for r in rows) == m.SELECTED_IMAGE_LIMIT
    check_invariants(rows, "logo.jpg")


def test_primary_missing_from_results_falls_back() -> None:
    all_results = [photo(f"f{i}.jpg", "food") for i in range(3)]
    rows = m.build_image_rows("not-classified.jpg", all_results, all_results)

    assert rows, "expected a fallback primary"
    check_invariants(rows, rows[0].url)


def test_no_results_yields_no_rows() -> None:
    assert m.build_image_rows("", [], []) == []


def main() -> None:
    tests = [value for name, value in sorted(globals().items()) if name.startswith("test_")]
    for test in tests:
        test()
        print(f"ok  {test.__name__}")
    print(f"\n{len(tests)} passed")


if __name__ == "__main__":
    main()
