
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import "./MyReports.css";

const API_URL = "http://127.0.0.1:8000";

function MyReports() {
  const navigate = useNavigate();

  const [complaints, setComplaints] = useState([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  // Fetch complaints belonging to the logged-in citizen
  async function loadReports(signal) {
    try {
      setLoading(true);
      setError("");

      const token = localStorage.getItem("token");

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

      const records = Array.isArray(data)
        ? data
        : data.complaints;

      if (!Array.isArray(records)) {
        throw new Error("Invalid complaint data received.");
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
  }

  useEffect(() => {
    const controller = new AbortController();

    loadReports(controller.signal);

    return () => controller.abort();
  }, []);

  // Get complaint status
  function getStatus(complaint) {
    return String(complaint.status || "Pending")
      .trim()
      .toLowerCase();
  }

  // Get complaint ID
  function getId(complaint) {
    return complaint.complaint_id ?? complaint.id ?? "";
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
        getId(c),
        getIssue(c),
        c.description,
        c.location,
      ].some((value) =>
        String(value ?? "").toLowerCase().includes(query)
      );

      const matchesStatus =
        status === "All" ||
        getStatus(c) === status.toLowerCase();

      return matchesSearch && matchesStatus;
    });
  }, [complaints, search, status]);

  // Open complaint tracking
  function openTracking(complaint) {
    const id = getId(complaint);

    if (!id) return;

    navigate(
      `/complaint-tracking/${encodeURIComponent(id)}`
    );
  }

  return (
    <div className="dashboard-layout">

      {/* Reusable Dashboard Sidebar */}
      <Sidebar />

      {/* Main Page Content */}
      <main className="citizen-reports-main">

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

                <button
                  onClick={() => {
                    const controller = new AbortController();
                    loadReports(controller.signal);
                  }}
                >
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
                            {getId(c) || "—"}
                          </strong>
                        </td>

                        <td>
                          <strong>{getIssue(c)}</strong>

                          <span className="citizen-table-subtitle">
                            {c.location ||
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
                            {c.status || "Pending"}
                          </span>
                        </td>

                        <td>
                          <button
                            className="citizen-view-btn"
                            onClick={() => openTracking(c)}
                          >
                            View Details →
                          </button>
                        </td>

                      </tr>

                    ))}
                  </tbody>

                </table>

              </div>

            )}

          </section>

          {/* Footer */}
          <footer className="citizen-footer">
            CivicConnect · Making communities better, together.
          </footer>

        </div>
      </main>
    </div>
  );
}

export default MyReports;
