
import { useEffect, useState } from "react";
import { getComplaintImage } from "../../services/complaintService";
import "./MyComplaints.css";

const normalizeText = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]/g, " ")
    .replace(/\s+/g, " ");

function CivicIssueImage({ issue }) {
  const [loadedImage, setLoadedImage] = useState({ key: "", url: "" });
  const [failedImageKey, setFailedImageKey] = useState("");
  const imageKey = `${issue.canonicalComplaintId || ""}|${issue.imageUrl || ""}`;

  useEffect(() => {
    let active = true;
    let objectUrl = "";
    if (!issue.canonicalComplaintId || !issue.imageUrl) {
      return () => {
        active = false;
      };
    }

    getComplaintImage(
      "officer",
      issue.canonicalComplaintId,
      issue.imageUrl
    )
      .then((image) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(image);
      setLoadedImage({ key: imageKey, url: objectUrl });
      })
    .catch(() => {
      if (active) setFailedImageKey(imageKey);
    });

    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [imageKey, issue.canonicalComplaintId, issue.imageUrl]);

  const imageUrl = loadedImage.key === imageKey ? loadedImage.url : "";
  return imageUrl ? (
    <img
      className="civic-issue-thumbnail"
      src={imageUrl}
      alt={`Original image for ${issue.id}`}
    />
  ) : (
    <span className="civic-issue-thumbnail-fallback">
      {failedImageKey === imageKey ? "Unavailable" : "No image"}
    </span>
  );
}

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
                <th>Issue / Complaint ID</th>
                <th>Image</th>
                <th>Issue Type</th>
                <th>Description</th>
                <th>Region / Locality</th>
                <th>Status</th>
                <th>Priority</th>
                <th>Related Reports</th>
                <th>Citizens Supporting</th>
                <th>Assigned On</th>
                <th>Actions</th>
              </tr>
            </thead>

            <tbody>

              {complaintsLoading ? (
                <tr>
                  <td colSpan="11" className="no-results">
                    Loading assigned complaints...
                  </td>
                </tr>
              ) : filteredCivicIssues.length > 0 ? (
                filteredCivicIssues.map((issue) => (

                  <tr key={issue.id}>

                    <td className="complaint-id">
                      {issue.id || issue.issueCode}
                      {issue.primaryComplaintId
                        ? ` / ${issue.primaryComplaintId}`
                        : ""}
                    </td>

                    <td>
                      <CivicIssueImage issue={issue} />
                    </td>

                    <td>{issue.type || issue.category || "Not provided"}</td>

                    <td
                      className="issue-description-cell"
                      title={issue.description || ""}
                    >
                      {issue.description || "No description provided"}
                    </td>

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

                    <td className="report-count-cell">
                      {Number(issue.reportCount ?? issue.report_count ?? 1)}
                    </td>

                    <td className="report-count-cell support-count-cell">
                      {Number(issue.supportCount ?? issue.support_count ?? 0)}
                    </td>

                    <td>
                      {issue.assignedAt
                        ? new Date(issue.assignedAt).toLocaleDateString("en-IN")
                        : "—"}
                    </td>

                    <td>
                      <button
                        type="button"
                        className="complaint-view-btn"
                        onClick={() =>
                          onViewCivicIssue?.(issue)
                        }
                      >
                        👁 View Details
                      </button>
                    </td>

                  </tr>

                ))
              ) : (
                <tr>
                  <td
                    colSpan="11"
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
          Showing {filteredCivicIssues.length} of{" "}
          {officerCivicIssues.length} complaints
        </div>

      </div>
    </div>
  );
}

export default MyComplaints;
