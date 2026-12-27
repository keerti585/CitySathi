import {
  Fragment,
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

function getAssignmentStatus(complaint, t) {
  if (complaint?.assigned_officer_name) {
    return t("reports.assignmentStatus.assigned");
  }

  const status = String(complaint?.status || "")
    .trim()
    .toLowerCase();

  if (status === "resolved") {
    return t("reports.assignmentStatus.completed");
  }

  if (status === "rejected") {
    return t("reports.assignmentStatus.rejected");
  }

  if (complaint?.assignment_reason) {
    return complaint.assignment_reason;
  }

  if (status === "submitted" || status === "pending") {
    return t("reports.assignmentStatus.awaiting");
  }

  return t("reports.assignmentStatus.unavailable");
}

function MyReports() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t, i18n } = useTranslation();
  const locale = i18n.language === "kn" ? "kn-IN" : "en-IN";

  const notificationNavigation = useRef({
    complaintId: location.state?.complaintId,
    pathname: location.pathname,
  });

  const [complaints, setComplaints] = useState([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [citizenName, setCitizenName] = useState(getStoredCitizenName);

  const [loadedImage, setLoadedImage] = useState({
    complaintId: null,
    url: null,
    error: "",
  });
  const [loadedResolutionImage, setLoadedResolutionImage] = useState({
    complaintId: null,
    url: null,
    error: "",
  });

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

          setSelectedComplaint(selected);

          navigate(notificationNavigation.current.pathname, {
            replace: true,
            state: null,
          });
        }
      }

      setComplaints(records);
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
    const timer = window.setTimeout(() => {
      void loadReports(controller.signal);
    }, 0);

    loadReports(controller.signal);

    return () => {
      controller.abort();
    };
  }, [loadReports]);

  // Load the selected complaint image.
  useEffect(() => {
    if (!selectedComplaint?.image_id) {
      setLoadedImage({
        complaintId: null,
        url: null,
        error: "",
      });

      return undefined;
    }

    const complaintId =
      selectedComplaint.complaint_id ?? selectedComplaint.id;

    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");

    const controller = new AbortController();
    let objectUrl;

    setLoadedImage({
      complaintId,
      url: null,
      error: "",
    });

    async function loadImage() {
      try {
        if (!token) {
          throw new Error(
            "Your session has expired. Please log in again."
          );
        }

        const response = await fetch(
          `${API_URL}/api/complaints/${encodeURIComponent(
            String(complaintId)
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
            `Unable to load complaint image (${response.status}).`
          );
        }

        const imageBlob = await response.blob();

        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(imageBlob);

          setLoadedImage({
            complaintId,
            url: objectUrl,
            error: "",
          });
        }
      } catch (imageError) {
        if (!controller.signal.aborted) {
          setLoadedImage({
            complaintId,
            url: null,
            error:
              imageError.message ||
              "Unable to load complaint image.",
          });
        }
      }
    }

    loadImage();

    return () => {
      controller.abort();

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [selectedComplaint]);

  useEffect(() => {
    if (!selectedComplaint?.resolution_image_id) {
      return undefined;
    }

    const complaintId =
      selectedComplaint.complaint_id ?? selectedComplaint.id;
    const resolutionImagePath =
      selectedComplaint.resolution_image_url ||
      `/api/complaints/${encodeURIComponent(
        String(complaintId)
      )}/resolution-image`;
    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");
    const controller = new AbortController();
    let objectUrl;

    async function loadResolutionImage() {
      try {
        if (!token) {
          throw new Error(t("reports.sessionExpired"));
        }

        const response = await fetch(
          `${API_URL}${resolutionImagePath}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error(
            `Unable to load resolution photo (${response.status}).`
          );
        }

        const imageBlob = await response.blob();

        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(imageBlob);

          setLoadedResolutionImage({
            complaintId,
            url: objectUrl,
            error: "",
          });
        }
      } catch (imageError) {
        if (!controller.signal.aborted) {
          setLoadedResolutionImage({
            complaintId,
            url: null,
            error:
              imageError.message ||
              "Unable to load resolution photo.",
          });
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
  }, [selectedComplaint, t]);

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

    return complaints.filter((complaint) => {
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

      return matchesSearch && matchesStatus;
    });
  }, [complaints, search, status]);

  // Open or close complaint details.
  function closeComplaintDetails() {
    setSelectedComplaint(null);
    setLoadedResolutionImage({
      complaintId: null,
      url: null,
      error: "",
    });
  }

  function toggleComplaintDetails(complaint) {
    if (
      selectedComplaint &&
      getId(selectedComplaint) === getId(complaint)
    ) {
      closeComplaintDetails();
      return;
    }

    setLoadedResolutionImage({
      complaintId: getId(complaint),
      url: null,
      error: "",
    });
    setSelectedComplaint(complaint);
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
                    const isSelected =
                      selectedComplaint &&
                      getId(selectedComplaint) === getId(complaint);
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
                      <Fragment key={getId(complaint) || index}>
                        <tr>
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
                              onClick={() =>
                                toggleComplaintDetails(complaint)
                              }
                              aria-expanded={Boolean(isSelected)}
                            >
                              {isSelected
                                ? t("reports.hideDetails")
                                : t("reports.viewDetails")}
                            </button>
                          </td>
                        </tr>

                        {isSelected && (
                          <tr className="citizen-complaint-details-row">
                            <td colSpan={5}>
                              <section
                                className="citizen-complaint-details"
                                aria-live="polite"
                                aria-labelledby="complaint-details-heading"
                              >
                                <div className="citizen-complaint-details-heading">
                                  <div>
                                    <span className="citizen-eyebrow">
                                      {t("reports.details")}
                                    </span>

                                    <h3 id="complaint-details-heading">
                                      {getDisplayComplaintCode(
                                        selectedComplaint,
                                        t
                                      )}
                                    </h3>
                                  </div>

                                  <div className="citizen-details-actions">
                                    <span
                                      className={`citizen-status-badge status-${getStatus(
                                        selectedComplaint
                                      ).replace(/\s+/g, "-")}`}
                                    >
                                      {selectedComplaint.status ||
                                        t("reports.pending")}
                                    </span>
                                    <button
                                      className="citizen-view-btn"
                                      onClick={closeComplaintDetails}
                                    >
                                      {t("reports.closeDetails")}
                                    </button>
                                  </div>
                                </div>

                                <div className="citizen-complaint-details-grid">
                                  <div>
                                    <span>{t("reports.issueCategory")}</span>
                                    <p>{getIssue(selectedComplaint)}</p>
                                  </div>
                                  <div>
                                    <span>{t("reports.priority")}</span>
                                    <p>
                                      <strong
                                        className={`citizen-priority-badge priority-${String(
                                          selectedComplaint.priority || "medium"
                                        ).toLowerCase()}`}
                                      >
                                        {selectedComplaint.priority ||
                                          t("common.notSpecified")}
                                      </strong>
                                    </p>
                                  </div>
                                  <div>
                                    <span>{t("reports.severity")}</span>
                                    <p>
                                      {selectedComplaint.severity ||
                                        t("common.notSpecified")}
                                    </p>
                                  </div>
                                  <div>
                                    <span>{t("reports.roadType")}</span>
                                    <p>
                                      {selectedComplaint.road_type ||
                                        t("reports.roadUnavailable")}
                                    </p>
                                  </div>
                                  {getVisibleDescription(selectedComplaint) && (
                                    <div>
                                      <span>{t("reports.description")}</span>
                                      <p>{getVisibleDescription(selectedComplaint)}</p>
                                    </div>
                                  )}

                                  <div>
                                    <span>{t("reports.location")}</span>
                                    <p>{getLocation(selectedComplaint)}</p>
                                  </div>

                                  <div>
                                    <span>{t("reports.dateSubmitted")}</span>
                                    <p>
                                      {formatDate(getDate(selectedComplaint))}
                                    </p>
                                  </div>
                                  <div>
                                    <span>{t("reports.assignment")}</span>
                                    <p>
                                      {getAssignmentStatus(
                                        selectedComplaint,
                                        t
                                      )}
                                    </p>
                                  </div>
                                  {selectedComplaint.assignment_reason && (
                                    <div>
                                      <span>
                                        {t("reports.assignmentUpdate")}
                                      </span>
                                      <p>
                                        {selectedComplaint.assignment_reason}
                                      </p>
                                    </div>
                                  )}
                                  {selectedComplaint.assigned_officer_name && (
                                    <div>
                                      <span>
                                        {t("reports.assignedOfficer")}
                                      </span>
                                      <p>
                                        {selectedComplaint.assigned_officer_name}
                                      </p>
                                    </div>
                                  )}
                                </div>

                                <div className="citizen-complaint-details-photo">
                                  <h4>{t("reports.complaintPhoto")}</h4>

                                  {selectedComplaint.image_id &&
                                  loadedImage.complaintId ===
                                    getId(selectedComplaint) &&
                                  loadedImage.url ? (
                                    <img
                                      src={loadedImage.url}
                                      alt={t("reports.photoFor", {
                                        complaint: getDisplayComplaintCode(
                                          selectedComplaint,
                                          t
                                        ),
                                      })}
                                    />
                                  ) : selectedComplaint.image_url ? (
                                    <img
                                      src={selectedComplaint.image_url}
                                      alt={t("reports.photoFor", {
                                        complaint: getDisplayComplaintCode(
                                          selectedComplaint,
                                          t
                                        ),
                                      })}
                                    />
                                  ) : loadedImage.complaintId ===
                                      getId(selectedComplaint) &&
                                    loadedImage.error ? (
                                    <p className="citizen-error" role="alert">
                                      {translateKnownMessage(
                                        loadedImage.error,
                                        t
                                      )}
                                    </p>
                                  ) : selectedComplaint.image_id ? (
                                    <p>{t("reports.loadingPhoto")}</p>
                                  ) : (
                                    <p>{t("reports.photoUnavailable")}</p>
                                  )}
                                </div>

                                {(selectedComplaint.resolution_image_id ||
                                  getStatus(selectedComplaint) ===
                                    "resolved") && (
                                  <div className="citizen-complaint-details-photo">
                                    <h4>
                                      {t("reports.resolutionProofPhoto")}
                                    </h4>

                                    {selectedComplaint.resolution_image_id ? (
                                      <>
                                        {selectedComplaint.resolution_date &&
                                          formatDate(
                                            selectedComplaint.resolution_date
                                          ) !== "—" && (
                                            <p>
                                              {t(
                                                "reports.resolutionPhotoUploadedOn",
                                                {
                                                  date: formatDate(
                                                    selectedComplaint.resolution_date
                                                  ),
                                                }
                                              )}
                                            </p>
                                          )}
                                        {selectedComplaint.assigned_officer_name && (
                                          <p>
                                            {t(
                                              "reports.resolutionPhotoUploadedBy",
                                              {
                                                name: selectedComplaint.assigned_officer_name,
                                              }
                                            )}
                                          </p>
                                        )}
                                        {loadedResolutionImage.complaintId ===
                                          getId(selectedComplaint) &&
                                        loadedResolutionImage.url ? (
                                          <img
                                            src={loadedResolutionImage.url}
                                            alt={t(
                                              "reports.resolutionProofPhoto"
                                            )}
                                          />
                                        ) : loadedResolutionImage.complaintId ===
                                            getId(selectedComplaint) &&
                                          loadedResolutionImage.error ? (
                                          <p
                                            className="citizen-error"
                                            role="alert"
                                          >
                                            {translateKnownMessage(
                                              loadedResolutionImage.error,
                                              t
                                            )}
                                          </p>
                                        ) : (
                                          <p>
                                            {t(
                                              "reports.loadingResolutionPhoto"
                                            )}
                                          </p>
                                        )}
                                      </>
                                    ) : (
                                      <p>
                                        {t(
                                          "reports.resolutionPhotoNotUploaded"
                                        )}
                                      </p>
                                    )}
                                  </div>
                                )}
                              </section>
                            </td>
                          </tr>
                        )}
                      </Fragment>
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