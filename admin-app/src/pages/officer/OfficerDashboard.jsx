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

const API_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");

function readResolutionPhoto(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Unable to read the resolution photo."));
        return;
      }
      resolve(reader.result);
    };
    reader.onerror = () => reject(new Error("Unable to read the resolution photo."));
    reader.readAsDataURL(file);
  });
}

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
      ? [locations[0].lat, locations[0].lng]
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
            position={[complaint.lat, complaint.lng]}
          >
            <Popup>
              <strong>{complaint.id}</strong>
              <br />
              {complaint.type}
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
          alt="CivicConnect Logo"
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
          AI Map Monitoring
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

        <button onClick={onMarkAllRead}>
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
        <button onClick={onClear}>
          Clear All
        </button>

        <button onClick={onClose}>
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
    "";

  const currentOfficerRegion =
    officerData.region ||
    officerData.assignedRegion ||
    officerData.area ||
    officerData.ward ||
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

  const [complaints, setComplaints] = useState([]);
  const [complaintLoadError, setComplaintLoadError] = useState("");
  const [isLoadingComplaints, setIsLoadingComplaints] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const token =
      localStorage.getItem("access_token") ||
      sessionStorage.getItem("access_token");

    async function loadAssignedComplaints() {
      try {
        if (!token) {
          throw new Error("Please sign in again to view assigned complaints.");
        }
        const response = await fetch(`${API_URL}/officer/complaints`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
        const data = await response.json();
        if (!response.ok) {
          throw new Error(data.detail || "Unable to load assigned complaints.");
        }
        if (!data || !Array.isArray(data.complaints) || !data.officer) {
          throw new Error("The officer complaint service returned invalid data.");
        }

        setOfficerData((current) => ({
          ...current,
          ...data.officer,
          officerId: data.officer.officer_id,
          department: data.officer.department || data.officer.department_id,
          region: data.officer.region || data.officer.region_id,
        }));
        setComplaints(
          data.complaints.map((complaint) => ({
            ...complaint,
            id: complaint.complaint_id || complaint.id,
            type: complaint.ai_category || complaint.category,
            location: complaint.location || "",
            region: complaint.region_name || complaint.region || "",
            department:
              complaint.assigned_department_name ||
              complaint.department_name ||
              complaint.assigned_department ||
              "",
            assignedOfficerId: complaint.assigned_officer_id,
            assignedOfficer: complaint.assigned_officer_name,
            lat: complaint.latitude,
            lng: complaint.longitude,
            report_count: complaint.report_count || 1,
          }))
        );
        setComplaintLoadError("");
      } catch (error) {
        if (!controller.signal.aborted) {
          setComplaintLoadError(
            error instanceof Error
              ? error.message
              : "Unable to load assigned complaints."
          );
        }
      } finally {
        if (!controller.signal.aborted) setIsLoadingComplaints(false);
      }
    }

    void loadAssignedComplaints();
    return () => controller.abort();
  }, []);

  // ==================================================
  // OFFICER ACCESS FILTER
  // ==================================================

  const officerComplaints = useMemo(() => {
    return complaints.filter(
      (complaint) =>
        String(complaint.assignedOfficerId || "") ===
        String(currentOfficerId)
    );
  }, [complaints, currentOfficerId]);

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
        `officerNotifications_${
          currentOfficerId
        }`
      );

      if (saved) {
        return JSON.parse(saved);
      }
    } catch (error) {
      console.error("Unable to load notifications:", error);
    }

    return officerComplaints.map((complaint) => ({
      id: `initial-${complaint.id}`,
      type:
        complaint.priority === "High"
          ? "priority"
          : "assigned",
      title:
        complaint.priority === "High"
          ? "High Priority Complaint"
          : "Complaint Assigned",
      message: `${complaint.id} - ${complaint.type} at ${complaint.location}`,
      time: new Date().toISOString(),
      read: false,
    }));
  });

  const unreadCount = notifications.filter(
    (notification) => !notification.read
  ).length;

  // Save notifications
  useEffect(() => {
    localStorage.setItem(
      notificationStorageKey,
      JSON.stringify(notifications)
    );
  }, [notifications, notificationStorageKey]);

  // Detect new assignments and complaint updates
  const previousComplaintsRef = useRef(officerComplaints);

  useEffect(() => {
    const previousComplaints = previousComplaintsRef.current;

    const newNotifications = [];

    officerComplaints.forEach((complaint) => {
      const previous = previousComplaints.find(
        (item) => item.id === complaint.id
      );

      if (!previous) {
        newNotifications.push({
          id: `assigned-${complaint.id}-${Date.now()}`,
          type: "assigned",
          title: "New Complaint Assigned",
          message: `${complaint.id} - ${complaint.type} has been assigned to you.`,
          time: new Date().toISOString(),
          read: false,
        });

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
        previous.priority !== "High" &&
        complaint.priority === "High"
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
      console.error(
        "You cannot update a complaint that is not assigned to you."
      );
      return;
    }

    if (isCompleted(targetComplaint.status)) {
      console.error(
        "Completed complaints are read-only. Contact Admin if reopening is required."
      );
      return;
    }

    try {
      const token =
        localStorage.getItem("access_token") ||
        sessionStorage.getItem("access_token");
      const resolutionPhotoData =
        typeof File !== "undefined" &&
        updateData.resolutionPhoto instanceof File
          ? await readResolutionPhoto(updateData.resolutionPhoto)
          : null;
      const response = await fetch(
        `${API_URL}/officer/complaints/${encodeURIComponent(complaintId)}/status`,
        {
          method: "PATCH",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            status: newStatus,
            resolution_remarks: updateData.resolutionRemarks || null,
            resolution_photo_data: resolutionPhotoData,
          }),
        }
      );
      const data = await response.json();
      if (!response.ok) {
        throw new Error(data.detail || "Unable to update complaint status.");
      }

      const nextComplaint = {
        ...targetComplaint,
        ...updateData,
        status: data.status,
      };
      setComplaints((previousComplaints) =>
        previousComplaints.map((complaint) =>
          complaint.id === complaintId ? nextComplaint : complaint
        )
      );
      setSelectedComplaint((previousComplaint) =>
        previousComplaint?.id === complaintId
          ? { ...previousComplaint, ...nextComplaint }
          : previousComplaint
      );
      setComplaintLoadError("");
    } catch (error) {
      setComplaintLoadError(
        error instanceof Error
          ? error.message
          : "Unable to update complaint status."
      );
    }
  };

  // ==================================================
  // STATISTICS
  // ==================================================

  const totalAssigned = officerComplaints.length;

  const pendingCount = officerComplaints.filter(
    (complaint) =>
      normalizeText(complaint.status) === "pending" ||
      normalizeText(complaint.status) === "new"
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

      const matchesSearch =
        complaint.id.toLowerCase().includes(search);

      const matchesStatus =
        statusFilter === "All" ||
        complaint.status === statusFilter;

      const matchesPriority =
        priorityFilter === "All" ||
        complaint.priority === priorityFilter;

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
        {isLoadingComplaints && (
          <p role="status">Loading assigned complaints...</p>
        )}
        {complaintLoadError && (
          <p className="complaint-error" role="alert">
            {complaintLoadError}
          </p>
        )}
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
        currentOfficerId={currentOfficerId}
        currentOfficerName={currentOfficerName}
        currentOfficerDepartment={currentOfficerDepartment}
        currentOfficerRegion={currentOfficerRegion}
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
        currentOfficerId={currentOfficerId}
        currentOfficerName={currentOfficerName}
        currentOfficerDepartment={currentOfficerDepartment}
        currentOfficerRegion={currentOfficerRegion}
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
              <small>
                {currentOfficerDepartment} • {currentOfficerRegion}
              </small>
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

                      <td>{complaint.type}</td>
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
            Good Morning, {currentOfficerName}! 👋
          </h1>

          <p>
            Here's your assigned work for today.
          </p>
        </div>

        <LiveDateTime />

        <div className="officer-profile">

          {/* NOTIFICATION BELL */}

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

            <small>
              {currentOfficerDepartment} • {currentOfficerRegion}
            </small>
          </div>

          <span>⌄</span>
        </div>
      </header>

      {/* OFFICER ASSIGNMENT INFORMATION */}

      <section className="card" style={{ marginBottom: "20px" }}>
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "24px",
            padding: "16px",
          }}
        >
          <div>
            <small>Officer ID</small>
            <strong style={{ display: "block" }}>
              {currentOfficerId}
            </strong>
          </div>

          <div>
            <small>Assigned Department</small>
            <strong style={{ display: "block" }}>
              {currentOfficerDepartment}
            </strong>
          </div>

          <div>
            <small>Assigned Region</small>
            <strong style={{ display: "block" }}>
              {currentOfficerRegion}
            </strong>
          </div>
        </div>
      </section>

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
                Complaints assigned to you by CivicConnect AI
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
                {filteredComplaints.length > 0 ? (
                  filteredComplaints.map((complaint) => (
                    <tr key={complaint.id}>
                      <td className="complaint-id">
                        {complaint.id}
                      </td>

                      <td>{complaint.type}</td>
                      <td>{complaint.location}</td>

                      <td>
                        <span
                          className={`status ${String(
                            complaint.status
                          )
                            .toLowerCase()
                            .replace(" ", "-")}`}
                        >
                          {complaint.status}
                        </span>
                      </td>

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
                      No complaints found for your officer ID,
                      department and region.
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
                Your assigned region: {currentOfficerRegion}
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
                      : complaint.status === "In Progress"
                      ? "blue"
                      : "yellow"
                  }`}
                >
                  {isCompleted(complaint.status)
                    ? "✓"
                    : complaint.status === "In Progress"
                    ? "✣"
                    : "!"}
                </div>

                <div>
                  <strong>
                    {isCompleted(complaint.status)
                      ? `Complaint completed: ${complaint.id}`
                      : complaint.status === "In Progress"
                      ? `Work in progress: ${complaint.id}`
                      : `New complaint assigned: ${complaint.id}`}
                  </strong>

                  <p>
                    {complaint.type} • {complaint.location}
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
                <strong>AI Map Monitoring</strong>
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