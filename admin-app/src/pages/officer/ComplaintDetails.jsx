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
import { getComplaintImage } from "../../services/complaintService";

/* ==========================================
   LOCATION COORDINATES
========================================== */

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
  const [remarks, setRemarks] = useState(
    complaint?.resolutionRemarks || complaint?.remarks || ""
  );
  const [resolutionPhoto, setResolutionPhoto] = useState(null);
  const [resolutionPreview, setResolutionPreview] = useState(
    complaint?.resolutionPhotoPreview ||
      complaint?.resolutionPhotoUrl ||
      (typeof complaint?.resolutionPhoto === "string"
        ? complaint.resolutionPhoto
        : "")
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [complaintImage, setComplaintImage] = useState("");
  const [complaintImageError, setComplaintImageError] = useState("");
  const [storedResolutionPhoto, setStoredResolutionPhoto] = useState("");

  useEffect(() => {
    let isCurrent = true;
    let objectUrl = "";
    if (!complaint?.imageUrl || !complaint?.mongoId) {
      return () => {
        isCurrent = false;
      };
    }

    getComplaintImage("officer", complaint.mongoId, complaint.imageUrl)
      .then((blob) => {
        if (!isCurrent) return;
        objectUrl = URL.createObjectURL(blob);
        setComplaintImage(objectUrl);
      })
      .catch((imageError) => {
        if (isCurrent) {
          setComplaintImageError(
            imageError instanceof Error
              ? imageError.message
              : "Unable to load the complaint photo."
          );
        }
      });

    return () => {
      isCurrent = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [complaint?.mongoId, complaint?.imageUrl]);

  useEffect(() => {
    let isCurrent = true;
    let objectUrl = "";
    if (!complaint?.resolutionPhotoUrl || !complaint?.mongoId) {
      return () => {
        isCurrent = false;
      };
    }

    getComplaintImage(
      "officer",
      complaint.mongoId,
      complaint.resolutionPhotoUrl
    )
      .then((blob) => {
        if (!isCurrent) return;
        objectUrl = URL.createObjectURL(blob);
        setStoredResolutionPhoto(objectUrl);
      })
      .catch((imageError) => {
        if (isCurrent) {
          setComplaintImageError(
            imageError instanceof Error
              ? imageError.message
              : "Unable to load the saved resolution photo."
          );
        }
      });

    return () => {
      isCurrent = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [complaint?.mongoId, complaint?.resolutionPhotoUrl]);

  useEffect(
    () => () => {
      if (resolutionPreview.startsWith("blob:")) {
        URL.revokeObjectURL(resolutionPreview);
      }
    },
    [resolutionPreview]
  );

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
      "Not provided",

    description:
      complaint?.description ||
      "No complaint description provided.",

    location:
      String(
        complaint?.location ||
        "Location not provided"
      ).replace(/Bagalakote/gi, "Bagalkote"),

    department:
      complaint?.department ||
      "Not specified",

    region:
      complaint?.region ||
      "Not specified",

    priority:
      complaint?.priority ||
      "Not set",
    severity:
      complaint?.severity ||
      "Not classified",
    roadType:
      complaint?.roadType ||
      complaint?.road_type ||
      "",
    roadImportance:
      complaint?.roadImportance ||
      complaint?.road_importance ||
      "",
    roadClassificationStatus:
      complaint?.roadClassificationStatus ||
      complaint?.road_classification_status ||
      "not_classified",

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
    assignmentStatus:
      complaint?.assignmentStatus ||
      complaint?.assignment_status ||
      "Assignment status unavailable",
    assignmentReason:
      complaint?.assignmentReason || complaint?.assignment_reason || "",
  };

  /* ==========================================
     MAP COORDINATES
  ========================================== */

  const coordinates = useMemo(() => {
    const latitude = Number(complaint?.latitude);
    const longitude = Number(complaint?.longitude);
    if (
      complaint?.latitude !== null &&
      complaint?.latitude !== undefined &&
      complaint?.longitude !== null &&
      complaint?.longitude !== undefined &&
      Number.isFinite(latitude) &&
      Number.isFinite(longitude) &&
      latitude >= -90 &&
      latitude <= 90 &&
      longitude >= -180 &&
      longitude <= 180
    ) {
      return [latitude, longitude];
    }

    if (
      complaint?.coordinates &&
      Array.isArray(complaint.coordinates)
    ) {
      const [lat, lng] = complaint.coordinates.map(Number);
      if (
        Number.isFinite(lat) &&
        Number.isFinite(lng) &&
        lat >= -90 &&
        lat <= 90 &&
        lng >= -180 &&
        lng <= 180
      ) {
        return [lat, lng];
      }
    }

    return null;
  }, [complaint]);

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

        resolutionPhoto: resolutionPhoto,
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
    storedResolutionPhoto ||
    complaint.resolutionPhotoPreview ||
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
                  by CitySathi AI.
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
                <strong>{complaintData.severity}</strong>
              </div>

              <div className="info-item">
                <span>Calculated Priority</span>
                <strong>{complaintData.priority}</strong>
              </div>

              <div className="info-item">
                <span>OSM Road Type</span>
                <strong>
                  {complaintData.roadType
                    ? `${complaintData.roadType} (${complaintData.roadImportance})`
                    : complaintData.roadClassificationStatus === "missing_coordinates"
                      ? "Unavailable — no GPS coordinates"
                      : "Unavailable — OSM road not classified"}
                </strong>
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
                <strong>{complaintData.assignmentStatus}</strong>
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
                  {complaintImageError && (
                    <p role="alert">{complaintImageError}</p>
                  )}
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
                  {[
                    complaintData.region,
                    complaint?.districtName,
                    complaint?.cityName,
                  ]
                    .filter(Boolean)
                    .join(", ")}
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

            {coordinates ? (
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
            ) : (
              <p role="status">
                Verified coordinates are not available for this complaint.
              </p>
            )}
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
                {complaintData.severity}
              </strong>
            </div>

            <div className="info-item">
              <span>Calculated Priority</span>
              <strong>{complaintData.priority}</strong>
            </div>

            <div className="info-item">
              <span>OSM Road Type</span>
              <strong>
                {complaintData.roadType || "Unavailable"}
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