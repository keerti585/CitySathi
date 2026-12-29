import "./AdministratorDashboard.css";
import "./AdminNotifications.css";
import { useCallback, useEffect, useState } from "react";
import {
  Bell,
  CheckCheck,
  Clock3,
  RefreshCw,
  UserRound,
} from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import { getAdminComplaint, getUrgentComplaints } from "../../services/adminComplaintService";
import {
  getAdminNotifications,
  markAdminNotificationRead,
  markAdminNotificationUnread,
} from "../../services/adminNotificationService";

function formatTimestamp(value) {
  if (!value) return "Time unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time unavailable" : date.toLocaleString();
}

function formatDate(value) {
  if (!value) return "Unavailable";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Unavailable"
    : date.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
}

function parseLegacyDetail(message, label) {
  if (!message) return "";
  const match = String(message).match(new RegExp(`^${label}:\\s*(.+)$`, "mi"));
  return match ? match[1].trim() : "";
}

function sanitizeNotificationMessage(message) {
  if (!message) return "";
  return String(message).replace(/\s+Submitted by\b[\s\S]*$/i, "").trim();
}

function priorityClass(priority) {
  const normalized = String(priority || "").toLowerCase();
  if (normalized === "high") return "an-priority-high";
  if (normalized === "medium") return "an-priority-medium";
  if (normalized === "low") return "an-priority-low";
  return "an-priority-medium";
}

function overdueDuration(deadline, duration) {
  if (Number.isInteger(duration) && duration > 0) {
    return `${duration} Day${duration === 1 ? "" : "s"}`;
  }
  if (!deadline) return "Unavailable";
  const deadlineDate = new Date(deadline);
  if (Number.isNaN(deadlineDate.getTime())) return "Unavailable";
  const days = Math.max(
    1,
    Math.floor((Date.now() - deadlineDate.getTime()) / 86400000)
  );
  return `${days} Day${days === 1 ? "" : "s"}`;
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

  async function markAllRead() {
    try {
      await Promise.all(
        items
          .filter((item) => !item.read_at)
          .map((item) => markAdminNotificationRead(item.id))
      );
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

  async function viewComplaint(notification) {
    try {
      if (!notification.read_at) {
        await markAdminNotificationRead(notification.id);
      }
      if (notification.complaint_id) {
        setSelectedComplaint(await getAdminComplaint(notification.complaint_id));
      }
      await refresh();
    } catch (requestError) {
      setError(requestError.message || "Unable to open the complaint.");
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
                <p>High-priority and overdue complaint alerts will appear here.</p>
              </div>
            ) : (
              <ul className="an-list">
                {items.map((item) => {
                  const isOverdue = item.type === "complaint_overdue";
                  const issueCategory =
                    item.issue_category ||
                    parseLegacyDetail(item.message, "Issue Category") ||
                    "Uncategorized";
                  const department =
                    item.department ||
                    parseLegacyDetail(item.message, "Department") ||
                    "Unassigned";
                  const officer =
                    item.officer_name ||
                    parseLegacyDetail(item.message, "Assigned Officer") ||
                    "Unassigned";
                  const priority =
                    item.priority ||
                    parseLegacyDetail(item.message, "Priority") ||
                    "Medium";
                  const status =
                    item.current_status ||
                    parseLegacyDetail(item.message, "Current Status") ||
                    "Pending";
                  const submissionDate =
                    item.submission_date ||
                    parseLegacyDetail(item.message, "Submission Date");
                  const deadline =
                    item.resolution_deadline ||
                    parseLegacyDetail(item.message, "Resolution Deadline");

                  return (
                    <li
                      key={item.id}
                      className={`an-item ${item.read_at ? "an-read" : "an-unread"} ${isOverdue ? "an-overdue" : ""}`}
                    >
                      <div className="an-card-top">
                        <div className="an-title-wrap">
                          <span className="an-indicator" aria-hidden="true" />
                          <div>
                            <div className="an-title-row">
                              <h3>{item.title || "Complaint update"}</h3>
                              {isOverdue && <span className="an-overdue-badge">Overdue</span>}
                            </div>
                            <span className="an-complaint-id">
                              Complaint ID: <strong>{item.complaint_id || "Unavailable"}</strong>
                            </span>
                          </div>
                        </div>
                        <time dateTime={item.created_at || undefined}>
                          {formatTimestamp(item.created_at)}
                        </time>
                      </div>

                      {isOverdue ? (
                        <dl className="an-details-grid">
                          <div>
                            <dt>Issue Category</dt>
                            <dd>{issueCategory}</dd>
                          </div>
                          <div>
                            <dt>Department</dt>
                            <dd>{department}</dd>
                          </div>
                          <div>
                            <dt><UserRound size={13} aria-hidden="true" /> Assigned Officer</dt>
                            <dd>{officer}</dd>
                          </div>
                          <div>
                            <dt>Priority</dt>
                            <dd>
                              <span className={`an-priority ${priorityClass(priority)}`}>
                                {priority.toUpperCase()}
                              </span>
                            </dd>
                          </div>
                          <div>
                            <dt><Clock3 size={13} aria-hidden="true" /> Submission Date</dt>
                            <dd>{formatDate(submissionDate)}</dd>
                          </div>
                          <div>
                            <dt><Clock3 size={13} aria-hidden="true" /> Resolution Deadline</dt>
                            <dd>{formatDate(deadline)}</dd>
                          </div>
                          <div>
                            <dt>Current Status</dt>
                            <dd>{status}</dd>
                          </div>
                          <div>
                            <dt>Overdue Duration</dt>
                            <dd className="an-overdue-duration">
                              {overdueDuration(deadline, item.overdue_duration)}
                            </dd>
                          </div>
                        </dl>
                      ) : (
                        <p className="an-message">
                          {sanitizeNotificationMessage(item.message)}
                        </p>
                      )}

                      <div className="an-card-actions">
                        {item.complaint_id && (
                          <button
                            type="button"
                            className="an-view-btn"
                            onClick={() => viewComplaint(item)}
                          >
                            View Complaint
                          </button>
                        )}
                        <button
                          type="button"
                          className="an-read-toggle"
                          onClick={() => toggleReadState(item)}
                        >
                          {item.read_at ? "Mark unread" : "Mark as read"}
                        </button>
                      </div>
                    </li>
                  );
                })}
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
