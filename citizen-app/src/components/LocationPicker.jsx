import { useState, useEffect } from "react";
import { useTranslation } from "react-i18next";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  useMap,
  useMapEvents,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { reverseGeocode } from "../services/locationService";
import { translateKnownMessage } from "../i18n";
import "./LocationPicker.css";

// Fix default Leaflet marker icons in Vite.
delete L.Icon.Default.prototype._getIconUrl;

L.Icon.Default.mergeOptions({
  iconRetinaUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png",
  iconUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png",
  shadowUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png",
});

const DEFAULT_CENTER = [16.18, 75.69];

// Move map when a location is selected.
function MapUpdater({ position }) {
  const map = useMap();

  useEffect(() => {
    if (position) {
      map.flyTo(position, 18, {
        duration: 0.8,
      });
    }
  }, [position, map]);

  return null;
}

// Handle map clicks.
function MapClickHandler({ onSelect }) {
  useMapEvents({
    click(event) {
      onSelect(event.latlng.lat, event.latlng.lng);
    },
  });

  return null;
}

function LocationPicker({ onLocationSelect, initialLocation = null }) {
  const { t } = useTranslation();
  const [searchText, setSearchText] = useState("");
  const [searchResults, setSearchResults] = useState([]);

  const [position, setPosition] = useState(() => {
    if (
      initialLocation?.latitude === null ||
      initialLocation?.latitude === undefined ||
      initialLocation?.longitude === null ||
      initialLocation?.longitude === undefined
    ) {
      return null;
    }
    return [Number(initialLocation.latitude), Number(initialLocation.longitude)];
  });
  const [address, setAddress] = useState(initialLocation?.address || "");

  const [status, setStatus] = useState("");
  const [loading, setLoading] = useState(false);
  const [gpsAccuracy, setGpsAccuracy] = useState(
    initialLocation?.accuracy ?? null
  );

  // Select a location from GPS, search or map.
  async function selectLocation(
    lat,
    lon,
    source,
    accuracy = null,
    knownAddress = ""
  ) {
    setLoading(true);
    setPosition([lat, lon]);
    setGpsAccuracy(accuracy);
    setSearchResults([]);
    setStatus("Finding the address...");

    try {
      const readableAddress =
        knownAddress || await reverseGeocode(lat, lon);

      if (!readableAddress) {
        throw new Error("Address not found.");
      }

      setAddress(readableAddress);

      if (source === "gps" && accuracy > 100) {
        setStatus(
          "Location fetched, but GPS accuracy is low. Please verify the address."
        );
      } else {
        setStatus(
          "Location selected. Please verify the address."
        );
      }

      onLocationSelect({
        latitude: lat,
        longitude: lon,
        address: readableAddress,
        accuracy,
        source,
      });
    } catch (error) {
      console.error("Address lookup error:", error);

      setAddress("");
      setStatus(
        "Coordinates selected, but the address could not be identified. Please enter the address manually."
      );

      onLocationSelect({
        latitude: lat,
        longitude: lon,
        address: "",
        accuracy,
        source,
      });
    } finally {
      setLoading(false);
    }
  }

  // Search for an address.
  async function handleSearch(event) {
    event.preventDefault();

    const query = searchText.trim();

    if (query.length < 3) {
      setStatus("Enter at least 3 characters to search.");
      return;
    }

    setLoading(true);
    setStatus("Searching for locations...");
    setSearchResults([]);

    try {
      const params = new URLSearchParams({
        q: query,
        format: "jsonv2",
        addressdetails: "1",
        limit: "5",
        countrycodes: "in",
      });

      const response = await fetch(
        `https://nominatim.openstreetmap.org/search?${params.toString()}`
      );

      if (!response.ok) {
        throw new Error("Location search failed.");
      }

      const results = await response.json();

      if (!results.length) {
        setStatus("No matching locations found. Try another search.");
        return;
      }

      setSearchResults(results);
      setStatus("Select the correct location from the results.");
    } catch (error) {
      console.error("Location search error:", error);
      setStatus("Unable to search right now. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  // Select a search result.
  function handleResultSelect(result) {
    selectLocation(
      Number(result.lat),
      Number(result.lon),
      "search",
      null,
      result.display_name
    );
  }

  // Get current GPS location.
  function handleCurrentLocation() {
    if (!navigator.geolocation) {
      setStatus(
        "Your browser does not support location sharing. Please search manually."
      );
      return;
    }

    setLoading(true);
    setStatus("Fetching your current GPS location...");

    navigator.geolocation.getCurrentPosition(
      async (result) => {
        await selectLocation(
          result.coords.latitude,
          result.coords.longitude,
          "gps",
          result.coords.accuracy
        );
      },
      (error) => {
        console.error("GPS error:", error);

        let message =
          "Unable to fetch GPS location. Please search or select on the map.";

        if (error.code === error.PERMISSION_DENIED) {
          message =
            "Location permission denied. Allow location access in your browser settings.";
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          message =
            "Your device could not determine your location. Please try again.";
        } else if (error.code === error.TIMEOUT) {
          message =
            "Location request timed out. Please try again.";
        }

        setStatus(message);
        setLoading(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }

  // Select a location by clicking on the map.
  function handleMapClick(lat, lon) {
    selectLocation(lat, lon, "map");
  }

  // Update location when marker is dragged.
  function handleMarkerDrag(event) {
    const coordinates = event.target.getLatLng();

    handleMapClick(
      coordinates.lat,
      coordinates.lng
    );
  }

  useEffect(() => {
    if (!navigator.geolocation) return;

    navigator.geolocation.getCurrentPosition(
      (result) => {
        void selectLocation(
          result.coords.latitude,
          result.coords.longitude,
          "gps",
          result.coords.accuracy
        );
      },
      (error) => {
        let message =
          "Unable to fetch GPS location. Please search or select on the map.";
        if (error.code === error.PERMISSION_DENIED) {
          message =
            "Location permission denied. Allow location access in your browser settings.";
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          message =
            "Your device could not determine your location. Please try again.";
        } else if (error.code === error.TIMEOUT) {
          message =
            "Location request timed out. Please try again.";
        }
        setStatus(message);
        setLoading(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }, []);

  return (
    <div className="location-picker">

      <div className="location-picker-grid">

        {/* LEFT SIDE: Search and detected location */}
        <div className="location-controls">

          <form
            className="location-search"
            onSubmit={handleSearch}
          >
            <input
              type="text"
              value={searchText}
              onChange={(event) => setSearchText(event.target.value)}
              placeholder={t("locationPicker.searchPlaceholder")}
              aria-label={t("locationPicker.searchComplaintLocation")}
            />

            <button type="submit" disabled={loading}>
              {loading ? t("locationPicker.pleaseWait") : t("locationPicker.search")}
            </button>
          </form>

          {/* Search results */}
          {searchResults.length > 0 && (
            <div className="location-results">
              {searchResults.map((result) => (
                <button
                  type="button"
                  key={result.place_id}
                  onClick={() => handleResultSelect(result)}
                >
                  <span>📍</span>
                  <span>{result.display_name}</span>
                </button>
              ))}
            </div>
          )}

          {/* Current location button */}
          <button
            type="button"
            className="map-current-location"
            onClick={handleCurrentLocation}
            disabled={loading}
          >
            {loading
              ? t("locationPicker.fetchingLocation")
              : `⌖ ${t("locationPicker.useCurrentLocation")}`}
          </button>

          {/* Status */}
          {status && (
            <p
              className={`location-picker-status ${
                loading
                  ? "picker-loading"
                  : status.includes("successfully") ||
                    status.includes("selected")
                  ? "picker-success"
                  : "picker-message"
              }`}
              role="status"
            >
              {translateKnownMessage(status, t)}
            </p>
          )}

          {/* Detected location appears below current location */}
          {position && (
            <div className="selected-map-location">
              <div className="detected-heading">
                <span>📍</span>
                <strong>{t("locationPicker.detectedLocation")}</strong>
              </div>

              <p className="detected-address">
                {address || t("locationPicker.addressUnavailable")}
              </p>

              <div className="detected-coordinates">
                <p>
                  {t("locationPicker.latitude")}: {position[0].toFixed(6)}
                </p>

                <p>
                  {t("locationPicker.longitude")}: {position[1].toFixed(6)}
                </p>

                {gpsAccuracy !== null && (
                  <p>
                    {t("locationPicker.gpsAccuracy", {
                      accuracy: Math.round(gpsAccuracy),
                    })}
                  </p>
                )}
              </div>

              <p className="detected-hint">
                {t("locationPicker.selectedLocationHint")}
              </p>
            </div>
          )}

          {!position && (
            <div className="location-empty-state">
              <span>📍</span>
              <p>
                {t("locationPicker.selectedAddressCoordinates")}
              </p>
            </div>
          )}

        </div>

        {/* RIGHT SIDE: Interactive map */}
        <div className="location-map-section">
          <p className="map-instruction">
            {t("locationPicker.mapInstruction")}
          </p>

          <div className="location-map">
            <MapContainer
              center={DEFAULT_CENTER}
              zoom={15}
              scrollWheelZoom={true}
            >
              <TileLayer
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
              />

              <MapClickHandler onSelect={handleMapClick} />

              {position && (
                <>
                  <MapUpdater position={position} />

                  <Marker
                    position={position}
                    draggable={true}
                    eventHandlers={{
                      dragend: handleMarkerDrag,
                    }}
                  >
                    <Popup>{t("locationPicker.complaintLocation")}</Popup>
                  </Marker>
                </>
              )}
            </MapContainer>
          </div>
        </div>

      </div>
    </div>
  );
}

export default LocationPicker;