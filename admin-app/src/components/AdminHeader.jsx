import "../pages/admin/AdministratorDashboard.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Bell, ChevronDown, Menu } from "lucide-react";
import { useActivity } from "../data/complaintStore";
import {
  ADMIN_ROLE,
  endAdminSession,
  hydrateSettings,
  useSettings,
} from "../data/settingsStore";
import { clearAuthoritySession } from "../services/auth";
import { getAdminNotifications, markAdminNotificationRead, markAllAdminNotificationsRead } from "../services/adminNotificationService";
import { getAdminComplaint } from "../services/adminComplaintService";
import { getAdminSettings } from "../services/adminSettingsService";
import { getCurrentAdministrator } from "../services/adminAuthService";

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
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notificationError, setNotificationError] = useState("");
  const [settingsError, setSettingsError] = useState("");
  const [authenticatedName, setAuthenticatedName] = useState("");
  const notifRef = useRef(null);
  const profileRef = useRef(null);

  const refreshNotifications = useCallback(async () => {
    try {
      const result = await getAdminNotifications(20);
      setNotifications(result.items);
      setUnreadCount(result.unread_count);
      setNotificationError("");
    } catch (requestError) {
      setNotificationError(requestError.message || "Unable to load Administrator notifications.");
    }
  }, []);

  useEffect(() => {
    let active = true;
    getAdminSettings()
      .then((result) => {
        if (active) {
          hydrateSettings(result);
          setSettingsError("");
        }
      })
      .catch((requestError) => {
        if (active) setSettingsError(requestError.message || "Unable to load Administrator profile.");
      });
    getCurrentAdministrator()
      .then((result) => {
        if (active && result.authenticated) {
          setAuthenticatedName(result.administrator.name);
        }
      })
      .catch((requestError) => {
        if (active) setSettingsError(requestError.message || "Unable to load Administrator profile.");
      });
    getAdminNotifications(20)
      .then((result) => {
        if (active) {
          setNotifications(result.items);
          setUnreadCount(result.unread_count);
          setNotificationError("");
        }
      })
      .catch((requestError) => {
        if (active) setNotificationError(requestError.message || "Unable to load Administrator notifications.");
      });
    const timer = window.setInterval(refreshNotifications, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [refreshNotifications]);

  useEffect(() => {
    function handleClickOutside(event) {
      if (notifRef.current && !notifRef.current.contains(event.target)) setNotifOpen(false);
      if (profileRef.current && !profileRef.current.contains(event.target)) setProfileOpen(false);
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

  /* Notification visibility follows the notification preferences saved in Settings. */
  const { highPriorityAlerts, assignmentUpdates, statusUpdates } = settings.notifications;
  const alerts = highPriorityAlerts ? (urgentAlerts || []) : [];
  const visibleNotifications = notifications.filter((item) =>
    item.type === "assignment_changed"
      ? assignmentUpdates
      : item.type === "status_changed"
        ? statusUpdates
        : true
  );
  const updates = activity
    .filter((item) => (item.kind === "assignment" ? assignmentUpdates : statusUpdates))
    .slice(0, 5);
  const settingsName = settings.profile.name.trim();
  const adminName =
    (settingsName && settingsName !== "Administrator" ? settingsName : "") ||
    authenticatedName ||
    settingsName ||
    "Administrator";
  const initial = (adminName.trim().charAt(0) || "A").toUpperCase();
  const headerTitle = title === "Welcome Administrator" ? `Welcome, ${adminName}` : title;

  async function markNotificationRead(notification) {
    try {
      if (!notification.read_at) {
        await markAdminNotificationRead(notification.id);
        await refreshNotifications();
      }
      if (notification.complaint_id && onSelectComplaint) {
        onSelectComplaint(await getAdminComplaint(notification.complaint_id));
      }
      setNotifOpen(false);
    } catch (requestError) {
      setNotificationError(requestError.message || "Unable to update notification.");
    }
  }

  async function markAllRead() {
    try {
      await markAllAdminNotificationsRead();
      await refreshNotifications();
    } catch (requestError) {
      setNotificationError(requestError.message || "Unable to update notifications.");
    }
  }

  function handleLogout() {
    setProfileOpen(false);

    for (const storage of [window.localStorage, window.sessionStorage]) {
      storage.removeItem("adminAccessToken");
      storage.removeItem("adminTokenType");
    }
    clearAuthoritySession();
    endAdminSession();

    // Redirect to administrator login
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
          <h1 className="ad-welcome">{headerTitle}</h1>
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
              refreshNotifications();
            }}
            aria-label={`Notifications, ${unreadCount} unread${alerts.length ? `, ${alerts.length} urgent complaints` : ""}${updates.length ? `, ${updates.length} recent updates` : ""}`}
            aria-expanded={notifOpen}
            aria-haspopup="true"
          >
            <Bell size={18} />
            {unreadCount + alerts.length + updates.length > 0 && <span className="ad-bell-dot" />}
          </button>
          {notifOpen && (
            <div className="ad-dropdown ad-notif-menu" role="menu">
              <div className="ad-dropdown-title">
                Notifications {unreadCount > 0 && <span>({unreadCount} unread)</span>}
              </div>
              {notificationError && <div className="ad-dropdown-footer" role="alert">{notificationError}</div>}
              {unreadCount > 0 && (
                <button type="button" className="ad-dropdown-footer ad-notification-action" onClick={markAllRead}>
                  Mark all as read
                </button>
              )}
              {visibleNotifications.length === 0 && !notificationError && (
                <div className="ad-dropdown-footer">No notifications yet.</div>
              )}
              {visibleNotifications.slice(0, 5).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  className={`ad-dropdown-item ${item.read_at ? "" : "ad-notification-unread"}`}
                  onClick={() => markNotificationRead(item)}
                >
                  <strong>{item.title}</strong>
                  <span>{item.message}</span>
                  <small>{item.created_at ? new Date(item.created_at).toLocaleString() : "Time unavailable"}</small>
                </button>
              ))}
              {(assignmentUpdates || statusUpdates) && (
                <>
                  <div className="ad-dropdown-title">Recent updates (this session)</div>
                  {updates.length === 0 ? (
                    <div className="ad-dropdown-footer">
                      No assignment or status changes yet.
                    </div>
                  ) : (
                    updates.map((item) => (
                      <div key={item.id} className="ad-dropdown-item" role="menuitem" tabIndex={-1}>
                        <span>{item.text}</span>
                      </div>
                    ))
                  )}
                </>
              )}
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
                        onSelectComplaint?.(item);
                        setNotifOpen(false);
                      }}
                    >
                      <strong>{item.id}</strong>
                      <span>
                        {item.type} - {item.location}
                      </span>
                    </button>
                  ))}
                  <div className="ad-dropdown-footer">
                    {alerts.length} high-priority pending complaints
                  </div>
                </>
              )}
              <button type="button" className="ad-dropdown-footer ad-notification-action" onClick={() => {
                setNotifOpen(false);
                navigate("/admin/notifications");
              }}>View all notifications</button>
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
              {settingsError && <div className="ad-dropdown-footer" role="alert">{settingsError}</div>}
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