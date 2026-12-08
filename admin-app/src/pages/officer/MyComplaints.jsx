import { useState } from "react";
import "./MyComplaints.css";

// ====================================================
// FORMAT COMPLAINT DATE
// ====================================================

const formatComplaintDate = (complaint) => {
  const dateValue =
    complaint.date ||
    complaint.createdAt ||
    complaint.created_at ||
    complaint.submittedAt ||
    complaint.submitted_at ||
    complaint.createdOn ||
    complaint.timestamp;

  if (!dateValue) return "Date not available";

  const date = new Date(dateValue);

  if (Number.isNaN(date.getTime())) {
    return "Date not available";
  }

  return date.toLocaleDateString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
};

// ====================================================
// MY COMPLAINTS
// ====================================================

function MyComplaints({
  complaints = [],
  onViewComplaint,
  onBack,
  currentOfficerId = "",
  currentOfficerName = "Officer",
  currentOfficerDepartment = "Department not provided",
  currentOfficerRegion = "Region not provided",
  isLoading = false,
  errorMessage = "",
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");

  // ==================================================
  // OFFICER COMPLAINTS
  // ==================================================

  const officerComplaints = complaints.filter(
    (complaint) =>
      String(
        complaint.assignedOfficerId ||
        complaint.officerId ||
        complaint.assignedToId ||
        ""
      ) === String(currentOfficerId)
  );

  // ==================================================
  // SEARCH AND FILTER
  // ==================================================

  const filteredComplaints = officerComplaints.filter(
    (complaint) => {
      const matchesSearch = String(complaint.id || "")
        .toLowerCase()
        .includes(searchTerm.trim().toLowerCase());

      const matchesStatus =
        statusFilter === "All" ||
        complaint.status === statusFilter;

      const matchesPriority =
        priorityFilter === "All" ||
        complaint.priority === priorityFilter;

      return (
        matchesSearch &&
        matchesStatus &&
        matchesPriority
      );
    }
  );

  // ==================================================
  // RESET
  // ==================================================

  const handleReset = () => {
    setSearchTerm("");
    setStatusFilter("All");
    setPriorityFilter("All");
  };

  // ==================================================
  // SUMMARY COUNTS
  // ==================================================

  const totalAssigned = officerComplaints.length;

  const highPriorityCount = officerComplaints.filter(
    (complaint) =>
      String(complaint.priority).toLowerCase() === "high"
  ).length;

  const pendingCount = officerComplaints.filter(
    (complaint) =>
      ["pending", "assigned"].includes(String(complaint.status).toLowerCase())
  ).length;

  const completedCount = officerComplaints.filter(
    (complaint) =>
      ["completed", "resolved"].includes(
        String(complaint.status).toLowerCase()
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
            className="complaints-back-btn"
            onClick={onBack}
          >
            ← Back to Dashboard
          </button>

          <h1>My Complaints</h1>

          <p>
            Complaints assigned specifically to{" "}
            <strong>{currentOfficerName}</strong>.
          </p>
          {errorMessage && <p role="alert">{errorMessage}</p>}
        </div>

        <div className="complaints-count">
          <strong>{filteredComplaints.length}</strong>
          <span>Showing Complaints</span>
        </div>
      </div>

      {/* OFFICER INFORMATION */}

      <div
        style={{
          background: "#f0fdf4",
          border: "1px solid #bbf7d0",
          borderRadius: "12px",
          padding: "14px 18px",
          marginBottom: "20px",
          color: "#166534",
        }}
      >
        <strong>👤 {currentOfficerName}</strong>

        <span style={{ marginLeft: "12px" }}>
          Department: {currentOfficerDepartment}
        </span>

        <span style={{ marginLeft: "12px" }}>
          Region: {currentOfficerRegion}
        </span>

        <span style={{ marginLeft: "12px" }}>
          Officer ID: {currentOfficerId}
        </span>
      </div>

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
              Complaints assigned to you by CivicConnect AI.
            </p>
          </div>
        </div>

        {/* SEARCH AND FILTERS */}

        <div className="complaints-filters">

          <div className="complaints-search">
            <span>⌕</span>

            <input
              type="text"
              placeholder="Search by Complaint ID"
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
            <option value="Pending">Pending</option>
            <option value="Assigned">Assigned</option>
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
                <th>Status</th>
                <th>Priority</th>
                <th>Date</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>

              {isLoading ? (
                <tr>
                  <td colSpan="5" className="no-results">
                    Loading assigned complaints...
                  </td>
                </tr>
              ) : filteredComplaints.length > 0 ? (
                filteredComplaints.map((complaint) => (

                  <tr key={complaint.id}>

                    <td className="complaint-id">
                      {complaint.id}
                    </td>

                    <td>
                      <span
                        className={`complaint-status ${
                          String(complaint.status || "")
                            .toLowerCase()
                            .replace(" ", "-")
                        }`}
                      >
                        {complaint.status}
                      </span>
                    </td>

                    <td>
                      <span
                        className={`complaint-priority ${
                          String(complaint.priority || "")
                            .toLowerCase()
                        }`}
                      >
                        {complaint.priority}
                      </span>
                    </td>

                    <td>
                      {formatComplaintDate(complaint)}
                    </td>

                    <td>
                      <button
                        className="complaint-view-btn"
                        onClick={() =>
                          onViewComplaint(complaint)
                        }
                      >
                        👁 View
                      </button>
                    </td>

                  </tr>

                ))
              ) : (
                <tr>
                  <td
                    colSpan="5"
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

        {/* FOOTER */}

        <div className="complaints-table-footer">
          Showing {filteredComplaints.length} of{" "}
          {officerComplaints.length} complaints
        </div>

      </div>
    </div>
  );
}

export default MyComplaints;