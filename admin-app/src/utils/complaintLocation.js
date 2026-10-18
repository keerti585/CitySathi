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