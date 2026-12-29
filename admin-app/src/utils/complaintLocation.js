import L from "leaflet";
import {
  ADMIN_CATEGORY_OPTIONS,
  getComplaintCategoryColor,
  normalizeComplaintCategory as normalizeAdminCategory,
} from "../data/complaintsData";

/* ------------------------------------------------------------------ */
/* Reads GENUINE coordinates from a complaint record and validates     */
/* them. Nothing here ever creates, guesses or geocodes a location: if */
/* a record has no usable latitude/longitude, the result is null.      */
/*                                                                     */
/* Accepted shapes (first valid one wins):                             */
/*   { latitude, longitude }                                           */
/*   { lat, lng }  or  { lat, lon }                                    */
/*   { coordinates: { lat, lng } }  (or latitude/longitude, lat/lon)   */
/*   { coordinates: [lat, lng] }    (latitude first)                   */
/* Numbers and numeric strings such as "15.45" are accepted.           */
/* ------------------------------------------------------------------ */

function isPresent(value) {
  return value !== undefined && value !== null && !(typeof value === "string" && value.trim() === "");
}

/* Returns a finite number, or null. Never turns null / "" / true into 0. */
export function parseCoordinate(value) {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

/* Valid range, and exactly 0,0 is rejected: it is the usual "no value"
   placeholder and is in the ocean, not a place a complaint is reported from. */
export function isValidCoordinatePair(lat, lng) {
  if (lat === null || lng === null) return false;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return false;
  if (lat === 0 && lng === 0) return false;
  return true;
}

function candidatePairs(complaint) {
  const pairs = [
    [complaint.latitude, complaint.longitude],
    [complaint.lat, complaint.lng],
    [complaint.lat, complaint.lon],
  ];
  const location = complaint.location;
  if (location && typeof location === "object" && !Array.isArray(location)) {
    pairs.push(
      [location.latitude, location.longitude],
      [location.lat, location.lng],
      [location.lat, location.lon]
    );
  }
  const nested = complaint.coordinates;
  if (Array.isArray(nested)) {
    pairs.push([nested[0], nested[1]]);
  } else if (nested && typeof nested === "object") {
    pairs.push(
      [nested.latitude, nested.longitude],
      [nested.lat, nested.lng],
      [nested.lat, nested.lon]
    );
  }
  return pairs;
}

const MARKER_CATEGORIES = Object.fromEntries(
  ADMIN_CATEGORY_OPTIONS.map((label) => [
    normalizeComplaintCategory(label),
    { label, color: getComplaintCategoryColor(label) },
  ])
);

const MARKER_SYMBOLS = {
  [normalizeComplaintCategory(ADMIN_CATEGORY_OPTIONS[0])]:
    '<path d="M8 1.5 15 14H1L8 1.5Z"/><path d="M8 6v3.2M8 11.6v.2"/>',
  [normalizeComplaintCategory(ADMIN_CATEGORY_OPTIONS[1])]:
    '<path d="M3 8h10M5 8l1 5h4l1-5M6 5h4M8 2v3"/>',
  [normalizeComplaintCategory(ADMIN_CATEGORY_OPTIONS[2])]:
    '<path d="m9 1-6 8h4l-1 6 6-8H8l1-6Z"/>',
  [normalizeComplaintCategory(ADMIN_CATEGORY_OPTIONS[3])]:
    '<circle cx="3" cy="8" r="1" fill="#fff" stroke="none"/><circle cx="8" cy="8" r="1" fill="#fff" stroke="none"/><circle cx="13" cy="8" r="1" fill="#fff" stroke="none"/>',
};

const markerIcons = new Map();

export function normalizeComplaintCategory(category) {
  return normalizeAdminCategory(category)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function getMapCategoryStyle(category) {
  return MARKER_CATEGORIES[normalizeComplaintCategory(category)] ||
    MARKER_CATEGORIES.uncategorized;
}

export const MAP_CATEGORY_LEGEND = ADMIN_CATEGORY_OPTIONS.map(
  (label) => ({ key: normalizeComplaintCategory(label), label, color: getComplaintCategoryColor(label) })
);

function markerSvg(categoryKey) {
  const { color } = MARKER_CATEGORIES[categoryKey];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="44" height="54" viewBox="0 0 44 54" aria-hidden="true"><ellipse cx="22" cy="51" rx="8" ry="2.5" fill="#183c2b" opacity=".22"/><path d="M22 1.5C10.8 1.5 2 10.2 2 21c0 14.2 20 30.5 20 30.5S42 35.2 42 21C42 10.2 33.2 1.5 22 1.5Z" fill="${color}" stroke="#fff" stroke-width="2.5"/><circle cx="22" cy="21" r="12" fill="rgba(255,255,255,.13)"/><g transform="translate(14 13)" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${MARKER_SYMBOLS[categoryKey]}</g></svg>`;
}

export function getComplaintMarkerIcon(category) {
  const key = normalizeComplaintCategory(category);
  if (!markerIcons.has(key)) {
    markerIcons.set(
      key,
      L.divIcon({
        className: "complaint-marker-icon",
        html: markerSvg(key),
        iconSize: [44, 54],
        iconAnchor: [22, 51],
        popupAnchor: [0, -48],
      })
    );
  }
  return markerIcons.get(key);
}

export function getComplaintMarkerLegendIcon(categoryKey) {
  return markerSvg(
    MARKER_CATEGORIES[categoryKey] ? categoryKey : "uncategorized"
  );
}

/* problem: "" when plotted, "missing" when no coordinate fields have a value,
   "invalid" when values exist but are not usable (not numbers / out of range). */
export function getComplaintLocation(complaint) {
  if (!complaint || typeof complaint !== "object") return { coords: null, problem: "missing" };

  let sawValue = false;
  const pairs = candidatePairs(complaint);
  for (let i = 0; i < pairs.length; i += 1) {
    const [rawLat, rawLng] = pairs[i];
    if (!isPresent(rawLat) && !isPresent(rawLng)) continue;
    sawValue = true;
    const lat = parseCoordinate(rawLat);
    const lng = parseCoordinate(rawLng);
    if (isValidCoordinatePair(lat, lng)) return { coords: { lat, lng }, problem: "" };
  }
  return { coords: null, problem: sawValue ? "invalid" : "missing" };
}
