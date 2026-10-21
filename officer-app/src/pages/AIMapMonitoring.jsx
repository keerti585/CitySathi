import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
} from "react-leaflet";

import L from "leaflet";
import "leaflet/dist/leaflet.css";
import "./AIMapMonitoring.css";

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
// CURRENT LOGGED-IN OFFICER
// ==================================================

const currentOfficerId = "OFFICER-001";
const currentOfficerName = "Officer A";
const currentOfficerDepartment = "Waste Management";

// ==================================================
// COMPLAINT DATA
// ==================================================

const complaints = [
  {
    id: "CC-10248",
    type: "Garbage",
    department: "Waste Management",

    assignedOfficerId: "OFFICER-001",
    assignedOfficer: "Officer A",

    location: "Vidyagiri, Bagalkot",
    priority: "High",
    status: "In Progress",

    worker: "Worker A",
    workerId: "WORKER-001",

    task: "Clear garbage from reported location",

    lat: 16.1778,
    lng: 75.6961,
  },

  {
    id: "CC-10247",
    type: "Pothole",
    department: "Roads & Infrastructure",

    assignedOfficerId: "OFFICER-002",
    assignedOfficer: "Officer B",

    location: "Basaveshwar Main Road, Bagalkot",
    priority: "Medium",
    status: "Pending",

    worker: "Worker E",
    workerId: "WORKER-005",

    task: "Repair reported pothole",

    lat: 16.1815,
    lng: 75.6952,
  },

  {
    id: "CC-10246",
    type: "Street Light",
    department: "Electrical / Street Lighting",

    assignedOfficerId: "OFFICER-003",
    assignedOfficer: "Officer C",

    location: "College Road, Bagalkot",
    priority: "High",
    status: "In Progress",

    worker: "Worker F",
    workerId: "WORKER-006",

    task: "Repair damaged street light",

    lat: 16.1752,
    lng: 75.6915,
  },

  {
    id: "CC-10245",
    type: "Water Leakage",
    department: "Water Supply",

    assignedOfficerId: "OFFICER-004",
    assignedOfficer: "Officer D",

    location: "Sector 4, Bagalkot",
    priority: "Medium",
    status: "Pending",

    worker: "Worker G",
    workerId: "WORKER-007",

    task: "Inspect and repair water leakage",

    lat: 16.184,
    lng: 75.7005,
  },
];

// ==================================================
// AI WORKER DATA
// ==================================================

const workers = [
  {
    name: "Worker A",
    workerId: "WORKER-001",

    complaint: "CC-10248",

    assignedOfficerId: "OFFICER-001",
    assignedOfficer: "Officer A",

    department: "Waste Management",

    location: "Vidyagiri, Bagalkot",

    lat: 16.1785,
    lng: 75.697,

    status: "Working",
  },

  {
    name: "Worker E",
    workerId: "WORKER-005",

    complaint: "CC-10247",

    assignedOfficerId: "OFFICER-002",
    assignedOfficer: "Officer B",

    department: "Roads & Infrastructure",

    location: "Basaveshwar Main Road, Bagalkot",

    lat: 16.182,
    lng: 75.6945,

    status: "Assigned",
  },

  {
    name: "Worker F",
    workerId: "WORKER-006",

    complaint: "CC-10246",

    assignedOfficerId: "OFFICER-003",
    assignedOfficer: "Officer C",

    department: "Electrical / Street Lighting",

    location: "College Road, Bagalkot",

    lat: 16.1758,
    lng: 75.6922,

    status: "Working",
  },

  {
    name: "Worker G",
    workerId: "WORKER-007",

    complaint: "CC-10245",

    assignedOfficerId: "OFFICER-004",
    assignedOfficer: "Officer D",

    department: "Water Supply",

    location: "Sector 4, Bagalkot",

    lat: 16.1848,
    lng: 75.7012,

    status: "Assigned",
  },
];

// ==================================================
// FILTER FOR CURRENT OFFICER
// ==================================================

const officerComplaints = complaints.filter(
  (complaint) =>
    complaint.assignedOfficerId === currentOfficerId
);

const officerWorkers = workers.filter(
  (worker) =>
    worker.assignedOfficerId === currentOfficerId
);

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

function AIMapMonitoring({ onBack }) {

  // ------------------------------------------------
  // STATISTICS
  // ------------------------------------------------

  const activeComplaints = officerComplaints.filter(
    (complaint) =>
      complaint.status !== "Completed"
  ).length;

  const assignedWorkers = officerWorkers.length;

  const tasksInProgress = officerComplaints.filter(
    (complaint) =>
      complaint.status === "In Progress"
  ).length;

  const highPriority = officerComplaints.filter(
    (complaint) =>
      complaint.priority === "High"
  ).length;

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
            AI-assigned worker locations.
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
          OFFICER INFORMATION
      ================================================== */}

      <div
        className="map-info-banner"
        style={{
          marginBottom: "20px",
        }}
      >

        <div className="map-info-icon">
          👤
        </div>

        <div>

          <strong>
            {currentOfficerName} •{" "}
            {currentOfficerDepartment}
          </strong>

          <p>
            Showing only complaints and AI-assigned
            workers assigned to this officer.
          </p>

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
              Active Complaints
            </span>

            <strong>
              {activeComplaints}
            </strong>

          </div>

        </div>


        <div className="map-stat-card">

          <div className="map-stat-icon worker">
            👷
          </div>

          <div>

            <span>
              AI Assigned Workers
            </span>

            <strong>
              {assignedWorkers}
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
              {currentOfficerDepartment} •
              Bagalkot civic service monitoring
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

            {officerComplaints.map(
              (complaint) => (

                <Marker
                  key={complaint.id}
                  position={[
                    complaint.lat,
                    complaint.lng,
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

      {officerComplaints.length === 0 && (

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