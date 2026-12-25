import { useEffect, useMemo, useState } from "react";
import "./ComplaintDetails.css";

import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  LayersControl,
  useMap,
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

function MapResizeHandler({ center }) {
  const map = useMap();

  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      map.invalidateSize({ pan: false });
      map.setView(center, 17, { animate: false });
    });

    return () => window.cancelAnimationFrame(frame);
  }, [map, center]);

  return null;
}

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

function formatDateTime(value, fallback = "Date unavailable") {
  if (!value) return fallback;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return fallback;
  const parts = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).formatToParts(date);
  const part = (type) => parts.find((item) => item.type === type)?.value || "";
  return `${part("day")} ${part("month")} ${part("year")}, ${part("hour")}:${part("minute")} ${part("dayPeriod").toUpperCase()}`;
}

const formatDate = (value) => formatDateTime(value, "—");

function CivicIssueReportCard({ report, photo, onViewOriginalPhoto }) {
  const timestamp = report.date ? new Date(report.date) : null;
  const reportedAt =
    timestamp && Number.isFinite(timestamp.getTime())
      ? formatDateTime(timestamp)
      : "Reported date unavailable";

  return (
    <article className="civic-issue-report duplicate-report-row">
      {photo?.url || photo?.aiUrl ? (
        <img
          className="duplicate-report-thumbnail"
          src={photo.url || photo.aiUrl}
          alt={`Citizen photo for ${report.id}`}
        />
      ) : (
        <div className="duplicate-report-thumbnail duplicate-report-placeholder" aria-hidden="true">
          <span>📷</span>
        </div>
      )}
      <div className="duplicate-report-content">
        <div className="civic-issue-report-heading">
          <div>
            <strong>{report.id}</strong>
            <span>{reportedAt}</span>
          </div>
          <span className="duplicate-linked-status">Merged</span>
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
      </div>
    </article>
  );
}

function CivicIssueDetails({ civicIssue, complaint }) {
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
  const primaryReport = reports[0] || complaint;
  const primaryPhoto = photosByReportId.get(
    primaryReport?.mongoId || primaryReport?.id
  );
  const duplicateReports = reports.slice(1);

  const openOriginalPhoto = (report) => {
    const photo = photosByReportId.get(report.mongoId || report.id);
    if (photo?.url || photo?.aiUrl) {
      setSelectedReport(report);
    }
  };

  return (
    <>
      <article className="primary-civic-report">
        <div className="primary-civic-image-wrap">
          {primaryPhoto?.url || primaryPhoto?.aiUrl ? (
            <img
              src={primaryPhoto.url || primaryPhoto.aiUrl}
              alt={`Primary complaint photo for ${primaryReport.id}`}
            />
          ) : (
            <div className="primary-civic-image-empty">
              {primaryPhoto?.error
                ? "Photo unavailable"
                : primaryReport?.imageUrl || primaryReport?.aiImageUrl
                  ? "Loading complaint photo..."
                  : "No complaint photo"}
            </div>
          )}
          {(primaryPhoto?.url || primaryPhoto?.aiUrl) && (
            <button
              type="button"
              className="primary-photo-action"
              onClick={() => openOriginalPhoto(primaryReport)}
            >
              View images
            </button>
          )}
        </div>
        <div className="primary-civic-content">
          <span className="details-label">Primary complaint</span>
          <h3>{primaryReport?.id || complaint?.id || "N/A"}</h3>
          <div className="primary-civic-facts">
            <span><strong>Issue type</strong>{primaryReport?.type || civicIssue.type || "Not provided"}</span>
            <span><strong>Reported on</strong>{formatDateTime(primaryReport?.date || primaryReport?.reportedDate)}</span>
            <span><strong>Location</strong>{primaryReport?.location || "Location not provided"}</span>
          </div>
          <p>{primaryReport?.description || "No complaint description provided."}</p>
        </div>
      </article>

      <div className="duplicate-reports-section">
        <div className="civic-issue-photo-heading">
          <div>
            <h3>Duplicate Reports <span>{duplicateReports.length}</span></h3>
            <p>These citizen reports are linked to the primary complaint.</p>
          </div>
        </div>
        <div className="duplicate-reports-notice">
          Reports have been grouped to keep updates and resolution in one place.
        </div>
        {duplicateReports.length > 0 ? (
          <div className="civic-issue-reports">
            {duplicateReports.map((report) => (
              <CivicIssueReportCard
                key={report.mongoId || report.id}
                report={report}
                photo={photosByReportId.get(report.mongoId || report.id)}
                onViewOriginalPhoto={openOriginalPhoto}
              />
            ))}
          </div>
        ) : (
          <p className="civic-issue-photo-empty">No duplicate reports are linked to this complaint.</p>
        )}
        {uniquePhotos.length > 1 && (
          <p className="civic-issue-photo-empty">
            {uniquePhotos.length} unique citizen photographs are available across all reports.
          </p>
        )}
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
  const [statusUpdatedAt, setStatusUpdatedAt] = useState({});
  const [nextStatus, setNextStatus] = useState(initialStatus);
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
  const [isMapExpanded, setIsMapExpanded] = useState(false);

  useEffect(() => {
    if (!isMapExpanded) return undefined;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const closeOnEscape = (event) => {
      if (event.key === "Escape") setIsMapExpanded(false);
    };
    window.addEventListener("keydown", closeOnEscape);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [isMapExpanded]);

  useEffect(() => {
    const latestStatus = normalizeStatus(complaint?.status);
    setStatus(latestStatus);
    setNextStatus(latestStatus);
  }, [complaint?.status]);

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
        typeof complaint?.location === "string"
          ? complaint.location
          : complaint?.location?.address ||
            complaint?.location?.formatted_address ||
            complaint?.address ||
            "Location not provided"
      ).replace(/Bagalakote/gi, "Bagalkote"),

    department:
      complaint?.department_name ||
      complaint?.departmentName ||
      complaint?.assigned_department_name ||
      complaint?.department ||
      complaint?.department_id ||
      complaint?.assigned_department_id ||
      "Department not assigned",

    region:
      complaint?.region ||
      "Not specified",

    priority:
      complaint?.priority ||
      "Not set",

    date: formatDateTime(
      complaint?.date ||
        complaint?.reportedDate ||
        complaint?.created_at ||
        complaint?.createdAt ||
        complaint?.timestamp,
      "Date unavailable"
    ),

    assignedOfficer:
      complaint?.assigned_officer_name ||
      complaint?.assignedOfficerName ||
      complaint?.assignedOfficer ||
      complaint?.officerName ||
      complaint?.assigned_officer_id ||
      complaint?.assignedOfficerId ||
      "Not assigned",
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
      setStatusUpdatedAt((previous) => ({
        ...previous,
        [nextStatus]: new Date().toISOString(),
      }));
      setNextStatus(nextStatus);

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
    if (coordinates) setIsMapExpanded(true);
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
  const statusHistory = Array.isArray(complaint.status_history)
    ? complaint.status_history
    : [];
  const getStatusDate = (...statusNames) => {
    const event = [...statusHistory]
      .reverse()
      .find((item) =>
        statusNames.includes(String(item.status || "").toLowerCase())
      );
    return event?.created_at || event?.changed_at || event?.timestamp || null;
  };
  const activitySteps = workflowSteps.map((step, index) => ({
    key: step,
    label: {
      New: "Complaint received",
      Assigned: "Assigned to officer",
      "In Progress": "Work started",
      Resolved: "Work completed / Resolved",
    }[step],
    date:
      statusUpdatedAt[step] ||
      {
        New:
          complaint.date ||
          complaint.reportedDate ||
          complaint.createdAt ||
          complaint.created_at ||
          getStatusDate("new", "pending"),
        Assigned:
          complaint.assignedAt ||
          complaint.assigned_at ||
          complaint.assignment_history?.at?.(-1)?.assigned_at ||
          getStatusDate("assigned"),
        "In Progress":
          complaint.workStartedAt ||
          complaint.work_started_at ||
          complaint.startedAt ||
          getStatusDate("in progress", "in_progress", "work started"),
        Resolved:
          complaint.resolutionDate ||
          complaint.resolution_date ||
          getStatusDate("resolved", "completed"),
      }[step],
    active: index <= currentStep,
  }));
  if (civicIssue && (civicIssue.reportCount || civicIssue.reports?.length || 0) > 1) {
    activitySteps.splice(1, 0, {
      key: "duplicates",
      label: "Duplicate reports linked",
      date: civicIssue.reports?.[1]?.date || civicIssue.createdAt,
      detail: `${Math.max(0, civicIssue.reportCount - 1)} linked reports`,
      active: true,
    });
  }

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

          <nav className="details-breadcrumb" aria-label="Breadcrumb">
            <button type="button" onClick={onBack}>My Complaints</button>
            <span aria-hidden="true">/</span>
            <span>Complaint Details</span>
          </nav>

          <p>
            Review the complaint, inspect its location
            and manage its progress.
          </p>
        </div>

        <span className={"large-status " + statusClass}>
          {status}
        </span>
      </div>

      <div className={"details-layout" + (civicIssue ? " has-civic-issue" : "")}>

        {/* MAIN CONTENT */}

        <div className="details-main">

          {/* COMPLAINT OVERVIEW */}

          <div className="details-card complaint-overview">
            {civicIssue && (
              <div className="merged-complaint-banner">
                <strong>Merged complaint</strong>
                <span>{civicIssue.reportCount} citizen reports are combined under this master complaint.</span>
              </div>
            )}

            <div className="complaint-title-row">
              <div>
                <span className="details-label">
                  Complaint ID
                </span>

                <h2>{complaintData.id}</h2>
                {civicIssue?.complaintIds?.length > 1 && (
                  <p className="details-associated-complaint-ids">
                    Associated Complaint IDs: {civicIssue.complaintIds.join(", ")}
                  </p>
                )}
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
                <span>Issue Type</span>
                <strong>{complaintData.type}</strong>
              </div>

              <div className="info-item">
                <span>Related Reports</span>
                <strong>{civicIssue?.reportCount || 1}</strong>
              </div>

              <div className="info-item">
                <span>Department</span>
                <strong>{complaintData.department}</strong>
              </div>

              <div className="info-item">
                <span>Reported Date</span>
                <strong>{complaintData.date}</strong>
              </div>

              <div className="info-item">
                <span>Location</span>
                <strong>{complaintData.location}</strong>
              </div>
            </div>
          </div>

          {civicIssue && (
            <section className="details-card civic-issue-details-card">
              <div className="section-heading">
                <div>
                  <h2>Primary Complaint</h2>
                  <p>
                    Primary report and citizen reports linked to this issue.
                  </p>
                  <p>
                    Citizens Supporting: {civicIssue.supportCount ?? civicIssue.support_count ?? 0}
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
              </div>
              <CivicIssueDetails civicIssue={civicIssue} complaint={complaint} />
            </section>
          )}

          {!civicIssue && (
          <div className="details-card complaint-images-card">

            <div className="section-heading">
              <div>
                <h2>Primary Complaint</h2>

                <p>
                  Main report and details submitted by the citizen.
                </p>
              </div>
            </div>

            <div className="primary-single-layout">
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
            <div className="primary-single-facts">
              <span><strong>Main Report ID</strong>{complaintData.id}</span>
              <span><strong>Issue Type</strong>{complaintData.type}</span>
              <span><strong>Location</strong>{complaintData.location}</span>
              <span><strong>Reported On</strong>{complaintData.date}</span>
              <div>
                <strong>Description</strong>
                <p>{complaintData.description}</p>
              </div>
            </div>
            </div>
          </div>
          )}

          {/* LOCATION */}

          <div className="details-card complaint-location-card">

            <div className="section-heading">
              <div>
                <h2>Location on Map</h2>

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
                View Larger Map →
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

          <div className="details-card complaint-management-card">

            <div className="section-heading">
              <div>
                <h2>Manage Complaint</h2>

                <p>
                  Update the complaint as you handle
                  the assigned work.
                </p>
              </div>
            </div>

            {/* WORKFLOW */}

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

                <div className="status-save-row">
                  <div className="resolution-field status-update-field">
                    <label htmlFor="complaint-next-status" className="resolution-label">
                      Work Status
                    </label>
                    <p className="resolution-help work-status-description">
                      Select the current progress of the assigned complaint.
                    </p>
                    <select
                      id="complaint-next-status"
                      className="details-select"
                      value={nextStatus}
                      onChange={(event) => setNextStatus(event.target.value)}
                      disabled={saving}
                    >
                      <option value={status}>{status}</option>
                      {canAccept && <option value="Assigned">Assigned</option>}
                      {canStart && <option value="In Progress">In Progress</option>}
                      {canResolve && <option value="Resolved">Resolved</option>}
                    </select>
                  </div>

                  <button
                    className="primary-action status-save-button"
                    disabled={saving || nextStatus === status}
                    onClick={() => updateComplaintStatus(nextStatus)}
                  >
                    {saving ? "Updating..." : "Update Status"}
                  </button>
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

              </>
            )}

          </div>

          {/* COMPLAINT ACTIVITY */}

          <div className="details-card complaint-activity-card">
            <div className="section-heading">
              <div>
                <h2>Complaint Activity</h2>
                <p>Status milestones and recorded dates and times.</p>
              </div>
            </div>

            <div className="progress-timeline">
              {activitySteps.map((activity) => {
                const timestamp = activity.date ? new Date(activity.date) : null;
                const formattedDate = timestamp && Number.isFinite(timestamp.getTime())
                  ? formatDateTime(timestamp, "Date and time not recorded")
                  : activity.detail || "Pending";
                return (
                  <div
                    key={activity.key}
                    className={
                      "timeline-item " +
                      (activity.active ? "active" : "pending")
                    }
                  >
                    <div className="timeline-dot">
                      {activity.active ? "✓" : ""}
                    </div>
                    <div>
                      <strong>{activity.label}</strong>
                      <span>{activity.active ? formattedDate : "Pending"}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

        </div>

      </div>

      {isMapExpanded && coordinates && (
        <div
          className="complaint-map-modal-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsMapExpanded(false);
          }}
        >
          <section
            className="complaint-map-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="expanded-complaint-map-title"
          >
            <div className="complaint-map-modal-header">
              <div>
                <h2 id="expanded-complaint-map-title">Complaint Location</h2>
                <p>{complaintData.location}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsMapExpanded(false)}
                aria-label="Close expanded map"
              >
                ×
              </button>
            </div>

            <div className="expanded-complaint-map">
              <MapContainer
                center={coordinates}
                zoom={17}
                minZoom={14}
                maxZoom={19}
                scrollWheelZoom={true}
                className="expanded-complaint-details-map"
              >
                <MapResizeHandler center={coordinates} />
                <LayersControl position="topright">
                  <LayersControl.BaseLayer checked name="Street Map">
                    <TileLayer
                      url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
                      attribution="&copy; OpenStreetMap contributors"
                      subdomains={["a", "b", "c"]}
                      maxZoom={19}
                    />
                  </LayersControl.BaseLayer>
                  <LayersControl.BaseLayer name="Satellite">
                    <TileLayer
                      url="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
                      attribution="Tiles &copy; Esri, Maxar, Earthstar Geographics"
                      maxZoom={19}
                      maxNativeZoom={16}
                    />
                  </LayersControl.BaseLayer>
                </LayersControl>
                <Marker position={coordinates} icon={complaintIcon}>
                  <Popup>
                    <strong>{complaintData.id}</strong>
                    <br />
                    Issue: {complaintData.type}
                    <br />
                    Location: {complaintData.location}
                  </Popup>
                </Marker>
              </MapContainer>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

export default ComplaintDetails;