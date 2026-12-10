
import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { translateKnownMessage } from "../i18n";
import { reverseGeocode } from "../services/locationService";
import "./Emergency.css";

const emergencyContacts = [
  {
    id: 1,
    titleKey: "emergency.fireTitle",
    descriptionKey: "emergency.fireDescription",
    number: "101",
    type: "Fire Emergency",
    typeKey: "emergency.fireType",
    icon: "🔥",
    color: "fire",
  },
  {
    id: 2,
    titleKey: "emergency.ambulanceTitle",
    descriptionKey: "emergency.ambulanceDescription",
    number: "108",
    type: "Accident Emergency",
    typeKey: "emergency.accidentType",
    icon: "🚑",
    color: "ambulance",
  },
  {
    id: 3,
    titleKey: "emergency.nationalTitle",
    descriptionKey: "emergency.nationalDescription",
    number: "112",
    type: "All Emergencies",
    typeKey: "emergency.allEmergencies",
    icon: "🆘",
    color: "national",
  },
  {
    id: 4,
    titleKey: "emergency.policeTitle",
    descriptionKey: "emergency.policeDescription",
    number: "100",
    type: "Police",
    typeKey: "emergency.policeType",
    icon: "🚔",
    color: "police",
  },
];

function Emergency() {
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "kn" ? "kn-IN" : "en-IN";
  const [locationStates, setLocationStates] = useState({});
  const pendingRequests = useRef(new Map());

  function updateLocationState(contact, status, message, details) {
    setLocationStates((previous) => ({
      ...previous,
      [contact.type]: { status, message, details },
    }));
  }

  function startLocationRequest(contact) {
    if (pendingRequests.current.has(contact.type)) return;

    const requestId = {};
    pendingRequests.current.set(contact.type, requestId);
    const isCurrentRequest = () =>
      pendingRequests.current.get(contact.type) === requestId;
    let gpsTimeoutId;

    const initialDetails = {
      latitude: null,
      longitude: null,
      address: null,
      accuracy: null,
      timestamp: new Date().toISOString(),
      emergencyType: contact.type,
    };

    const finishRequest = () => {
      if (gpsTimeoutId) {
        window.clearTimeout(gpsTimeoutId);
      }
      if (isCurrentRequest()) {
        pendingRequests.current.delete(contact.type);
      }
    };

    updateLocationState(
      contact,
      "loading",
      "Requesting your current location...",
      initialDetails
    );

    if (!navigator.geolocation) {
      finishRequest();
      updateLocationState(
        contact,
        "unavailable",
        `Location is not available in this browser. You can still call ${contact.number}.`,
        initialDetails
      );
      return;
    }

    gpsTimeoutId = window.setTimeout(() => {
      if (!isCurrentRequest()) return;
      finishRequest();
      updateLocationState(
        contact,
        "timeout",
        `Getting your location timed out. You can still call ${contact.number}.`,
        initialDetails
      );
    }, 15000);

    try {
      navigator.geolocation.getCurrentPosition(
        async (position) => {
          if (!isCurrentRequest()) return;
          window.clearTimeout(gpsTimeoutId);
          gpsTimeoutId = null;

          const details = {
            latitude: position.coords.latitude,
            longitude: position.coords.longitude,
            address: null,
            accuracy: position.coords.accuracy,
            timestamp: new Date().toISOString(),
            emergencyType: contact.type,
          };

          updateLocationState(
            contact,
            "resolving-address",
            "GPS location found. Looking up the address...",
            details
          );

          const addressController = new AbortController();
          const addressTimeoutId = window.setTimeout(
            () => addressController.abort(),
            8000
          );

          try {
            details.address = await reverseGeocode(
              details.latitude,
              details.longitude,
              { signal: addressController.signal }
            );
            updateLocationState(
              contact,
              details.address ? "success" : "address-unavailable",
              details.address
                ? "Current location is ready."
                : `GPS was found, but no address was returned. You can still call ${contact.number}.`,
              details
            );
          } catch {
            const addressMessage = addressController.signal.aborted
              ? `GPS was found, but the address lookup timed out. You can still call ${contact.number}.`
              : `GPS was found, but the address lookup failed. You can still call ${contact.number}.`;
            updateLocationState(
              contact,
              "address-unavailable",
              addressMessage,
              details
            );
          } finally {
            window.clearTimeout(addressTimeoutId);
            finishRequest();
          }
        },
        (error) => {
          if (!isCurrentRequest()) return;
          finishRequest();

          if (error.code === 1) {
            updateLocationState(
              contact,
              "permission-denied",
              `Location permission was denied. You can still call ${contact.number}.`,
              initialDetails
            );
          } else if (error.code === 3) {
            updateLocationState(
              contact,
              "timeout",
              `Getting your location timed out. You can still call ${contact.number}.`,
              initialDetails
            );
          } else {
            updateLocationState(
              contact,
              "unavailable",
              `Your location is unavailable right now. You can still call ${contact.number}.`,
              initialDetails
            );
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 15000,
          maximumAge: 0,
        }
      );
    } catch {
      finishRequest();
      updateLocationState(
        contact,
        "unavailable",
        `Your location is unavailable right now. You can still call ${contact.number}.`,
        initialDetails
      );
    }
  }

  return (
    <div className="emergency-page">
      <div className="emergency-header">
        <div>
          <span className="emergency-label">{t("emergency.services")}</span>
          <h1>{t("emergency.title")}</h1>
          <p>
            {t("emergency.subtitle")}
          </p>
        </div>
      </div>

      <div className="emergency-warning">
        <span className="warning-icon">⚠️</span>
        <div>
          <h3>{t("emergency.needHelp")}</h3>
          <p>
            {t("emergency.selectService")}
          </p>
        </div>
      </div>

      <div className="emergency-section">
        <h2>{t("emergency.helplines")}</h2>
        <p className="section-description">
          {t("emergency.chooseService")}
        </p>

        <div className="emergency-grid">
          {emergencyContacts.map((contact) => (
            <div
              className="emergency-card"
              key={contact.id}
            >
              <div className={`emergency-icon ${contact.color}`}>
                {contact.icon}
              </div>

              <span className="emergency-type">
                {t(contact.typeKey)}
              </span>

              <h3>{t(contact.titleKey)}</h3>

              <p className="emergency-description">
                {t(contact.descriptionKey)}
              </p>

              <div className="emergency-number">
                {contact.number}
              </div>

              <a
                href={`tel:${contact.number}`}
                className="call-button"
                aria-label={t("emergency.callService", {
                  title: t(contact.titleKey),
                  number: contact.number,
                })}
                onClick={
                  contact.type === "Fire Emergency" ||
                  contact.type === "Accident Emergency"
                    ? () => startLocationRequest(contact)
                    : undefined
                }
              >
                <span>📞</span>
                {t("emergency.callNow")}
              </a>

              {locationStates[contact.type] && (
                <div
                  className={`emergency-location-status ${locationStates[contact.type].status}`}
                  role="status"
                  aria-live="polite"
                >
                  <p>
                    {translateKnownMessage(
                      locationStates[contact.type].message,
                      t
                    )}
                  </p>
                  {locationStates[contact.type].details.latitude !== null && (
                    <dl>
                      <div>
                        <dt>{t("emergency.emergencyType")}</dt>
                        <dd>{t(contact.typeKey)}</dd>
                      </div>
                      <div>
                        <dt>{t("emergency.address")}</dt>
                        <dd>
                          {locationStates[contact.type].details.address ||
                            t("common.addressUnavailable")}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("emergency.latitudeLongitude")}</dt>
                        <dd>
                          {locationStates[contact.type].details.latitude.toFixed(6)},{" "}
                          {locationStates[contact.type].details.longitude.toFixed(6)}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("emergency.gpsAccuracy")}</dt>
                        <dd>
                          ±{Math.round(locationStates[contact.type].details.accuracy)} {t("review.metres")}
                        </dd>
                      </div>
                      <div>
                        <dt>{t("emergency.capturedAt")}</dt>
                        <dd>
                          {new Date(
                            locationStates[contact.type].details.timestamp
                          ).toLocaleString(locale)}
                        </dd>
                      </div>
                    </dl>
                  )}
                  <small>
                    {t("emergency.locationNotSent")}
                  </small>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="emergency-footer">
        <p>
          <strong>{t("emergency.important")}</strong>{" "}
          {t("emergency.callNotice")}
        </p>
      </div>
    </div>
  );
}

export default Emergency;
