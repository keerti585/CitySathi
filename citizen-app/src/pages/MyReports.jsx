import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { translateKnownMessage } from "../i18n";
import { API_BASE_URL as API_URL } from "../config/api";
import {
  getPublicComplaintId,
  getVisibleDescription,
  isMongoObjectId,
} from "../utils/complaintDisplay";
import "./MyReports.css";

const USER_UPDATED_EVENT = "citysathi:user-updated";

function getComplaintIdentity(complaint) {
  const id =
    complaint?.complaint_id ??
    complaint?.id ??
    complaint?.complaint_code;
  if (id) return String(id);

  return [
    complaint?.category ?? complaint?.issue_type ?? "",
    complaint?.created_at ?? complaint?.createdAt ?? complaint?.timestamp ?? "",
    typeof complaint?.location === "string"
      ? complaint.location
      : complaint?.location?.address ?? complaint?.address ?? "",
  ].join("|");
}

function getStoredCitizenName() {
  try {
    const user = JSON.parse(localStorage.getItem("user") || "null");
    const name = [user?.full_name, user?.name].find(
      (value) => typeof value === "string" && value.trim()
    );

    return name?.trim() || "";
  } catch {
    return "";
  }
}

function getDisplayComplaintCode(complaint, t) {
  const complaintId = complaint?.complaint_id ?? complaint?.id ?? "";
  const publicCode = getPublicComplaintId(complaint);

  if (complaint?.complaint_code && !isMongoObjectId(complaint.complaint_code)) {
    return complaint.complaint_code;
  }
  if (publicCode) {
    return complaintId && publicCode !== complaintId
      ? publicCode
      : `${t("reports.legacy")}: ${publicCode}`;
  }
  return "—";
}

function MyReports() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "kn" ? "kn-IN" : "en-IN";

  const notificationNavigation = useRef({
    complaintId: location.state?.complaintId,
  });

  const [complaints, setComplaints] = useState([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [citizenName, setCitizenName] = useState(getStoredCitizenName);

  useEffect(() => {
    const refreshCitizenName = () => {
      setCitizenName(getStoredCitizenName());
    };

    window.addEventListener(USER_UPDATED_EVENT, refreshCitizenName);
    window.addEventListener("storage", refreshCitizenName);

    return () => {
      window.removeEventListener(USER_UPDATED_EVENT, refreshCitizenName);
      window.removeEventListener("storage", refreshCitizenName);
    };
  }, []);

  // Fetch complaints belonging to the logged-in citizen.
  const loadReports = useCallback(async (signal) => {
    try {
      setLoading(true);
      setError("");

      const token =
        localStorage.getItem("access_token") ||
        localStorage.getItem("token");

      if (!token) {
        throw new Error("Please login to view your complaints.");
      }

      const response = await fetch(
        `${API_URL}/api/complaints/mine`,
        {
          signal,
          headers: {
            Authorization: `Bearer ${token}`,
          },
        }
      );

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
            : `Unable to load reports (${response.status}).`
        );
      }

      const records = Array.isArray(data)
        ? data
        : data?.complaints;

      if (!Array.isArray(records)) {
        throw new Error("Invalid complaint data received.");
      }

      // Open a complaint when navigating from a notification.
      const requestedComplaintId =
        notificationNavigation.current.complaintId;

      if (requestedComplaintId) {
        const selected = records.find(
          (complaint) =>
            String(complaint.complaint_id ?? complaint.id ?? "") ===
            String(requestedComplaintId)
        );

        if (selected) {
          notificationNavigation.current.complaintId = null;
          navigate(
            `/complaint-tracking/${encodeURIComponent(
              String(requestedComplaintId)
            )}`,
            {
              replace: true,
              state: null,
            }
          );
        }
      }

      const uniqueRecords = [];
      const seen = new Set();
      records.forEach((complaint) => {
        const identity = getComplaintIdentity(complaint);
        if (!seen.has(identity)) {
          seen.add(identity);
          uniqueRecords.push(complaint);
        }
      });
      setComplaints(uniqueRecords);
    } catch (err) {
      if (err.name !== "AbortError" && !signal?.aborted) {
        setError(err.message || "Something went wrong.");
      }
    } finally {
      if (!signal?.aborted) {
        setLoading(false);
      }
    }
  }, [navigate]);

  // Load reports when the page opens.
  useEffect(() => {
    const controller = new AbortController();
    void loadReports(controller.signal);

    return () => {
      controller.abort();
    };
  }, [loadReports]);

  // Get complaint status.
  function getStatus(complaint) {
    return String(complaint?.status || "Pending")
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, " ");
  }

  // Get complaint ID.
  function getId(complaint) {
    return complaint?.complaint_id ?? complaint?.id ?? "";
  }

  // Get complaint location.
  function getLocation(complaint) {
    if (complaint?.address) return complaint.address;

    if (typeof complaint?.location === "string") {
      return complaint.location || t("common.notProvided");
    }

    return complaint?.location?.address ?? t("common.notProvided");
  }

  // Get issue category.
  function getIssue(complaint) {
    return (
      complaint?.category ??
      complaint?.issue_type ??
      complaint?.issueType ??
      t("common.generalIssue")
    );
  }

  // Get complaint date.
  function getDate(complaint) {
    return (
      complaint?.created_at ??
      complaint?.createdAt ??
      complaint?.timestamp
    );
  }

  // Format date.
  function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    return Number.isNaN(date.getTime())
      ? "—"
      : date.toLocaleDateString(locale, {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
  }

  // Complaint statistics.
  const pendingCount = complaints.filter((complaint) =>
    ["pending", "submitted"].includes(getStatus(complaint))
  ).length;

  const progressCount = complaints.filter((complaint) =>
    ["in progress", "assigned"].includes(getStatus(complaint))
  ).length;

  const resolvedCount = complaints.filter(
    (complaint) => getStatus(complaint) === "resolved"
  ).length;

  // Search and filter complaints.
  const filteredComplaints = useMemo(() => {
    const query = search.trim().toLowerCase();
    const seen = new Set();

    return complaints.filter((complaint) => {
      const identity = getComplaintIdentity(complaint);
      if (seen.has(identity)) return false;

      const matchesSearch = [
        getDisplayComplaintCode(complaint),
        getId(complaint),
        getIssue(complaint),
        complaint.description,
        getLocation(complaint),
      ].some((value) =>
        String(value ?? "").toLowerCase().includes(query)
      );

      const matchesStatus =
        status === "All" ||
        getStatus(complaint) === status.toLowerCase();

      if (matchesSearch && matchesStatus) {
        seen.add(identity);
        return true;
      }
      return false;
    });
  }, [complaints, search, status]);

  function openComplaintDetails(complaint) {
    const complaintId = getId(complaint);
    if (!complaintId) return;
    navigate(`/complaint-tracking/${encodeURIComponent(String(complaintId))}`);
  }

  // Retry loading reports.
  function retryLoading() {
    const controller = new AbortController();
    loadReports(controller.signal);
  }

  return (
    <div className="citizen-reports-main">

      {/* Page Header */}
      <header className="citizen-topbar">
        <div className="citizen-page-heading">
          <h1>{t("reports.title")}</h1>

          <p>
            {t("reports.subtitle")}
          </p>
        </div>

        <div className="citizen-profile">
          <div className="citizen-avatar">
            {citizenName.charAt(0).toUpperCase() || "C"}
          </div>

          <div>
            <strong>{citizenName || t("common.citizen")}</strong>
            <span>{t("common.myAccount")}</span>
          </div>
        </div>
      </header>

      <div className="citizen-reports-content">

        {/* Welcome Section */}
        <section className="citizen-welcome">
          <div>
            <span className="citizen-eyebrow">
              {t("reports.citizenServices")}
            </span>

            <h2>{t("reports.welcome")}</h2>

            <p>
              {t("reports.welcomeDescription")}
            </p>
          </div>

          <button
            className="citizen-primary-btn"
            onClick={() => navigate("/complaint")}
          >
            + {t("reports.reportIssue")}
          </button>
        </section>

        {/* Statistics */}
        <section className="citizen-stat-grid">

          <article className="citizen-stat-card">
            <div className="citizen-stat-icon total-icon">
              ▤
            </div>

            <div>
              <span>{t("reports.totalComplaints")}</span>
              <strong>{complaints.length}</strong>
              <small>{t("reports.allReports")}</small>
            </div>
          </article>

          <article className="citizen-stat-card">
            <div className="citizen-stat-icon pending-icon">
              ◷
            </div>

            <div>
              <span>{t("reports.pending")}</span>
              <strong>{pendingCount}</strong>
              <small>{t("reports.awaitingAction")}</small>
            </div>
          </article>

          <article className="citizen-stat-card">
            <div className="citizen-stat-icon progress-icon">
              ↻
            </div>

            <div>
              <span>{t("reports.inProgress")}</span>
              <strong>{progressCount}</strong>
              <small>{t("reports.beingAddressed")}</small>
            </div>
          </article>

          <article className="citizen-stat-card">
            <div className="citizen-stat-icon resolved-icon">
              ✓
            </div>

            <div>
              <span>{t("reports.resolved")}</span>
              <strong>{resolvedCount}</strong>
              <small>{t("reports.completed")}</small>
            </div>
          </article>

        </section>

        {/* Complaint History */}
        <section className="citizen-reports-panel">

          <div className="citizen-panel-heading">
            <div>
              <h2>{t("reports.history")}</h2>

              <p>
                {t("reports.historyDescription")}
              </p>
            </div>

            <button
              className="citizen-clear-btn"
              onClick={() => {
                setSearch("");
                setStatus("All");
              }}
            >
              {t("reports.clearFilters")}
            </button>
          </div>

          {/* Search and Status Filters */}
          <div className="citizen-filter-row">

            <label className="citizen-search">
              <span>⌕</span>

              <input
                type="search"
                placeholder={t("reports.searchPlaceholder")}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </label>

            <label className="citizen-status-filter">
              <span>{t("reports.status")}</span>

              <select
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              >
                <option value="All">{t("reports.allStatuses")}</option>
                <option value="Pending">{t("reports.pending")}</option>
                <option value="Submitted">{t("reports.submitted")}</option>
                <option value="Assigned">{t("reports.assigned")}</option>
                <option value="In Progress">{t("reports.inProgress")}</option>
                <option value="Resolved">{t("reports.resolved")}</option>
                <option value="Rejected">{t("reports.rejected")}</option>
              </select>
            </label>

          </div>

          {/* Result Count */}
          <div className="citizen-result-count">
            {t("reports.showing", {
              shown: filteredComplaints.length,
              total: complaints.length,
            })}
          </div>

          {/* Loading */}
          {loading ? (
            <div className="citizen-message" role="status">
              {t("reports.loading")}
            </div>

          ) : error ? (

            /* Error */
            <div className="citizen-message citizen-error" role="alert">
              <p>{translateKnownMessage(error, t)}</p>

              <button onClick={retryLoading}>
                {t("reports.tryAgain")}
              </button>
            </div>

          ) : filteredComplaints.length === 0 ? (

            /* Empty State */
            <div className="citizen-empty">

              <div className="citizen-empty-icon">
                ▤
              </div>

              <h3>{t("reports.noComplaints")}</h3>

              <p>
                {complaints.length === 0
                  ? t("reports.noComplaintsSubmitted")
                  : t("reports.changeFilters")}
              </p>

              {complaints.length === 0 && (
                <button
                  className="citizen-primary-btn"
                  onClick={() => navigate("/complaint")}
                >
                  {t("reports.submitFirst")}
                </button>
              )}

            </div>

          ) : (

            /* Complaint Table */
            <div className="citizen-table-wrap">

              <table className="citizen-reports-table">

                <thead>
                  <tr>
                    <th>{t("reports.complaint")}</th>
                    <th>{t("reports.issueLocation")}</th>
                    <th>{t("reports.dateSubmitted")}</th>
                    <th>{t("reports.status")}</th>
                    <th>{t("reports.action")}</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredComplaints.map((complaint, index) => {
                    const locationSubtitle =
                      typeof complaint.location === "string"
                        ? complaint.location
                        : complaint.location?.address;
                    const subtitle = [
                      locationSubtitle,
                      complaint.address,
                      getVisibleDescription(complaint),
                    ].find(
                      (value) =>
                        typeof value === "string" && value.trim()
                    )?.trim();

                    return (
                      <tr key={getId(complaint) || index}>
                        <td data-label={t("reports.complaint")}>
                          <strong className="citizen-complaint-id">
                            {getDisplayComplaintCode(complaint, t)}
                          </strong>
                        </td>

                        <td data-label={t("reports.issueCategory")}>
                          <strong>{getIssue(complaint)}</strong>

                          {subtitle && (
                            <span className="citizen-table-subtitle">
                              {subtitle}
                            </span>
                          )}
                        </td>

                        <td data-label={t("reports.dateSubmitted")}>
                          {formatDate(getDate(complaint))}
                        </td>

                        <td data-label={t("reports.status")}>
                          <span
                            className={`citizen-status-badge status-${getStatus(
                              complaint
                            ).replace(/\s+/g, "-")}`}
                          >
                            {complaint.status || t("reports.pending")}
                          </span>
                        </td>

                        <td data-label={t("reports.action")}>
                          <button
                            className="citizen-view-btn"
                            onClick={() => openComplaintDetails(complaint)}
                            type="button"
                          >
                            {t("reports.viewDetails")}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>

              </table>

            </div>

          )}

        </section>

        {/* Footer */}
        <footer className="citizen-footer">
          {t("reports.footer")}
        </footer>

      </div>
    </div>
  );
}

export default MyReports;