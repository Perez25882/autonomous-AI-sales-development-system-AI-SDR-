"""Business discovery from OpenStreetMap through the Overpass API.

OpenStreetMap is open data (ODbL). Results carry their object URL and the
required attribution.
"""

import json
import os
import re
from urllib.parse import urlencode

from .analyse import squash
from .fetch import FetchError

OVERPASS_URL = os.environ.get("OVERPASS_URL", "https://overpass-api.de/api/interpreter")
ATTRIBUTION = "© OpenStreetMap contributors (ODbL)"

# Category -> OpenStreetMap tags. Fixed here, so user text never becomes a tag.
CATEGORIES = {
    "restaurant": ('"amenity"="restaurant"', '"amenity"="cafe"'),
    "hotel": ('"tourism"="hotel"', '"tourism"="guest_house"'),
    "beauty": ('"shop"="hairdresser"', '"shop"="beauty"'),
    "health": ('"amenity"="clinic"', '"amenity"="dentist"', '"amenity"="pharmacy"'),
    "retail": ('"shop"="clothes"', '"shop"="furniture"', '"shop"="electronics"'),
    "professional": ('"office"="lawyer"', '"office"="accountant"', '"office"="estate_agent"'),
    "automotive": ('"shop"="car_repair"', '"shop"="car"'),
    "education": ('"amenity"="school"', '"amenity"="college"'),
    "fitness": ('"leisure"="fitness_centre"',),
}


def build_query(category: str, city: str, country: str, limit: int) -> str:
    tags = CATEGORIES[category]
    # Overpass string literal: JSON escaping covers quotes and backslashes.
    city_literal = json.dumps(city, ensure_ascii=False)
    selectors = "".join(f'nwr[{tag}]["name"](area.city);' for tag in tags)
    return (
        "[out:json][timeout:25][maxsize:67108864];"
        f'area["ISO3166-1"="{country}"]["admin_level"="2"]->.country;'
        f'rel(area.country)["boundary"="administrative"]["name"={city_literal}];map_to_area->.byrel;'
        f'nwr(area.country)["place"~"^(city|town)$"]["name"={city_literal}];map_to_area->.byplace;'
        f"(.byrel;.byplace;)->.city;({selectors});out tags {limit};"
    )


def discover(category: str, city: str, country: str, limit: int, fetcher) -> list[dict]:
    query = build_query(category, city, country, limit)
    # A documented API, so robots.txt for crawlers does not apply.
    page = fetcher.get(f"{OVERPASS_URL}?{urlencode({'data': query})}", accept="application/json", check_robots=False)
    if page.status == 429 or page.status == 504:
        raise FetchError("OpenStreetMap is busy. Try again in a few minutes")
    if page.status != 200:
        raise FetchError(f"OpenStreetMap search failed (HTTP {page.status})")
    try:
        elements = json.loads(page.text)["elements"]
    except (ValueError, KeyError, TypeError) as error:
        raise FetchError("OpenStreetMap returned an unreadable answer") from error
    results = []
    for element in elements[:limit]:
        tags = element.get("tags") or {}
        name = squash(str(tags.get("name", "")), 300)
        kind, number = element.get("type"), element.get("id")
        if not name or kind not in ("node", "way", "relation") or not isinstance(number, int):
            continue
        website = str(tags.get("website") or tags.get("contact:website") or "").strip()
        if website and not re.match(r"https?://", website, re.I):
            website = f"https://{website}"
        results.append(
            {
                "name": name,
                "website": website[:2000] or None,
                "industry": category,
                "city": city,
                "country": country,
                "external_id": f"{kind}/{number}",
                "source_url": f"https://www.openstreetmap.org/{kind}/{number}",
                "attribution": ATTRIBUTION,
            }
        )
    return results
