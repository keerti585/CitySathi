
import { useState, useEffect } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import civicconnectLogo from "../assets/civicconnect-logo.jpeg";
import "../pages/Dashboard.css";

const USER_UPDATED_EVENT = "citysathi:user-updated";

function getStoredCitizenName() {
  try {
    const user = JSON.parse(localStorage.getItem("user") || "null");
    const name = [user?.full_name, user?.name].find(
      (value) => typeof value === "string" && value.trim()
    );

    return name?.trim() || "";
  } catch {
    return "Citizen";
  }
}

function Sidebar() {
  const navigate = useNavigate();
  const location = useLocation();
  const { t } = useTranslation();

  const [menuOpen, setMenuOpen] = useState(false);
  const [citizenName, setCitizenName] = useState(getStoredCitizenName);

  const navItems = [
    { labelKey: "common.dashboard", icon: "⌂", path: "/dashboard" },
    { labelKey: "common.reportNewIssue", icon: "＋", path: "/complaint" },
    { labelKey: "common.myReports", icon: "▤", path: "/my-reports" },
    { label: "Community Issues", labelKey: null, icon: "◎", path: "/community-issues" },
    { labelKey: "common.emergency", icon: "🚨", path: "/emergency" },
    { labelKey: "common.notifications", icon: "♧", path: "/notifications" },
    { labelKey: "common.profileSettings", icon: "⚙", path: "/profile" },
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
    setCitizenName("");
    window.dispatchEvent(new Event(USER_UPDATED_EVENT));
    setMenuOpen(false);
    navigate("/login");
  };

  return (
    <>
      {/* Mobile hamburger button */}
      <button
        type="button"
        className="mobile-menu-toggle"
        onClick={() => setMenuOpen(!menuOpen)}
        aria-label={menuOpen ? t("sidebar.closeMenu") : t("sidebar.openMenu")}
        aria-expanded={menuOpen}
        aria-controls="citizen-sidebar"
      >
        {menuOpen ? "✕" : "☰"}
      </button>

      {/* Mobile overlay */}
      {menuOpen && (
        <button
          className="mobile-sidebar-overlay"
          onClick={() => setMenuOpen(false)}
          aria-label={t("sidebar.closeMenu")}
        />
      )}

      <aside
        id="citizen-sidebar"
        className={`sidebar ${menuOpen ? "mobile-sidebar-open" : ""}`}
      >
        <div className="brand">
          <img
            src={civicconnectLogo}
            alt="CitySathi logo"
            className="brand-logo"
          />
        </div>

        <nav className="sidebar-nav">
          <p className="nav-heading">{t("common.mainMenu")}</p>

          {navItems.map((item) => (
            <button
              key={item.path}
              className={`nav-link ${
                location.pathname === item.path ? "active" : ""
              }`}
              onClick={() => navigate(item.path)}
            >
              <span>{item.icon}</span>
              {item.labelKey ? t(item.labelKey) : item.label}
            </button>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <button
            className="nav-link logout-link"
            onClick={handleLogout}
          >
            <span>↪</span> {t("common.logout")}
          </button>

          <div className="sidebar-footer">
            <div className="profile-avatar">
              {citizenName.charAt(0).toUpperCase() || "C"}
            </div>
            <div className="profile-info">
              <strong>{citizenName || t("common.citizen")}</strong>
              <span>{t("common.communityMember")}</span>
            </div>
          </div>
        </div>
      </aside>
    </>
  );
}

export default Sidebar;
