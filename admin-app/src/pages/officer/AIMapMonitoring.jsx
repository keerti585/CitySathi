import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
} from "react-leaflet";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./AIMapMonitoring.css";

const normalizeValue = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]/g, " ")
    .replace(/\s+/g, " ");

const getComplaintPriority = (complaint) => {
  const rawPriority = [
    complaint?.priority,
    complaint?.priorityLevel,
    complaint?.priority_level,
    complaint?.severity,
  ].find((value) => normalizeValue(value));

  return normalizeValue(rawPriority);
};

// ==================================================
// CUSTOM COMPLAINT ICON
// ==================================================

const getComplaintMarkerIcon = (complaint) => {
  const priority = getComplaintPriority(complaint);
  const isHighPriority =
    priority === "high" ||
    priority === "high priority" ||
    priority.startsWith("high ");
  const colorClass = isHighPriority
    ? "complaint-pin-red"
    : "complaint-pin-orange";

  return L.divIcon({
    className: "custom-map-marker",
    html: `
      <div class="complaint-pin ${colorClass}" data-priority="${priority || "unknown"}">
        <svg viewBox="0 0 32 40" aria-hidden="true">
          <path d="M16 1C7.7 1 1 7.7 1 16c0 11.2 15 22.5 15 22.5S31 27.2 31 16C31 7.7 24.3 1 16 1z"/>
          <circle cx="16" cy="16" r="6"/>
        </svg>
      </div>
    `,
    iconSize: [32, 40],
    iconAnchor: [16, 40],
    popupAnchor: [0, -38],
  });
};

// ==================================================
// COMPONENT
// ==================================================

function AIMapMonitoring({
  complaints = [],
  onBack,
  complaintsLoading = false,
  complaintsError = "",
}) {

  // ------------------------------------------------
  // STATISTICS
  // ------------------------------------------------

  const tasksInProgress = complaints.filter(
    (complaint) =>
      normalizeValue(complaint.status) === "in progress"
  ).length;

  const highPriority = complaints.filter(
    (complaint) =>
      normalizeValue(complaint.priority) === "high"
  ).length;

  const mappedComplaints = complaints.filter(
    (complaint) =>
      complaint.lat != null &&
      complaint.lng != null &&
      Number.isFinite(Number(complaint.lat)) &&
      Number.isFinite(Number(complaint.lng))
  );

  return (
    <div className="ai-map-page">

      {/* ==================================================
          HEADER
      ================================================== */}

      <div className="map-page-header">

        <div>

          <button
            className="map-back-btn"
            onClick={onBack}
          >
            ← Back to Dashboard
          </button>

          <h1>
            Map Monitoring
          </h1>

        </div>

      </div>


      {/* ==================================================
          SUMMARY
      ================================================== */}

      <div className="map-summary">

        <div className="map-stat-card">

          <div className="map-stat-icon complaint">
            ⚠
          </div>

          <div>

            <span>
              Total Assigned
            </span>

            <strong>
              {complaints.length}
            </strong>

          </div>

        </div>


        <div className="map-stat-card">

          <div className="map-stat-icon progress">
            ◷
          </div>

          <div>

            <span>
              Tasks In Progress
            </span>

            <strong>
              {tasksInProgress}
            </strong>

          </div>

        </div>


        <div className="map-stat-card">

          <div className="map-stat-icon high">
            !
          </div>

          <div>

            <span>
              High Priority
            </span>

            <strong>
              {highPriority}
            </strong>

          </div>

        </div>

      </div>


      {/* ==================================================
          AI INFORMATION
      ================================================== */}

      {/* ==================================================
          MAP CARD
      ================================================== */}

      <div className="map-monitor-card">

        <div className="map-card-header">

          <div>

            <h2>
              Live Complaint Map
            </h2>

          </div>

          <div className="live-map-status">

            <span></span>

            Live Monitoring

          </div>

        </div>


        {/* ==================================================
            LEGEND
        ================================================== */}

        <div className="map-legend">

          <div>
            <span className="legend-pin legend-pin-red" aria-hidden="true"></span>
            High Priority
          </div>
          <div>
            <span className="legend-pin legend-pin-orange" aria-hidden="true"></span>
            Medium / Low Priority
          </div>


        </div>


        {/* ==================================================
            MAP
        ================================================== */}

        <div className="monitor-map">

          <MapContainer
            center={[
              16.178,
              75.6965,
            ]}
            zoom={15}
            scrollWheelZoom={true}
            style={{
              height: "100%",
              width: "100%",
            }}
          >

            <TileLayer
              attribution="&copy; OpenStreetMap contributors"
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />


            {/* ==================================================
                COMPLAINT MARKERS
            ================================================== */}

            {mappedComplaints.map(
              (complaint) => (
                <Marker
                  key={`${complaint.id}-${getComplaintPriority(complaint)}-${complaint.lat}-${complaint.lng}`}
                  position={[
                    Number(complaint.lat),
                    Number(complaint.lng),
                  ]}
                  icon={getComplaintMarkerIcon(complaint)}
                >

                  <Popup>

                    <div className="popup-content">

                      <h3>
                        {complaint.id}
                      </h3>

                      <p>
                        <strong>
                          Type:
                        </strong>{" "}
                        {complaint.type}
                      </p>

                      <p>
                        <strong>
                          Department:
                        </strong>{" "}
                        {complaint.department}
                      </p>

                      <p>
                        <strong>
                          Location:
                        </strong>{" "}
                        {complaint.location}
                      </p>

                      <p>
                        <strong>
                          Priority:
                        </strong>{" "}
                        {complaint.priority}
                      </p>

                      <p>
                        <strong>
                          Status:
                        </strong>{" "}
                        {complaint.status}
                      </p>

                    </div>

                  </Popup>

                </Marker>
              )
            )}
          </MapContainer>

        </div>

      </div>


      {/* ==================================================
          EMPTY STATE
      ================================================== */}

      {complaintsLoading && (
        <div className="map-monitor-note" role="status">
          <span>ℹ️</span>
          <div>
            <strong>Loading assigned complaints</strong>
          </div>
        </div>
      )}

      {complaintsError && (
        <div className="map-monitor-note" role="alert">
          <span>⚠️</span>
          <div>
            <strong>Unable to load assigned complaints</strong>
            <p>{complaintsError}</p>
          </div>
        </div>
      )}

      {complaints.length === 0 &&
        !complaintsLoading &&
        !complaintsError && (

        <div className="map-monitor-note">

          <span>
            ℹ️
          </span>

          <div>

            <strong>
              No complaints assigned
            </strong>

            <p>
              There are currently no complaints
              assigned to this officer.
            </p>

          </div>

        </div>

      )}



    </div>
  );
}

export default AIMapMonitoring;