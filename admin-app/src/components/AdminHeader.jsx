import "../pages/admin/AdministratorDashboard.css";
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, ChevronDown, Menu } from "lucide-react";
import { useActivity } from "../data/complaintStore";
import {
  ADMIN_ROLE,
  endAdminSession,
  useSettings,
} from "../data/settingsStore";
import { clearAuthoritySession } from "../services/auth";

function AdminHeader({
  title,
  subtitle,
  sidebarOpen,
  onMenuClick,
  urgentAlerts,
  onSelectComplaint,
}) {
  const navigate = useNavigate();
  const settings = useSettings();
  const activity = useActivity();

  const [notifOpen, setNotifOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);

  const notifRef = useRef(null);
  const profileRef = useRef(null);

  useEffect(() => {
    function handleClickOutside(event) {
      if (notifRef.current && !notifRef.current.contains(event.target)) {
        setNotifOpen(false);
      }

      if (profileRef.current && !profileRef.current.contains(event.target)) {
        setProfileOpen(false);
      }
    }

    function handleKey(event) {
      if (event.key === "Escape") {
        setNotifOpen(false);
        setProfileOpen(false);
      }
    }

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKey);

    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, []);

  /* Bell content follows notification preferences saved in Settings. */
  const {
    highPriorityAlerts,
    assignmentUpdates,
    statusUpdates,
  } = settings.notifications;

  const alerts = highPriorityAlerts ? urgentAlerts : [];

  const updates = activity
    .filter((item) =>
      item.kind === "assignment" ? assignmentUpdates : statusUpdates
    )
    .slice(0, 5);

  const adminName = settings.profile.name;
  const initial = (adminName.trim().charAt(0) || "A").toUpperCase();

  function handleLogout() {
    setProfileOpen(false);

    for (const storage of [window.localStorage, window.sessionStorage]) {
      storage.removeItem("adminAccessToken");
      storage.removeItem("adminTokenType");
    }

    clearAuthoritySession();
    endAdminSession();

    navigate("/admin/login", { replace: true });
  }

  return (
    <header className="ad-header">
      <div className="ad-header-left">
        {!sidebarOpen && (
          <button
            type="button"
            className="ad-icon-btn ad-menu-btn"
            onClick={onMenuClick}
            aria-label="Open navigation menu"
            aria-controls="admin-navigation-sidebar"
            title="Open navigation"
          >
            <Menu size={20} />
          </button>
        )}

        <div>
          <h1 className="ad-welcome">{title}</h1>
          <p className="ad-subtitle">{subtitle}</p>
        </div>
      </div>

      <div className="ad-header-right">
        <div className="ad-dropdown-wrap" ref={notifRef}>
          <button
            type="button"
            className="ad-icon-btn ad-bell"
            onClick={() => {
              setNotifOpen((open) => !open);
              setProfileOpen(false);
            }}
            aria-label={
              "Notifications, " +
              alerts.length +
              " urgent" +
              (updates.length
                ? ", " + updates.length + " recent updates"
                : "")
            }
            aria-expanded={notifOpen}
            aria-haspopup="true"
          >
            <Bell size={18} />

            {alerts.length + updates.length > 0 && (
              <span className="ad-bell-dot" />
            )}
          </button>

          {notifOpen && (
            <div className="ad-dropdown ad-notif-menu" role="menu">
              {highPriorityAlerts && (
                <>
                  <div className="ad-dropdown-title">
                    Urgent complaints
                  </div>

                  {alerts.slice(0, 4).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      role="menuitem"
                      className="ad-dropdown-item"
                      onClick={() => {
                        onSelectComplaint(item);
                        setNotifOpen(false);
                      }}
                    >
                      <strong>{item.id}</strong>

                      <span>
                        {item.type} · {item.location}
                      </span>
                    </button>
                  ))}

                  <div className="ad-dropdown-footer">
                    {alerts.length} high-priority pending complaints
                  </div>
                </>
              )}

              {(assignmentUpdates || statusUpdates) && (
                <>
                  <div className="ad-dropdown-title">
                    Recent updates (this session)
                  </div>

                  {updates.length === 0 ? (
                    <div className="ad-dropdown-footer">
                      No assignment or status changes yet.
                    </div>
                  ) : (
                    updates.map((item) => (
                      <div
                        key={item.id}
                        className="ad-dropdown-item"
                        role="menuitem"
                        tabIndex={-1}
                      >
                        <span>{item.text}</span>
                      </div>
                    ))
                  )}
                </>
              )}

              {!highPriorityAlerts &&
                !assignmentUpdates &&
                !statusUpdates && (
                  <div className="ad-dropdown-footer">
                    All notifications are turned off. Change this in Settings.
                  </div>
                )}
            </div>
          )}
        </div>

        <div className="ad-dropdown-wrap" ref={profileRef}>
          <button
            type="button"
            className="ad-profile-btn"
            onClick={() => {
              setProfileOpen((open) => !open);
              setNotifOpen(false);
            }}
            aria-expanded={profileOpen}
            aria-haspopup="true"
            aria-label="Administrator profile menu"
          >
            <span className="ad-avatar" aria-hidden="true">
              {initial}
            </span>

            <span className="ad-profile-text">
              <strong>{adminName}</strong>
              <small>{ADMIN_ROLE}</small>
            </span>

            <ChevronDown size={14} />
          </button>

          {profileOpen && (
            <div className="ad-dropdown ad-profile-menu" role="menu">
              <button
                type="button"
                role="menuitem"
                className="ad-dropdown-item"
                onClick={() => {
                  setProfileOpen(false);
                  navigate("/admin/settings");
                }}
              >
                <strong>Profile settings</strong>
                <span>Profile, notifications and preferences</span>
              </button>

              <button
                type="button"
                role="menuitem"
                className="ad-dropdown-item"
                onClick={handleLogout}
              >
                <strong>Logout</strong>
                <span>Return to the login page</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}

export default AdminHeader;
