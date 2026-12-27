import {
  useState,
  useMemo,
  memo,
  useEffect,
  useRef,
} from "react";

import { useNavigate } from "react-router-dom";
import { Menu, X } from "lucide-react";

import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
} from "react-leaflet";

import L from "leaflet";
import markerIconRetina from "leaflet/dist/images/marker-icon-2x.png";
import markerIcon from "leaflet/dist/images/marker-icon.png";
import markerShadow from "leaflet/dist/images/marker-shadow.png";

import "leaflet/dist/leaflet.css";
import "../../OfficerApp.css";

import AIMapMonitoring from "./AIMapMonitoring";
import MyComplaints from "./MyComplaints";
import ComplaintDetails from "./ComplaintDetails";
import Profile from "./Profile";

import { clearAuthoritySession } from "../../services/auth";
import { apiRequest, getOfficerToken } from "../../services/api";
import {
  getOfficerCivicIssue,
  updateOfficerComplaint,
} from "../../services/complaintService";

// ====================================================
// LEAFLET MARKER ICON
// ====================================================

delete L.Icon.Default.prototype._getIconUrl;

L.Icon.Default.mergeOptions({
  iconRetinaUrl: markerIconRetina,
  iconUrl: markerIcon,
  shadowUrl: markerShadow,
});

// ====================================================
// HELPER FUNCTIONS
// ====================================================

const readStoredOfficer = () => {
  try {
    const storedData =
      localStorage.getItem("officerData") ||
      sessionStorage.getItem("officerData");

    return storedData ? JSON.parse(storedData) : {};
  } catch (error) {
    console.error("Unable to read officer profile:", error);
    return {};
  }
};

const normalizeText = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[_-]/g, " ")
    .replace(/\s+/g, " ");

const isCompleted = (status) =>
  ["completed", "resolved"].includes(normalizeText(status));

const getComplaintRegion = (complaint) =>
  complaint.region ||
  complaint.assignedRegion ||
  complaint.area ||
  complaint.ward ||
  "";

const getComplaintType = (complaint) =>
  complaint?.issue_type ||
  complaint?.issueType ||
  complaint?.complaint_type ||
  complaint?.complaintType ||
  complaint?.category ||
  complaint?.type ||
  "Not provided";

const mapOfficerComplaint = (record) => {
  if (!record || typeof record !== "object") {
    throw new Error("Invalid complaint data received from the server.");
  }

  return {
    ...record,
    id:
      record.complaint_id ||
      record.complaintId ||
      record.id ||
      record._id ||
      "",
    mongoId:
      record._id ||
      record.mongoId ||
      record.id ||
      "",
    type: getComplaintType(record),
    location:
      record.location ||
      record.address ||
      record.location_name ||
      "Location not provided",
    status: record.status || "Pending",
    priority: record.priority || "Medium",
    civicIssueId:
      record.civicIssueId ||
      record.civic_issue_id ||
      "",
    civicIssueCode:
      record.civicIssueCode ||
      record.civic_issue_code ||
      "",
    aiImageUrl:
      record.aiImageUrl ||
      record.ai_image_url ||
      null,
    lat:
      record.lat ??
      record.latitude ??
      record.coordinates?.lat ??
      null,
    lng:
      record.lng ??
      record.longitude ??
      record.coordinates?.lng ??
      null,
  };
};

const mapOfficerCivicIssue = (record) => {
  if (!record || typeof record !== "object") {
    throw new Error("Invalid civic issue data received from the server.");
  }
  return {
    ...record,
    id: record.issueCode || record.issue_code || record.id || "",
    mongoId: record.mongoId || record._id || "",
    civicIssueCode: record.issueCode || record.issue_code || record.id || "",
    primaryComplaintId:
      record.primaryComplaintId ||
      record.primary_complaint_id ||
      (Array.isArray(record.complaintIds) ? record.complaintIds[0] : "") ||
      (Array.isArray(record.associatedComplaintIds)
        ? record.associatedComplaintIds[0]
        : "") ||
      "",
    complaintIds:
      Array.isArray(record.complaintIds)
        ? record.complaintIds
        : Array.isArray(record.associatedComplaintIds)
          ? record.associatedComplaintIds
          : [],
    type: record.type || record.category || "Not provided",
    status: record.status || "Pending",
    priority: record.priority || "Medium",
    reportCount: Number(record.reportCount ?? record.report_count ?? 1),
    supportCount: Number(record.supportCount ?? record.support_count ?? 0),
    canonicalComplaintId:
      record.canonicalComplaintId || record.canonical_complaint_id || "",
    imageUrl: record.imageUrl || record.image_url || null,
    assignedAt:
      record.assignedAt ||
      record.assigned_at ||
      record.assignedDate ||
      record.assigned_date ||
      null,
    lat: record.lat ?? record.latitude ?? null,
    lng: record.lng ?? record.longitude ?? null,
    updatedAt: record.updatedAt || record.updated_at || record.createdAt || record.created_at,
  };
};

const getComplaintTimestamp = (complaint) => {
  const resolutionDate = isCompleted(complaint.status)
    ? complaint.resolutionDate || complaint.resolution_date
    : null;
  const dateValue =
    resolutionDate ||
    complaint.statusUpdatedAt ||
    complaint.status_updated_at ||
    complaint.updatedAt ||
    complaint.updated_at ||
    complaint.date ||
    complaint.createdAt ||
    complaint.created_at ||
    complaint.timestamp;

  if (!dateValue) return null;

  const timestamp = new Date(dateValue).getTime();
  return Number.isFinite(timestamp) ? timestamp : null;
};

const formatRelativeTime = (timestamp, now) => {
  const elapsedMinutes = Math.floor((now - timestamp) / 60000);

  if (elapsedMinutes < 1) return "Just now";
  if (elapsedMinutes < 60) return `${elapsedMinutes}m ago`;

  return `${Math.floor(elapsedMinutes / 60)}h ago`;
};

// ====================================================
// LIVE DATE AND TIME
// ====================================================

const LiveDateTime = memo(function LiveDateTime() {
  const [currentDateTime, setCurrentDateTime] =
    useState(() => new Date());

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentDateTime(new Date());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  const formattedDate =
    currentDateTime.toLocaleDateString("en-IN", {
      weekday: "short",
      day: "2-digit",
      month: "short",
      year: "numeric",
    });

  const formattedTime =
    currentDateTime.toLocaleTimeString("en-IN", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: true,
    });

  return (
    <div className="date-time">
      <strong>{formattedDate}</strong>
      <span>{formattedTime}</span>
    </div>
  );
});

// ====================================================
// DASHBOARD MAP
// ====================================================

const DashboardMap = memo(function DashboardMap({
  locations,
}) {
  const defaultCenter = [16.181, 75.696];

  const center =
    locations.length > 0
      ? [Number(locations[0].lat), Number(locations[0].lng)]
      : defaultCenter;

  return (
    <div className="dashboard-map-container">
      <MapContainer
        center={center}
        zoom={14}
        scrollWheelZoom
        zoomControl
        style={{
          width: "100%",
          height: "100%",
          minHeight: "420px",
        }}
      >
        <TileLayer
          attribution="&copy; OpenStreetMap contributors"
          url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
        />

        {locations.map((complaint) => (
          <Marker
            key={complaint.id}
            position={[
              Number(complaint.lat),
              Number(complaint.lng),
            ]}
          >
            <Popup>
              <strong>{complaint.id}</strong>
              <br />
              {getComplaintType(complaint)}
              <br />
              {complaint.location}
              <br />
              <strong>Priority: {complaint.priority}</strong>
              <br />
              <strong>Status: {complaint.status}</strong>
            </Popup>
          </Marker>
        ))}
      </MapContainer>
    </div>
  );
});

// ====================================================
// SIDEBAR
// ====================================================

const Sidebar = memo(function Sidebar({
  currentPage,
  onNavigate,
  onLogout,
  isOpen,
  onClose,
}) {
  return (
    <aside
      id="officer-navigation-sidebar"
      className={`sidebar ${isOpen ? "officer-sidebar-open" : ""}`}
      aria-label="Officer navigation"
    >
      <div
        className="logo-section"
        style={{
          display: "flex",
          justifyContent: "center",
          alignItems: "center",
          padding: "15px 10px",
        }}
      >
        <img
          src="/images/civicconnect-logo.png"
          alt="CitySathi Logo"
          style={{
            width: "160px",
            height: "auto",
            objectFit: "contain",
            display: "block",
            borderRadius: "16px",
          }}
        />
      </div>

      <button
        type="button"
        className="officer-sidebar-close"
        onClick={onClose}
        aria-label="Close navigation menu"
      >
        <X size={20} />
      </button>

      <nav>
        <button
          type="button"
          className={`nav-item ${
            currentPage === "dashboard" ? "active" : ""
          }`}
          onClick={() => onNavigate("dashboard")}
          aria-current={currentPage === "dashboard" ? "page" : undefined}
        >
          <span>⌂</span>
          Dashboard
        </button>

        <button
          type="button"
          className={`nav-item ${
            currentPage === "map-monitoring" ? "active" : ""
          }`}
          onClick={() => onNavigate("map-monitoring")}
          aria-current={currentPage === "map-monitoring" ? "page" : undefined}
        >
          <span>⌖</span>
          Map Monitoring
        </button>

        <button
          type="button"
          className={`nav-item ${
            currentPage === "complaints" ||
            currentPage === "details"
              ? "active"
              : ""
          }`}
          onClick={() => onNavigate("complaints")}
          aria-current={
            currentPage === "complaints" || currentPage === "details"
              ? "page"
              : undefined
          }
        >
          <span>▤</span>
          My Complaints
        </button>

        <button
          type="button"
          className={`nav-item ${
            currentPage === "history" ? "active" : ""
          }`}
          onClick={() => onNavigate("history")}
          aria-current={currentPage === "history" ? "page" : undefined}
        >
          <span>◷</span>
          History
        </button>

        <button
          type="button"
          className={`nav-item ${
            currentPage === "profile" ? "active" : ""
          }`}
          onClick={() => onNavigate("profile")}
          aria-current={currentPage === "profile" ? "page" : undefined}
        >
          <span>●</span>
          Profile
        </button>
      </nav>

      <div className="sidebar-bottom">
        <button
          type="button"
          className="logout-btn"
          onClick={onLogout}
        >
          ↪ Logout
        </button>

        <small>Together for a Cleaner City</small>
      </div>
    </aside>
  );
});

// ====================================================
// NOTIFICATION PANEL
// ====================================================

function NotificationPanel({
  notifications,
  unreadCount,
  onMarkRead,
  onMarkAllRead,
  onClear,
  onClose,
}) {
  return (
    <div className="officer-notification-panel">
      <div className="officer-notification-header">
        <div>
          <h3>Notifications</h3>
          <p>{unreadCount} unread notifications</p>
        </div>

        <button type="button" onClick={onMarkAllRead}>
          Mark all as read
        </button>
      </div>

      <div className="officer-notification-list">
        {notifications.length > 0 ? (
          notifications.map((notification) => (
            <div
              key={notification.id}
              className={`officer-notification-item ${
                notification.read ? "read" : "unread"
              }`}
              onClick={() => onMarkRead(notification.id)}
            >
              <div className="officer-notification-icon">
                {notification.type === "priority"
                  ? "⚠️"
                  : notification.type === "assigned"
                  ? "📋"
                  : "🔔"}
              </div>

              <div className="officer-notification-content">
                <strong>{notification.title}</strong>
                <p>{notification.message}</p>

                <small>
                  {new Date(notification.time).toLocaleString(
                    "en-IN",
                    {
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    }
                  )}
                </small>
              </div>

              {!notification.read && (
                <span className="notification-unread-dot" />
              )}
            </div>
          ))
        ) : (
          <div className="officer-no-notifications">
            <span>🔔</span>
            <p>No notifications yet.</p>
          </div>
        )}
      </div>

      <div className="officer-notification-footer">
        <button type="button" onClick={onClear}>
          Clear All
        </button>

        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

// ====================================================
// MAIN OFFICER DASHBOARD
// ====================================================

function OfficerDashboard() {
  const navigate = useNavigate();

  // ==================================================
  // OFFICER PROFILE
  // ==================================================

  const [officerData, setOfficerData] = useState(
    () => readStoredOfficer()
  );

  useEffect(() => {
    const handleStorageChange = () => {
      setOfficerData(readStoredOfficer());
    };

    window.addEventListener("storage", handleStorageChange);

    return () => {
      window.removeEventListener("storage", handleStorageChange);
    };
  }, []);

  const currentOfficerId =
    officerData.officer_id ||
    officerData.officerId ||
    officerData.id ||
    officerData._id ||
    localStorage.getItem("officerId") ||
    sessionStorage.getItem("officerId") ||
    "";

  const currentOfficerName =
    officerData.name ||
    officerData.fullName ||
    officerData.officerName ||
    "Officer";

  const currentOfficerDepartment =
    officerData.department ||
    officerData.assignedDepartment ||
    officerData.department_name ||
    "";

  const currentOfficerRegion =
    officerData.region ||
    officerData.assignedRegion ||
    officerData.area ||
    officerData.ward ||
    officerData.region_name ||
    "";

  // ==================================================
  // LOGOUT
  // ==================================================

  const handleLogout = () => {
    setSidebarOpen(false);
    clearAuthoritySession();
    setOfficerData({});

    navigate("/officer/login", {
      replace: true,
    });
  };

  // ==================================================
  // PAGE STATES
  // ==================================================

  const [currentPage, setCurrentPage] = useState("dashboard");
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [selectedCivicIssue, setSelectedCivicIssue] = useState(null);

  useEffect(() => {
    if (!sidebarOpen || !window.matchMedia("(max-width: 767.98px)").matches) {
      return undefined;
    }

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        setSidebarOpen(false);
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [sidebarOpen]);

  // ==================================================
  // SEARCH AND FILTER STATES
  // ==================================================

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [activityNow, setActivityNow] = useState(() => Date.now());

  useEffect(() => {
    if (currentPage !== "dashboard") return undefined;

    const timer = setInterval(() => {
      setActivityNow(Date.now());
    }, 60_000);

    return () => clearInterval(timer);
  }, [currentPage]);

  // ==================================================
  // ASSIGNED COMPLAINT DATA
  // ==================================================

  const officerToken = getOfficerToken();

  const [complaints, setComplaints] = useState([]);
  const [civicIssues, setCivicIssues] = useState([]);
  const [complaintsLoading, setComplaintsLoading] = useState(
    () => Boolean(officerToken)
  );

  const [complaintsError, setComplaintsError] = useState(
    () =>
      officerToken
        ? ""
        : "Your Officer session is unavailable. Please sign in again."
  );

  const [complaintRetry, setComplaintRetry] = useState(0);

  useEffect(() => {
    let active = true;

    if (!officerToken) {
      return undefined;
    }

    const loadComplaints = async () => {
      setComplaintsLoading(true);
      setComplaintsError("");

      try {
        const response = await apiRequest(
          "/officers/complaints",
          { token: officerToken }
        );

        if (!Array.isArray(response?.complaints)) {
          throw new Error(
            "The server returned an invalid assigned complaints list."
          );
        }

        const mappedComplaints = response.complaints.map(
          mapOfficerComplaint
        );
        const mappedCivicIssues = Array.isArray(response.civic_issues)
          ? response.civic_issues.map(mapOfficerCivicIssue)
          : mappedComplaints.map((complaint) =>
              mapOfficerCivicIssue({
                ...complaint,
                issueCode: complaint.civicIssueCode || complaint.id,
                reportCount: 1,
                reports: [complaint],
              })
            );

        if (active) {
          setComplaints(mappedComplaints);
          setCivicIssues(mappedCivicIssues);
          setSelectedComplaint((current) =>
            current
              ? mappedComplaints.find(
                  (complaint) => complaint.id === current.id
                ) || null
              : null
          );
        }
      } catch (error) {
        if (active) {
          console.error(
            "Unable to load assigned complaints:",
            error
          );

          setComplaintsError(
            error.message || "Unable to load assigned complaints."
          );
        }
      } finally {
        if (active) {
          setComplaintsLoading(false);
        }
      }
    };

    loadComplaints();

    return () => {
      active = false;
    };
  }, [officerToken, complaintRetry]);

  const officerComplaints = complaints;

  // ==================================================
  // NOTIFICATION MANAGEMENT
  // ==================================================

  const notificationStorageKey =
    `officerNotifications_${currentOfficerId}`;

  const [showNotifications, setShowNotifications] =
    useState(false);

  const [notifications, setNotifications] = useState(() => {
    try {
      const saved = localStorage.getItem(
        `officerNotifications_${currentOfficerId}`
      );

      if (saved) {
        const parsed = JSON.parse(saved);
        return Array.isArray(parsed) ? parsed : [];
      }
    } catch (error) {
      console.error("Unable to load notifications:", error);
    }

    return [];
  });

  const unreadCount = notifications.filter(
    (notification) => !notification.read
  ).length;

  useEffect(() => {
    localStorage.setItem(
      notificationStorageKey,
      JSON.stringify(notifications)
    );
  }, [notifications, notificationStorageKey]);

  const previousComplaintsRef = useRef([]);

  useEffect(() => {
    const previousComplaints = previousComplaintsRef.current;
    const newNotifications = [];

    officerComplaints.forEach((complaint) => {
      const previous = previousComplaints.find(
        (item) => item.id === complaint.id
      );

      if (!previous) {
        if (previousComplaints.length > 0) {
          newNotifications.push({
            id: `assigned-${complaint.id}-${Date.now()}`,
            type: "assigned",
            title: "New Complaint Assigned",
            message: `${complaint.id} - ${getComplaintType(
              complaint
            )} has been assigned to you.`,
            time: new Date().toISOString(),
            read: false,
          });
        }

        return;
      }

      if (previous.status !== complaint.status) {
        newNotifications.push({
          id: `status-${complaint.id}-${Date.now()}`,
          type: "status",
          title: "Complaint Status Updated",
          message: `${complaint.id} status changed to ${complaint.status}.`,
          time: new Date().toISOString(),
          read: false,
        });
      }

      if (
        normalizeText(previous.priority) !== "high" &&
        normalizeText(complaint.priority) === "high"
      ) {
        newNotifications.push({
          id: `priority-${complaint.id}-${Date.now()}`,
          type: "priority",
          title: "High Priority Complaint",
          message: `${complaint.id} requires immediate attention.`,
          time: new Date().toISOString(),
          read: false,
        });
      }
    });

    if (newNotifications.length > 0) {
      setNotifications((previous) =>
        [...newNotifications, ...previous].slice(0, 30)
      );
    }

    previousComplaintsRef.current = officerComplaints;
  }, [officerComplaints]);

  const markNotificationRead = (id) => {
    setNotifications((previous) =>
      previous.map((notification) =>
        notification.id === id
          ? { ...notification, read: true }
          : notification
      )
    );
  };

  const markAllNotificationsRead = () => {
    setNotifications((previous) =>
      previous.map((notification) => ({
        ...notification,
        read: true,
      }))
    );
  };

  const clearNotifications = () => {
    setNotifications([]);
  };

  // ==================================================
  // STATUS UPDATE
  // ==================================================

  const handleStatusUpdate = async (
    complaintId,
    newStatus,
    updateData = {}
  ) => {
    const targetComplaint = officerComplaints.find(
      (complaint) => complaint.id === complaintId
    );

    if (!targetComplaint) {
      throw new Error(
        "You cannot update a complaint that is not assigned to you."
      );
    }

    if (isCompleted(targetComplaint.status)) {
      throw new Error(
        "Completed complaints are read-only. Contact the Administrator if reopening is required."
      );
    }

    let statusHistoryEvent = null;
    try {
      const response = await updateOfficerComplaint(complaintId, {
        status: newStatus,
        remarks: updateData.remarks || updateData.resolutionRemarks || "",
        resolutionPhoto: updateData.resolutionPhoto || null,
      });
      const latestHistory =
        Array.isArray(response?.status_history)
          ? response.status_history.at(-1)
          : null;
      const eventTime =
        latestHistory?.created_at ||
        latestHistory?.changed_at ||
        response?.updatedAt ||
        response?.resolutionDate ||
        new Date().toISOString();
      statusHistoryEvent = {
        status: newStatus,
        remarks: updateData.remarks || updateData.resolutionRemarks || "",
        actor_role: "officer",
        created_at: eventTime,
      };
    } catch (error) {
      if (error.status === 409) {
        setComplaintRetry((retry) => retry + 1);
      }
      throw error;
    }

    const updatedReportIds = new Set(
      selectedCivicIssue?.reports?.map((report) => report.id) || [
        complaintId,
      ]
    );
    setComplaints((current) =>
      current.map((complaint) =>
        updatedReportIds.has(complaint.id)
          ? {
              ...complaint,
              status: newStatus,
              status_history: [
                ...(Array.isArray(complaint.status_history)
                  ? complaint.status_history
                  : []),
                ...(statusHistoryEvent ? [statusHistoryEvent] : []),
              ],
              resolutionRemarks:
                updateData.resolutionRemarks ||
                updateData.remarks ||
                complaint.resolutionRemarks,
            }
          : complaint
      )
    );
    setSelectedComplaint((current) =>
      current?.id === complaintId
        ? {
            ...current,
            status: newStatus,
            status_history: [
              ...(Array.isArray(current.status_history)
                ? current.status_history
                : []),
              ...(statusHistoryEvent ? [statusHistoryEvent] : []),
            ],
            resolutionRemarks:
              updateData.resolutionRemarks ||
              updateData.remarks ||
              current.resolutionRemarks,
          }
        : current
    );
    setSelectedCivicIssue((current) =>
      current
        ? {
            ...current,
            status: newStatus,
            resolutionRemarks:
              updateData.resolutionRemarks ||
              updateData.remarks ||
              current.resolutionRemarks,
            reports: current.reports?.map((report) => ({
              ...report,
              status: newStatus,
              status_history: [
                ...(Array.isArray(report.status_history)
                  ? report.status_history
                  : []),
                ...(statusHistoryEvent ? [statusHistoryEvent] : []),
              ],
              resolutionRemarks:
                updateData.resolutionRemarks ||
                updateData.remarks ||
                report.resolutionRemarks,
            })),
          }
        : current
    );
    setCivicIssues((current) =>
      current.map((issue) =>
        issue.id === selectedCivicIssue?.id
          ? { ...issue, status: newStatus }
          : issue
      )
    );
    setComplaintRetry((retry) => retry + 1);
  };

  // ==================================================
  // STATISTICS
  // ==================================================

  const totalAssigned = civicIssues.length;

  const pendingCount = civicIssues.filter(
    (issue) =>
      ["pending", "new", "assigned"].includes(
        normalizeText(issue.status)
      )
  ).length;

  const inProgressCount = civicIssues.filter(
    (issue) =>
      normalizeText(issue.status) === "in progress"
  ).length;

  const completedCount = civicIssues.filter(
    (issue) => isCompleted(issue.status)
  ).length;

  const highPriorityCount = civicIssues.filter(
    (issue) =>
      normalizeText(issue.priority) === "high"
  ).length;

  // ==================================================
  // FILTER COMPLAINTS
  // ==================================================

  const filteredCivicIssues = civicIssues.filter((issue) => {
    const search = searchTerm.trim().toLowerCase();
    const associatedIds = Array.isArray(issue.complaintIds)
      ? issue.complaintIds
      : [];
    const matchesSearch =
      String(issue.id).toLowerCase().includes(search) ||
      String(issue.primaryComplaintId || "").toLowerCase().includes(search) ||
      associatedIds.some((complaintId) =>
        String(complaintId).toLowerCase().includes(search)
      ) ||
      String(issue.type).toLowerCase().includes(search) ||
      String(issue.location).toLowerCase().includes(search);
    const matchesStatus =
      statusFilter === "All" ||
      normalizeText(issue.status) === normalizeText(statusFilter);
    const matchesPriority =
      priorityFilter === "All" ||
      normalizeText(issue.priority) === normalizeText(priorityFilter);
    return matchesSearch && matchesStatus && matchesPriority;
  });
  const visibleCivicIssues = filteredCivicIssues.slice(0, 5);

  const recentActivities = useMemo(() => {
    const cutoff = activityNow - 24 * 60 * 60 * 1000;

    return officerComplaints
      .map((complaint) => ({
        complaint,
        timestamp: getComplaintTimestamp(complaint),
      }))
      .filter(
        ({ timestamp }) =>
          timestamp !== null &&
          timestamp >= cutoff &&
          timestamp <= activityNow
      )
      .sort((first, second) => second.timestamp - first.timestamp)
      .slice(0, 5);
  }, [officerComplaints, activityNow]);

  // ==================================================
  // MAP LOCATIONS
  // ==================================================

  const officerMapLocations = useMemo(
    () =>
      civicIssues.filter(
        (complaint) =>
          complaint.lat != null &&
          complaint.lng != null &&
          Number.isFinite(Number(complaint.lat)) &&
          Number.isFinite(Number(complaint.lng))
      ),
    [civicIssues]
  );

  // ==================================================
  // OPEN COMPLAINT
  // ==================================================

  const openCivicIssue = async (issue) => {
    try {
      const { civic_issue: civicIssue, reports } =
        issue.reports?.length > 0
          ? { civic_issue: issue, reports: issue.reports }
          : await getOfficerCivicIssue(issue.id);
      const mappedReports = reports.map(mapOfficerComplaint);
      if (mappedReports.length === 0) {
        throw new Error("No complaint reports are available for this issue.");
      }
      const mappedIssue = {
        ...mapOfficerCivicIssue(civicIssue),
        reports: mappedReports,
      };
      setSelectedComplaint(mappedReports[0]);
      setSelectedCivicIssue(mappedIssue);
      setCurrentPage("details");
    } catch (error) {
      console.error("Unable to load civic issue details:", error);
      setComplaintsError(
        error.message || "Unable to load civic issue details."
      );
    }
  };

  // ==================================================
  // SHARED PAGE LAYOUT
  // ==================================================

  const renderPage = (content) => (
    <div className="officer-app">
      <header className="officer-mobile-header">
        <button
          type="button"
          className="officer-menu-toggle"
          onClick={() => setSidebarOpen((open) => !open)}
          aria-label={sidebarOpen ? "Close navigation menu" : "Open navigation menu"}
          aria-expanded={sidebarOpen}
          aria-controls="officer-navigation-sidebar"
        >
          {sidebarOpen ? <X size={22} /> : <Menu size={22} />}
        </button>
        <img
          className="officer-mobile-brand"
          src="/images/civicconnect-logo.png"
          alt="CitySathi"
        />
      </header>

      {sidebarOpen && (
        <button
          type="button"
          className="officer-sidebar-backdrop"
          onClick={() => setSidebarOpen(false)}
          aria-label="Close navigation menu"
        />
      )}

      <Sidebar
        currentPage={currentPage}
        onNavigate={(page) => {
          setCurrentPage(page);
          setSidebarOpen(false);
        }}
        onLogout={handleLogout}
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />

      <main className="main-content">
        {content}
      </main>
    </div>
  );

  // ==================================================
  // MY COMPLAINTS
  // ==================================================

  if (currentPage === "complaints") {
    return renderPage(
      <MyComplaints
        civicIssues={civicIssues}
        complaintsLoading={complaintsLoading}
        complaintsError={complaintsError}
        onBack={() => setCurrentPage("dashboard")}
        onViewCivicIssue={openCivicIssue}
      />
    );
  }

  // ==================================================
  // AI MAP MONITORING
  // ==================================================

  if (currentPage === "map-monitoring") {
    return renderPage(
      <AIMapMonitoring
        complaints={officerComplaints}
        complaintsLoading={complaintsLoading}
        complaintsError={complaintsError}
        onBack={() => setCurrentPage("dashboard")}
      />
    );
  }

  // ==================================================
  // COMPLAINT DETAILS
  // ==================================================

  if (currentPage === "details") {
    return renderPage(
      <ComplaintDetails
        key={selectedComplaint?.mongoId || selectedComplaint?.id}
        complaint={selectedComplaint}
        civicIssue={selectedCivicIssue}
        onBack={() => setCurrentPage("complaints")}
        onStatusUpdate={handleStatusUpdate}
      />
    );
  }

  // ==================================================
  // PROFILE
  // ==================================================

  if (currentPage === "profile") {
    return renderPage(
      <Profile
        officerData={officerData}
        currentOfficerName={currentOfficerName}
        currentOfficerId={currentOfficerId}
        currentOfficerDepartment={currentOfficerDepartment}
        currentOfficerRegion={currentOfficerRegion}
        onBack={() => setCurrentPage("dashboard")}
      />
    );
  }

  // ==================================================
  // HISTORY
  // ==================================================

  if (currentPage === "history") {
    const completedComplaints = officerComplaints.filter(
      (complaint) => isCompleted(complaint.status)
    );

    return renderPage(
      <>
        <header className="top-header">
          <div>
            <h1>Complaint History</h1>
            <p>
              Previously completed complaints assigned to you.
            </p>
          </div>

          <div className="officer-profile">
            <div className="avatar">O</div>

            <div>
              <strong>{currentOfficerName}</strong>
              <small>Officer dashboard</small>
            </div>
          </div>
        </header>

        <section className="card complaints-card">
          <div className="card-header">
            <div>
              <h2>Completed Complaints</h2>
              <p>
                Your completed complaints in your assigned region.
              </p>
            </div>

            <button
              className="view-all"
              onClick={() => setCurrentPage("dashboard")}
            >
              ← Dashboard
            </button>
          </div>

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Complaint ID</th>
                  <th>Type</th>
                  <th>Location</th>
                  <th>Priority</th>
                  <th>Status</th>
                  <th>Region</th>
                </tr>
              </thead>

              <tbody>
                {completedComplaints.length > 0 ? (
                  completedComplaints.map((complaint) => (
                    <tr key={complaint.id}>
                      <td className="complaint-id">
                        {complaint.id}
                      </td>

                      <td>{getComplaintType(complaint)}</td>
                      <td>{complaint.location}</td>

                      <td>
                        <span
                          className={`priority ${String(
                            complaint.priority
                          ).toLowerCase()}`}
                        >
                          {complaint.priority}
                        </span>
                      </td>

                      <td>
                        <span className="status completed">
                          {complaint.status}
                        </span>
                      </td>

                      <td>{getComplaintRegion(complaint)}</td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan="6"
                      style={{
                        textAlign: "center",
                        padding: "40px",
                      }}
                    >
                      No completed complaints assigned to you yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="officer-mobile-complaint-cards" aria-label="Completed complaints">
            {completedComplaints.length > 0 ? (
              completedComplaints.map((complaint) => (
                <article className="officer-mobile-complaint-card" key={complaint.id}>
                  <div className="officer-mobile-card-id">
                    <span>Complaint ID</span>
                    <strong>{complaint.id}</strong>
                  </div>
                  <dl>
                    <div>
                      <dt>Issue Type</dt>
                      <dd>{getComplaintType(complaint)}</dd>
                    </div>
                    <div>
                      <dt>Location</dt>
                      <dd>{complaint.location || "Location not provided"}</dd>
                    </div>
                    <div>
                      <dt>Priority</dt>
                      <dd>
                        <span className={`priority ${normalizeText(complaint.priority)}`}>
                          {complaint.priority}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <span className="status completed">{complaint.status}</span>
                      </dd>
                    </div>
                    <div>
                      <dt>Region</dt>
                      <dd>{getComplaintRegion(complaint) || "Region unavailable"}</dd>
                    </div>
                  </dl>
                </article>
              ))
            ) : (
              <p className="officer-mobile-empty">No completed complaints assigned to you yet.</p>
            )}
          </div>
        </section>
      </>
    );
  }

  // ==================================================
  // DASHBOARD
  // ==================================================

  return renderPage(
    <div className="officer-dashboard">
      <header className="top-header">
        <div>
          <h1>
            Welcome, {currentOfficerName}! 👋
          </h1>

          <p>
          </p>
        </div>

        <LiveDateTime />

        <div className="officer-profile">
          <div
            className="notification-wrapper"
            style={{ position: "relative" }}
          >
            <button
              type="button"
              className="notification"
              onClick={() =>
                setShowNotifications((previous) => !previous)
              }
              aria-label="Open notifications"
              aria-expanded={showNotifications}
            >
              🔔

              {unreadCount > 0 && (
                <span className="notification-badge">
                  {unreadCount > 9 ? "9+" : unreadCount}
                </span>
              )}
            </button>

            {showNotifications && (
              <NotificationPanel
                notifications={notifications}
                unreadCount={unreadCount}
                onMarkRead={markNotificationRead}
                onMarkAllRead={markAllNotificationsRead}
                onClear={clearNotifications}
                onClose={() => setShowNotifications(false)}
              />
            )}
          </div>

          <div className="avatar">O</div>

          <div>
            <strong>{currentOfficerName}</strong>
            <small>Officer dashboard</small>
          </div>

        </div>
      </header>

      {complaintsLoading && (
        <p role="status">
          Loading assigned complaints...
        </p>
      )}

      {complaintsError && (
        <p role="alert">
          Unable to load assigned complaints: {complaintsError}

          <button
            type="button"
            onClick={() =>
              setComplaintRetry((count) => count + 1)
            }
            style={{ marginLeft: "12px" }}
          >
            Retry
          </button>
        </p>
      )}

      {/* STATISTICS */}

      <section className="stats-grid">
        <div className="stat-card">
          <div className="stat-icon green">▣</div>
          <div className="stat-card-content">
            <p>Total Assigned</p>
            <h2>{totalAssigned}</h2>
            <span>Complaints assigned to you</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon yellow">◷</div>
          <div className="stat-card-content">
            <p>Pending</p>
            <h2>{pendingCount}</h2>
            <span>Awaiting action</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon blue">✣</div>
          <div className="stat-card-content">
            <p>In Progress</p>
            <h2>{inProgressCount}</h2>
            <span>Currently being handled</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon green">✓</div>
          <div className="stat-card-content">
            <p>Completed</p>
            <h2>{completedCount}</h2>
            <span>Resolved complaints</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon red">!</div>
          <div className="stat-card-content">
            <p>High Priority</p>
            <h2>{highPriorityCount}</h2>
            <span>Need close attention</span>
          </div>
        </div>
      </section>

      {/* DASHBOARD GRID */}

      <section className="dashboard-grid">
        {/* ASSIGNED COMPLAINTS */}

        <div className="card complaints-card">
          <div className="card-header">
            <div>
              <h2>Today's Assigned Complaints</h2>
              <p>
                Nearby reports are grouped by issue, department, and region.
              </p>
            </div>

            <button
              className="view-all"
              onClick={() => setCurrentPage("complaints")}
            >
              View All →
            </button>
          </div>

          {/* FILTERS */}

          <div className="complaint-filters">
            <div className="search-box">
              <span>⌕</span>

              <input
                type="text"
                placeholder="Search Complaint ID"
                value={searchTerm}
                onChange={(event) =>
                  setSearchTerm(event.target.value)
                }
              />
            </div>

            <select
              value={statusFilter}
              onChange={(event) =>
                setStatusFilter(event.target.value)
              }
            >
              <option value="All">Status: All</option>
              <option value="Assigned">Status: Assigned</option>
              <option value="Pending">Status: Pending</option>
              <option value="In Progress">Status: In Progress</option>
              <option value="Completed">Status: Completed</option>
              <option value="Resolved">Status: Resolved</option>
            </select>

            <select
              value={priorityFilter}
              onChange={(event) =>
                setPriorityFilter(event.target.value)
              }
            >
              <option value="All">Priority: All</option>
              <option value="High">Priority: High</option>
              <option value="Medium">Priority: Medium</option>
              <option value="Low">Priority: Low</option>
            </select>
          </div>

          {/* COMPLAINT TABLE */}

          <div className="table-container">
            <table>
              <thead>
                <tr>
                  <th>Complaint ID</th>
                  <th>Type</th>
                  <th>Location</th>
                  <th>Status</th>
                  <th>Priority</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {complaintsLoading ? (
                  <tr>
                    <td colSpan="6">
                      Loading assigned complaints...
                    </td>
                  </tr>
                ) : visibleCivicIssues.length > 0 ? (
                  visibleCivicIssues.map((issue) => (
                    <tr key={issue.id}>
                      <td
                        className="complaint-id"
                        title={
                          issue.complaintIds?.length
                            ? issue.complaintIds.join(", ")
                            : issue.primaryComplaintId || issue.id
                        }
                      >
                        {issue.complaintIds?.length
                          ? issue.complaintIds.join(", ")
                          : issue.primaryComplaintId || issue.id}
                        {issue.reportCount > 1 && (
                          <small className="issue-report-count">
                            {issue.reportCount} reports
                          </small>
                        )}
                      </td>

                      <td title={getComplaintType(issue)}>
                        {getComplaintType(issue)}
                      </td>
                      <td
                        className="civic-issue-location"
                        title={issue.location}
                      >
                        {issue.location || "Location not provided"}
                      </td>

                      <td>
                        <span
                          className={`status ${normalizeText(
                            issue.status
                          ).replace(/\s+/g, "-")}`}
                        >
                          {issue.status}
                        </span>
                      </td>

                      <td>
                        <span
                          className={`priority ${normalizeText(
                            issue.priority
                          )}`}
                        >
                          {issue.priority}
                        </span>
                      </td>

                      <td>
                        <button
                          className="view-btn"
                          onClick={() => openCivicIssue(issue)}
                        >
                          👁 View
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan="6" className="table-empty">
                      No complaints found for the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="officer-mobile-complaint-cards" aria-label="Today's assigned complaints">
            {!complaintsLoading && visibleCivicIssues.length > 0 ? (
              visibleCivicIssues.map((issue) => (
                <article className="officer-mobile-complaint-card" key={issue.id}>
                  <div className="officer-mobile-card-id">
                    <span>Complaint ID</span>
                    <strong>
                      {issue.complaintIds?.length
                        ? issue.complaintIds.join(", ")
                        : issue.primaryComplaintId || issue.id}
                    </strong>
                  </div>
                  <dl>
                    <div>
                      <dt>Issue Type</dt>
                      <dd>{getComplaintType(issue)}</dd>
                    </div>
                    <div>
                      <dt>Location</dt>
                      <dd>{issue.location || "Location not provided"}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd>
                        <span className={`status ${normalizeText(issue.status).replace(/\s+/g, "-")}`}>
                          {issue.status}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt>Priority</dt>
                      <dd>
                        <span className={`priority ${normalizeText(issue.priority)}`}>
                          {issue.priority}
                        </span>
                      </dd>
                    </div>
                    <div>
                      <dt>Region</dt>
                      <dd>{getComplaintRegion(issue) || "Region unavailable"}</dd>
                    </div>
                  </dl>
                  <button className="officer-mobile-view-btn" type="button" onClick={() => openCivicIssue(issue)}>
                    View Details
                  </button>
                </article>
              ))
            ) : (
              <p className="officer-mobile-empty">
                {complaintsLoading
                  ? "Loading assigned complaints..."
                  : "No complaints found for the selected filters."}
              </p>
            )}
          </div>
        </div>

        {/* MAP */}

        <div className="card map-card">
          <div className="card-header">
            <div>
              <h2>Complaint Locations</h2>
              <p>
                Locations of your assigned complaints
              </p>
            </div>

            <span className="satellite-label">
              🗺️ Live Map
            </span>
          </div>

          <div className="real-map">
            <DashboardMap locations={officerMapLocations} />
          </div>
        </div>

        {/* RECENT ACTIVITY */}

        <div className="card activity-card">
          <div className="card-header">
            <h2>Recent Activity</h2>

            <button
              className="view-all"
              onClick={() => setCurrentPage("history")}
            >
              View All →
            </button>
          </div>

          {recentActivities.length > 0 ? (
            <div className="activity-list">
              {recentActivities.map(({ complaint, timestamp }) => (
                <div className="activity" key={complaint.id}>
                  <div
                    className={`activity-icon ${
                      isCompleted(complaint.status)
                        ? "green"
                        : normalizeText(complaint.status) === "in progress"
                        ? "blue"
                        : "yellow"
                    }`}
                  >
                    {isCompleted(complaint.status)
                      ? "✓"
                      : normalizeText(complaint.status) === "in progress"
                      ? "✣"
                      : "!"}
                  </div>

                  <div className="activity-content">
                    <strong>{complaint.id}</strong>

                    <p>
                      {getComplaintType(complaint)} · Status: {complaint.status}
                    </p>
                  </div>

                  <time dateTime={new Date(timestamp).toISOString()}>
                    {formatRelativeTime(timestamp, activityNow)}
                  </time>
                </div>
              ))}
            </div>
          ) : (
            <p className="activity-empty">
              No recent activity in the last 24 hours.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}

export default OfficerDashboard;