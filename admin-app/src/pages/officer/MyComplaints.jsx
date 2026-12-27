
import { useState } from "react";
import "./MyComplaints.css";

const normalizeText = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]/g, " ")
    .replace(/\s+/g, " ");

// ====================================================
// MY COMPLAINTS
// ====================================================

function MyComplaints({
  civicIssues = [],
  onViewCivicIssue,
  onBack,
  complaintsLoading = false,
  complaintsError = "",
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");

  // ==================================================
  // ASSIGNED CIVIC ISSUES
  // ==================================================

  const officerCivicIssues = Array.isArray(civicIssues)
    ? civicIssues
    : [];

  // ==================================================
  // SEARCH AND FILTER
  // ==================================================

  const filteredCivicIssues = officerCivicIssues.filter(
    (issue) => {
      const search = searchTerm.trim().toLowerCase();
      const associatedIds = Array.isArray(issue.complaintIds)
        ? issue.complaintIds
        : [];
      const matchesSearch =
        String(issue.id || issue.issueCode || "")
          .toLowerCase()
          .includes(search) ||
        String(issue.primaryComplaintId || "")
          .toLowerCase()
          .includes(search) ||
        associatedIds.some((complaintId) =>
          String(complaintId).toLowerCase().includes(search)
        ) ||
        String(issue.type || issue.category || "")
          .toLowerCase()
          .includes(search);

      const matchesStatus =
        statusFilter === "All" ||
        normalizeText(issue.status) ===
          normalizeText(statusFilter);

      const matchesPriority =
        priorityFilter === "All" ||
        normalizeText(issue.priority) ===
          normalizeText(priorityFilter);

      return matchesSearch && matchesStatus && matchesPriority;
    }
  );

  // ==================================================
  // RESET FILTERS
  // ==================================================

  const handleReset = () => {
    setSearchTerm("");
    setStatusFilter("All");
    setPriorityFilter("All");
  };

  // ==================================================
  // SUMMARY COUNTS
  // ==================================================

  const totalAssigned = officerCivicIssues.length;

  const highPriorityCount = officerCivicIssues.filter(
    (issue) =>
      normalizeText(issue.priority) === "high"
  ).length;

  const pendingCount = officerCivicIssues.filter(
    (issue) =>
      ["pending", "new", "assigned"].includes(
        normalizeText(issue.status)
      )
  ).length;

  const completedCount = officerCivicIssues.filter(
    (issue) =>
      ["completed", "resolved"].includes(
        normalizeText(issue.status)
      )
  ).length;

  // ==================================================
  // UI
  // ==================================================

  return (
    <div className="my-complaints-page">

      {/* HEADER */}

      <div className="complaints-page-header">
        <div>
          <button
            type="button"
            className="complaints-back-btn"
            onClick={onBack}
          >
            ← Back to Dashboard
          </button>

          <h1>My Complaints</h1>
        </div>

        <div className="complaints-count">
          <strong>{filteredCivicIssues.length}</strong>
          <span>Showing Complaints</span>
        </div>
      </div>

      {/* LOADING AND ERROR */}

      {complaintsLoading && (
        <p role="status">
          Loading assigned complaints...
        </p>
      )}

      {complaintsError && (
        <p role="alert">
          Unable to load assigned complaints: {complaintsError}
        </p>
      )}

      {/* SUMMARY CARDS */}

      <div className="complaint-summary">

        <div className="summary-card">
          <div className="summary-icon assigned-icon">
            📋
          </div>

          <div className="summary-content">
            <span>Total Assigned</span>
            <h2>{totalAssigned}</h2>
          </div>
        </div>

        <div className="summary-card">
          <div className="summary-icon high-icon">
            ⚠
          </div>

          <div className="summary-content">
            <span>High Priority</span>
            <h2>{highPriorityCount}</h2>
          </div>
        </div>

        <div className="summary-card">
          <div className="summary-icon pending-icon">
            ◷
          </div>

          <div className="summary-content">
            <span>Pending</span>
            <h2>{pendingCount}</h2>
          </div>
        </div>

        <div className="summary-card">
          <div className="summary-icon completed-icon">
            ✓
          </div>

          <div className="summary-content">
            <span>Completed</span>
            <h2>{completedCount}</h2>
          </div>
        </div>

      </div>

      {/* COMPLAINT TABLE */}

      <div className="complaints-table-card">

        <div className="table-card-header">
          <div>
            <h2>Assigned Complaints</h2>

            <p>
              Issues grouped from citizen reports assigned to you.
            </p>
          </div>
        </div>

        {/* SEARCH AND FILTERS */}

        <div className="complaints-filters">

          <div className="complaints-search">
            <span>⌕</span>

            <input
              type="text"
              placeholder="Search by Complaint ID or type"
              value={searchTerm}
              onChange={(e) =>
                setSearchTerm(e.target.value)
              }
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value)
            }
          >
            <option value="All">Status: All</option>
            <option value="Assigned">Assigned</option>
            <option value="Pending">Pending</option>
            <option value="In Progress">In Progress</option>
            <option value="Completed">Completed</option>
            <option value="Resolved">Resolved</option>
          </select>

          <select
            value={priorityFilter}
            onChange={(e) =>
              setPriorityFilter(e.target.value)
            }
          >
            <option value="All">Priority: All</option>
            <option value="High">High</option>
            <option value="Medium">Medium</option>
            <option value="Low">Low</option>
          </select>

          <button
            type="button"
            className="complaints-reset-btn"
            onClick={handleReset}
          >
            ↻ Reset
          </button>

        </div>

        {/* TABLE */}

        <div className="complaints-table-container">

          <table className="complaints-table">

            <thead>
              <tr>
                <th>Complaint ID</th>
                <th>Issue Type</th>
                <th>Region / Locality</th>
                <th>Status</th>
                <th>Priority</th>
                        <th>Resolution Deadline</th>
                <th>Related Reports</th>
                <th>View Details</th>
              </tr>
            </thead>

            <tbody>

              {complaintsLoading ? (
                <tr>
                  <td colSpan="8" className="no-results">
                    Loading assigned complaints...
                  </td>
                </tr>
              ) : filteredCivicIssues.length > 0 ? (
                filteredCivicIssues.map((issue) => (

                  <tr key={issue.id}>

                    <td className="complaint-id">
                      <button
                        type="button"
                        className="complaint-id-link"
                        onClick={() =>
                          onViewCivicIssue?.(issue)
                        }
                      >
                        {issue.primaryComplaintId ||
                          (Array.isArray(issue.complaintIds)
                            ? issue.complaintIds[0]
                            : "") ||
                          "ID unavailable"}
                      </button>
                    </td>

                    <td>{issue.type || issue.category || "Not provided"}</td>

                    <td
                      className="location-cell"
                      title={`${issue.region || ""} ${issue.location || ""}`}
                    >
                      <strong>{issue.region || "Region unavailable"}</strong>
                      <span>{issue.location || "Locality unavailable"}</span>
                    </td>

                    <td>
                      <span
                        className={`complaint-status ${
                          String(issue.status || "")
                            .toLowerCase()
                            .replace(/\s+/g, "-")
                        }`}
                      >
                        {issue.status || "Unknown"}
                      </span>
                    </td>

                    <td>
                      <span
                        className={`complaint-priority ${
                          String(issue.priority || "")
                            .toLowerCase()
                        }`}
                      >
                        {issue.priority || "Not specified"}
                      </span>
                    </td>
                    <td>
                      {issue.resolutionDeadline || issue.resolution_deadline ? (
                        <span
                          className={
                            issue.isOverdue
                              ? "deadline-overdue"
                              : issue.deadlineStatus === "Due today"
                                ? "deadline-warning"
                                : "deadline-normal"
                          }
                        >
                          {issue.deadlineStatus || "Deadline available"}
                          <small>
                            {new Date(issue.resolutionDeadline || issue.resolution_deadline).toLocaleDateString("en-IN")}
                          </small>
                        </span>
                      ) : (
                        <span className="deadline-normal">Not configured</span>
                      )}
                    </td>

                    <td className="report-count-cell">
                      {Number(issue.reportCount ?? issue.report_count ?? 1)}
                    </td>

                    <td>
                      <button
                        type="button"
                        className="complaint-view-btn"
                        onClick={() =>
                          onViewCivicIssue?.(issue)
                        }
                      >
                        View Details
                      </button>
                    </td>

                  </tr>

                ))
              ) : (
                <tr>
                  <td
                    colSpan="8"
                    className="no-results"
                  >
                    <div>
                      <span>🔍</span>
                      <h3>No complaints found</h3>
                      <p>
                        Try changing your search or filters.
                      </p>
                    </div>
                  </td>
                </tr>
              )}

            </tbody>

          </table>

        </div>

        <div className="complaints-mobile-cards" aria-label="Assigned complaint cards">
          {complaintsLoading ? (
            <p className="complaints-mobile-empty">Loading assigned complaints...</p>
          ) : filteredCivicIssues.length > 0 ? (
            filteredCivicIssues.map((issue) => {
              const complaintId =
                issue.primaryComplaintId ||
                (Array.isArray(issue.complaintIds) ? issue.complaintIds[0] : "") ||
                "ID unavailable";
              const deadlineValue =
                issue.resolutionDeadline || issue.resolution_deadline;
              const deadlineStatus =
                issue.isOverdue
                  ? issue.deadlineStatus
                  : issue.deadlineStatus === "Due today"
                    ? "Due today"
                    : issue.deadlineStatus || "Deadline available";

              return (
                <article className="complaint-mobile-card" key={issue.id}>
                  <div className="complaint-mobile-card-head">
                    <div>
                      <span>Complaint ID</span>
                      <strong>{complaintId}</strong>
                    </div>
                    <span
                      className={`complaint-status ${String(issue.status || "")
                        .toLowerCase()
                        .replace(/\s+/g, "-")}`}
                    >
                      {issue.status || "Unknown"}
                    </span>
                  </div>

                  <dl className="complaint-mobile-details">
                    <div>
                      <dt>Issue Type</dt>
                      <dd>{issue.type || issue.category || "Not provided"}</dd>
                    </div>
                    <div>
                      <dt>Region / Locality</dt>
                      <dd>
                        <strong>{issue.region || "Region unavailable"}</strong>
                        <span>{issue.location || "Locality unavailable"}</span>
                      </dd>
                    </div>
                    <div>
                      <dt>Priority</dt>
                      <dd>
                        <span
                          className={`complaint-priority ${String(issue.priority || "")
                            .toLowerCase()}`}
                        >
                          {issue.priority || "Not specified"}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt>Resolution Deadline</dt>
                      <dd className={
                        issue.isOverdue
                          ? "deadline-overdue"
                          : issue.deadlineStatus === "Due today"
                            ? "deadline-warning"
                            : "deadline-normal"
                      }>
                        {deadlineValue ? (
                          <>
                            <span>{deadlineStatus}</span>
                            <small>
                              {new Date(deadlineValue).toLocaleDateString("en-IN", {
                                day: "2-digit",
                                month: "short",
                                year: "numeric",
                              })}
                            </small>
                          </>
                        ) : "Not configured"}
                      </dd>
                    </div>
                    <div>
                      <dt>Related Reports</dt>
                      <dd>{Number(issue.reportCount ?? issue.report_count ?? 1)}</dd>
                    </div>
                  </dl>

                  <button
                    type="button"
                    className="complaint-view-btn"
                    onClick={() => onViewCivicIssue?.(issue)}
                  >
                    View Details
                  </button>
                </article>
              );
            })
          ) : (
            <div className="complaints-mobile-empty">
              <h3>No complaints found</h3>
              <p>Try changing your search or filters.</p>
            </div>
          )}
        </div>

        {/* FOOTER */}

        <div className="complaints-table-footer">
          Showing {filteredCivicIssues.length} of{" "}
          {officerCivicIssues.length} complaints
        </div>

      </div>
    </div>
  );
}

export default MyComplaints;
