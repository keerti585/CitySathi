import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import Sidebar from "../components/Sidebar";
import { translateKnownMessage } from "../i18n";
import { API_BASE_URL as API_URL } from "../config/api";
import {
  getPublicComplaintId,
  getVisibleDescription,
} from "../utils/complaintDisplay";
import "./TrackComplaint.css";

function getLegacyComplaintImage(complaint) {
  const image =
    complaint?.photo_url ??
    complaint?.image_url ??
    complaint?.image ??
    complaint?.photo ??
    complaint?.attachment_url ??
    complaint?.file_url;

  if (typeof image === "string" && image.trim()) {
    if (
      image.startsWith("http://") ||
      image.startsWith("https://") ||
      image.startsWith("data:") ||
      image.startsWith("blob:")
    ) {
      return image;
    }

    return `${API_URL}/${image.replace(/^\/+/, "")}`;
  }

  if (image && typeof image === "object") {
    const imageUrl = image.url ?? image.uri;

    if (typeof imageUrl === "string" && imageUrl.trim()) {
      return imageUrl.startsWith("http") ||
        imageUrl.startsWith("data:")
        ? imageUrl
        : `${API_URL}/${imageUrl.replace(/^\/+/, "")}`;
    }
  }

  return null;
}

function getResolutionImageUrl(complaint, routeComplaintId) {
  const responseUrl = complaint?.resolution_image_url;

  if (typeof responseUrl === "string" && responseUrl.trim()) {
    const imageUrl = responseUrl.trim();

    if (imageUrl.startsWith(`${API_URL}/`)) {
      return imageUrl;
    }

    if (imageUrl.startsWith("/")) {
      return `${API_URL}${imageUrl}`;
    }

    if (imageUrl.startsWith("api/")) {
      return `${API_URL}/${imageUrl}`;
    }
  }

  if (!complaint?.resolution_image_id) return null;

  const id =
    complaint.complaint_id ??
    complaint.id ??
    complaint._id ??
    routeComplaintId;

  return id
    ? `${API_URL}/api/complaints/${encodeURIComponent(
        String(id)
      )}/resolution-image`
    : null;
}

function TrackComplaint() {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "kn" ? "kn-IN" : "en-IN";
  const { complaintId: routeComplaintId } = useParams();

  const [complaint, setComplaint] = useState(null);
  const [complaintImage, setComplaintImage] = useState(null);
  const [resolutionImage, setResolutionImage] = useState(null);
  const [resolutionImageLoading, setResolutionImageLoading] = useState(false);
  const [resolutionImageError, setResolutionImageError] = useState("");
  const [error, setError] = useState("");

  const loadComplaint = useCallback(async (id, signal) => {
    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");

    const response = await fetch(
      `${API_URL}/api/complaints/${encodeURIComponent(id)}`,
      {
        headers: token
          ? { Authorization: `Bearer ${token}` }
          : {},
        signal,
      }
    );

    if (response.status === 404) {
      throw new Error(
        "Complaint not found. Please check the complaint ID."
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new Error(
        "You are not authorized to view this complaint. Please log in again."
      );
    }

    if (!response.ok) {
      throw new Error(
        `Unable to track complaint (${response.status}).`
      );
    }

    const data = await response.json();
    return data.complaint ?? data;
  }, []);

  // Automatically load a complaint when opened through a notification link.
  useEffect(() => {
    if (!routeComplaintId) return;

    const controller = new AbortController();

    setError("");
    setComplaint(null);

    loadComplaint(routeComplaintId, controller.signal)
      .then((record) => {
        if (!controller.signal.aborted) {
          setComplaint(record);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(
            err.message || "Unable to retrieve complaint details."
          );
        }
      });

    return () => controller.abort();
  }, [routeComplaintId, loadComplaint]);

  function getComplaintId() {
    return getPublicComplaintId(complaint) || t("common.notProvided");
  }

  function getIssue() {
    return (
      complaint?.category_label ??
      complaint?.category ??
      complaint?.issue_type ??
      complaint?.issueType ??
      t("common.generalIssue")
    );
  }

  function getDate() {
    return (
      complaint?.created_at ??
      complaint?.createdAt ??
      complaint?.timestamp
    );
  }

  function getLocation() {
    const location = complaint?.location;

    if (typeof location === "string") {
      return location ||       t("common.notProvided");
    }

    if (location && typeof location === "object") {
      return (
        location.address ??
        location.name ??
        location.formatted_address ??
        t("common.locationProvided")
      );
    }

    return complaint?.address ?? t("common.notProvided");
  }

  function getAssignedDepartment() {
    const department =
      complaint?.assigned_department ??
      complaint?.department_name ??
      complaint?.assigned_department_name ??
      complaint?.department;

    return typeof department === "string" ? department.trim() : "";
  }

  function getAssignedOfficerName() {
    const officerName = complaint?.assigned_officer_name;

    return typeof officerName === "string" ? officerName.trim() : "";
  }

  const isResolved =
    String(complaint?.status ?? "").trim().toLowerCase() === "resolved";
  const resolutionImageUrl = getResolutionImageUrl(
    complaint,
    routeComplaintId
  );
  const resolutionImageReference =
    complaint?.resolution_image_id ?? complaint?.resolution_image_url;

  // Retrieve the complaint image from the backend or use a legacy image URL.
  useEffect(() => {
    let objectUrl;
    const controller = new AbortController();

    async function loadComplaintImage() {
      if (!complaint) {
        setComplaintImage(null);
        return;
      }

      if (!complaint.image_id) {
        setComplaintImage(getLegacyComplaintImage(complaint));
        return;
      }

      const id =
        complaint.complaint_id ??
        complaint.id ??
        complaint._id ??
        routeComplaintId;

      const token =
        localStorage.getItem("access_token") ||
        localStorage.getItem("token");

      if (!id || !token) {
        setComplaintImage(null);
        return;
      }

      try {
        const response = await fetch(
          `${API_URL}/api/complaints/${encodeURIComponent(
            String(id)
          )}/image`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error(
            `Unable to retrieve complaint image (${response.status}).`
          );
        }

        const imageBlob = await response.blob();

        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(imageBlob);
          setComplaintImage(objectUrl);
        }
      } catch (err) {
        if (err.name !== "AbortError") {
          console.error("Complaint image retrieval error:", err);
          setComplaintImage(null);
        }
      }
    }

    loadComplaintImage();

    return () => {
      controller.abort();

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [complaint, routeComplaintId]);

  useEffect(() => {
    let objectUrl;
    const controller = new AbortController();

    async function loadResolutionImage() {
      if (!isResolved || !resolutionImageUrl) {
        setResolutionImage(null);
        setResolutionImageLoading(false);
        setResolutionImageError("");
        return;
      }

      setResolutionImage(null);
      setResolutionImageLoading(true);
      setResolutionImageError("");

      const token =
        localStorage.getItem("access_token") ||
        localStorage.getItem("token");

      try {
        const response = await fetch(resolutionImageUrl, {
          headers: token
            ? { Authorization: `Bearer ${token}` }
            : {},
          signal: controller.signal,
        });

        if (response.status === 404) {
          throw new Error("No resolution image uploaded by the officer.");
        }

        if (!response.ok) {
          throw new Error(
            `Unable to retrieve resolution image (${response.status}).`
          );
        }

        const contentType = response.headers.get("content-type") || "";
        if (!contentType.toLowerCase().startsWith("image/")) {
          throw new Error("The resolution image endpoint returned invalid data.");
        }

        const imageBlob = await response.blob();
        if (!imageBlob.size) {
          throw new Error("The resolution image is empty.");
        }

        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(imageBlob);
          setResolutionImage(objectUrl);
        }
      } catch (err) {
        if (err.name !== "AbortError" && !controller.signal.aborted) {
          console.error("Resolution image retrieval error:", err);
          setResolutionImageError(
            err.message || "Unable to retrieve resolution image."
          );
        }
      } finally {
        if (!controller.signal.aborted) {
          setResolutionImageLoading(false);
        }
      }
    }

    loadResolutionImage();

    return () => {
      controller.abort();

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [isResolved, resolutionImageReference, resolutionImageUrl]);

  function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    return Number.isNaN(date.getTime())
      ? "—"
      : date.toLocaleString(locale, {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
  }

  function getAssignmentDate() {
    if (!complaint?.assigned_at) {
      return t("tracking.assignmentDateUnavailable");
    }

    const formattedDate = formatDate(complaint.assigned_at);
    return formattedDate === "—"
      ? t("tracking.assignmentDateUnavailable")
      : formattedDate;
  }

  const assignedDepartment = getAssignedDepartment();
  const assignedOfficerName = getAssignedOfficerName();
  const hasAssignmentDetails = Boolean(
    assignedDepartment || assignedOfficerName
  );
  const assignmentDate = getAssignmentDate();
  const complaintStatus =
    typeof complaint?.status === "string" ? complaint.status.trim() : "";
  const statusClass = complaintStatus
    .toLowerCase()
    .replace(/[_\s]+/g, "-");

  return (
    <div className="dashboard-layout">
      <Sidebar />

      <main className="citizen-reports-main track-main">
        <div className="track-content">
          {error && (
            <div className="track-error" role="alert">
              {translateKnownMessage(error, t)}
            </div>
          )}

          {complaint && (
            <>
              <section className="track-overview-card">
                <div className="track-overview-heading">
                  <div>
                    <span className="track-eyebrow">
                      {t("tracking.details")}
                    </span>

                    <h2>{getIssue()}</h2>

                    <p>
                      {t("tracking.complaintId")}:{" "}
                      <strong>{String(getComplaintId())}</strong>
                    </p>
                  </div>
                </div>

                <div className="track-details-content">
                  <div className="track-details-left">
                    <div className="track-detail-grid">
                      <div>
                        <span>{t("tracking.issueType")}</span>
                        <strong>{getIssue()}</strong>
                      </div>

                      {complaint.detected_issue && (
                        <div>
                          <span>{t("tracking.aiDetectedIssue")}</span>
                          <strong>{complaint.detected_issue}</strong>
                        </div>
                      )}

                      <div>
                        <span>{t("tracking.priority")}</span>
                        <strong
                          className={`track-priority priority-${String(
                            complaint.priority || "medium"
                          ).toLowerCase()}`}
                        >
                          {complaint.priority || t("common.notSpecified")}
                        </strong>
                      </div>

                      <div>
                        <span>{t("reports.status")}</span>
                        <strong
                          className={`track-status-badge status-${statusClass}`}
                        >
                          {complaintStatus || t("tracking.notSpecified")}
                        </strong>
                      </div>

                      <div>
                        <span>{t("tracking.dateSubmitted")}</span>
                        <strong>{formatDate(getDate())}</strong>
                      </div>

                      <div>
                        <span>{t("tracking.location")}</span>
                        <strong>{getLocation()}</strong>
                      </div>
                    </div>

                    {getVisibleDescription(complaint) && (
                      <div className="track-description">
                        <h3>{t("tracking.problemDescription")}</h3>
                        <p>{getVisibleDescription(complaint)}</p>
                      </div>
                    )}
                  </div>

                  <div className="track-photo-section">
                    <h3>{t("tracking.complaintPhoto")}</h3>

                    {complaintImage ? (
                      <img
                        src={complaintImage}
                        alt={t("tracking.complaintPhoto")}
                        className="track-complaint-image"
                      />
                    ) : (
                      <div className="track-no-image">
                        <span>▧</span>
                        <p>{t("tracking.photoUnavailable")}</p>
                      </div>
                    )}
                  </div>
                </div>
              </section>

              <section className="track-assignment-details-section">
                <div className="track-assignment-details-heading">
                  <h2>{t("tracking.assignmentDetails")}</h2>
                </div>

                {hasAssignmentDetails ? (
                  <div className="track-assignment-card">
                    <div>
                      <span>{t("tracking.assignedDepartment")}</span>
                      <strong>
                        {assignedDepartment || t("tracking.notSpecified")}
                      </strong>
                    </div>

                    <div>
                      <span>{t("tracking.assignedOfficerName")}</span>
                      <strong>
                        {assignedOfficerName ||
                          t("tracking.officerNotAssigned")}
                      </strong>
                    </div>

                    <div>
                      <span>{t("tracking.assignmentDateTime")}</span>
                      <strong>{assignmentDate}</strong>
                    </div>
                  </div>
                ) : (
                  <p className="track-assignment-unavailable">
                    {t("tracking.assignmentDetailsUnavailable")}
                  </p>
                )}
              </section>

              {isResolved && (
                <section className="track-resolution-evidence-section">
                  <div className="track-resolution-evidence-heading">
                    <h2>Resolution Evidence</h2>
                  </div>

                  {resolutionImage ? (
                    <>
                      <span className="track-status-badge status-resolved">
                        Complaint Resolved
                      </span>
                      <p className="track-resolution-evidence-label">
                        Resolution image uploaded by the officer
                      </p>
                      <img
                        src={resolutionImage}
                        alt="Resolution image uploaded by the officer"
                        className="track-resolution-evidence-image"
                      />
                    </>
                  ) : resolutionImageLoading ? (
                    <p className="track-resolution-evidence-message">
                      Loading resolution image...
                    </p>
                  ) : resolutionImageError ? (
                    <p
                      className="track-resolution-evidence-message"
                      role="alert"
                    >
                      {resolutionImageError}
                    </p>
                  ) : (
                    <p className="track-resolution-evidence-message">
                      No resolution image uploaded by the officer.
                    </p>
                  )}
                </section>
              )}

              <div className="track-actions">
                <button
                  className="track-secondary-btn"
                  onClick={() => navigate("/my-reports")}
                >
                  ← {t("tracking.backToReports")}
                </button>

                <button
                  className="track-primary-btn"
                  onClick={() => navigate("/complaint")}
                >
                  + {t("tracking.reportAnother")}
                </button>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

export default TrackComplaint;