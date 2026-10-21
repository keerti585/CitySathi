import "./Profile.css";

function Profile({ onBack }) {
  const officer = {
    name: "Officer A",
    officerId: "OFFICER-001",
    department: "Waste Management",
    email: "officera@civicconnect.com",
    phone: "+91 98765 43210",
    assignedArea: "Bagalkot",
    status: "Active",
  };

  return (
    <div className="profile-page">
      <div className="profile-header">
        <button className="profile-back-btn" onClick={onBack}>
          ← Back to Dashboard
        </button>

        <div>
          <h1>Officer Profile</h1>
          <p>View your CivicConnect officer information.</p>
        </div>
      </div>

      <div className="profile-container">
        {/* Profile Card */}
        <div className="profile-main-card">
          <div className="profile-avatar">
            {officer.name.charAt(0)}
          </div>

          <h2>{officer.name}</h2>
          <p className="profile-role">CivicConnect Officer</p>

          <span className="profile-status">
            ● {officer.status}
          </span>
        </div>

        {/* Information */}
        <div className="profile-info-card">
          <div className="profile-card-heading">
            <h2>Officer Information</h2>
            <p>Your registered officer details</p>
          </div>

          <div className="profile-info-grid">
            <div className="profile-info-item">
              <span>Officer ID</span>
              <strong>{officer.officerId}</strong>
            </div>

            <div className="profile-info-item">
              <span>Department</span>
              <strong>{officer.department}</strong>
            </div>

            <div className="profile-info-item">
              <span>Email</span>
              <strong>{officer.email}</strong>
            </div>

            <div className="profile-info-item">
              <span>Phone</span>
              <strong>{officer.phone}</strong>
            </div>

            <div className="profile-info-item">
              <span>Assigned Area</span>
              <strong>{officer.assignedArea}</strong>
            </div>

            <div className="profile-info-item">
              <span>Account Status</span>
              <strong className="active-text">{officer.status}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* Work Summary */}
      <div className="profile-summary">
        <div className="summary-title">
          <h2>Officer Responsibilities</h2>
          <p>Your role in the CivicConnect workflow</p>
        </div>

        <div className="responsibility-grid">
          <div className="responsibility-card">
            <div className="responsibility-icon">🤖</div>
            <h3>AI Assigned Complaints</h3>
            <p>
              Receive complaints automatically assigned by CivicConnect AI
              based on department and location.
            </p>
          </div>

          <div className="responsibility-card">
            <div className="responsibility-icon">👷</div>
            <h3>Worker Monitoring</h3>
            <p>
              Monitor AI-assigned workers and track their task progress.
            </p>
          </div>

          <div className="responsibility-card">
            <div className="responsibility-icon">📍</div>
            <h3>Location Monitoring</h3>
            <p>
              Monitor complaint and worker locations through the AI map.
            </p>
          </div>

          <div className="responsibility-card">
            <div className="responsibility-icon">✅</div>
            <h3>Complaint Verification</h3>
            <p>
              Verify completed work and update complaint status after
              inspection.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Profile;