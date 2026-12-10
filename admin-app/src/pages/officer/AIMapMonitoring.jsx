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

// Fix Leaflet marker icons
delete L.Icon.Default.prototype._getIconUrl;

L.Icon.Default.mergeOptions({
  iconRetinaUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png",
  iconUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png",
  shadowUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png",
});

// ==================================================
// CUSTOM COMPLAINT ICON
// ==================================================

const complaintIcon = L.divIcon({
  className: "custom-map-marker",

  html: `
    <div class="complaint-marker">
      ⚠
    </div>
  `,

  iconSize: [40, 40],
  iconAnchor: [20, 40],
});

// ==================================================
// CUSTOM WORKER ICON
// ==================================================

const workerIcon = L.divIcon({
  className: "custom-map-marker",

  html: `
    <div class="worker-marker">
      👷
    </div>
  `,

  iconSize: [40, 40],
  iconAnchor: [20, 40],
});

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

  const officerWorkers = complaints.flatMap((complaint) => {
    const lat = Number(complaint.workerLat);
    const lng = Number(complaint.workerLng);
    if (
      !complaint.worker ||
      complaint.workerLat == null ||
      complaint.workerLng == null ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lng)
    ) {
      return [];
    }

    return [{
      name: complaint.worker,
      workerId: complaint.workerId || complaint.id,
      complaint: complaint.id,
      department: complaint.department || "",
      location: complaint.location || "",
      lat,
      lng,
      status: complaint.status || "",
    }];
  });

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
            AI Map Monitoring
          </h1>

          <p>
            Monitor your assigned complaints and
            available worker locations.
          </p>

        </div>

        <div className="map-ai-status">

          <span>
            ●
          </span>

          AI Monitoring Active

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

      <div className="map-info-banner">

        <div className="map-info-icon">
          🤖
        </div>

        <div>

          <strong>
            AI Assignment Monitoring
          </strong>

          <p>
            CivicConnect AI assigns complaints to the
            appropriate officer and automatically selects
            the suitable worker. This map allows the officer
            to monitor the assigned complaint and worker.
          </p>

        </div>

      </div>


      {/* ==================================================
          MAP CARD
      ================================================== */}

      <div className="map-monitor-card">

        <div className="map-card-header">

          <div>

            <h2>
              Live Complaint & Worker Map
            </h2>

            <p>
              Assigned complaint locations and available worker locations
            </p>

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

            <span className="legend-complaint">
              ⚠
            </span>

            Your Complaint

          </div>

          <div>

            <span className="legend-worker">
              👷
            </span>

            AI Assigned Worker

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
                  key={complaint.id}
                  position={[
                    Number(complaint.lat),
                    Number(complaint.lng),
                  ]}
                  icon={complaintIcon}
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

                      <hr />

                      <p>
                        <strong>
                          Assigned Officer:
                        </strong>{" "}
                        {complaint.assignedOfficer}
                      </p>

                      <p>
                        <strong>
                          AI Assigned Worker:
                        </strong>{" "}
                        {complaint.worker}
                      </p>

                      <p>
                        <strong>
                          AI Task:
                        </strong>{" "}
                        {complaint.task}
                      </p>

                    </div>

                  </Popup>

                </Marker>
              )
            )}


            {/* ==================================================
                WORKER MARKERS
            ================================================== */}

            {officerWorkers.map(
              (worker) => (

                <Marker
                  key={worker.workerId}
                  position={[
                    worker.lat,
                    worker.lng,
                  ]}
                  icon={workerIcon}
                >

                  <Popup>

                    <div className="popup-content">

                      <h3>
                        👷 {worker.name}
                      </h3>

                      <p>
                        <strong>
                          Complaint:
                        </strong>{" "}
                        {worker.complaint}
                      </p>

                      <p>
                        <strong>
                          Department:
                        </strong>{" "}
                        {worker.department}
                      </p>

                      <p>
                        <strong>
                          Location:
                        </strong>{" "}
                        {worker.location}
                      </p>

                      <p>
                        <strong>
                          Status:
                        </strong>{" "}
                        {worker.status}
                      </p>

                      <hr />

                      <p>
                        <strong>
                          Assignment:
                        </strong>{" "}
                        AI Assigned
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


      {/* ==================================================
          MONITORING NOTE
      ================================================== */}

      <div className="map-monitor-note">

        <span>
          🔐
        </span>

        <div>

          <strong>
            Officer Monitoring Only
          </strong>

          <p>
            Worker assignments are controlled by
            CivicConnect AI. Officers can monitor
            worker locations, complaint progress,
            and task status but cannot manually
            assign workers.
          </p>

        </div>

      </div>

    </div>
  );
}

export default AIMapMonitoring;