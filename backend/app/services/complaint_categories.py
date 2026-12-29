import re


CANONICAL_CATEGORY_ALIASES = {
    "PWD (Road Maintenance)": (
        "pwd",
        "public works",
        "public works department",
        "pothole",
        "potholes",
        "road",
        "roads",
        "road damage",
        "damaged road",
        "damaged roads",
        "road maintenance",
        "road repair",
    ),
    "Sanitation": (
        "sanitation",
        "garbage",
        "garbage collection",
        "waste",
        "waste disposal",
        "solid waste",
        "trash",
        "litter",
        "rubbish",
        "overflowing bin",
        "overflowing bins",
        "illegal dumping",
        "drain",
        "drainage",
        "sewage",
        "sewer",
        "cleanliness",
    ),
    "Electricity": (
        "electricity",
        "electrical",
        "electric",
        "power",
        "streetlight",
        "streetlights",
        "street light",
        "street lights",
        "street lighting",
        "streetlight fault",
        "street light fault",
        "broken streetlight",
        "broken street light",
        "damaged streetlight",
        "damaged street light",
    ),
}

CATEGORY_ROUTING_KEYS = {
    "PWD (Road Maintenance)": "pothole",
    "Sanitation": "garbage",
    "Electricity": "streetlight",
}

ROUTING_CATEGORY_LABELS = {
    routing_key: label for label, routing_key in CATEGORY_ROUTING_KEYS.items()
}


def normalize_category_text(value: str) -> str:
    normalized = value.strip().casefold().replace("_", " ").replace("-", " ")
    normalized = normalized.replace("&", " and ").replace("/", " ")
    normalized = re.sub(r"[^a-z0-9 ]", " ", normalized)
    return re.sub(r"\s+", " ", normalized).strip()


def _contains_term(normalized: str, term: str) -> bool:
    return f" {term} " in f" {normalized} "


def normalize_complaint_category(value: str | None) -> str | None:
    if not isinstance(value, str):
        return None

    normalized = normalize_category_text(value)
    if not normalized:
        return None

    for label in ("Electricity", "PWD (Road Maintenance)", "Sanitation"):
        if any(
            _contains_term(normalized, normalize_category_text(alias))
            for alias in CANONICAL_CATEGORY_ALIASES[label]
        ):
            return label
    return None
