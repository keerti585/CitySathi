
import { useLocation, useNavigate } from "react-router-dom";
import civicconnectLogo from "../assets/civicconnect-logo.jpeg";
import "../pages/Dashboard.css";

function Sidebar() {
  const navigate = useNavigate();
  const location = useLocation();

  const navItems = [
    { label: "Dashboard", icon: "⌂", path: "/dashboard" },
    { label: "Report New Issue", icon: "＋", path: "/complaint" },
    { label: "My Reports", icon: "▤", path: "/my-reports" },
    { label: "Track Complaint", icon: "◎", path: "/track-complaint" },
    { label: "Notifications", icon: "♧", path: "/notifications" },
    { label: "Profile & Settings", icon: "⚙", path: "/profile" },
  ];

  return (
    <aside className="sidebar">
      <div className="brand">
        <img
          src={civicconnectLogo}
          alt="CivicConnect logo"
          className="brand-logo"
        />
      </div>

      <nav className="sidebar-nav">
        <p className="nav-heading">MAIN MENU</p>

        {navItems.map((item) => (
          <button
            key={item.path}
            className={`nav-link ${
              location.pathname === item.path ? "active" : ""
            }`}
            onClick={() => navigate(item.path)}
          >
            <span>{item.icon}</span>
            {item.label}
          </button>
        ))}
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
  );
}

export default Sidebar;
