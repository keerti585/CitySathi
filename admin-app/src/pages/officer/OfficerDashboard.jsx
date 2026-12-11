import {
  useState,
  useMemo,
  memo,
  useEffect,
  useRef,
} from "react";

import { useNavigate } from "react-router-dom";

import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
} from "react-leaflet";

import L from "leaflet";

import "leaflet/dist/leaflet.css";
import "../../OfficerApp.css";

import AIMapMonitoring from "./AIMapMonitoring";
import MyComplaints from "./MyComplaints";
import ComplaintDetails from "./ComplaintDetails";
import Profile from "./Profile";

import { clearAuthoritySession } from "../../services/auth";
import { apiRequest, getOfficerToken } from "../../services/api";
import { updateOfficerComplaint } from "../../services/complaintService";

// ====================================================
// LEAFLET MARKER ICON
// ====================================================

delete L.Icon.Default.prototype._getIconUrl;

L.Icon.Default.mergeOptions({
  iconRetinaUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png",
  iconUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png",
  shadowUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png",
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
  setCurrentPage,
  onLogout,
}) {
  return (
    <aside className="sidebar">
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

      <nav>
        <button
          className={`nav-item ${
            currentPage === "dashboard" ? "active" : ""
          }`}
          onClick={() => setCurrentPage("dashboard")}
        >
          <span>⌂</span>
          Dashboard
        </button>

        <button
          className={`nav-item ${
            currentPage === "complaints" ||
            currentPage === "details"
              ? "active"
              : ""
          }`}
          onClick={() => setCurrentPage("complaints")}
        >
          <span>▤</span>
          My Complaints
        </button>

        <button
          className={`nav-item ${
            currentPage === "map-monitoring" ? "active" : ""
          }`}
          onClick={() => setCurrentPage("map-monitoring")}
        >
          <span>⌖</span>
          Map Monitoring
        </button>

        <button
          className={`nav-item ${
            currentPage === "history" ? "active" : ""
          }`}
          onClick={() => setCurrentPage("history")}
        >
          <span>◷</span>
          History
        </button>

        <button
          className={`nav-item ${
            currentPage === "profile" ? "active" : ""
          }`}
          onClick={() => setCurrentPage("profile")}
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
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  // ==================================================
  // SEARCH AND FILTER STATES
  // ==================================================

  const [searchTerm, setSearchTerm] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");

  // ==================================================
  // ASSIGNED COMPLAINT DATA
  // ==================================================

  const officerToken = getOfficerToken();

  const [complaints, setComplaints] = useState([]);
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

        if (active) {
          setComplaints(mappedComplaints);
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

    try {
      await updateOfficerComplaint(complaintId, {
        status: newStatus,
        remarks: updateData.remarks || updateData.resolutionRemarks || "",
        resolutionPhoto: updateData.resolutionPhoto || null,
      });
    } catch (error) {
      if (error.status === 409) {
        setComplaintRetry((retry) => retry + 1);
      }
      throw error;
    }

    setComplaints((current) =>
      current.map((complaint) =>
        complaint.id === complaintId
          ? {
              ...complaint,
              status: newStatus,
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
            resolutionRemarks:
              updateData.resolutionRemarks ||
              updateData.remarks ||
              current.resolutionRemarks,
          }
        : current
    );
  };

  // ==================================================
  // STATISTICS
  // ==================================================

  const totalAssigned = officerComplaints.length;

  const pendingCount = officerComplaints.filter(
    (complaint) =>
      ["pending", "new", "assigned"].includes(
        normalizeText(complaint.status)
      )
  ).length;

  const inProgressCount = officerComplaints.filter(
    (complaint) =>
      normalizeText(complaint.status) === "in progress"
  ).length;

  const completedCount = officerComplaints.filter(
    (complaint) => isCompleted(complaint.status)
  ).length;

  const highPriorityCount = officerComplaints.filter(
    (complaint) =>
      normalizeText(complaint.priority) === "high"
  ).length;

  // ==================================================
  // FILTER COMPLAINTS
  // ==================================================

  const filteredComplaints = officerComplaints.filter(
    (complaint) => {
      const search = searchTerm.trim().toLowerCase();

      const matchesSearch = String(complaint.id)
        .toLowerCase()
        .includes(search);

      const matchesStatus =
        statusFilter === "All" ||
        normalizeText(complaint.status) ===
          normalizeText(statusFilter);

      const matchesPriority =
        priorityFilter === "All" ||
        normalizeText(complaint.priority) ===
          normalizeText(priorityFilter);

      return (
        matchesSearch &&
        matchesStatus &&
        matchesPriority
      );
    }
  );

  // ==================================================
  // MAP LOCATIONS
  // ==================================================

  const officerMapLocations = useMemo(
    () =>
      officerComplaints.filter(
        (complaint) =>
          complaint.lat != null &&
          complaint.lng != null &&
          Number.isFinite(Number(complaint.lat)) &&
          Number.isFinite(Number(complaint.lng))
      ),
    [officerComplaints]
  );

  // ==================================================
  // OPEN COMPLAINT
  // ==================================================

  const openComplaint = (complaint) => {
    const authorizedComplaint = officerComplaints.find(
      (item) => item.id === complaint.id
    );

    if (!authorizedComplaint) return;

    setSelectedComplaint(authorizedComplaint);
    setCurrentPage("details");
  };

  // ==================================================
  // SHARED PAGE LAYOUT
  // ==================================================

  const renderPage = (content) => (
    <div className="officer-app">
      <Sidebar
        currentPage={currentPage}
        setCurrentPage={setCurrentPage}
        onLogout={handleLogout}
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
        complaints={officerComplaints}
        currentOfficerName={currentOfficerName}
        complaintsLoading={complaintsLoading}
        complaintsError={complaintsError}
        onBack={() => setCurrentPage("dashboard")}
        onViewComplaint={openComplaint}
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
        </section>
      </>
    );
  }

  // ==================================================
  // DASHBOARD
  // ==================================================

  return renderPage(
    <>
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
          <div>
            <p>Total Assigned</p>
            <h2>{totalAssigned}</h2>
            <span>Complaints assigned to you</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon yellow">◷</div>
          <div>
            <p>Pending</p>
            <h2>{pendingCount}</h2>
            <span>Awaiting action</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon blue">✣</div>
          <div>
            <p>In Progress</p>
            <h2>{inProgressCount}</h2>
            <span>Currently being handled</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon green">✓</div>
          <div>
            <p>Completed</p>
            <h2>{completedCount}</h2>
            <span>Resolved complaints</span>
          </div>
        </div>

        <div className="stat-card">
          <div className="stat-icon red">!</div>
          <div>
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
                Complaints assigned to you by CitySathi AI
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
                ) : filteredComplaints.length > 0 ? (
                  filteredComplaints.map((complaint) => (
                    <tr key={complaint.id}>
                      <td className="complaint-id">
                        {complaint.id}
                      </td>

                      <td>{getComplaintType(complaint)}</td>
                      <td>{complaint.location}</td>

                      <td>
                        <span
                          className={`status ${normalizeText(
                            complaint.status
                          ).replace(/\s+/g, "-")}`}
                        >
                          {complaint.status}
                        </span>
                      </td>

                      <td>
                        <span
                          className={`priority ${normalizeText(
                            complaint.priority
                          )}`}
                        >
                          {complaint.priority}
                        </span>
                      </td>

                      <td>
                        <button
                          className="view-btn"
                          onClick={() => openComplaint(complaint)}
                        >
                          👁 View
                        </button>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td
                      colSpan="6"
                      style={{
                        textAlign: "center",
                        padding: "30px",
                      }}
                    >
                      No complaints found for the selected filters.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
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

          {officerComplaints.length > 0 ? (
            officerComplaints.map((complaint, index) => (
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

                <div>
                  <strong>
                    {isCompleted(complaint.status)
                      ? `Complaint completed: ${complaint.id}`
                      : normalizeText(complaint.status) === "in progress"
                      ? `Work in progress: ${complaint.id}`
                      : `New complaint assigned: ${complaint.id}`}
                  </strong>

                  <p>
                    {getComplaintType(complaint)} • {complaint.location}
                  </p>
                </div>

                <span>
                  {index === 0
                    ? "Recently"
                    : `${index * 15} min ago`}
                </span>
              </div>
            ))
          ) : (
            <p
              style={{
                padding: "20px",
                textAlign: "center",
              }}
            >
              No recent activity.
            </p>
          )}
        </div>

        {/* QUICK ACTIONS */}

        <div className="card quick-card">
          <div className="card-header">
            <h2>Quick Actions</h2>
          </div>

          <div className="quick-grid">
            <button
              onClick={() => setCurrentPage("complaints")}
            >
              <span>▣</span>
              <div>
                <strong>View My Complaints</strong>
                <small>Check AI-assigned complaints</small>
              </div>
            </button>

            <button
              onClick={() => setCurrentPage("map-monitoring")}
            >
              <span>🗺️</span>
              <div>
                <strong>Map Monitoring</strong>
                <small>View your complaint locations</small>
              </div>
            </button>

            <button
              onClick={() => {
                if (officerComplaints.length > 0) {
                  openComplaint(officerComplaints[0]);
                }
              }}
            >
              <span>👁</span>
              <div>
                <strong>View Complaint Details</strong>
                <small>Review complaint information</small>
              </div>
            </button>

            <button
              onClick={() => setCurrentPage("history")}
            >
              <span>◷</span>
              <div>
                <strong>View History</strong>
                <small>See completed complaints</small>
              </div>
            </button>

            <button
              onClick={() => setCurrentPage("profile")}
            >
              <span>●</span>
              <div>
                <strong>Officer Profile</strong>
                <small>View your officer information</small>
              </div>
            </button>
          </div>
        </div>
      </section>
    </>
  );
}

export default OfficerDashboard;