
import { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import civicconnectLogo from "../assets/civicconnect-logo.jpeg";
import "../pages/Dashboard.css";

const USER_UPDATED_EVENT = "citysathi:user-updated";

function getStoredCitizenName() {
  try {
    const user = JSON.parse(localStorage.getItem("user") || "null");
    const name = [user?.full_name, user?.name].find(
      (value) => typeof value === "string" && value.trim()
    );

    return name?.trim() || "Citizen";
  } catch {
    return "Citizen";
  }
}

function Sidebar() {
  const navigate = useNavigate();
  const location = useLocation();

  const [menuOpen, setMenuOpen] = useState(false);
  const [citizenName, setCitizenName] = useState(getStoredCitizenName);

  const navItems = [
    { label: "Dashboard", icon: "⌂", path: "/dashboard" },
    { label: "Report New Issue", icon: "＋", path: "/complaint" },
    { label: "My Reports", icon: "▤", path: "/my-reports" },
    { label: "Emergency", icon: "🚨", path: "/emergency" },
    { label: "Notifications", icon: "♧", path: "/notifications" },
    { label: "Profile & Settings", icon: "⚙", path: "/profile" },
  ];

  useEffect(() => {
    setMenuOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    const refreshCitizenName = () => {
      setCitizenName(getStoredCitizenName());
    };

    window.addEventListener(USER_UPDATED_EVENT, refreshCitizenName);
    window.addEventListener("storage", refreshCitizenName);

    return () => {
      window.removeEventListener(USER_UPDATED_EVENT, refreshCitizenName);
      window.removeEventListener("storage", refreshCitizenName);
    };
  }, []);

  useEffect(() => {
    const handleEscape = (e) => {
      if (e.key === "Escape") setMenuOpen(false);
    };

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, []);

  const handleLogout = () => {
    localStorage.removeItem("access_token");
    localStorage.removeItem("token");
    localStorage.removeItem("user");
    setCitizenName("Citizen");
    window.dispatchEvent(new Event(USER_UPDATED_EVENT));
    setMenuOpen(false);
    navigate("/login");
  };

  return (
    <>
      {/* Mobile hamburger button */}
      <button
        className="mobile-menu-toggle"
        onClick={() => setMenuOpen(!menuOpen)}
        aria-label={menuOpen ? "Close menu" : "Open menu"}
        aria-expanded={menuOpen}
      >
        {menuOpen ? "✕" : "☰"}
      </button>

      {/* Mobile overlay */}
      {menuOpen && (
        <button
          className="mobile-sidebar-overlay"
          onClick={() => setMenuOpen(false)}
          aria-label="Close menu"
        />
      )}

      <aside className={`sidebar ${menuOpen ? "mobile-sidebar-open" : ""}`}>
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
            onClick={handleLogout}
          >
            <span>↪</span> Logout
          </button>

          <div className="sidebar-footer">
            <div className="profile-avatar">
              {citizenName.charAt(0).toUpperCase() || "C"}
            </div>
            <div className="profile-info">
              <strong>{citizenName}</strong>
              <span>Community Member</span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

export default Sidebar;
