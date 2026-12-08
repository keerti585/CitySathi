import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import {
  Bell,
  CheckCircle,
  UserCheck,
  FileCheck,
  Clock,
  AlertCircle,
  Trash2,
  Check,
  ArrowRight,
  Inbox
} from "lucide-react";

import "./Notifications.css";

const API_URL = "http://127.0.0.1:8000";

function getToken() {
  return (
    localStorage.getItem("access_token") ||
    localStorage.getItem("token")
  );
}

async function requestNotifications(path, token, options = {}) {
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token}`,
      ...options.headers,
    },
  });

  const result = await response.json();
  if (!response.ok) {
    throw new Error(
      result.detail || `Notification request failed (${response.status}).`
    );
  }

  return result;
}

function formatTime(value) {
  if (!value) return "Date unavailable";

  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : date.toLocaleString();
}

function Notifications() {
  const navigate = useNavigate();
  const [notifications, setNotifications] = useState([]);
  const [activeFilter, setActiveFilter] = useState("All");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionError, setActionError] = useState("");
  const [pendingAction, setPendingAction] = useState("");
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function loadNotifications() {
      setLoading(true);
      setError("");
      try {
        const token = getToken();
        if (!token) {
          throw new Error("Please log in to view your notifications.");
        }

        const data = await requestNotifications(
          "/api/notifications/mine",
          token,
          { signal: controller.signal }
        );
        if (!Array.isArray(data)) {
          throw new Error("Invalid notification data received.");
        }
        setNotifications(data);
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(loadError.message || "Unable to load notifications.");
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      }
    }

    loadNotifications();
    return () => controller.abort();
  }, [reloadKey]);

  const unreadCount = notifications.filter(
    (notification) => !notification.is_read
  ).length;

  const filteredNotifications = notifications.filter((notification) => {
    if (activeFilter === "Unread") return !notification.is_read;
    if (activeFilter === "Read") return notification.is_read;
    return true;
  });

  async function markAsRead(notificationId) {
    const token = getToken();
    if (!token) {
      setActionError("Please log in to update notifications.");
      return false;
    }

    setPendingAction(notificationId);
    setActionError("");
    try {
      await requestNotifications(
        `/api/notifications/${encodeURIComponent(notificationId)}/read`,
        token,
        { method: "PATCH" }
      );
      setNotifications((previous) =>
        previous.map((notification) =>
          notification.notification_id === notificationId
            ? { ...notification, is_read: true }
            : notification
        )
      );
      return true;
    } catch (requestError) {
      setActionError(requestError.message || "Unable to update notification.");
      return false;
    } finally {
      setPendingAction("");
    }
  }

  async function markAllAsRead() {
    const token = getToken();
    if (!token) {
      setActionError("Please log in to update notifications.");
      return;
    }

    setPendingAction("all");
    setActionError("");
    try {
      await requestNotifications(
        "/api/notifications/read-all",
        token,
        { method: "PATCH" }
      );
      setNotifications((previous) =>
        previous.map((notification) => ({ ...notification, is_read: true }))
      );
    } catch (requestError) {
      setActionError(requestError.message || "Unable to update notifications.");
    } finally {
      setPendingAction("");
    }
  }

  async function deleteNotification(notificationId) {
    const token = getToken();
    if (!token) {
      setActionError("Please log in to update notifications.");
      return;
    }

    setPendingAction(notificationId);
    setActionError("");
    try {
      await requestNotifications(
        `/api/notifications/${encodeURIComponent(notificationId)}`,
        token,
        { method: "DELETE" }
      );
      setNotifications((previous) =>
        previous.filter(
          (notification) => notification.notification_id !== notificationId
        )
      );
    } catch (requestError) {
      setActionError(requestError.message || "Unable to delete notification.");
    } finally {
      setPendingAction("");
    }
  }

  async function viewComplaint(notification) {
    if (!notification.complaint_id) return;

    if (
      !notification.is_read &&
      !(await markAsRead(notification.notification_id))
    ) {
      return;
    }

    navigate("/my-reports", {
      state: { complaintId: notification.complaint_id },
    });
  }

  function getIcon(type) {
    switch (type) {
      case "resolved":
        return <CheckCircle size={22} />;
      case "assigned":
        return <UserCheck size={22} />;
      case "submitted":
        return <FileCheck size={22} />;
      case "progress":
        return <Clock size={22} />;
      case "received":
        return <Bell size={22} />;
      default:
        return <AlertCircle size={22} />;
    }
  }

  return (
    <main className="notifications-page">
      <div className="notification-header">
        <div>
          <h1>Notifications</h1>
          <p>Stay updated on your complaints and their progress.</p>
        </div>

        <button
          className="mark-all-btn"
          onClick={markAllAsRead}
          disabled={unreadCount === 0 || pendingAction !== ""}
        >
          <Check size={17} />
          Mark all as read
        </button>
      </div>

      <div className="notification-stats">
        <div className="stat-card">
          <span>Total Notifications</span>
          <h2>{notifications.length}</h2>
        </div>
        <div className="stat-card">
          <span>Unread Notifications</span>
          <h2>{unreadCount}</h2>
        </div>
        <div className="stat-card">
          <span>Read Notifications</span>
          <h2>{notifications.length - unreadCount}</h2>
        </div>
      </div>

      <div className="notification-filters">
        {["All", "Unread", "Read"].map((filter) => (
          <button
            key={filter}
            className={activeFilter === filter ? "filter-btn active" : "filter-btn"}
            onClick={() => setActiveFilter(filter)}
          >
            {filter}
            {filter === "Unread" && (
              <span className="filter-count">{unreadCount}</span>
            )}
          </button>
        ))}
      </div>

      {actionError && (
        <p className="notification-error" role="alert">
          {actionError}
        </p>
      )}

      <div className="notification-list">
        {loading ? (
          <div className="notification-message" role="status">
            Loading your notifications...
          </div>
        ) : error ? (
          <div className="notification-message notification-error" role="alert">
            <p>{error}</p>
            <button onClick={() => setReloadKey((key) => key + 1)}>
              Try Again
            </button>
          </div>
        ) : filteredNotifications.length === 0 ? (
          <div className="empty-notifications">
            <Inbox size={48} />
            <h3>No notifications found</h3>
            <p>
              {activeFilter === "Unread"
                ? "You have no unread notifications."
                : activeFilter === "Read"
                  ? "You have no read notifications."
                  : "You're all caught up! No notifications yet."}
            </p>
          </div>
        ) : (
          filteredNotifications.map((notification) => {
            const isBusy =
              pendingAction === "all" ||
              pendingAction === notification.notification_id;
            const complaintCode =
              notification.complaint_code || "Complaint ID unavailable";

            return (
              <div
                className={`notification-card ${
                  !notification.is_read ? "unread" : ""
                }`}
                key={notification.notification_id}
              >
                <div className={`notification-icon ${notification.type || ""}`}>
                  {getIcon(notification.type)}
                </div>

                <div className="notification-content">
                  <div className="notification-title-row">
                    <h3>{notification.title}</h3>
                    {!notification.is_read && (
                      <span className="unread-label">New</span>
                    )}
                  </div>

                  <p>{notification.message}</p>

                  <div className="notification-meta">
                    <span>Complaint ID: {complaintCode}</span>
                    <span className="notification-time">
                      <Clock size={13} />
                      {formatTime(notification.created_at)}
                    </span>
                  </div>

                  <div className="notification-actions">
                    {notification.complaint_id && (
                      <button
                        className="view-btn"
                        onClick={() => viewComplaint(notification)}
                        disabled={isBusy}
                      >
                        View Complaint
                        <ArrowRight size={15} />
                      </button>
                    )}

                    {!notification.is_read && (
                      <button
                        className="read-btn"
                        onClick={() =>
                          markAsRead(notification.notification_id)
                        }
                        disabled={isBusy}
                      >
                        Mark as read
                      </button>
                    )}

                    <button
                      className="delete-btn"
                      onClick={() =>
                        deleteNotification(notification.notification_id)
                      }
                      title="Delete notification"
                      aria-label="Delete notification"
                      disabled={isBusy}
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </main>
  );
}

export default Notifications;
