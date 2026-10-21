import { useState } from "react";
import "./MyComplaints.css";

function MyComplaints({
  complaints,
  onViewComplaint,
  onBack,
}) {
  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [typeFilter, setTypeFilter] = useState("All");

  // --------------------------------
  // CURRENT OFFICER
  // --------------------------------

  const currentOfficerId = "OFFICER-001";
  const currentOfficerName = "Officer A";
  const currentOfficerDepartment = "Waste Management";

  // --------------------------------
  // OFFICER-SPECIFIC COMPLAINTS
  // --------------------------------

  const officerComplaints = complaints.filter(
    (complaint) =>
      complaint.assignedOfficerId === currentOfficerId
  );

  // --------------------------------
  // FILTER COMPLAINTS
  // --------------------------------

  const filteredComplaints = officerComplaints.filter(
    (complaint) => {
      const search = searchTerm.toLowerCase();

      const matchesSearch =
        complaint.id.toLowerCase().includes(search) ||
        complaint.type.toLowerCase().includes(search) ||
        complaint.location.toLowerCase().includes(search);

      const matchesStatus =
        statusFilter === "All" ||
        complaint.status === statusFilter;

      const matchesPriority =
        priorityFilter === "All" ||
        complaint.priority === priorityFilter;

      const matchesType =
        typeFilter === "All" ||
        complaint.type === typeFilter;

      return (
        matchesSearch &&
        matchesStatus &&
        matchesPriority &&
        matchesType
      );
    }
  );

  // --------------------------------
  // SUMMARY COUNTS
  // --------------------------------

  const totalAssigned = officerComplaints.length;

  const highPriorityCount = officerComplaints.filter(
    (complaint) => complaint.priority === "High"
  ).length;

  const pendingCount = officerComplaints.filter(
    (complaint) => complaint.status === "Pending"
  ).length;

  const completedCount = officerComplaints.filter(
    (complaint) => complaint.status === "Completed"
  ).length;

  return (
    <div className="my-complaints-page">

      {/* -------------------------------- */}
      {/* HEADER */}
      {/* -------------------------------- */}

      <div className="complaints-page-header">

        <div>

          <button
            className="complaints-back-btn"
            onClick={onBack}
          >
            ← Back to Dashboard
          </button>

          <h1>
            My Complaints
          </h1>

          <p>
            Complaints assigned specifically to{" "}
            <strong>{currentOfficerName}</strong>.
          </p>

        </div>

        <div className="complaints-count">

          <strong>
            {filteredComplaints.length}
          </strong>

          <span>
            Showing Complaints
          </span>

        </div>

      </div>

      {/* -------------------------------- */}
      {/* OFFICER INFORMATION */}
      {/* -------------------------------- */}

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

        <strong>
          👤 {currentOfficerName}
        </strong>

        <span style={{ marginLeft: "12px" }}>
          Department: {currentOfficerDepartment}
        </span>

        <span style={{ marginLeft: "12px" }}>
          Officer ID: {currentOfficerId}
        </span>

      </div>

      {/* -------------------------------- */}
      {/* SUMMARY CARDS */}
      {/* -------------------------------- */}

      <div className="complaint-summary">

        {/* TOTAL ASSIGNED */}

        <div className="summary-card">

          <div className="summary-icon assigned-icon">

            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >

              <rect
                x="4"
                y="4"
                width="16"
                height="16"
                rx="3"
              />

              <path d="M8 9h8M8 13h5M8 17h3" />

            </svg>

          </div>

          <div className="summary-content">

            <span>
              Total Assigned
            </span>

            <h2>
              {totalAssigned}
            </h2>

          </div>

        </div>

        {/* HIGH PRIORITY */}

        <div className="summary-card">

          <div className="summary-icon high-icon">

            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >

              <path d="M12 3l9 18H3L12 3z" />

              <path d="M12 9v5" />

              <circle
                cx="12"
                cy="17"
                r="0.8"
                fill="currentColor"
              />

            </svg>

          </div>

          <div className="summary-content">

            <span>
              High Priority
            </span>

            <h2>
              {highPriorityCount}
            </h2>

          </div>

        </div>

        {/* PENDING */}

        <div className="summary-card">

          <div className="summary-icon pending-icon">

            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
            >

              <circle
                cx="12"
                cy="12"
                r="8.5"
              />

              <path d="M12 7v5l3 2" />

            </svg>

          </div>

          <div className="summary-content">

            <span>
              Pending
            </span>

            <h2>
              {pendingCount}
            </h2>

          </div>

        </div>

        {/* COMPLETED */}

        <div className="summary-card">

          <div className="summary-icon completed-icon">

            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
            >

              <circle
                cx="12"
                cy="12"
                r="9"
              />

              <path d="M8 12l2.5 2.5L16 9" />

            </svg>

          </div>

          <div className="summary-content">

            <span>
              Completed
            </span>

            <h2>
              {completedCount}
            </h2>

          </div>

        </div>

      </div>

      {/* -------------------------------- */}
      {/* COMPLAINT TABLE CARD */}
      {/* -------------------------------- */}

      <div className="complaints-table-card">

        <div className="table-card-header">

          <div>

            <h2>
              Assigned Complaints
            </h2>

            <p>
              Complaints assigned to you by CivicConnect AI.
            </p>

          </div>

        </div>

        {/* -------------------------------- */}
        {/* SEARCH + FILTERS */}
        {/* -------------------------------- */}

        <div className="complaints-filters">

          {/* SEARCH */}

          <div className="complaints-search">

            <span>
              ⌕
            </span>

            <input
              type="text"
              placeholder="Search ID, type, location"
              value={searchTerm}
              onChange={(e) =>
                setSearchTerm(e.target.value)
              }
            />

          </div>

          {/* STATUS */}

          <select
            value={statusFilter}
            onChange={(e) =>
              setStatusFilter(e.target.value)
            }
          >

            <option value="All">
              Status: All
            </option>

            <option value="Pending">
              Status: Pending
            </option>

            <option value="In Progress">
              Status: In Progress
            </option>

            <option value="Completed">
              Status: Completed
            </option>

          </select>

          {/* PRIORITY */}

          <select
            value={priorityFilter}
            onChange={(e) =>
              setPriorityFilter(e.target.value)
            }
          >

            <option value="All">
              Priority: All
            </option>

            <option value="High">
              Priority: High
            </option>

            <option value="Medium">
              Priority: Medium
            </option>

            <option value="Low">
              Priority: Low
            </option>

          </select>

          {/* TYPE */}

          <select
            value={typeFilter}
            onChange={(e) =>
              setTypeFilter(e.target.value)
            }
          >

            <option value="All">
              Type: All
            </option>

            <option value="Garbage">
              Type: Garbage
            </option>

            <option value="Pothole">
              Type: Pothole
            </option>

            <option value="Street Light">
              Type: Street Light
            </option>

            <option value="Water Leakage">
              Type: Water Leakage
            </option>

            <option value="Road Damage">
              Type: Road Damage
            </option>

          </select>

        </div>

        {/* -------------------------------- */}
        {/* TABLE */}
        {/* -------------------------------- */}

        <div className="complaints-table-container">

          <table className="complaints-table">

            <thead>

              <tr>

                <th>
                  Complaint ID
                </th>

                <th>
                  Type
                </th>

                <th>
                  Location
                </th>

                <th>
                  Status
                </th>

                <th>
                  Priority
                </th>

                <th>
                  Date
                </th>

                <th>
                  Actions
                </th>

              </tr>

            </thead>

            <tbody>

              {filteredComplaints.length > 0 ? (

                filteredComplaints.map(
                  (complaint) => (

                    <tr key={complaint.id}>

                      <td className="complaint-id">
                        {complaint.id}
                      </td>

                      <td>
                        {complaint.type}
                      </td>

                      <td className="location-cell">
                        📍 {complaint.location}
                      </td>

                      <td>

                        <span
                          className={`complaint-status ${complaint.status
                            .toLowerCase()
                            .replace(" ", "-")}`}
                        >
                          {complaint.status}
                        </span>

                      </td>

                      <td>

                        <span
                          className={`complaint-priority ${complaint.priority.toLowerCase()}`}
                        >
                          {complaint.priority}
                        </span>

                      </td>

                      <td>
                        {complaint.date}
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

                  )
                )

              ) : (

                <tr>

                  <td
                    colSpan="7"
                    className="no-results"
                  >

                    <div>

                      <span>
                        🔍
                      </span>

                      <h3>
                        No complaints found
                      </h3>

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

        {/* -------------------------------- */}
        {/* FOOTER */}
        {/* -------------------------------- */}

        <div className="complaints-table-footer">

          Showing{" "}
          {filteredComplaints.length}{" "}
          of{" "}
          {officerComplaints.length}{" "}
          complaints

        </div>

      </div>

    </div>
  );
}

export default MyComplaints;