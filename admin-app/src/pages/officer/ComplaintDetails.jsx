import { useEffect, useMemo, useState } from "react";
import "./ComplaintDetails.css";

import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  LayersControl,
} from "react-leaflet";

import L from "leaflet";
import "leaflet/dist/leaflet.css";

/* ==========================================
   LOCATION COORDINATES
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
   MAP MARKER
========================================== */

const complaintIcon = new L.DivIcon({
  className: "complaint-map-marker",
  html: "📍",
  iconSize: [35, 35],
  iconAnchor: [17, 35],
});

/* ==========================================
   STATUS NORMALIZATION
========================================== */

const normalizeStatus = (value) => {
  const status = (value || "New").toLowerCase();

  if (status === "pending" || status === "new") {
    return "New";
  }

  if (status === "assigned") {
    return "Assigned";
  }

  if (status === "in progress" || status === "in-progress") {
    return "In Progress";
  }

  if (status === "completed" || status === "resolved") {
    return "Resolved";
  }

  return "New";
};

/* ==========================================
   COMPONENT
========================================== */

function ComplaintDetails({
  complaint,
  onBack,
  onStatusUpdate,
}) {
  const initialStatus = normalizeStatus(complaint?.status);

  const [status, setStatus] = useState(initialStatus);
  const [remarks, setRemarks] = useState("");
  const [resolutionPhoto, setResolutionPhoto] = useState(null);
  const [resolutionPreview, setResolutionPreview] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  /* ==========================================
     RESET WHEN COMPLAINT CHANGES
  ========================================== */

  useEffect(() => {
    setStatus(normalizeStatus(complaint?.status));

    setRemarks(
      complaint?.resolutionRemarks || complaint?.remarks || ""
    );

    setResolutionPhoto(null);

    setResolutionPreview(
      complaint?.resolutionPhotoPreview ||
      complaint?.resolutionPhotoUrl ||
      (typeof complaint?.resolutionPhoto === "string"
        ? complaint.resolutionPhoto
        : "")
    );

    setError("");
  }, [complaint]);

  /* ==========================================
     COMPLAINT INFORMATION
  ========================================== */

  const complaintData = {
    ...complaint,

    id:
      complaint?.id ||
      complaint?.complaintId ||
      "N/A",

    type:
      complaint?.type ||
      complaint?.category ||
      "General",

    description:
      complaint?.description ||
      "No complaint description provided.",

    location:
      complaint?.location ||
      "Vidyagiri, Bagalkot",

    department:
      complaint?.department ||
      "Not specified",

    region:
      complaint?.region ||
      "Not specified",

    priority:
      complaint?.priority ||
      complaint?.severity ||
      "Medium",

    date:
      complaint?.date ||
      complaint?.reportedDate ||
      "Not available",

    assignedOfficer:
      complaint?.assignedOfficer ||
      complaint?.officerName ||
      "Current Officer",

    aiConfidence:
      complaint?.aiConfidence ??
      complaint?.confidence ??
      null,
  };

  /* ==========================================
     COMPLAINT IMAGE
  ========================================== */

  const complaintImage =
    complaint?.image ||
    complaint?.photo ||
    complaint?.imageUrl ||
    complaint?.photoUrl ||
    null;

  /* ==========================================
     MAP COORDINATES
  ========================================== */

  const locationName = complaintData.location
    .split(",")[0]
    .trim();

  const coordinates = useMemo(() => {
    if (
      complaint?.latitude &&
      complaint?.longitude
    ) {
      return [
        Number(complaint.latitude),
        Number(complaint.longitude),
      ];
    }

    if (
      complaint?.coordinates &&
      Array.isArray(complaint.coordinates)
    ) {
      return complaint.coordinates;
    }

    return (
      locationCoordinates[locationName] ||
      defaultCoordinates
    );
  }, [complaint, locationName]);

  /* ==========================================
     NO COMPLAINT SELECTED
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
          <h2>No complaint selected</h2>

          <p>
            Please select a complaint from My Assigned
            Complaints.
          </p>
        </div>
      </div>
    );
  }

  /* ==========================================
     RESOLVED CHECK
  ========================================== */

  const isResolved = status === "Resolved";
  const canAccept = status === "New";
  const canStart = status === "Assigned";
  const canResolve = status === "In Progress";

  /* ==========================================
     PHOTO UPLOAD
  ========================================== */

  const handleResolutionPhoto = (event) => {
    const file = event.target.files?.[0];

    if (!file) return;

    if (!file.type.startsWith("image/")) {
      setError("Please upload a valid image file.");
      event.target.value = "";
      return;
    }

    if (resolutionPreview.startsWith("blob:")) {
      URL.revokeObjectURL(resolutionPreview);
    }

    setResolutionPhoto(file);

    setResolutionPreview(
      URL.createObjectURL(file)
    );

    setError("");
  };

  /* ==========================================
     UPDATE STATUS
  ========================================== */

  const updateComplaintStatus = async (nextStatus) => {
    if (isResolved || saving) {
      return;
    }

    setError("");

    if (
      nextStatus === "Resolved" &&
      !remarks.trim()
    ) {
      setError(
        "Please enter resolution remarks before resolving the complaint."
      );
      return;
    }

    if (
      nextStatus === "Resolved" &&
      !resolutionPhoto
    ) {
      setError(
        "Please upload a resolution photograph before resolving the complaint."
      );
      return;
    }

    if (
      nextStatus === "Resolved" &&
      !window.confirm(
        "Are you sure you want to mark this complaint as resolved?"
      )
    ) {
      return;
    }

    try {
      setSaving(true);

      const updateData = {
        complaintId: complaintData.id,
        status: nextStatus,
        remarks: remarks.trim(),
        resolutionRemarks: remarks.trim(),

        // Frontend demo data.
        // The backend will later store the actual image.
        resolutionPhoto: resolutionPhoto,
        resolutionPhotoPreview: resolutionPreview,

        updatedAt: new Date().toISOString(),
      };

      if (onStatusUpdate) {
        await onStatusUpdate(
          complaintData.id,
          nextStatus,
          updateData
        );
      }

      setStatus(nextStatus);

      if (nextStatus !== "Resolved") {
        setRemarks("");
      }

      alert(
        "Complaint " +
          complaintData.id +
          " updated to " +
          nextStatus +
          "."
      );
    } catch (err) {
      console.error("Status update failed:", err);

      setError(
        "Unable to update complaint. Please try again."
      );
    } finally {
      setSaving(false);
    }
  };

  /* ==========================================
     OPEN MAP
  ========================================== */

  const handleOpenMap = () => {
    document
      .getElementById("complaint-map")
      ?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
  };

  /* ==========================================
     STATUS BADGE
  ========================================== */

  const statusClass = status
    .toLowerCase()
    .replace(/\s+/g, "-");

  /* ==========================================
     WORKFLOW STEPS
  ========================================== */

  const workflowSteps = [
    "New",
    "Assigned",
    "In Progress",
    "Resolved",
  ];

  const currentStep = workflowSteps.indexOf(status);

  /* ==========================================
     RESOLUTION DATA
  ========================================== */

  const savedResolutionPhoto =
    complaint.resolutionPhotoPreview ||
    complaint.resolutionPhotoUrl ||
    (typeof complaint.resolutionPhoto === "string"
      ? complaint.resolutionPhoto
      : "") ||
    resolutionPreview;

  const savedResolutionRemarks =
    complaint.resolutionRemarks ||
    complaint.remarks ||
    remarks;

  /* ==========================================
     RETURN UI
  ========================================== */

  return (
    <div className="complaint-details-page">

      {/* HEADER */}

      <div className="details-top">
        <div>
          <button
            className="details-back-btn"
            onClick={onBack}
          >
            ← Back to My Complaints
          </button>

          <h1>Complaint Details</h1>

          <p>
            Review the complaint, inspect its location
            and manage its progress.
          </p>
        </div>

        <span className={"large-status " + statusClass}>
          {status}
        </span>
      </div>

      <div className="details-layout">

        {/* MAIN CONTENT */}

        <div className="details-main">

          {/* COMPLAINT OVERVIEW */}

          <div className="details-card complaint-overview">

            <div className="complaint-title-row">
              <div>
                <span className="details-label">
                  Complaint ID
                </span>

                <h2>{complaintData.id}</h2>
              </div>

              <span
                className={
                  "large-priority " +
                  complaintData.priority.toLowerCase()
                }
              >
                {complaintData.priority} Priority
              </span>
            </div>

            <div className="details-info-grid">

              <div className="info-item">
                <span>Complaint Type</span>
                <strong>{complaintData.type}</strong>
              </div>

              <div className="info-item">
                <span>Department</span>
                <strong>{complaintData.department}</strong>
              </div>

              <div className="info-item">
                <span>Assigned Region</span>
                <strong>{complaintData.region}</strong>
              </div>

              <div className="info-item">
                <span>Reported Date</span>
                <strong>{complaintData.date}</strong>
              </div>

              <div className="info-item">
                <span>Citizen reports for this issue</span>
                <strong>{complaintData.report_count || 1}</strong>
              </div>

              <div className="info-item">
                <span>Assigned Officer</span>
                <strong>{complaintData.assignedOfficer}</strong>
              </div>

              <div className="info-item">
                <span>Location</span>
                <strong>
                  📍 {complaintData.location}
                </strong>
              </div>

            </div>
          </div>

          {/* AI ANALYSIS */}

          <div className="details-card">

            <div className="section-heading">
              <div>
                <h2>AI Complaint Analysis</h2>

                <p>
                  Information detected and classified
                  by CivicConnect AI.
                </p>
              </div>

              <span className="ai-badge">
                🤖 AI Analysed
              </span>
            </div>

            <div className="details-info-grid">

              <div className="info-item">
                <span>AI Detected Category</span>
                <strong>{complaintData.type}</strong>
              </div>

              <div className="info-item">
                <span>Recommended Department</span>
                <strong>{complaintData.department}</strong>
              </div>

              <div className="info-item">
                <span>Detected Severity</span>
                <strong>{complaintData.priority}</strong>
              </div>

              <div className="info-item">
                <span>AI Confidence Score</span>

                <strong>
                  {complaintData.aiConfidence !== null
                    ? complaintData.aiConfidence + "%"
                    : "Not available"}
                </strong>
              </div>

              <div className="info-item">
                <span>Assignment Method</span>
                <strong>AI Department Routing</strong>
              </div>

              <div className="info-item">
                <span>Assignment Status</span>
                <strong>{status}</strong>
              </div>

            </div>
          </div>

          {/* DESCRIPTION */}

          <div className="details-card">

            <div className="section-heading">
              <div>
                <h2>Complaint Description</h2>

                <p>
                  Details submitted by the citizen.
                </p>
              </div>
            </div>

            <div className="description-box">
              {complaintData.description}
            </div>
          </div>

          {/* CITIZEN PHOTO */}

          <div className="details-card">

            <div className="section-heading">
              <div>
                <h2>Complaint Photo</h2>

                <p>
                  Original photograph submitted by
                  the citizen.
                </p>
              </div>
            </div>

            <div className="complaint-photo">

              {complaintImage ? (
                <img
                  src={complaintImage}
                  alt="Citizen complaint"
                  style={{
                    width: "100%",
                    maxHeight: "420px",
                    objectFit: "contain",
                    borderRadius: "12px",
                  }}
                />
              ) : (
                <div className="photo-placeholder">
                  <div className="photo-icon">
                    📷
                  </div>

                  <h3>No Complaint Photo</h3>

                  <p>
                    The citizen's uploaded image will
                    appear here when image data is
                    available.
                  </p>
                </div>
              )}

            </div>
          </div>

          {/* LOCATION */}

          <div className="details-card">

            <div className="section-heading">
              <div>
                <h2>Complaint Location</h2>

                <p>
                  Location detected from the citizen
                  complaint.
                </p>
              </div>
            </div>

            <div className="location-preview">

              <div className="location-pin">
                📍
              </div>

              <div className="location-info">
                <strong>
                  {complaintData.location}
                </strong>

                <p>
                  {complaintData.region},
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

            {/* MAP WITH STREET AND SATELLITE LAYERS */}

            <div
              id="complaint-map"
              className="complaint-map-wrapper"
              style={{
                width: "100%",
                height: "420px",
                minHeight: "420px",
                borderRadius: "12px",
                overflow: "hidden",
              }}
            >
              <MapContainer
                key={complaintData.id}
                center={coordinates}
                zoom={17}
                minZoom={14}
                maxZoom={19}
                scrollWheelZoom={true}
                className="complaint-details-map"
                style={{
                  width: "100%",
                  height: "100%",
                }}
              >

                <LayersControl position="topright">

                  {/* OPENSTREETMAP - DEFAULT STREET MAP */}

                  <LayersControl.BaseLayer
                    checked
                    name="Street Map"
                  >
                    <TileLayer
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                      attribution="&copy; OpenStreetMap contributors"
                      subdomains={["a", "b", "c"]}
                      maxZoom={19}
                    />
                  </LayersControl.BaseLayer>

                  {/* ESRI SATELLITE MAP */}

                  <LayersControl.BaseLayer
                    name="Satellite"
                  >
                    <TileLayer
                      url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                      attribution="Tiles &copy; Esri, Maxar, Earthstar Geographics"
                      maxZoom={19}
                      maxNativeZoom={16}
                    />
                  </LayersControl.BaseLayer>

                </LayersControl>

                {/* COMPLAINT MARKER */}

                <Marker
                  position={coordinates}
                  icon={complaintIcon}
                >
                  <Popup>
                    <strong>
                      {complaintData.id}
                    </strong>

                    <br />

                    Issue: {complaintData.type}

                    <br />

                    Location: {complaintData.location}
                  </Popup>
                </Marker>

              </MapContainer>
            </div>
          </div>

          {/* OFFICER STATUS MANAGEMENT */}

          <div className="details-card">

            <div className="section-heading">
              <div>
                <h2>Complaint Progress Management</h2>

                <p>
                  Update the complaint as you handle
                  the assigned work.
                </p>
              </div>
            </div>

            {/* WORKFLOW */}

            <div className="progress-timeline">

              {workflowSteps.map((step, index) => (
                <div
                  key={step}
                  className={
                    "timeline-item " +
                    (index <= currentStep ? "active" : "")
                  }
                >
                  <div className="timeline-dot">
                    {index <= currentStep
                      ? "✓"
                      : index + 1}
                  </div>

                  <div>
                    <strong>{step}</strong>

                    <span>
                      {step === "New" &&
                        "Complaint received"}

                      {step === "Assigned" &&
                        "Complaint accepted by officer"}

                      {step === "In Progress" &&
                        "Officer is handling the complaint"}

                      {step === "Resolved" &&
                        "Complaint resolution completed"}
                    </span>
                  </div>
                </div>
              ))}

            </div>

            {/* ERROR */}

            {error && (
              <div
                style={{
                  background: "#fff0f0",
                  color: "#b42318",
                  padding: "12px",
                  borderRadius: "8px",
                  marginTop: "18px",
                }}
              >
                {error}
              </div>
            )}

            {/* RESOLVED MESSAGE AND PROOF */}

            {isResolved ? (
              <div className="resolution-complete-card">

                <div className="resolution-success-heading">
                  <span aria-hidden="true">✓</span>

                  <strong>
                    Complaint Successfully Resolved
                  </strong>
                </div>

                <p className="resolution-complete-intro">
                  The officer has completed the assigned work.
                </p>

                {savedResolutionRemarks && (
                  <div className="saved-resolution-remarks">
                    <strong>Resolution Remarks</strong>

                    <p>
                      {savedResolutionRemarks}
                    </p>
                  </div>
                )}

                {savedResolutionPhoto && (
                  <div className="saved-resolution-photo">

                    <h3>Resolution Proof Photograph</h3>

                    <p>
                      Photograph uploaded by the officer
                      showing the completed work.
                    </p>

                    <img
                      src={savedResolutionPhoto}
                      alt="Completed civic work"
                    />

                  </div>
                )}

                <div className="resolution-readonly-note">
                  This complaint is now read-only.
                  Contact the administrator if it needs to be reopened.
                </div>

              </div>
            ) : (
              <>

                {/* REMARKS */}

                <div className="resolution-field">
                  <label
                    htmlFor="resolution-remarks"
                    className="resolution-label"
                  >
                    Progress / Resolution Remarks
                  </label>

                  <textarea
                    id="resolution-remarks"
                    value={remarks}
                    onChange={(e) => setRemarks(e.target.value)}
                    placeholder="Enter work progress or resolution details..."
                    rows={4}
                    disabled={saving}
                    className="resolution-textarea"
                  />
                </div>

                {/* RESOLUTION PHOTO */}

                {canResolve && (
                  <div className="resolution-field">
                    <label
                      htmlFor="resolution-photo"
                      className="resolution-label"
                    >
                      Upload Resolution Photograph *
                    </label>

                    <p className="resolution-help">
                      Upload a photograph showing that the reported issue has been fixed.
                    </p>

                    <input
                      id="resolution-photo"
                      type="file"
                      accept="image/*"
                      onChange={handleResolutionPhoto}
                      disabled={saving}
                      className="resolution-file-input"
                    />

                    {resolutionPreview && (
                      <div className="resolution-preview">
                        <img
                          src={resolutionPreview}
                          alt="Resolution proof"
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* ACTION BUTTONS */}

                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: "12px",
                    marginTop: "22px",
                  }}
                >

                  {canAccept && (
                    <button
                      className="primary-action"
                      disabled={saving}
                      onClick={() =>
                        updateComplaintStatus("Assigned")
                      }
                    >
                      {saving
                        ? "Updating..."
                        : "Accept Complaint"}
                    </button>
                  )}

                  {canStart && (
                    <button
                      className="primary-action"
                      disabled={saving}
                      onClick={() =>
                        updateComplaintStatus("In Progress")
                      }
                    >
                      {saving
                        ? "Updating..."
                        : "Start Work"}
                    </button>
                  )}

                  {canResolve && (
                    <button
                      className="primary-action"
                      disabled={saving}
                      onClick={() =>
                        updateComplaintStatus("Resolved")
                      }
                    >
                      {saving
                        ? "Updating..."
                        : "✓ Mark as Resolved"}
                    </button>
                  )}

                </div>

              </>
            )}

          </div>

        </div>

        {/* RIGHT SIDEBAR */}

        <aside className="details-sidebar">

          {/* OFFICER INFORMATION */}

          <div className="details-card">

            <div className="section-heading">
              <div>
                <h2>Assigned Officer</h2>

                <p>
                  Officer responsible for this complaint.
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
                🔐 Officer Access
              </strong>

              <p>
                Officers can manage complaints assigned
                to their authorized department and region.
              </p>
            </div>

          </div>

          {/* ASSIGNMENT INFORMATION */}

          <div className="details-card">

            <div className="section-heading">
              <div>
                <h2>AI Assignment Information</h2>

                <p>
                  Complaint routing information.
                </p>
              </div>
            </div>

            <div className="info-item">
              <span>Department</span>

              <strong>
                {complaintData.department}
              </strong>
            </div>

            <div className="info-item">
              <span>Assigned Region</span>

              <strong>
                {complaintData.region}
              </strong>
            </div>

            <div className="info-item">
              <span>Issue Category</span>

              <strong>
                {complaintData.type}
              </strong>
            </div>

            <div className="info-item">
              <span>Severity</span>

              <strong>
                {complaintData.priority}
              </strong>
            </div>

          </div>

          {/* CURRENT STATUS */}

          <div className="details-card">

            <div className="section-heading">
              <div>
                <h2>Current Status</h2>

                <p>
                  Complaint progress.
                </p>
              </div>
            </div>

            <span className={"large-status " + statusClass}>
              {status}
            </span>

            <p style={{ marginTop: "15px" }}>
              {status === "New" &&
                "This complaint is waiting for officer acceptance."}

              {status === "Assigned" &&
                "This complaint has been accepted and is waiting for work to begin."}

              {status === "In Progress" &&
                "Work is currently being carried out."}

              {status === "Resolved" &&
                "The complaint has been marked as resolved."}
            </p>

          </div>

        </aside>
      </div>
    </div>
  );
}

export default ComplaintDetails;