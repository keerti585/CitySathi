import "./AdministratorDashboard.css";
import "./AdminNotifications.css";
import { useCallback, useEffect, useState } from "react";
import { Bell, CheckCheck, RefreshCw } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import { getAdminComplaint, getUrgentComplaints } from "../../services/adminComplaintService";
import {
  getAdminNotifications,
  markAdminNotificationRead,
  markAllAdminNotificationsRead,
  markAdminNotificationUnread,
} from "../../services/adminNotificationService";

function formatTimestamp(value) {
  if (!value) return "Time unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
}

function AdminNotifications() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [items, setItems] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [urgentComplaints, setUrgentComplaints] = useState([]);
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await getAdminNotifications(100);
      setItems(result.items);
      setUnreadCount(result.unread_count);
      setError("");
    } catch (requestError) {
      setError(requestError.message || "Unable to load Administrator notifications.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    getAdminNotifications(100)
      .then((result) => {
        setItems(result.items);
        setUnreadCount(result.unread_count);
        setError("");
      })
      .catch((requestError) => setError(requestError.message || "Unable to load Administrator notifications."))
      .finally(() => setLoading(false));
    getUrgentComplaints()
      .then(setUrgentComplaints)
      .catch((requestError) => setError(requestError.message || "Unable to load urgent complaints."));
  }, [refresh]);

  async function markRead(notification) {
    try {
      if (!notification.read_at) {
        await markAdminNotificationRead(notification.id);
        await refresh();
      }
      if (notification.complaint_id) {
        setSelectedComplaint(await getAdminComplaint(notification.complaint_id));
      }
    } catch (requestError) {
      setError(requestError.message || "Unable to update the notification.");
    }
  }

  async function markAllRead() {
    try {
      await markAllAdminNotificationsRead();
      await refresh();
    } catch (requestError) {
      setError(requestError.message || "Unable to mark notifications as read.");
    }
  }

  async function toggleReadState(notification) {
    try {
      if (notification.read_at) {
        await markAdminNotificationUnread(notification.id);
      } else {
        await markAdminNotificationRead(notification.id);
      }
      await refresh();
    } catch (requestError) {
      setError(requestError.message || "Unable to update the notification.");
    }
  }

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="notifications"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      <div className="ad-main">
        <AdminHeader
          title="Notifications"
          subtitle="Administrator alerts and complaint updates."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={async (complaint) => {
            try {
              setSelectedComplaint(await getAdminComplaint(complaint.id));
            } catch (requestError) {
              setError(requestError.message || "Unable to load complaint details.");
            }
          }}
        />
        <main className="ad-content">
          <section className="ad-card an-card" aria-labelledby="an-title">
            <div className="ad-card-head">
              <div>
                <h2 id="an-title">Administrator Notifications</h2>
                <p>{unreadCount} unread</p>
              </div>
              <div className="an-actions">
                <button type="button" className="ad-secondary-btn" onClick={refresh} disabled={loading}>
                  <RefreshCw size={15} aria-hidden="true" /> Refresh
                </button>
                <button type="button" className="ad-primary-btn" onClick={markAllRead} disabled={!unreadCount}>
                  <CheckCheck size={15} aria-hidden="true" /> Mark all as read
                </button>
              </div>
            </div>
            {error && <p className="ad-error" role="alert">{error}</p>}
            {loading ? (
              <p className="an-empty" role="status">Loading notifications...</p>
            ) : items.length === 0 ? (
              <div className="an-empty">
                <Bell size={30} aria-hidden="true" />
                <h3>No notifications yet</h3>
                <p>Administrator complaint updates will appear here.</p>
              </div>
            ) : (
              <ul className="an-list">
                {items.map((item) => (
                  <li key={item.id} className={`an-item ${item.read_at ? "an-read" : "an-unread"}`}>
                    <button type="button" className="an-item-button" onClick={() => markRead(item)}>
                      <span className="an-indicator" aria-hidden="true" />
                      <span className="an-body">
                        <strong>{item.title}</strong>
                        <span>{item.message}</span>
                        <time dateTime={item.created_at || undefined}>{formatTimestamp(item.created_at)}</time>
                      </span>
                      <span className="an-type">{item.type.replaceAll("_", " ")}</span>
                    </button>
                    <button
                      type="button"
                      className="an-read-toggle"
                      onClick={(event) => {
                        event.stopPropagation();
                        toggleReadState(item);
                      }}
                    >
                      {item.read_at ? "Mark unread" : "Mark read"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </main>
      </div>
      {selectedComplaint && (
        <ComplaintDetailsModal
          complaint={selectedComplaint}
          onClose={() => setSelectedComplaint(null)}
        />
      )}
    </div>
  );
}

export default AdminNotifications;
