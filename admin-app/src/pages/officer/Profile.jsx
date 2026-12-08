import "./Profile.css";

function getStoredOfficer() {
  try {
    const stored =
      localStorage.getItem("officerData") ||
      sessionStorage.getItem("officerData");

    return stored ? JSON.parse(stored) : {};
  } catch (error) {
    console.error("Unable to read officer details:", error);
    return {};
  }
}

function normalizeDepartment(department) {
  const value = String(department || "").trim().toLowerCase();
  const departmentNames = {
    sanitation: "Sanitation",
    "waste management": "Sanitation",
    garbage: "Sanitation",
    "garbage management": "Sanitation",
    "roads & infrastructure": "PWD",
    pwd: "PWD",
    electrical: "Streetlight",
    streetlight: "Streetlight",
  };

  return departmentNames[value] || department || "—";
}

function Profile({
  onBack,
  officerData,
  currentOfficerName,
  currentOfficerId,
  currentOfficerDepartment,
  currentOfficerRegion,
}) {
  const storedOfficer = officerData || getStoredOfficer();

  const officer = {
    name:
      currentOfficerName ||
      storedOfficer.name ||
      storedOfficer.officerName ||
      "Officer",

    officerId:
      currentOfficerId ||
      storedOfficer.officerId ||
      storedOfficer.officer_id ||
      storedOfficer.id ||
      "—",

    department: normalizeDepartment(
      currentOfficerDepartment ||
      storedOfficer.assignedDepartment ||
      storedOfficer.department ||
      storedOfficer.department_name
    ),

    email:
      storedOfficer.email ||
      "officera@civicconnect.com",

    phone:
      storedOfficer.phone ||
      "+91 98765 43210",

    assignedArea:
      currentOfficerRegion ||
      storedOfficer.assignedRegion ||
      storedOfficer.region ||
      storedOfficer.assignedArea ||
      storedOfficer.region_name ||
      "—",

    status:
      storedOfficer.status ||
      "Active",
  };

  return (
    <div className="profile-page">

      {/* Profile Header */}
      <div className="profile-header">
        <button
          className="profile-back-btn"
          onClick={onBack}
        >
          ← Back to Dashboard
        </button>

        <div>
          <h1>Officer Profile</h1>
          <p>View your CivicConnect officer information.</p>
        </div>
      </div>

      {/* Main Profile Information */}
      <div className="profile-container">

        <div className="profile-main-card">
          <div className="profile-avatar">
            {officer.name.charAt(0).toUpperCase()}
          </div>

          <h2>{officer.name}</h2>

          <p className="profile-role">
            CivicConnect Officer
          </p>

          <span className="profile-status">
            ● {officer.status}
          </span>
        </div>

        {/* Officer Details */}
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
              <span>Assigned Region</span>
              <strong>{officer.assignedArea}</strong>
            </div>

            <div className="profile-info-item">
              <span>Account Status</span>
              <strong className="active-text">
                {officer.status}
              </strong>
            </div>

          </div>
        </div>
      </div>

      {/* Officer Responsibilities */}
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
              Receive complaints automatically assigned by
              CivicConnect AI based on department and location.
            </p>
          </div>

          <div className="responsibility-card">
            <div className="responsibility-icon">👷</div>

            <h3>Worker Progress Monitoring</h3>

            <p>
              Monitor AI-assigned workers and track their
              task progress.
            </p>
          </div>

          <div className="responsibility-card">
            <div className="responsibility-icon">📍</div>

            <h3>AI Map Monitoring</h3>

            <p>
              Monitor complaint locations and assigned work
              through the AI map.
            </p>
          </div>

          <div className="responsibility-card">
            <div className="responsibility-icon">✅</div>

            <h3>Complaint Resolution</h3>

            <p>
              Update complaint progress, add resolution
              remarks and submit proof after completing work.
            </p>
          </div>

        </div>
      </div>
    </div>
  );
}

export default Profile;