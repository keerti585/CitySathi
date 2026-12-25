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
import { hashImageContent } from "../../utils/imageHash";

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

const formatDate = (value) => {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("en-IN");
};

function CivicIssueReportCard({ report, photo, onViewOriginalPhoto }) {
  const timestamp = report.date ? new Date(report.date) : null;
  const reportedAt =
    timestamp && Number.isFinite(timestamp.getTime())
      ? timestamp.toLocaleString("en-IN")
      : "Reported date unavailable";

  return (
    <article className="civic-issue-report">
      <div className="civic-issue-report-heading">
        <div>
          <strong>{report.id}</strong>
          <span>{reportedAt}</span>
        </div>
        <span
          className={`status ${normalizeStatus(report.status)
            .toLowerCase()
            .replace(/\s+/g, "-")}`}
        >
          {report.status || "Pending"}
        </span>
      </div>
      <p className="civic-issue-report-location">
        <strong>Location:</strong> {report.location || "Location not provided"}
      </p>
      <p className="civic-issue-report-description">
        {report.description || "No description provided."}
      </p>
      <button
        type="button"
        className="civic-issue-original-photo-btn"
        disabled={!photo?.url && !photo?.aiUrl}
        onClick={() => onViewOriginalPhoto(report)}
      >
        {photo?.url || photo?.aiUrl
          ? "View Complaint Images"
          : photo?.error
            ? "Complaint Images Unavailable"
            : report.imageUrl || report.aiImageUrl
              ? "Loading Complaint Images..."
              : "No Complaint Images"}
      </button>
      {photo?.error && (
        <p className="civic-issue-report-image-state" role="alert">
          {photo.error}
        </p>
      )}
    </article>
  );
}

function CivicIssueDetails({ civicIssue }) {
  const [photoState, setPhotoState] = useState({
    reportKey: "",
    photos: [],
  });
  const [selectedReport, setSelectedReport] = useState(null);
  const reports = useMemo(
    () => civicIssue?.reports || [],
    [civicIssue?.reports]
  );
  const reportKey = reports
    .map((report) => report.mongoId || report.id)
    .join("|");
  const photos =
    photoState.reportKey === reportKey ? photoState.photos : [];

  useEffect(() => {
    let active = true;
    const objectUrls = new Set();

    const loadPhotos = async () => {
      const loadedPhotos = await Promise.all(
        reports.map(async (report) => {
          const photo = {
            reportId: report.mongoId || report.id,
            url: null,
            aiUrl: null,
          };
          if (report.mongoId && report.imageUrl) {
            try {
              const blob = await getComplaintImage(
                "officer",
                report.mongoId,
                report.imageUrl
              );
              photo.url = URL.createObjectURL(blob);
              if (!active) {
                URL.revokeObjectURL(photo.url);
                return photo;
              }
              objectUrls.add(photo.url);
              photo.imageHash = await hashImageContent(blob);
            } catch (error) {
              photo.error =
                error instanceof Error
                  ? error.message
                  : "Unable to load this report's photo.";
            }
          }
          if (report.mongoId && report.aiImageUrl) {
            try {
              const blob = await getComplaintImage(
                "officer",
                report.mongoId,
                report.aiImageUrl
              );
              photo.aiUrl = URL.createObjectURL(blob);
              if (!active) {
                URL.revokeObjectURL(photo.aiUrl);
                return photo;
              }
              objectUrls.add(photo.aiUrl);
            } catch (error) {
              photo.aiError =
                error instanceof Error
                  ? error.message
                  : "Unable to load the AI-detected image.";
            }
          }
          return photo;
        })
      );

      if (active) {
        setPhotoState({ reportKey, photos: loadedPhotos });
      }
    };

    loadPhotos();
    return () => {
      active = false;
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [reports, reportKey]);

  useEffect(() => {
    if (!selectedReport) return undefined;
    const closeOnEscape = (event) => {
      if (event.key === "Escape") setSelectedReport(null);
    };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [selectedReport]);

  const photosByReportId = new Map(
    photos.map((photo) => [photo.reportId, photo])
  );
  const uniquePhotos = Array.from(
    photos.reduce((unique, photo) => {
      if (!photo.imageHash || !photo.url) return unique;
      const current = unique.get(photo.imageHash);
      if (!current || (!current.aiUrl && photo.aiUrl)) {
        unique.set(photo.imageHash, photo);
      }
      return unique;
    }, new Map()).values()
  );

  const openOriginalPhoto = (report) => {
    const photo = photosByReportId.get(report.mongoId || report.id);
    if (photo?.url || photo?.aiUrl) {
      setSelectedReport(report);
    }
  };

  return (
    <>
      <div className="civic-issue-photo-section">
        <div className="civic-issue-photo-heading">
          <div>
            <h3>Unique Report Photos</h3>
            <p>
              {uniquePhotos.length} unique photograph
              {uniquePhotos.length === 1 ? "" : "s"} across the original reports.
            </p>
          </div>
        </div>
        {uniquePhotos.length > 0 ? (
          <div className="civic-issue-photo-gallery">
            {uniquePhotos.map((photo, index) => {
              const sourceReport = reports.find(
                (report) =>
                  (report.mongoId || report.id) === photo.reportId
              );
              return (
                <figure
                  className={
                    index === 0
                      ? "civic-issue-photo-featured"
                      : "civic-issue-photo-item"
                  }
                  key={photo.imageHash}
                >
                  <strong>Original Image</strong>
                  <img
                    src={photo.url}
                    alt={
                      index === 0
                        ? "Representative civic issue photograph"
                        : `Unique photograph from ${sourceReport?.id || "report"}`
                    }
                  />
                  {photo.aiUrl && (
                    <>
                      <strong>AI-Detected Image</strong>
                      <img
                        src={photo.aiUrl}
                        alt={`AI-detected image from ${sourceReport?.id || "report"}`}
                      />
                    </>
                  )}
                  <figcaption>
                    <strong>
                      {index === 0
                        ? "Representative complaint images"
                        : "Additional complaint images"}
                    </strong>
                    {sourceReport && <span>From {sourceReport.id}</span>}
                  </figcaption>
                </figure>
              );
            })}
          </div>
        ) : (
          <p className="civic-issue-photo-empty">
            {photos.some((photo) => photo.error)
              ? "Report photographs could not all be checked for duplicates. See each report's photo access below."
              : "No report photographs are available."}
          </p>
        )}
      </div>

      <div className="civic-issue-reports">
        {reports.map((report) => (
          <CivicIssueReportCard
            key={report.mongoId || report.id}
            report={report}
            photo={photosByReportId.get(report.mongoId || report.id)}
            onViewOriginalPhoto={openOriginalPhoto}
          />
        ))}
      </div>

      {selectedReport && (
        <div
          className="civic-issue-photo-modal-backdrop"
          onClick={() => setSelectedReport(null)}
        >
          <section
            className="civic-issue-photo-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="civic-issue-photo-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="civic-issue-photo-modal-header">
              <div>
                <h2 id="civic-issue-photo-modal-title">
                  Complaint Images
                </h2>
                <p>{selectedReport.id}</p>
              </div>
              <button
                type="button"
                aria-label="Close complaint images"
                onClick={() => setSelectedReport(null)}
              >
                ×
              </button>
            </div>
            {photosByReportId.get(
              selectedReport.mongoId || selectedReport.id
            )?.url && (
              <>
                <p>Original Image</p>
                <img
                  src={
                    photosByReportId.get(
                      selectedReport.mongoId || selectedReport.id
                    )?.url
                  }
                  alt={`Original image for ${selectedReport.id}`}
                />
              </>
            )}
            {photosByReportId.get(
              selectedReport.mongoId || selectedReport.id
            )?.aiUrl && (
              <>
                <p>AI-Detected Image</p>
                <img
                  src={
                    photosByReportId.get(
                      selectedReport.mongoId || selectedReport.id
                    )?.aiUrl
                  }
                  alt={`AI-detected image for ${selectedReport.id}`}
                />
              </>
            )}
          </section>
        </div>
      )}
    </>
  );
}

/* ==========================================
   COMPONENT
========================================== */

function ComplaintDetails({
  complaint,
  civicIssue,
  onBack,
  onStatusUpdate,
}) {
  const initialStatus = normalizeStatus(complaint?.status);

  const [status, setStatus] = useState(initialStatus);
  const [remarks, setRemarks] = useState(
    complaint?.resolutionRemarks || complaint?.remarks || ""
  );
  const [resolutionPhoto, setResolutionPhoto] = useState(null);
  const [resolutionPhotoError, setResolutionPhotoError] = useState("");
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
  const [aiComplaintImage, setAiComplaintImage] = useState("");
  const [aiComplaintImageError, setAiComplaintImageError] = useState("");
  const [storedResolutionPhoto, setStoredResolutionPhoto] = useState("");

  useEffect(() => {
    let isCurrent = true;
    let objectUrl = "";
    if (civicIssue || !complaint?.imageUrl || !complaint?.mongoId) {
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
  }, [civicIssue, complaint?.mongoId, complaint?.imageUrl]);

  useEffect(() => {
    let isCurrent = true;
    let objectUrl = "";
    if (civicIssue || !complaint?.aiImageUrl || !complaint?.mongoId) {
      return () => {
        isCurrent = false;
      };
    }

    getComplaintImage("officer", complaint.mongoId, complaint.aiImageUrl)
      .then((blob) => {
        if (!isCurrent) return;
        objectUrl = URL.createObjectURL(blob);
        setAiComplaintImage(objectUrl);
      })
      .catch((imageError) => {
        if (isCurrent) {
          setAiComplaintImageError(
            imageError instanceof Error
              ? imageError.message
              : "Unable to load the AI-detected image."
          );
        }
      });

    return () => {
      isCurrent = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [civicIssue, complaint?.mongoId, complaint?.aiImageUrl]);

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

    date:
      complaint?.date ||
      complaint?.reportedDate ||
      "Not available",

    assignedOfficer:
      complaint?.assignedOfficer ||
      complaint?.officerName ||
      "Current Officer",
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

    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
      setResolutionPhotoError(
        "Upload a JPEG, PNG, or WebP photograph."
      );
      event.target.value = "";
      return;
    }

    setResolutionPhoto(file);
    setResolutionPhotoError("");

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
    setResolutionPhotoError("");

    if (nextStatus === "Resolved" && !resolutionPhoto) {
      setResolutionPhotoError(
        "Upload a resolution photograph before resolving the complaint."
      );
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
    } catch (err) {
      console.error("Status update failed:", err);

      setError(
        err instanceof Error && err.message
          ? err.message
          : "Unable to update complaint. Please try again."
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

          {civicIssue && (
            <section className="details-card civic-issue-details-card">
              <div className="section-heading">
                <div>
                  <h2>Grouped Civic Issue</h2>
                  <p>
                    {civicIssue.reportCount} original citizen report
                    {civicIssue.reportCount === 1 ? "" : "s"} linked to this
                    issue.
                  </p>
                  <p>
                    Community support: {civicIssue.supportCount ?? civicIssue.support_count ?? 0} citizens
                  </p>
                  <dl className="civic-issue-assignment-details">
                    <div>
                      <dt>Department</dt>
                      <dd>{civicIssue.department || "Not assigned"}</dd>
                    </div>
                    <div>
                      <dt>Assigned officer</dt>
                      <dd>
                        {civicIssue.assignedOfficerName || "Not assigned"}
                        {civicIssue.assignedOfficerId
                          ? ` (${civicIssue.assignedOfficerId})`
                          : ""}
                      </dd>
                    </div>
                    <div>
                      <dt>Region / locality</dt>
                      <dd>
                        {[civicIssue.region, civicIssue.location]
                          .filter(Boolean)
                          .join(" · ") || "Not recorded"}
                      </dd>
                    </div>
                    <div>
                      <dt>Assigned on</dt>
                      <dd>{formatDate(civicIssue.assignedAt)}</dd>
                    </div>
                    <div>
                      <dt>Current status</dt>
                      <dd>{civicIssue.status || "Unknown"}</dd>
                    </div>
                  </dl>
                  <div className="civic-issue-resolution-remarks">
                    <strong>Resolution remarks</strong>
                    <p>
                      {civicIssue.resolutionRemarks ||
                        "No resolution remarks recorded."}
                    </p>
                  </div>
                </div>
                <strong className="civic-issue-code">
                  {civicIssue.id}
                </strong>
              </div>
              <CivicIssueDetails civicIssue={civicIssue} />
            </section>
          )}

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

          {!civicIssue && (
          <div className="details-card">

            <div className="section-heading">
              <div>
                <h2>Complaint Images</h2>

                <p>
                  Images submitted by the citizen and annotated by AI.
                </p>
              </div>
            </div>

            <div
              className="complaint-photo"
              style={{
                display: "grid",
                gridTemplateColumns: aiComplaintImage || complaint?.aiImageUrl
                  ? "repeat(auto-fit, minmax(240px, 1fr))"
                  : "1fr",
                gap: "16px",
              }}
            >
              <div>
                <h3>Original Image</h3>
              {complaintImage ? (
                <img
                  src={complaintImage}
                  alt="Original image uploaded by citizen"
                  style={{
                    width: "100%",
                    maxHeight: "420px",
                    objectFit: "contain",
                    borderRadius: "12px",
                  }}
                />
              ) : complaint?.imageUrl ? (
                <div className="photo-placeholder">
                  <div className="photo-icon">
                    📷
                  </div>

                  <h3>
                    {complaintImageError
                      ? "Unable to load Complaint Photo"
                      : "Loading Complaint Photo"}
                  </h3>

                  <p role={complaintImageError ? "alert" : undefined}>
                    {complaintImageError ||
                      "Loading the citizen's uploaded photo."}
                  </p>
                </div>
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
              {complaint?.aiImageUrl && (
                <div>
                  <h3>AI-Detected Image</h3>
                  {aiComplaintImage ? (
                    <img
                      src={aiComplaintImage}
                      alt="AI-detected image with issue labels and confidence scores"
                      style={{
                        width: "100%",
                        maxHeight: "420px",
                        objectFit: "contain",
                        borderRadius: "12px",
                      }}
                    />
                  ) : (
                    <div className="photo-placeholder">
                      <div className="photo-icon">📷</div>
                      <h3>
                        {aiComplaintImageError
                          ? "Unable to load AI-Detected Image"
                          : "Loading AI-Detected Image"}
                      </h3>
                      <p role={aiComplaintImageError ? "alert" : undefined}>
                        {aiComplaintImageError ||
                          "Loading the annotated complaint image."}
                      </p>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
          )}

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
              null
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
                    Progress / Resolution Remarks (Optional)
                  </label>

                  <p className="resolution-help">
                    Add details about the work completed, if available.
                  </p>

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
                        Upload Resolution Photograph (Required)
                    </label>

                    <p className="resolution-help">
                        Upload a JPEG, PNG, or WebP photograph showing the completed work.
                    </p>

                    <input
                      id="resolution-photo"
                      type="file"
                        accept="image/jpeg,image/png,image/webp"
                      onChange={handleResolutionPhoto}
                      disabled={saving}
                        required
                        aria-required="true"
                        aria-invalid={Boolean(resolutionPhotoError)}
                        aria-describedby={
                          resolutionPhotoError
                            ? "resolution-photo-error"
                            : undefined
                        }
                      className="resolution-file-input"
                    />

                      {resolutionPhotoError && (
                        <p
                          id="resolution-photo-error"
                          className="resolution-validation"
                          role="alert"
                        >
                          {resolutionPhotoError}
                        </p>
                      )}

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