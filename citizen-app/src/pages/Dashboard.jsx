
import { useNavigate } from "react-router-dom";
import "./Dashboard.css";

function Dashboard() {
  const navigate = useNavigate();

  function openComplaint(issueType) {
    navigate(`/complaint?type=${encodeURIComponent(issueType)}`);
  }

  return (
    <div className="dashboard-layout">
    
      
{/* Sidebar */}
<aside className="sidebar">
  
<div className="brand">
  <img
    src="/images/civicconnect-logo.png"
    alt="CivicConnect logo"
    className="brand-logo"
  />
</div>


  <nav className="sidebar-nav">
    <p className="nav-heading">MAIN MENU</p>

    <button
      className="nav-link active"
      onClick={() => navigate("/dashboard")}
    >
      <span>⌂</span> Dashboard
    </button>

    <button
      className="nav-link"
      onClick={() => navigate("/complaint")}
    >
      <span>＋</span> Report New Issue
    </button>

    <button
      className="nav-link"
      onClick={() => navigate("/my-reports")}
    >
      <span>▤</span> My Reports
    </button>

    <button
      className="nav-link"
      onClick={() => navigate("/track-complaint")}
    >
      <span>◎</span> Track Complaint
    </button>

    <button
      className="nav-link"
      onClick={() => navigate("/notifications")}
    >
      <span>♧</span> Notifications
    </button>

    <button
      className="nav-link"
      onClick={() => navigate("/profile")}
    >
      <span>⚙</span> Profile &amp; Settings
    </button>
  </nav>

  <div className="sidebar-bottom">
    <button
      className="nav-link logout-link"
      onClick={() => {
        localStorage.removeItem("token");
        navigate("/login");
      }}
    >
      <span>↪</span> Logout
    </button>

    <div className="sidebar-footer">
      <div className="profile-avatar">C</div>
      <div className="profile-info">
        <strong>Citizen</strong>
        <span>Community Member</span>
      </div>
    </div>
  </div>
</aside>


      {/* Main content */}
      <main className="dashboard-main">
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

       

        {/* Report issue cards */}
        <section className="report-issues-section">
          <div className="section-heading">
            <div>
              <p className="eyebrow">TAKE ACTION</p>
              <h2>What would you like to report?</h2>
              <p>Select an issue to start your complaint.</p>
            </div>
          </div>

          <div className="issue-cards">
            <button
              type="button"
              className="issue-card"
              onClick={() => openComplaint("Pothole")}
            >
              <img
                src="/images/pothole.jpg"
                alt="Damaged road with a pothole"
                className="issue-image"
              />
              <div className="image-overlay">
                <div>
                  <span className="issue-category">ROAD SAFETY</span>
                  <h3>Report Pothole</h3>
                  <p>Help make roads safer.</p>
                </div>
                <span className="issue-arrow">→</span>
              </div>
            </button>

            <button
              type="button"
              className="issue-card"
              onClick={() => openComplaint("Garbage")}
            >
              <img
                src="/images/garbage.jpg"
                alt="Garbage that needs to be collected"
                className="issue-image"
              />
              <div className="image-overlay">
                <div>
                  <span className="issue-category">CLEANLINESS</span>
                  <h3>Report Garbage</h3>
                  <p>Keep our surroundings clean.</p>
                </div>
                <span className="issue-arrow">→</span>
              </div>
            </button>

            <button
              type="button"
              className="issue-card"
              onClick={() => openComplaint("Streetlight")}
            >
              <img
                src="/images/streetlight.jpg"
                alt="Streetlight illuminating a road"
                className="issue-image"
              />
              <div className="image-overlay">
                <div>
                  <span className="issue-category">PUBLIC SAFETY</span>
                  <h3>Report Streetlight</h3>
                  <p>Help keep streets illuminated.</p>
                </div>
                <span className="issue-arrow">→</span>
              </div>
            </button>
          </div>
        </section>

        {/* Complaint summary */}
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
                <h3>—</h3>
                <span>Submitted by you</span>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-icon progress-icon">◷</div>
              <div>
                <p>In Progress</p>
                <h3>—</h3>
                <span>Being addressed</span>
              </div>
            </div>

            <div className="stat-card">
              <div className="stat-icon resolved-icon">✓</div>
              <div>
                <p>Resolved</p>
                <h3>—</h3>
                <span>Successfully completed</span>
              </div>
            </div>
          </div>

          <p className="stats-note">
            Complaint statistics will appear here once connected to
            your backend.
          </p>
        </section>

        {/* Recent complaints */}
        <section className="recent-complaints-section">
          <div className="section-heading recent-heading">
            <div>
              <p className="eyebrow">KEEP TRACK</p>
              <h2>Recent complaints</h2>
              <p>Follow the status of issues you have reported.</p>
            </div>

            <button
              className="text-button"
              onClick={() => navigate("/my-complaints")}
            >
              View all <span>→</span>
            </button>
          </div>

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
        </section>

        <footer className="dashboard-footer">
          <span>CivicConnect</span>
          <span>Report · Track · Transform</span>
        </footer>
      </main>
    </div>
  );
}

export default Dashboard;
