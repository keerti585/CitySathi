
import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import "./Dashboard.css";

function Dashboard() {
  const navigate = useNavigate();
  const [complaints, setComplaints] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadComplaints = useCallback(async (signal) => {
    try {
      setLoading(true);
      setError("");
      const token =
        localStorage.getItem("access_token") || localStorage.getItem("token");
      if (!token) throw new Error("Please sign in again to view your complaints.");
      const apiUrl =
        import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";
      const response = await fetch(
        `${apiUrl.replace(/\/+$/, "")}/api/complaints/mine`,
        { headers: { Authorization: `Bearer ${token}` }, signal }
      );
      let data;
      try {
        data = await response.json();
      } catch (parseError) {
        if (!(parseError instanceof SyntaxError)) throw parseError;
        data = null;
      }
      if (!response.ok) {
        throw new Error(
          typeof data?.detail === "string"
            ? data.detail
            : "Unable to load your complaints. Please try again."
        );
      }
      if (!Array.isArray(data)) {
        throw new Error("The server returned invalid complaint data.");
      }
      setComplaints(data);
    } catch (loadError) {
      if (loadError.name !== "AbortError") {
        setError(loadError.message || "Unable to load your complaints.");
      }
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let controller = new AbortController();
    const reload = () => {
      controller.abort();
      controller = new AbortController();
      loadComplaints(controller.signal);
    };
    reload();
    window.addEventListener("focus", reload);

    return () => {
      controller.abort();
      window.removeEventListener("focus", reload);
    };
  }, [loadComplaints]);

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
    <main className="dashboard-page">

      {/* Dashboard Header */}
      <header className="dashboard-header">

        <div>
          <p className="eyebrow">CITIZEN PORTAL</p>
          <h1>Welcome to CitySathi</h1>
          <p className="header-subtitle">
            Together, let's make our community a better place.
          </p>
        </div>

        {/* Emergency Button */}
        <button
          type="button"
          className="emergency-button"
          onClick={() => navigate("/emergency")}
        >
          <AlertTriangle size={21} strokeWidth={2.5} />
          <span>Emergency</span>
        </button>

      </header>

      {/* Single Large Banner */}
      <section className="dashboard-hero">
        <div className="hero-overlay">
          <p className="eyebrow">SMART CITY. BETTER TOMORROW.</p>

          <h2>
            Smart City.
            <span>Green City.</span>
          </h2>

          <p className="hero-description">
            Report issues, build a cleaner
            <br />
            and brighter tomorrow.
          </p>

          <button
            type="button"
            className="hero-report-button"
            onClick={() => navigate("/complaint")}
          >
            <span>＋</span> Report New Issue <span>→</span>
          </button>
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
          <div className="stat-card">
            <div className="stat-icon total-icon">▤</div>
            <div>
              <p>Total Complaints</p>
              <h3>{complaints.length}</h3>
              <span>Submitted by you</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon progress-icon">◷</div>
            <div>
              <p>In Progress</p>
              <h3>{inProgressCount}</h3>
              <span>Being addressed</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon resolved-icon">✓</div>
            <div>
              <p>Resolved</p>
              <h3>{resolvedCount}</h3>
              <span>Successfully completed</span>
            </div>
          </div>
        </div>

        {loading && <p className="stats-note" role="status">Loading your complaints...</p>}
        {error && <p className="stats-note" role="alert">{error}</p>}
      </section>

      {/* Recent Complaints */}
      <section className="recent-complaints-section">
        <div className="section-heading recent-heading">
          <div>
            <p className="eyebrow">KEEP TRACK</p>
            <h2>Recent complaints</h2>
            <p>Follow the status of issues you have reported.</p>
          </div>

          <button
            type="button"
            className="text-button"
            onClick={() => navigate("/my-reports")}
          >
            View all <span>→</span>
          </button>
        </div>

        {loading ? (
          <div className="empty-complaints" role="status">
            Loading your recent complaints...
          </div>
        ) : error ? (
          <div className="empty-complaints" role="alert">
            <p>{error}</p>
            <button type="button" onClick={() => loadComplaints()}>
              Try again
            </button>
          </div>
        ) : recentComplaints.length === 0 ? (
          <div className="empty-complaints">
            <div className="empty-icon">▤</div>
            <h3>No complaints to display yet</h3>
            <p>
              When you report an issue, you can track it here.
            </p>
            <button
              type="button"
              onClick={() => navigate("/complaint")}
            >
              Report your first issue
            </button>
          </div>
        ) : (
          <div className="recent-complaints-list">
            {recentComplaints.map((complaint, index) => (
              <div
                className="recent-complaint-item"
                key={complaint.complaint_id || complaint.id || index}
              >
                <div className="recent-complaint-icon">▤</div>

                <div className="recent-complaint-details">
                  <h3>{complaint.category || complaint.issueType || "General Issue"}</h3>
                  <p>{complaint.complaint_id || complaint.id || "Complaint"}</p>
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
        <strong>CivicConnect</strong>
        <span>Report · Track · Transform</span>
      </footer>

    </main>
  );
}

export default Dashboard;
