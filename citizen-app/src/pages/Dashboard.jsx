import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { AlertTriangle } from "lucide-react";
import { translateKnownMessage } from "../i18n";
import { API_BASE_URL as API_URL } from "../config/api";
import "./Dashboard.css";

function normalizeStatus(status) {
  return String(status || "pending")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ");
}

function getLocation(complaint, t) {
  if (complaint.address) return complaint.address;

  if (typeof complaint.location === "string") {
    return complaint.location || t("common.locationNotSpecified");
  }

  return complaint.location?.address || t("common.locationNotSpecified");
}

function formatDate(value, locale, t) {
  if (!value) return t("common.dateUnavailable");

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? t("common.dateUnavailable")
    : date.toLocaleDateString(locale, {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
}

function getPublicComplaintCode(complaint, t) {
  const code = complaint?.complaint_code;

  return typeof code === "string" && code.trim()
    ? code
    : t("common.notAssigned");
}

function Dashboard() {
  const navigate = useNavigate();
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "kn" ? "kn-IN" : "en-IN";

  const [complaints, setComplaints] = useState([]);
  const [complaintImages, setComplaintImages] = useState({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  const loadComplaints = useCallback(async (signal) => {
    try {
      setIsLoading(true);
      setError("");

      const token =
        localStorage.getItem("access_token") ||
        localStorage.getItem("token");

      if (!token) {
        throw new Error("Please sign in to view your complaints.");
      }

      const response = await fetch(`${API_URL}/api/complaints/mine`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal,
      });

      let data;

      try {
        data = await response.json();
      } catch (parseError) {
        if (!(parseError instanceof SyntaxError)) {
          throw parseError;
        }

        data = null;
      }

      if (!response.ok) {
        throw new Error(
          typeof data?.detail === "string"
            ? data.detail
            : `Unable to load complaints (${response.status}).`
        );
      }

      const records = Array.isArray(data)
        ? data
        : data?.complaints;

      if (!Array.isArray(records)) {
        throw new Error("Invalid complaint data received.");
      }

      setComplaints(records);
    } catch (loadError) {
      if (loadError.name !== "AbortError" && !signal?.aborted) {
        setError(
          loadError.message || "Unable to load your complaints."
        );
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  // Load complaints initially and refresh when the user returns.
  useEffect(() => {
    let controller = new AbortController();

    function reloadComplaints() {
      controller.abort();
      controller = new AbortController();

      loadComplaints(controller.signal);
    }

    reloadComplaints();

    window.addEventListener("focus", reloadComplaints);

    return () => {
      controller.abort();
      window.removeEventListener("focus", reloadComplaints);
    };
  }, [loadComplaints]);

  const recentComplaints = useMemo(
    () =>
      [...complaints]
        .sort(
          (left, right) =>
            new Date(right.created_at || 0).getTime() -
            new Date(left.created_at || 0).getTime()
        )
        .slice(0, 5),
    [complaints]
  );

  // Load images for recent complaints.
  useEffect(() => {
    const withImages = recentComplaints.filter(
      (complaint) =>
        complaint.image_id &&
        complaint.complaint_id
    );

    if (withImages.length === 0) {
      setComplaintImages({});
      return undefined;
    }

    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");

    const controller = new AbortController();
    const objectUrls = [];

    async function loadImages() {
      const entries = await Promise.all(
        withImages.map(async (complaint) => {
          try {
            if (!token) {
              return [complaint.complaint_id, null];
            }

            const response = await fetch(
              `${API_URL}/api/complaints/${encodeURIComponent(
                complaint.complaint_id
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
                `Unable to load image (${response.status}).`
              );
            }

            const imageBlob = await response.blob();

            if (controller.signal.aborted) {
              return [complaint.complaint_id, null];
            }

            const imageUrl = URL.createObjectURL(imageBlob);
            objectUrls.push(imageUrl);

            return [complaint.complaint_id, imageUrl];
          } catch (imageError) {
            if (!controller.signal.aborted) {
              console.error(
                "Unable to load complaint image:",
                imageError
              );
            }

            return [complaint.complaint_id, null];
          }
        })
      );

      if (!controller.signal.aborted) {
        setComplaintImages(Object.fromEntries(entries));
      }
    }

    loadImages();

    return () => {
      controller.abort();
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [recentComplaints]);

  const pendingCount = complaints.filter((complaint) =>
    ["pending", "submitted"].includes(
      normalizeStatus(complaint.status)
    )
  ).length;

  const inProgressCount = complaints.filter((complaint) =>
    ["in progress", "assigned"].includes(
      normalizeStatus(complaint.status)
    )
  ).length;

  const resolvedCount = complaints.filter(
    (complaint) =>
      normalizeStatus(complaint.status) === "resolved"
  ).length;

  const statsUnavailable = isLoading || Boolean(error);

  return (
    <main className="dashboard-page">

      {/* Dashboard Header */}
      <header className="dashboard-header">
        <div>
          <p className="eyebrow">{t("dashboard.citizenPortal")}</p>
          <h1>{t("dashboard.welcome")}</h1>

          <p className="header-subtitle">
            {t("dashboard.welcomeSubtitle")}
          </p>
        </div>

        {/* Emergency Button */}
        <button
          type="button"
          className="emergency-button"
          onClick={() => navigate("/emergency")}
        >
          <AlertTriangle size={21} strokeWidth={2.5} />
          <span>{t("dashboard.emergency")}</span>
        </button>
      </header>

      {/* Hero Banner */}
      <section className="dashboard-hero">
        <div className="hero-overlay">
          <p className="eyebrow">
            {t("dashboard.smartCityEyebrow")}
          </p>

          <h2>
            {t("dashboard.smartCity")}
            <span>{t("dashboard.greenCity")}</span>
          </h2>

          <p className="hero-description">
            {t("dashboard.heroDescriptionLine1")}
            <br />
            {t("dashboard.heroDescriptionLine2")}
          </p>

          <button
            type="button"
            className="hero-report-button"
            onClick={() => navigate("/complaint")}
          >
            <span>＋</span> {t("dashboard.reportNewIssue")} <span>→</span>
          </button>
        </div>
      </section>

      {/* Complaint Statistics */}
      <section className="stats-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">{t("dashboard.yourActivity")}</p>
            <h2>{t("dashboard.overview")}</h2>
          </div>
        </div>

        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-icon total-icon">▤</div>

            <div>
              <p>{t("dashboard.totalComplaints")}</p>
              <h3>
                {statsUnavailable ? "—" : complaints.length}
              </h3>
              <span>{t("dashboard.submittedByYou")}</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon pending-icon">◷</div>

            <div>
              <p>{t("dashboard.pending")}</p>
              <h3>
                {statsUnavailable ? "—" : pendingCount}
              </h3>
              <span>{t("dashboard.awaitingAction")}</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon progress-icon">◷</div>

            <div>
              <p>{t("dashboard.inProgress")}</p>
              <h3>
                {statsUnavailable ? "—" : inProgressCount}
              </h3>
              <span>{t("dashboard.beingAddressed")}</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon resolved-icon">✓</div>

            <div>
              <p>{t("dashboard.resolved")}</p>
              <h3>
                {statsUnavailable ? "—" : resolvedCount}
              </h3>
              <span>{t("dashboard.successfullyCompleted")}</span>
            </div>
          </div>
        </div>

        <p className="stats-note">
          {isLoading
            ? t("dashboard.loadingSummary")
            : error
              ? t("dashboard.summaryUnavailable")
              : t("dashboard.statisticsNote")}
        </p>
      </section>

      {/* Recent Complaints */}
      <section className="recent-complaints-section">
        <div className="section-heading recent-heading">
          <div>
            <p className="eyebrow">{t("dashboard.keepTrack")}</p>
            <h2>{t("dashboard.recentComplaints")}</h2>
            <p>
              {t("dashboard.recentDescription")}
            </p>
          </div>

          <button
            type="button"
            className="text-button"
            onClick={() => navigate("/my-reports")}
          >
            {t("dashboard.viewAll")} <span>→</span>
          </button>
        </div>

        {isLoading ? (
          <div className="dashboard-message" role="status">
            {t("dashboard.loadingComplaints")}
          </div>
        ) : error ? (
          <div
            className="dashboard-message dashboard-error"
            role="alert"
          >
            <p>{translateKnownMessage(error, t)}</p>

            <button
              type="button"
              onClick={() => {
                const controller = new AbortController();
                loadComplaints(controller.signal);
              }}
            >
              {t("dashboard.tryAgain")}
            </button>
          </div>
        ) : recentComplaints.length === 0 ? (
          <div className="empty-complaints">
            <div className="empty-icon">▤</div>

            <h3>{t("dashboard.noComplaints")}</h3>

            <p>
              {t("dashboard.noComplaintsDescription")}
            </p>

            <button
              type="button"
              onClick={() => navigate("/complaint")}
            >
              {t("dashboard.reportFirstIssue")}
            </button>
          </div>
        ) : (
          <div className="recent-complaints-list">
            {recentComplaints.map((complaint, index) => (
              <div
                className="recent-complaint-item"
                key={
                  complaint.complaint_id ||
                  complaint.id ||
                  index
                }
              >
                <div className="recent-complaint-icon">
                  {complaintImages[complaint.complaint_id] ||
                  complaint.image_url ? (
                    <img
                      className="recent-complaint-image"
                      src={
                        complaintImages[complaint.complaint_id] ||
                        complaint.image_url
                      }
                      alt=""
                    />
                  ) : (
                    "▤"
                  )}
                </div>

                <div className="recent-complaint-details">
                  <h3>
                    {                    complaint.category ||
                    complaint.issueType ||
                    t("dashboard.generalIssue")}
                  </h3>

                  <p>
                    {complaint.complaint_id ||
                      complaint.id ||
                      t("dashboard.complaint")}
                  </p>

                  <p>
                    {t("dashboard.complaintId")}:{" "}
                    {getPublicComplaintCode(complaint, t)}
                  </p>

                  <p>
                    {complaint.description ||
                      t("dashboard.noDescription")}
                  </p>

                  <p>{getLocation(complaint, t)}</p>

                  <p>
                    {t("dashboard.submitted")}: {formatDate(complaint.created_at, locale, t)}
                  </p>
                </div>

                <div className="recent-complaint-badges">
                  <span
                    className={
                      "report-status " +
                      String(complaint.status || "Pending")
                        .toLowerCase()
                        .replace(/\s+/g, "-")
                    }
                  >
                    {complaint.status || t("dashboard.pending")}
                  </span>
                  <span
                    className={`citizen-priority-badge priority-${String(
                      complaint.priority || "medium"
                    ).toLowerCase()}`}
                  >
                    {complaint.priority || t("common.notSpecified")}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Footer */}
      <footer className="dashboard-footer">
        <strong>CitySathi</strong>
        <span>{t("dashboard.footer")}</span>
      </footer>

    </main>
  );
}

export default Dashboard;