
import { useRef, useState } from "react";
import { reverseGeocode } from "../services/locationService";
import "./Emergency.css";

const emergencyContacts = [
  {
    id: 1,
    title: "Fire & Rescue Services",
    description: "For building fires, vehicle fires and fire-related emergencies.",
    number: "101",
    type: "Fire Emergency",
    icon: "🔥",
    color: "fire",
  },
  {
    id: 2,
    title: "Ambulance Service",
    description: "For road accidents, injuries and medical emergencies.",
    number: "108",
    type: "Accident Emergency",
    icon: "🚑",
    color: "ambulance",
  },
  {
    id: 3,
    title: "National Emergency",
    description: "For immediate assistance during any serious emergency.",
    number: "112",
    type: "All Emergencies",
    icon: "🆘",
    color: "national",
  },
  {
    id: 4,
    title: "Police Emergency",
    description: "For crimes, public safety and police assistance.",
    number: "100",
    type: "Police",
    icon: "🚔",
    color: "police",
  },
];

function Emergency() {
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
          <span className="emergency-label">CIVICCONNECT SERVICES</span>
          <h1>Emergency Contacts</h1>
          <p>
            Quick access to essential emergency services.
            Get help with just one call.
          </p>
        </div>
      </div>

      <div className="emergency-warning">
        <span className="warning-icon">⚠️</span>
        <div>
          <h3>Need immediate help?</h3>
          <p>
            Select the appropriate emergency service and
            tap Call Now to contact them directly.
          </p>
        </div>
      </div>

      <div className="emergency-section">
        <h2>Emergency Helplines</h2>
        <p className="section-description">
          Choose a service to make an emergency call.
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
                {contact.type}
              </span>

              <h3>{contact.title}</h3>

              <p className="emergency-description">
                {contact.description}
              </p>

              <div className="emergency-number">
                {contact.number}
              </div>

              <a
                href={`tel:${contact.number}`}
                className="call-button"
                aria-label={`Call ${contact.title} at ${contact.number}`}
                onClick={
                  contact.type === "Fire Emergency" ||
                  contact.type === "Accident Emergency"
                    ? () => startLocationRequest(contact)
                    : undefined
                }
              >
                <span>📞</span>
                Call Now
              </a>

              {locationStates[contact.type] && (
                <div
                  className={`emergency-location-status ${locationStates[contact.type].status}`}
                  role="status"
                  aria-live="polite"
                >
                  <p>{locationStates[contact.type].message}</p>
                  {locationStates[contact.type].details.latitude !== null && (
                    <dl>
                      <div>
                        <dt>Emergency type</dt>
                        <dd>{locationStates[contact.type].details.emergencyType}</dd>
                      </div>
                      <div>
                        <dt>Address</dt>
                        <dd>
                          {locationStates[contact.type].details.address ||
                            "Address unavailable"}
                        </dd>
                      </div>
                      <div>
                        <dt>Latitude / longitude</dt>
                        <dd>
                          {locationStates[contact.type].details.latitude.toFixed(6)},{" "}
                          {locationStates[contact.type].details.longitude.toFixed(6)}
                        </dd>
                      </div>
                      <div>
                        <dt>GPS accuracy</dt>
                        <dd>
                          ±{Math.round(locationStates[contact.type].details.accuracy)} metres
                        </dd>
                      </div>
                      <div>
                        <dt>Captured at</dt>
                        <dd>
                          {new Date(
                            locationStates[contact.type].details.timestamp
                          ).toLocaleString()}
                        </dd>
                      </div>
                    </dl>
                  )}
                  <small>
                    Location is prepared in this page only; it has not been sent to CitySathi.
                  </small>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      <div className="emergency-footer">
        <p>
          <strong>Important:</strong> Calls are placed through
          your device's calling application. Please verify the
          number and confirm the call on your device.
        </p>
      </div>
    </div>
  );
}

export default Emergency;
