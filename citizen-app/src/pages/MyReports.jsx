
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import "./MyReports.css";

const API_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");

function getDisplayComplaintCode(complaint) {
  const complaintId = complaint.complaint_id ?? complaint.id ?? "";
  return complaint.complaint_code || complaintId || "—";
}

function MyReports() {
  const navigate = useNavigate();
  const location = useLocation();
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
  const [loadedImage, setLoadedImage] = useState({
    complaintId: null,
    url: null,
    error: "",
  });

  // Fetch complaints belonging to the logged-in citizen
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

      if (!response.ok) {
        throw new Error(
          `Unable to load reports (${response.status}).`
        );
      }

      const data = await response.json();

      const records = Array.isArray(data) ? data : data.complaints;

      if (!Array.isArray(records)) {
        throw new Error("Invalid complaint data received.");
      }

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
      if (err.name !== "AbortError") {
        setError(err.message || "Something went wrong.");
      }
    } finally {
      if (!signal.aborted) {
        setLoading(false);
      }
    }
  }, [navigate]);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => loadReports(controller.signal));
    return () => controller.abort();
  }, [loadReports]);

  useEffect(() => {
    if (!selectedComplaint) return undefined;

    const complaintId =
      selectedComplaint.complaint_id ?? selectedComplaint.id;
    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");
    const controller = new AbortController();

    async function loadImage() {
      try {
        if (!token) {
          throw new Error("Your session has expired. Please log in again.");
        }

        const response = await fetch(
          `${API_URL}/api/complaints/${encodeURIComponent(String(complaintId))}`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error(`Unable to load complaint image (${response.status}).`);
        }

        const complaint = await response.json();
        const imageUrl = complaint.image_data_uri || complaint.image_url || null;
        if (!controller.signal.aborted) {
          setLoadedImage({
            complaintId,
            url: imageUrl,
            error: "",
          });
        }
      } catch (imageError) {
        if (!controller.signal.aborted) {
          setLoadedImage({
            complaintId,
            url: null,
            error: imageError.message || "Unable to load complaint image.",
          });
        }
      }
    }

    loadImage();

    return () => {
      controller.abort();
    };
  }, [selectedComplaint]);

  // Get complaint status
  function getStatus(complaint) {
    const statusValue = complaint.is_duplicate
      ? complaint.grouped_status || complaint.status
      : complaint.status;
    return String(statusValue || "Pending")
      .trim()
      .toLowerCase();
  }

  // Get complaint ID
  function getId(complaint) {
    return complaint.complaint_id ?? complaint.id ?? "";
  }

  function getLocation(complaint) {
    if (complaint.address) return complaint.address;

    if (typeof complaint.location === "string") {
      return complaint.location || "Not provided";
    }

    return complaint.location?.address ?? "Not provided";
  }

  // Get issue category
  function getIssue(complaint) {
    return (
      complaint.category ??
      complaint.issue_type ??
      complaint.issueType ??
      "General Issue"
    );
  }

  // Get complaint date
  function getDate(complaint) {
    return (
      complaint.created_at ??
      complaint.createdAt ??
      complaint.timestamp
    );
  }

  // Format date
  function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    return Number.isNaN(date.getTime())
      ? "—"
      : date.toLocaleDateString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
        });
  }

  // Complaint statistics
  const pendingCount = complaints.filter((c) =>
    ["pending", "submitted"].includes(getStatus(c))
  ).length;

  const progressCount = complaints.filter((c) =>
    ["in progress", "in-progress", "assigned"].includes(
      getStatus(c)
    )
  ).length;

  const resolvedCount = complaints.filter(
    (c) => getStatus(c) === "resolved"
  ).length;

  // Search and filter complaints
  const filteredComplaints = useMemo(() => {
    const query = search.trim().toLowerCase();

    return complaints.filter((c) => {
      const matchesSearch = [
        getDisplayComplaintCode(c),
        getId(c),
        getIssue(c),
        c.description,
        getLocation(c),
      ].some((value) =>
        String(value ?? "").toLowerCase().includes(query)
      );

      const matchesStatus =
        status === "All" ||
        getStatus(c) === status.toLowerCase();

      return matchesSearch && matchesStatus;
    });
  }, [complaints, search, status]);

  // Open complaint details inside My Reports.
  function toggleComplaintDetails(complaint) {
    setSelectedComplaint((selected) =>
      getId(selected || {}) === getId(complaint) ? null : complaint
    );
  }

  // Retry loading reports
  function retryLoading() {
    const controller = new AbortController();
    loadReports(controller.signal);
  }

  return (
    <div className="citizen-reports-main">

      {/* Page Header */}
      <header className="citizen-topbar">
        <div className="citizen-page-heading">
          <h1>My Reports</h1>
          <p>
            Track your complaints and stay updated on their progress.
          </p>
        </div>

        <div className="citizen-profile">
          <div className="citizen-avatar">C</div>
          <div>
            <strong>Citizen Portal</strong>
            <span>My Account</span>
          </div>
        </div>
      </header>

      <div className="citizen-reports-content">

        {/* Welcome Section */}
        <section className="citizen-welcome">
          <div>
            <span className="citizen-eyebrow">
              CITIZEN SERVICES
            </span>

            <h2>Your voice matters.</h2>

            <p>
              View your submitted issues and follow their progress
              in one place.
            </p>
          </div>

          <button
            className="citizen-primary-btn"
            onClick={() => navigate("/complaint")}
          >
            + Report an Issue
          </button>
        </section>

        {/* Statistics */}
        <section className="citizen-stat-grid">

          <article className="citizen-stat-card">
            <div className="citizen-stat-icon total-icon">
              ▤
            </div>

            <div>
              <span>Total Complaints</span>
              <strong>{complaints.length}</strong>
              <small>All submitted reports</small>
            </div>
          </article>

          <article className="citizen-stat-card">
            <div className="citizen-stat-icon pending-icon">
              ◷
            </div>

            <div>
              <span>Pending</span>
              <strong>{pendingCount}</strong>
              <small>Awaiting action</small>
            </div>
          </article>

          <article className="citizen-stat-card">
            <div className="citizen-stat-icon progress-icon">
              ↻
            </div>

            <div>
              <span>In Progress</span>
              <strong>{progressCount}</strong>
              <small>Being addressed</small>
            </div>
          </article>

          <article className="citizen-stat-card">
            <div className="citizen-stat-icon resolved-icon">
              ✓
            </div>

            <div>
              <span>Resolved</span>
              <strong>{resolvedCount}</strong>
              <small>Successfully completed</small>
            </div>
          </article>

        </section>

        {/* Complaint History */}
        <section className="citizen-reports-panel">

          <div className="citizen-panel-heading">
            <div>
              <h2>Complaint History</h2>
              <p>
                Review and track the issues you reported.
              </p>
            </div>

            <button
              className="citizen-clear-btn"
              onClick={() => {
                setSearch("");
                setStatus("All");
              }}
            >
              Clear filters
            </button>
          </div>

          {/* Search and Status Filters */}
          <div className="citizen-filter-row">

            <label className="citizen-search">
              <span>⌕</span>

              <input
                type="search"
                placeholder="Search ID, issue or location..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
            </label>

            <label className="citizen-status-filter">
              <span>Status</span>

              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="All">All statuses</option>
                <option value="Pending">Pending</option>
                <option value="Submitted">Submitted</option>
                <option value="Assigned">Assigned</option>
                <option value="In Progress">In Progress</option>
                <option value="Resolved">Resolved</option>
                <option value="Rejected">Rejected</option>
              </select>
            </label>

          </div>

          {/* Result Count */}
          <div className="citizen-result-count">
            Showing {filteredComplaints.length} of{" "}
            {complaints.length} complaints
          </div>

          {/* Loading */}
          {loading ? (
            <div className="citizen-message">
              Loading your complaints...
            </div>

          ) : error ? (

            /* Error */
            <div className="citizen-message citizen-error">
              <p>{error}</p>

              <button onClick={retryLoading}>
                Try Again
              </button>
            </div>

          ) : filteredComplaints.length === 0 ? (

            /* Empty State */
            <div className="citizen-empty">

              <div className="citizen-empty-icon">
                ▤
              </div>

              <h3>No complaints found</h3>

              <p>
                {complaints.length === 0
                  ? "You have not submitted any complaints yet."
                  : "Try changing your search or status filter."}
              </p>

              {complaints.length === 0 && (
                <button
                  className="citizen-primary-btn"
                  onClick={() => navigate("/complaint")}
                >
                  Submit Your First Complaint
                </button>
              )}

            </div>

          ) : (

            /* Complaint Table */
            <div className="citizen-table-wrap">

              <table className="citizen-reports-table">

                <thead>
                  <tr>
                    <th>Complaint</th>
                    <th>Issue & Location</th>
                    <th>Date Submitted</th>
                    <th>Status</th>
                    <th>Action</th>
                  </tr>
                </thead>

                <tbody>
                  {filteredComplaints.map((c, index) => (

                    <tr key={getId(c) || index}>

                      <td>
                        <strong className="citizen-complaint-id">
                          {getDisplayComplaintCode(c)}
                        </strong>
                      </td>

                      <td>
                        <strong>{getIssue(c)}</strong>

                        <span className="citizen-table-subtitle">
                          {getLocation(c) ||
                            c.description ||
                            "No additional details"}
                        </span>
                      </td>

                      <td>
                        {formatDate(getDate(c))}
                      </td>

                      <td>
                        <span
                          className={`citizen-status-badge status-${getStatus(c).replace(/\s+/g, "-")}`}
                        >
                          {c.is_duplicate
                            ? `Grouped · ${c.grouped_status || c.status || "Pending"}`
                            : c.status || "Pending"}
                        </span>
                      </td>

                      <td>
                        <button
                          className="citizen-view-btn"
                          onClick={() => toggleComplaintDetails(c)}
                          aria-expanded={
                            getId(selectedComplaint || {}) === getId(c)
                          }
                        >
                          {getId(selectedComplaint || {}) === getId(c)
                            ? "Hide Details ↑"
                            : "View Details →"}
                        </button>
                      </td>

                    </tr>

                  ))}
                </tbody>

              </table>

            </div>

          )}

          {selectedComplaint && (
            <section
              className="citizen-complaint-details"
              aria-live="polite"
              aria-labelledby="complaint-details-heading"
            >
              <div className="citizen-complaint-details-heading">
                <div>
                  <span className="citizen-eyebrow">COMPLAINT DETAILS</span>
                  <h3 id="complaint-details-heading">
                    {getDisplayComplaintCode(selectedComplaint)}
                  </h3>
                </div>
                <span
                  className={`citizen-status-badge status-${getStatus(
                    selectedComplaint
                  ).replace(/\s+/g, "-")}`}
                >
                  {selectedComplaint.is_duplicate
                    ? `Grouped · ${selectedComplaint.grouped_status || selectedComplaint.status || "Pending"}`
                    : selectedComplaint.status || "Pending"}
                </span>
              </div>

              <div className="citizen-complaint-details-grid">
                <div>
                  <span>Description</span>
                  <p>{selectedComplaint.description || "No description provided."}</p>
                </div>
                <div>
                  <span>Location</span>
                  <p>{getLocation(selectedComplaint)}</p>
                </div>
                <div>
                  <span>Date submitted</span>
                  <p>{formatDate(getDate(selectedComplaint))}</p>
                </div>
                {selectedComplaint.is_duplicate && (
                  <div>
                    <span>Report grouping</span>
                    <p>
                      Your report is grouped with an existing issue. It remains
                      visible here as your individual report.
                    </p>
                  </div>
                )}
                {!selectedComplaint.is_duplicate &&
                  Number.isInteger(selectedComplaint.report_count) &&
                  selectedComplaint.report_count > 1 && (
                    <div>
                      <span>Reports for this issue</span>
                      <p>{selectedComplaint.report_count}</p>
                    </div>
                  )}
              </div>

              <div className="citizen-complaint-details-photo">
                <h4>Complaint photo</h4>
                {selectedComplaint.image_id &&
                loadedImage.complaintId === getId(selectedComplaint) &&
                loadedImage.url ? (
                  <img
                    src={loadedImage.url}
                    alt={`Photo for ${getDisplayComplaintCode(selectedComplaint)}`}
                  />
                ) : selectedComplaint.image_data_uri ? (
                  <img
                    src={selectedComplaint.image_data_uri}
                    alt={`Photo for ${getDisplayComplaintCode(selectedComplaint)}`}
                  />
                ) : selectedComplaint.image_url ? (
                  <img
                    src={selectedComplaint.image_url}
                    alt={`Photo for ${getDisplayComplaintCode(selectedComplaint)}`}
                  />
                ) : loadedImage.complaintId === getId(selectedComplaint) &&
                  loadedImage.url ? (
                  <img
                    src={loadedImage.url}
                    alt={`Photo for ${getDisplayComplaintCode(selectedComplaint)}`}
                  />
                ) : loadedImage.complaintId === getId(selectedComplaint) &&
                  loadedImage.error ? (
                  <p className="citizen-error" role="alert">
                    {loadedImage.error}
                  </p>
                ) : loadedImage.complaintId === getId(selectedComplaint) ? (
                  <p>No complaint photo available.</p>
                ) : (
                  <p>Loading complaint photo...</p>
                )}
              </div>
              <div className="citizen-complaint-details-grid">
                <div>
                  <span>Category</span>
                  <p>{getIssue(selectedComplaint)}</p>
                </div>
                <div>
                  <span>Priority</span>
                  <p>{selectedComplaint.priority || "Not specified"}</p>
                </div>
                {selectedComplaint.detected_issue && (
                  <div>
                    <span>AI-detected issue</span>
                    <p>{selectedComplaint.detected_issue}</p>
                  </div>
                )}
                {Number.isFinite(selectedComplaint.confidence) && (
                  <div>
                    <span>AI confidence</span>
                    <p>{(selectedComplaint.confidence * 100).toFixed(2)}%</p>
                  </div>
                )}
              </div>
              <button
                type="button"
                className="citizen-view-btn"
                onClick={() =>
                  navigate(
                    `/complaint-tracking/${encodeURIComponent(String(getId(selectedComplaint)))}`
                  )
                }
              >
                Track progress
              </button>
            </section>
          )}

        </section>

        {/* Footer */}
        <footer className="citizen-footer">
          CivicConnect · Making communities better, together.
        </footer>

      </div>
    </div>
  );
}

export default MyReports;
