import { useState } from "react";
import "./ComplaintDetails.css";

import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
} from "react-leaflet";

import L from "leaflet";
import "leaflet/dist/leaflet.css";

/* ==========================================
   COMPLAINT LOCATION COORDINATES
========================================== */

const locationCoordinates = {
  Vidyagiri: [16.1778, 75.6961],
  "Basaveshwar Main Road": [16.1815, 75.6952],
  "College Road": [16.1752, 75.6915],
  "Sector 4": [16.184, 75.7005],
  "Ring Road": [16.1805, 75.6985],
};

const defaultCoordinates = [16.1778, 75.6961];

/* ==========================================
   MAPTILER API KEY
========================================== */

const mapTilerKey = import.meta.env.VITE_MAPTILER_API_KEY;

/* ==========================================
   COMPLAINT MAP MARKER
========================================== */

const complaintIcon = new L.DivIcon({
  className: "complaint-map-marker",
  html: "📍",
  iconSize: [35, 35],
  iconAnchor: [17, 35],
});

/* ==========================================
   COMPONENT
========================================== */

function ComplaintDetails({
  complaint,
  onBack,
  onStatusUpdate,
}) {

  /* ==========================================
     STATUS
  ========================================== */

  const [status, setStatus] = useState(
    complaint?.status || "Pending"
  );

  const [savedStatus, setSavedStatus] = useState(
    complaint?.status || "Pending"
  );

  /* ==========================================
     NO COMPLAINT
  ========================================== */

  if (!complaint) {
    return (
      <div className="complaint-details-page">

        <button
          className="details-back-btn"
          onClick={onBack}
        >
          ← Back
        </button>

        <div className="no-complaint">

          <h2>
            No complaint selected
          </h2>

          <p>
            Please select a complaint from My Complaints.
          </p>

        </div>

      </div>
    );
  }

  /* ==========================================
     COMPLAINT DATA
  ========================================== */

  const complaintData = {
    ...complaint,

    description:
      complaint.description ||
      `A ${complaint.type.toLowerCase()} issue has been reported at ${complaint.location}. Please inspect the location and take the necessary action.`,

    reportedBy: "Citizen",

    reportedDate:
      complaint.date || "18 Oct 2026, 08:30 AM",

    department:
      complaint.department || "Waste Management",

    assignedOfficer:
      complaint.assignedOfficer || "Current Officer",
  };

  /* ==========================================
     MAP COORDINATES
  ========================================== */

  const complaintCoordinates =
    locationCoordinates[complaintData.location] ||
    defaultCoordinates;

  /* ==========================================
     AI ASSIGNED WORKER
  ========================================== */

  const workerData = {

    name:
      complaint.worker ||
      "Worker A",

    task:
      complaint.task ||
      (
        complaint.type === "Garbage"
          ? "Clear and dispose of reported garbage"
          : `Resolve the reported ${complaint.type.toLowerCase()} issue`
      ),

    location:
      complaint.location,

    priority:
      complaint.priority,

    status:
      savedStatus === "Completed"
        ? "Completed"
        : savedStatus === "In Progress"
        ? "Working"
        : "Waiting",

    progress:
      savedStatus === "Completed"
        ? 100
        : savedStatus === "In Progress"
        ? 65
        : 0,
  };

  /* ==========================================
     STATUS UPDATE
  ========================================== */

  const handleStatusUpdate = () => {

    if (status === savedStatus) {
      return;
    }

    setSavedStatus(status);

    if (onStatusUpdate) {
      onStatusUpdate(
        complaintData.id,
        status
      );
    }

    alert(
      `Complaint ${complaintData.id} status updated to ${status}.`
    );
  };

  /* ==========================================
     OPEN MAP
  ========================================== */

  const handleOpenMap = () => {

    const mapElement =
      document.getElementById("complaint-map");

    if (mapElement) {

      mapElement.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });

    }
  };

  /* ==========================================
     RETURN UI
  ========================================== */

  return (

    <div className="complaint-details-page">

      {/* ======================================
          TOP HEADER
      ====================================== */}

      <div className="details-top">

        <div>

          <button
            className="details-back-btn"
            onClick={onBack}
          >
            ← Back to My Complaints
          </button>

          <h1>
            Complaint Details
          </h1>

          <p>
            Review the complaint and update its status
            after handling the work.
          </p>

        </div>

        <span
          className={`large-status ${
            savedStatus
              .toLowerCase()
              .replace(" ", "-")
          }`}
        >
          {savedStatus}
        </span>

      </div>

      <div className="details-layout">

        {/* ======================================
            MAIN CONTENT
        ====================================== */}

        <div className="details-main">

          {/* ======================================
              COMPLAINT OVERVIEW
          ====================================== */}

          <div className="details-card complaint-overview">

            <div className="complaint-title-row">

              <div>

                <span className="details-label">
                  Complaint ID
                </span>

                <h2>
                  {complaintData.id}
                </h2>

              </div>

              <span
                className={`large-priority ${
                  complaintData.priority.toLowerCase()
                }`}
              >
                {complaintData.priority} Priority
              </span>

            </div>

            <div className="details-info-grid">

              <div className="info-item">

                <span>
                  Complaint Type
                </span>

                <strong>
                  {complaintData.type}
                </strong>

              </div>

              <div className="info-item">

                <span>
                  Department
                </span>

                <strong>
                  {complaintData.department}
                </strong>

              </div>

              <div className="info-item">

                <span>
                  Reported By
                </span>

                <strong>
                  {complaintData.reportedBy}
                </strong>

              </div>

              <div className="info-item">

                <span>
                  Reported Date
                </span>

                <strong>
                  {complaintData.reportedDate}
                </strong>

              </div>

              <div className="info-item">

                <span>
                  Assigned Officer
                </span>

                <strong>
                  {complaintData.assignedOfficer}
                </strong>

              </div>

              <div className="info-item">

                <span>
                  Location
                </span>

                <strong>
                  📍 {complaintData.location}
                </strong>

              </div>

            </div>

          </div>

          {/* ======================================
              AI ANALYSIS
          ====================================== */}

          <div className="details-card">

            <div className="section-heading">

              <div>

                <h2>
                  AI Complaint Analysis
                </h2>

                <p>
                  Information detected and classified
                  by CivicConnect AI
                </p>

              </div>

            </div>

            <div className="details-info-grid">

              <div className="info-item">

                <span>
                  Detected Type
                </span>

                <strong>
                  {complaintData.type}
                </strong>

              </div>

              <div className="info-item">

                <span>
                  Detected Department
                </span>

                <strong>
                  {complaintData.department}
                </strong>

              </div>

              <div className="info-item">

                <span>
                  Detected Priority
                </span>

                <strong>
                  {complaintData.priority}
                </strong>

              </div>

              <div className="info-item">

                <span>
                  AI Assignment
                </span>

                <strong>
                  Assigned to Officer
                </strong>

              </div>

            </div>

          </div>

          {/* ======================================
              AI ASSIGNED WORKER
          ====================================== */}

          <div className="details-card">

            <div className="section-heading">

              <div>

                <h2>
                  AI Assigned Worker
                </h2>

                <p>
                  Worker selected automatically by
                  CivicConnect AI
                </p>

              </div>

              <span className="ai-badge">
                🤖 AI Assigned
              </span>

            </div>

            <div className="worker-assignment-box">

              <div className="worker-profile">

                <div className="worker-avatar">
                  W
                </div>

                <div>

                  <strong>
                    {workerData.name}
                  </strong>

                  <span>
                    AI Selected Worker
                  </span>

                </div>

              </div>

              <div className="worker-task">

                <span>
                  Assigned Task
                </span>

                <strong>
                  {workerData.task}
                </strong>

              </div>

              <div className="worker-task">

                <span>
                  Location
                </span>

                <strong>
                  📍 {workerData.location}
                </strong>

              </div>

              <div className="worker-task">

                <span>
                  Priority
                </span>

                <strong>
                  {workerData.priority}
                </strong>

              </div>

              <div className="worker-progress">

                <div className="progress-header">

                  <span>
                    Task Progress
                  </span>

                  <strong>
                    {workerData.progress}%
                  </strong>

                </div>

                <div className="progress-bar">

                  <div
                    className="progress-fill"
                    style={{
                      width:
                        `${workerData.progress}%`,
                    }}
                  />

                </div>

                <span className="worker-status">
                  {workerData.status}
                </span>

              </div>

            </div>

            <div className="officer-only-note">

              <strong>
                🤖 AI Worker Assignment
              </strong>

              <p>
                The worker is assigned automatically by
                AI based on complaint type, department,
                location, priority and availability.
                Officers only monitor the worker and
                verify the completed work.
              </p>

            </div>

          </div>

          {/* ======================================
              STATUS MANAGEMENT
          ====================================== */}

          <div className="details-card">

            <div className="section-heading">

              <div>

                <h2>
                  Update Complaint Status
                </h2>

                <p>
                  Only the assigned officer can update
                  the complaint status.
                </p>

              </div>

            </div>

            <div className="status-management">

              <div className="status-current">

                <span>
                  Current Status
                </span>

                <strong
                  className={`status ${
                    savedStatus
                      .toLowerCase()
                      .replace(" ", "-")
                  }`}
                >
                  {savedStatus}
                </strong>

              </div>

              <div className="status-update-box">

                <label>
                  Change Status
                </label>

                <select
                  value={status}
                  onChange={(e) =>
                    setStatus(e.target.value)
                  }
                  className="details-select"
                >

                  <option value="Pending">
                    Pending
                  </option>

                  <option value="In Progress">
                    In Progress
                  </option>

                  <option value="Completed">
                    Completed
                  </option>

                </select>

                <button
                  className="primary-action"
                  onClick={handleStatusUpdate}
                  disabled={
                    status === savedStatus
                  }
                >
                  Update Status
                </button>

              </div>

            </div>

          </div>

          {/* ======================================
              DESCRIPTION
          ====================================== */}

          <div className="details-card">

            <div className="section-heading">

              <div>

                <h2>
                  Complaint Description
                </h2>

                <p>
                  Details provided by the citizen
                </p>

              </div>

            </div>

            <div className="description-box">
              {complaintData.description}
            </div>

          </div>

          {/* ======================================
              PHOTO
          ====================================== */}

          <div className="details-card">

            <div className="section-heading">

              <div>

                <h2>
                  Complaint Photo
                </h2>

                <p>
                  Photo submitted by the citizen
                </p>

              </div>

            </div>

            <div className="complaint-photo">

              <div className="photo-placeholder">

                <div className="photo-icon">
                  📷
                </div>

                <h3>
                  Complaint Photo
                </h3>

                <p>
                  Citizen submitted image will appear
                  here when connected to the backend.
                </p>

              </div>

            </div>

          </div>

          {/* ======================================
              COMPLAINT LOCATION
          ====================================== */}

          <div className="details-card">

            <div className="section-heading">

              <div>

                <h2>
                  Complaint Location
                </h2>

                <p>
                  Location detected from the citizen
                  complaint
                </p>

              </div>

            </div>

            {/* LOCATION PREVIEW */}

            <div className="location-preview">

              <div className="location-pin">
                📍
              </div>

              <div className="location-info">

                <strong>
                  {complaintData.location}
                </strong>

                <p>
                  Bagalkot, Karnataka
                </p>

              </div>

              <button
                className="open-map-btn"
                type="button"
                onClick={handleOpenMap}
              >
                Open Map →
              </button>

            </div>

            {/* ==================================
                INTERACTIVE HYBRID MAP
            ================================== */}

            <div
              id="complaint-map"
              className="complaint-map-wrapper"
            >

              <MapContainer
                center={complaintCoordinates}
                zoom={17}
                minZoom={14}
                maxZoom={19}
                scrollWheelZoom={true}
                className="complaint-details-map"
              >

                <TileLayer
                  url={`https://api.maptiler.com/maps/hybrid-v4/{z}/{x}/{y}.jpg?key=${mapTilerKey}`}
                  tileSize={512}
                  zoomOffset={-1}
                  minZoom={1}
                  maxZoom={22}
                  attribution='&copy; <a href="https://www.maptiler.com/copyright/" target="_blank">MapTiler</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>'
                  crossOrigin={true}
                  detectRetina={true}
                />

                <Marker
                  position={complaintCoordinates}
                  icon={complaintIcon}
                >

                  <Popup>

                    <strong>
                      {complaintData.id}
                    </strong>

                    <br />

                    Problem: {complaintData.type}

                    <br />

                    Location: {complaintData.location}

                    <br />

                    Bagalkot, Karnataka

                  </Popup>

                </Marker>

              </MapContainer>

            </div>

          </div>

        </div>

        {/* ======================================
            RIGHT SIDEBAR
        ====================================== */}

        <aside className="details-sidebar">

          {/* ======================================
              OFFICER INFORMATION
          ====================================== */}

          <div className="details-card">

            <div className="section-heading">

              <div>

                <h2>
                  Assigned Officer
                </h2>

                <p>
                  Officer responsible for this
                  complaint
                </p>

              </div>

            </div>

            <div className="worker-profile">

              <div className="worker-avatar">
                O
              </div>

              <div>

                <strong>
                  {complaintData.assignedOfficer}
                </strong>

                <span>
                  {complaintData.department}
                </span>

              </div>

            </div>

            <div className="officer-only-note">

              <strong>
                🔐 Officer Control
              </strong>

              <p>
                Complaint status can only be updated
                by the assigned officer.
              </p>

            </div>

          </div>

          {/* ======================================
              AI WORKER SUMMARY
          ====================================== */}

          <div className="details-card">

            <div className="section-heading">

              <div>

                <h2>
                  Worker Monitoring
                </h2>

                <p>
                  AI task assignment status
                </p>

              </div>

            </div>

            <div className="worker-mini-card">

              <div className="worker-mini-header">

                <div className="worker-avatar">
                  W
                </div>

                <div>

                  <strong>
                    {workerData.name}
                  </strong>

                  <span>
                    {workerData.status}
                  </span>

                </div>

              </div>

              <div className="mini-task">

                <span>
                  Current Task
                </span>

                <strong>
                  {workerData.task}
                </strong>

              </div>

              <div className="mini-progress">

                <div className="progress-header">

                  <span>
                    Progress
                  </span>

                  <strong>
                    {workerData.progress}%
                  </strong>

                </div>

                <div className="progress-bar">

                  <div
                    className="progress-fill"
                    style={{
                      width:
                        `${workerData.progress}%`,
                    }}
                  />

                </div>

              </div>

            </div>

          </div>

          {/* ======================================
              WORKFLOW
          ====================================== */}

          <div className="details-card">

            <div className="section-heading">

              <div>

                <h2>
                  Complaint Workflow
                </h2>

                <p>
                  Current CivicConnect process
                </p>

              </div>

            </div>

            <div className="progress-timeline">

              <div className="timeline-item active">

                <div className="timeline-dot">
                  ✓
                </div>

                <div>

                  <strong>
                    Complaint Submitted
                  </strong>

                  <span>
                    Citizen submitted the complaint
                  </span>

                </div>

              </div>

              <div className="timeline-item active">

                <div className="timeline-dot">
                  ✓
                </div>

                <div>

                  <strong>
                    AI Analysis
                  </strong>

                  <span>
                    Complaint classified by AI
                  </span>

                </div>

              </div>

              <div className="timeline-item active">

                <div className="timeline-dot">
                  ✓
                </div>

                <div>

                  <strong>
                    Officer Assigned
                  </strong>

                  <span>
                    AI assigned the work to this officer
                  </span>

                </div>

              </div>

              <div
                className={`timeline-item ${
                  savedStatus === "In Progress" ||
                  savedStatus === "Completed"
                    ? "active"
                    : ""
                }`}
              >

                <div className="timeline-dot">

                  {savedStatus === "In Progress" ||
                  savedStatus === "Completed"
                    ? "✓"
                    : "4"}

                </div>

                <div>

                  <strong>
                    Work In Progress
                  </strong>

                  <span>
                    AI-assigned worker handles the task
                  </span>

                </div>

              </div>

              <div
                className={`timeline-item ${
                  savedStatus === "Completed"
                    ? "active"
                    : ""
                }`}
              >

                <div className="timeline-dot">

                  {savedStatus === "Completed"
                    ? "✓"
                    : "5"}

                </div>

                <div>

                  <strong>
                    Completed
                  </strong>

                  <span>
                    Officer confirms the work is completed
                  </span>

                </div>

              </div>

            </div>

          </div>

          {/* ======================================
              OFFICER ACTION
          ====================================== */}

          <div className="details-card action-card">

            <h2>
              Officer Action
            </h2>

            <p>
              Monitor the AI-assigned worker and update
              the complaint status after verifying the
              work.
            </p>

            <button
              className="primary-action"
              onClick={handleStatusUpdate}
              disabled={
                status === savedStatus
              }
            >
              Update Status
            </button>

          </div>

        </aside>

      </div>

    </div>
  );
}

export default ComplaintDetails;