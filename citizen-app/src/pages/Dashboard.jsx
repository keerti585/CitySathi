
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import Sidebar from "../components/Sidebar";
import "./Dashboard.css";

function Dashboard() {
  const navigate = useNavigate();
  const [complaints, setComplaints] = useState([]);

  useEffect(() => {
    function loadComplaints() {
      try {
        const saved = JSON.parse(
          localStorage.getItem("complaints") || "[]"
        );

        setComplaints(Array.isArray(saved) ? saved : []);
      } catch (error) {
        console.error("Unable to load complaints:", error);
        setComplaints([]);
      }
    }

    loadComplaints();

    window.addEventListener("focus", loadComplaints);

    return () => {
      window.removeEventListener("focus", loadComplaints);
    };
  }, []);

  function openComplaint(issueType) {
    navigate(`/complaint?type=${encodeURIComponent(issueType)}`);
  }

  const inProgressCount = complaints.filter(
    (complaint) =>
      String(complaint.status || "").toLowerCase() === "in progress"
  ).length;

  const resolvedCount = complaints.filter(
    (complaint) =>
      String(complaint.status || "").toLowerCase() === "resolved"
  ).length;

  const recentComplaints = complaints.slice(0, 3);

  return (
    <div className="dashboard-layout">

      {/* Reusable Sidebar */}
      <Sidebar />

      {/* Main Dashboard Content */}
      <main className="dashboard-main">

        {/* Dashboard Header */}
        <header className="dashboard-header">
          <div>
            <p className="eyebrow">CITIZEN PORTAL</p>

            <h1>Welcome to CivicConnect</h1>

            <p className="header-subtitle">
              Together, let's make our community a better place.
            </p>
          </div>

          <button
            className="header-report-button"
            onClick={() => navigate("/complaint")}
          >
            <span>＋</span> Report an Issue
          </button>
        </header>

        {/* Report Issue Cards */}
        <section className="report-issues-section">

          <div className="section-heading">
            <div>
              <p className="eyebrow">TAKE ACTION</p>
              <h2>What would you like to report?</h2>
            </div>
          </div>

          <div className="issue-cards">

            {/* Pothole */}
            <div className="issue-card">
              <img
                src="/images/pothole.jpg"
                alt="Damaged road with a pothole"
                className="issue-image"
              />

              <div className="issue-card-content">
                <span className="issue-category">
                  ROAD SAFETY
                </span>

                <button
                  type="button"
                  className="report-issue-button"
                  onClick={() => openComplaint("Pothole")}
                >
                  Report Pothole
                </button>
              </div>
            </div>

            {/* Garbage */}
            <div className="issue-card">
              <img
                src="/images/garbage.jpg"
                alt="Garbage that needs to be collected"
                className="issue-image"
              />

              <div className="issue-card-content">
                <span className="issue-category">
                  CLEANLINESS
                </span>

                <button
                  type="button"
                  className="report-issue-button"
                  onClick={() => openComplaint("Garbage")}
                >
                  Report Garbage
                </button>
              </div>
            </div>

            {/* Streetlight */}
            <div className="issue-card">
              <img
                src="/images/streetlight.jpg"
                alt="Streetlight illuminating a road"
                className="issue-image"
              />

              <div className="issue-card-content">
                <span className="issue-category">
                  PUBLIC SAFETY
                </span>

                <button
                  type="button"
                  className="report-issue-button"
                  onClick={() => openComplaint("Streetlight")}
                >
                  Report Streetlight
                </button>
              </div>
            </div>

          </div>
        </section>

        {/* Complaint Statistics */}
        <section className="stats-section">

          <div className="section-heading">
            <div>
              <p className="eyebrow">YOUR ACTIVITY</p>
              <h2>Your complaint overview</h2>
            </div>
          </div>

          <div className="stats-grid">

            {/* Total Complaints */}
            <div className="stat-card">
              <div className="stat-icon total-icon">▤</div>

              <div>
                <p>Total Complaints</p>
                <h3>{complaints.length}</h3>
                <span>Submitted by you</span>
              </div>
            </div>

            {/* In Progress */}
            <div className="stat-card">
              <div className="stat-icon progress-icon">◷</div>

              <div>
                <p>In Progress</p>
                <h3>{inProgressCount}</h3>
                <span>Being addressed</span>
              </div>
            </div>

            {/* Resolved */}
            <div className="stat-card">
              <div className="stat-icon resolved-icon">✓</div>

              <div>
                <p>Resolved</p>
                <h3>{resolvedCount}</h3>
                <span>Successfully completed</span>
              </div>
            </div>

          </div>

          <p className="stats-note">
            Statistics are based on complaints saved in this browser.
          </p>

        </section>

        {/* Recent Complaints */}
        <section className="recent-complaints-section">

          <div className="section-heading recent-heading">
            <div>
              <p className="eyebrow">KEEP TRACK</p>

              <h2>Recent complaints</h2>

              <p>
                Follow the status of issues you have reported.
              </p>
            </div>

            <button
              className="text-button"
              onClick={() => navigate("/my-reports")}
            >
              View all <span>→</span>
            </button>
          </div>

          {recentComplaints.length === 0 ? (

            <div className="empty-complaints">
              <div className="empty-icon">▤</div>

              <h3>No complaints to display yet</h3>

              <p>
                When you report an issue, you can track it here.
              </p>

              <button onClick={() => navigate("/complaint")}>
                Report your first issue
              </button>
            </div>

          ) : (

            <div className="recent-complaints-list">

              {recentComplaints.map((complaint) => (

                <div
                  className="recent-complaint-item"
                  key={complaint.id}
                >
                  <div>
                    <h3>
                      {complaint.issueType || "General Issue"}
                    </h3>

                    <p>{complaint.id}</p>

                    <p>
                      {complaint.location || "Location not specified"}
                    </p>
                  </div>

                  <span
                    className={
                      "report-status " +
                      String(complaint.status || "Pending")
                        .toLowerCase()
                        .replace(/\s+/g, "-")
                    }
                  >
                    {complaint.status || "Pending"}
                  </span>

                </div>

              ))}

            </div>

          )}

        </section>

        {/* Footer */}
        <footer className="dashboard-footer">
          <span>CivicConnect</span>
          <span>Report · Track · Transform</span>
        </footer>

      </main>
    </div>
  );
}

export default Dashboard;
