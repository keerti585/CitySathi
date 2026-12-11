import logging
import math
import re
import threading
import time
from collections import OrderedDict

import requests


logger = logging.getLogger(__name__)

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
ROAD_SEARCH_RADIUS_METERS = 60
ROAD_CACHE_TTL_SECONDS = 6 * 60 * 60
ROAD_CACHE_MAX_ENTRIES = 4096

ROAD_IMPORTANCE = {
    "motorway": ("High", 3),
    "motorway_link": ("High", 3),
    "trunk": ("High", 3),
    "trunk_link": ("High", 3),
    "primary": ("High", 3),
    "primary_link": ("High", 3),
    "secondary": ("Medium", 2),
    "secondary_link": ("Medium", 2),
    "tertiary": ("Medium", 2),
    "tertiary_link": ("Medium", 2),
    "residential": ("Medium", 2),
    "unclassified": ("Low", 1),
    "service": ("Low", 1),
    "living_street": ("Low", 1),
    "track": ("Low", 1),
}
SEVERITY_SCORES = {"Low": 1, "Medium": 2, "High": 3}
SEVERITY_BASELINES = {
    "garbage": "Low",
    "pothole": "Medium",
    "streetlight": "Medium",
    "street light": "Medium",
    "water": "Medium",
    "water_issue": "Medium",
    "drainage": "Medium",
    "pollution": "Medium",
}
HIGH_SEVERITY_PATTERN = re.compile(
    r"\b("
    r"high(?:[\s-]+severity)?|severe|serious|major|critical|deep|large|widespread|hazardous|"
    r"dangerous|urgent|blocked|unusable|overflowing|heavy|"
    r"traffic\s+(?:blocked|stopped)"
    r")\b",
    re.IGNORECASE,
)
LOW_SEVERITY_PATTERN = re.compile(
    r"\b(low(?:[\s-]+severity)?|minor|small|slight|limited|few|non[\s-]?urgent|temporary)\b",
    re.IGNORECASE,
)
EMERGENCY_PATTERN = re.compile(
    r"\b("
    r"fire|accident|collision|crash|explosion|electrocution|"
    r"life[\s-]?threatening|emergency|flash\s+flood|"
    r"(?:dangerous|severe|heavy|major)\s+flood(?:ing)?|"
    r"flood(?:ing)?\s+(?:is\s+)?(?:dangerous|severe|heavy|major)"
    r")\b",
    re.IGNORECASE,
)

_ROAD_CACHE = OrderedDict()
_ROAD_CACHE_LOCK = threading.Lock()


def _valid_coordinates(latitude, longitude):
    return (
        isinstance(latitude, (int, float))
        and not isinstance(latitude, bool)
        and isinstance(longitude, (int, float))
        and not isinstance(longitude, bool)
        and math.isfinite(latitude)
        and math.isfinite(longitude)
        and -90 <= latitude <= 90
        and -180 <= longitude <= 180
    )


def _distance_to_geometry(latitude, longitude, geometry):
    latitude_scale = 110_574
    longitude_scale = 111_320 * math.cos(math.radians(latitude))
    points = []
    for point in geometry:
        try:
            point_lat = float(point["lat"])
            point_lon = float(point["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        if not math.isfinite(point_lat) or not math.isfinite(point_lon):
            continue
        points.append(
            (
                (point_lon - longitude) * longitude_scale,
                (point_lat - latitude) * latitude_scale,
            )
        )
    if not points:
        return None
    if len(points) == 1:
        return math.hypot(*points[0])

    nearest = float("inf")
    for start, end in zip(points, points[1:]):
        segment_x = end[0] - start[0]
        segment_y = end[1] - start[1]
        segment_length_squared = segment_x * segment_x + segment_y * segment_y
        if segment_length_squared == 0:
            distance = math.hypot(*start)
        else:
            projection = max(
                0.0,
                min(
                    1.0,
                    -(start[0] * segment_x + start[1] * segment_y)
                    / segment_length_squared,
                ),
            )
            distance = math.hypot(
                start[0] + projection * segment_x,
                start[1] + projection * segment_y,
            )
        nearest = min(nearest, distance)
    return nearest


def _cached_road_result(key):
    now = time.monotonic()
    with _ROAD_CACHE_LOCK:
        cached = _ROAD_CACHE.get(key)
        if cached is None:
            return None
        expires_at, result = cached
        if expires_at <= now:
            del _ROAD_CACHE[key]
            return None
        _ROAD_CACHE.move_to_end(key)
        return dict(result)


def _cache_road_result(key, result):
    with _ROAD_CACHE_LOCK:
        _ROAD_CACHE[key] = (
            time.monotonic() + ROAD_CACHE_TTL_SECONDS,
            dict(result),
        )
        _ROAD_CACHE.move_to_end(key)
        while len(_ROAD_CACHE) > ROAD_CACHE_MAX_ENTRIES:
            _ROAD_CACHE.popitem(last=False)


def find_nearest_road(latitude, longitude):
    if not _valid_coordinates(latitude, longitude):
        return {"status": "missing_coordinates"}

    cache_key = (round(latitude, 5), round(longitude, 5))
    cached = _cached_road_result(cache_key)
    if cached is not None:
        return cached

    highway_filter = "|".join(ROAD_IMPORTANCE)
    query = (
        "[out:json][timeout:2];"
        f'way(around:{ROAD_SEARCH_RADIUS_METERS},{latitude},{longitude})'
        f'[highway~"^({highway_filter})$"];'
        "out tags geom;"
    )
    try:
        response = requests.post(
            OVERPASS_URL,
            data={"data": query},
            headers={"User-Agent": "CitySathi/1.0 (complaint road classification)"},
            timeout=(1.5, 2.5),
        )
        response.raise_for_status()
        payload = response.json()
    except (requests.RequestException, ValueError) as exc:
        logger.warning("OSM road lookup failed: %s", exc)
        return {"status": "unavailable"}

    elements = payload.get("elements") if isinstance(payload, dict) else None
    if not isinstance(elements, list):
        logger.warning("OSM road lookup returned an invalid response shape.")
        return {"status": "unavailable"}

    nearest = None
    nearest_distance = float("inf")
    for element in elements:
        if not isinstance(element, dict):
            continue
        tags = element.get("tags")
        highway = tags.get("highway") if isinstance(tags, dict) else None
        if highway not in ROAD_IMPORTANCE:
            continue
        geometry = element.get("geometry")
        if not isinstance(geometry, list):
            continue
        distance = _distance_to_geometry(latitude, longitude, geometry)
        if distance is not None and distance < nearest_distance:
            nearest = highway
            nearest_distance = distance

    if nearest is None:
        result = {"status": "not_found"}
    else:
        importance, importance_score = ROAD_IMPORTANCE[nearest]
        result = {
            "status": "detected",
            "road_type": nearest,
            "road_importance": importance,
            "road_importance_score": importance_score,
            "road_distance_m": round(nearest_distance, 1),
        }
    _cache_road_result(cache_key, result)
    return dict(result)


def infer_severity(category, description="", detected_issue=""):
    source = "category_description_inference"
    searchable_text = " ".join(
        str(value or "") for value in (category, detected_issue, description)
    )
    if EMERGENCY_PATTERN.search(searchable_text) or HIGH_SEVERITY_PATTERN.search(
        searchable_text
    ):
        return "High", source
    if LOW_SEVERITY_PATTERN.search(searchable_text):
        return "Low", source

    normalized_category = str(category or "").strip().casefold()
    normalized_issue = str(detected_issue or "").strip().casefold()
    for category_key, baseline in SEVERITY_BASELINES.items():
        if category_key in normalized_category or category_key in normalized_issue:
            return baseline, source
    return "Medium", source


def is_emergency(category, description="", detected_issue=""):
    searchable_text = " ".join(
        str(value or "") for value in (category, detected_issue, description)
    )
    return EMERGENCY_PATTERN.search(searchable_text) is not None


def calculate_priority(severity, road_type=None, emergency=False):
    normalized_severity = str(severity or "").strip().title()
    if normalized_severity not in SEVERITY_SCORES:
        raise ValueError("Severity must be Low, Medium or High.")

    if emergency:
        return {
            "priority": "High",
            "priority_score": None,
            "priority_basis": "emergency_override",
        }

    road_importance = ROAD_IMPORTANCE.get(road_type)
    if road_importance is None:
        return {
            "priority": normalized_severity,
            "priority_score": None,
            "priority_basis": "severity_fallback",
        }

    score = road_importance[1] + SEVERITY_SCORES[normalized_severity]
    return {
        "priority": "High" if score >= 5 else "Medium" if score >= 3 else "Low",
        "priority_score": score,
        "priority_basis": "road_plus_severity",
    }


def evaluate_complaint_priority(
    *,
    category,
    description="",
    detected_issue="",
    latitude=None,
    longitude=None,
    severity_override=None,
    road_type_fallback=None,
    road_distance_fallback=None,
    lookup_roads=True,
):
    normalized_severity = str(severity_override or "").strip().title()
    if normalized_severity in SEVERITY_SCORES:
        severity = normalized_severity
        severity_source = "stored_severity"
    else:
        severity, severity_source = infer_severity(
            category,
            description,
            detected_issue,
        )
    emergency = is_emergency(category, description, detected_issue)
    if not _valid_coordinates(latitude, longitude):
        road = {"status": "missing_coordinates"}
    elif lookup_roads:
        road = find_nearest_road(latitude, longitude)
    else:
        road = {"status": "unavailable"}
    if (
        road.get("road_type") not in ROAD_IMPORTANCE
        and road_type_fallback in ROAD_IMPORTANCE
    ):
        importance, importance_score = ROAD_IMPORTANCE[road_type_fallback]
        road = {
            "status": "stored_classification",
            "road_type": road_type_fallback,
            "road_importance": importance,
            "road_importance_score": importance_score,
            "road_distance_m": road_distance_fallback,
        }
    priority = calculate_priority(
        severity,
        road.get("road_type"),
        emergency=emergency,
    )
    return {
        "severity": severity,
        "severity_source": severity_source,
        "is_emergency": emergency,
        "road_type": road.get("road_type"),
        "road_importance": road.get("road_importance"),
        "road_importance_score": road.get("road_importance_score"),
        "road_distance_m": road.get("road_distance_m"),
        "road_classification_status": road["status"],
        **priority,
    }
