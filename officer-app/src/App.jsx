import {
  useState,
  useMemo,
  memo,
  useEffect,
} from "react";

import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
} from "react-leaflet";

import L from "leaflet";

import "leaflet/dist/leaflet.css";
import "./App.css";

import AIWorkerMonitoring from "./pages/AIWorkerMonitoring";
import AIMapMonitoring from "./pages/AIMapMonitoring";
import MyComplaints from "./pages/MyComplaints";
import ComplaintDetails from "./pages/ComplaintDetails";
import Profile from "./pages/Profile";

// ====================================================
// FIX LEAFLET MARKER ICON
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
// COMPLAINT LOCATIONS
// ====================================================

const complaintLocations = [
  {
    id: "CC-10248",
    type: "Garbage",
    location: "Vidyagiri, Bagalkot",
    priority: "High",
    lat: 16.1778,
    lng: 75.6961,
    assignedOfficerId: "OFFICER-001",
  },

  {
    id: "CC-10247",
    type: "Pothole",
    location: "Basaveshwar Main Road, Bagalkot",
    priority: "Medium",
    lat: 16.1815,
    lng: 75.6952,
    assignedOfficerId: "OFFICER-002",
  },

  {
    id: "CC-10246",
    type: "Street Light",
    location: "College Road, Bagalkot",
    priority: "High",
    lat: 16.1752,
    lng: 75.6915,
    assignedOfficerId: "OFFICER-003",
  },

  {
    id: "CC-10245",
    type: "Water Leakage",
    location: "Sector 4, Bagalkot",
    priority: "Medium",
    lat: 16.184,
    lng: 75.7005,
    assignedOfficerId: "OFFICER-004",
  },

  {
    id: "CC-10244",
    type: "Road Damage",
    location: "Ring Road, Bagalkot",
    priority: "High",
    lat: 16.1805,
    lng: 75.6985,
    assignedOfficerId: "OFFICER-005",
  },
];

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

    return () => {
      clearInterval(timer);
    };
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
  currentOfficerName,
}) {
  return (
    <div className="dashboard-map-container">
      <MapContainer
        center={[16.181, 75.696]}
        zoom={14}
        scrollWheelZoom={true}
        zoomControl={true}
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
              complaint.lat,
              complaint.lng,
            ]}
          >
            <Popup>
              <strong>{complaint.id}</strong>

              <br />

              {complaint.type}

              <br />

              {complaint.location}

              <br />

              <strong>
                Priority: {complaint.priority}
              </strong>

              <br />

              <strong>
                Officer: {currentOfficerName}
              </strong>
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
}) {
  return (
    <aside className="sidebar">

      {/* LOGO */}
<div className="logo-section">

  <div className="logo-circle">
   <img
  src="/civicconnect-logo.png"
  alt="CivicConnect Logo"
/>
  </div>

  <div className="brand-text">
    <h2>CivicConnect</h2>
    <span>Officer Portal</span>
  </div>

</div>

      {/* NAVIGATION */}

      <nav>

        {/* DASHBOARD */}

        <button
          className={`nav-item ${
            currentPage === "dashboard"
              ? "active"
              : ""
          }`}
          onClick={() =>
            setCurrentPage("dashboard")
          }
        >
          <span>⌂</span>
          Dashboard
        </button>

        {/* MY COMPLAINTS */}

        <button
          className={`nav-item ${
            currentPage === "complaints"
              ? "active"
              : ""
          }`}
          onClick={() =>
            setCurrentPage("complaints")
          }
        >
          <span>▤</span>
          My Complaints
        </button>

        {/* AI WORKER MONITORING */}

        <button
          className={`nav-item ${
            currentPage ===
            "worker-monitoring"
              ? "active"
              : ""
          }`}
          onClick={() =>
            setCurrentPage(
              "worker-monitoring"
            )
          }
        >
          <span>♟</span>
          AI Worker Monitoring
        </button>

        {/* AI MAP MONITORING */}

        <button
          className={`nav-item ${
            currentPage ===
            "map-monitoring"
              ? "active"
              : ""
          }`}
          onClick={() =>
            setCurrentPage("map-monitoring")
          }
        >
          <span>⌖</span>
          AI Map Monitoring
        </button>

        {/* HISTORY */}

        <button
          className={`nav-item ${
            currentPage === "history"
              ? "active"
              : ""
          }`}
          onClick={() =>
            setCurrentPage("history")
          }
        >
          <span>◷</span>
          History
        </button>

        {/* PROFILE */}

        <button
          className={`nav-item ${
            currentPage === "profile"
              ? "active"
              : ""
          }`}
          onClick={() =>
            setCurrentPage("profile")
          }
        >
          <span>●</span>
          Profile
        </button>

      </nav>

      {/* SIDEBAR BOTTOM */}

      <div className="sidebar-bottom">

        <button className="logout-btn">
          ↪ Logout
        </button>

        <small>
          Together for a Cleaner City
        </small>

      </div>

    </aside>
  );
});

// ====================================================
// APP
// ====================================================

function App() {

  // ==================================================
  // PAGE STATE
  // ==================================================

  const [currentPage, setCurrentPage] =
    useState("dashboard");

  // ==================================================
  // SELECTED COMPLAINT
  // ==================================================

  const [selectedComplaint, setSelectedComplaint] =
    useState(null);

  // ==================================================
  // CURRENT OFFICER
  // ==================================================

  const currentOfficerId =
    "OFFICER-001";

  const currentOfficerName =
    "Officer A";

  const currentOfficerDepartment =
    "Waste Management";

  // ==================================================
  // AI WORKER TASKS
  // ==================================================

  const [workerTasks] = useState([
    {
      worker: "Worker A",
      workerId: "WORKER-001",
      assignedOfficerId:
        "OFFICER-001",
      assignedOfficer:
        "Officer A",
      department:
        "Waste Management",
      task:
        "Clear garbage from reported location",
      complaintId:
        "CC-10248",
      type: "Garbage",
      location:
        "Vidyagiri, Bagalkot",
      priority: "High",
      status:
        "In Progress",
      progress: 65,
    },

    {
      worker: "Worker B",
      workerId: "WORKER-002",
      assignedOfficerId:
        "OFFICER-001",
      assignedOfficer:
        "Officer A",
      department:
        "Waste Management",
      task:
        "Collect and dispose waste",
      complaintId:
        "CC-10251",
      type:
        "Waste Collection",
      location:
        "Sector 4, Bagalkot",
      priority:
        "Medium",
      status:
        "Pending",
      progress: 0,
    },

    {
      worker: "Worker C",
      workerId: "WORKER-003",
      assignedOfficerId:
        "OFFICER-002",
      assignedOfficer:
        "Officer B",
      department:
        "Waste Management",
      task:
        "Clean illegal dumping area",
      complaintId:
        "CC-10253",
      type:
        "Garbage",
      location:
        "College Road, Bagalkot",
      priority:
        "High",
      status:
        "Completed",
      progress: 100,
    },

    {
      worker: "Worker D",
      workerId: "WORKER-004",
      assignedOfficerId:
        "OFFICER-002",
      assignedOfficer:
        "Officer B",
      department:
        "Waste Management",
      task:
        "Remove roadside waste",
      complaintId:
        "CC-10256",
      type:
        "Waste Removal",
      location:
        "Basaveshwar Main Road, Bagalkot",
      priority:
        "Medium",
      status:
        "In Progress",
      progress: 45,
    },

    {
      worker: "Worker E",
      workerId: "WORKER-005",
      assignedOfficerId:
        "OFFICER-002",
      assignedOfficer:
        "Officer B",
      department:
        "Roads & Infrastructure",
      task:
        "Repair reported pothole",
      complaintId:
        "CC-10247",
      type:
        "Pothole",
      location:
        "Main Road, Bagalkot",
      priority:
        "Medium",
      status:
        "In Progress",
      progress: 55,
    },

    {
      worker: "Worker F",
      workerId: "WORKER-006",
      assignedOfficerId:
        "OFFICER-003",
      assignedOfficer:
        "Officer C",
      department:
        "Electrical / Street Lighting",
      task:
        "Repair damaged street light",
      complaintId:
        "CC-10246",
      type:
        "Street Light",
      location:
        "College Road, Bagalkot",
      priority:
        "High",
      status:
        "Pending",
      progress: 0,
    },
  ]);

  // ==================================================
  // SEARCH / FILTER STATES
  // ==================================================

  const [searchTerm, setSearchTerm] =
    useState("");

  const [statusFilter, setStatusFilter] =
    useState("All");

  const [priorityFilter, setPriorityFilter] =
    useState("All");

  const [typeFilter, setTypeFilter] =
    useState("All");

  // ==================================================
  // COMPLAINT DATA
  // ==================================================

  const [complaints, setComplaints] =
    useState([
      {
        id: "CC-10248",
        type: "Garbage",
        location:
          "Vidyagiri, Bagalkot",
        priority: "High",
        status: "Pending",
        department:
          "Waste Management",
        assignedOfficerId:
          "OFFICER-001",
        assignedOfficer:
          "Officer A",
      },

      {
        id: "CC-10251",
        type:
          "Waste Collection",
        location:
          "Sector 4, Bagalkot",
        priority:
          "Medium",
        status:
          "In Progress",
        department:
          "Waste Management",
        assignedOfficerId:
          "OFFICER-001",
        assignedOfficer:
          "Officer A",
      },

      {
        id: "CC-10253",
        type: "Garbage",
        location:
          "College Road, Bagalkot",
        priority:
          "High",
        status:
          "Completed",
        department:
          "Waste Management",
        assignedOfficerId:
          "OFFICER-001",
        assignedOfficer:
          "Officer A",
      },

      {
        id: "CC-10247",
        type: "Pothole",
        location:
          "Basaveshwar Main Road, Bagalkot",
        priority:
          "Medium",
        status:
          "In Progress",
        department:
          "Roads & Infrastructure",
        assignedOfficerId:
          "OFFICER-002",
        assignedOfficer:
          "Officer B",
      },

      {
        id: "CC-10246",
        type:
          "Street Light",
        location:
          "College Road, Bagalkot",
        priority:
          "High",
        status:
          "Pending",
        department:
          "Electrical / Street Lighting",
        assignedOfficerId:
          "OFFICER-003",
        assignedOfficer:
          "Officer C",
      },

      {
        id: "CC-10245",
        type:
          "Water Leakage",
        location:
          "Sector 4, Bagalkot",
        priority:
          "Medium",
        status:
          "Resolved",
        department:
          "Water Supply",
        assignedOfficerId:
          "OFFICER-004",
        assignedOfficer:
          "Officer D",
      },

      {
        id: "CC-10244",
        type:
          "Road Damage",
        location:
          "Ring Road, Bagalkot",
        priority:
          "High",
        status:
          "Pending",
        department:
          "Roads & Infrastructure",
        assignedOfficerId:
          "OFFICER-005",
        assignedOfficer:
          "Officer E",
      },
    ]);

  // ==================================================
  // UPDATE COMPLAINT STATUS
  // ==================================================

  const handleStatusUpdate = (
    complaintId,
    newStatus
  ) => {

    setComplaints(
      (prevComplaints) =>
        prevComplaints.map(
          (complaint) =>
            complaint.id ===
            complaintId
              ? {
                  ...complaint,
                  status:
                    newStatus,
                }
              : complaint
        )
    );

    setSelectedComplaint(
      (prevComplaint) =>
        prevComplaint &&
        prevComplaint.id ===
          complaintId
          ? {
              ...prevComplaint,
              status:
                newStatus,
            }
          : prevComplaint
    );
  };

  // ==================================================
  // CURRENT OFFICER COMPLAINTS
  // ==================================================

  const officerComplaints =
    complaints.filter(
      (complaint) =>
        complaint.assignedOfficerId ===
        currentOfficerId
    );

  // ==================================================
  // STATISTICS
  // ==================================================

  const totalAssigned =
    officerComplaints.length;

  const pendingCount =
    officerComplaints.filter(
      (complaint) =>
        complaint.status ===
        "Pending"
    ).length;

  const inProgressCount =
    officerComplaints.filter(
      (complaint) =>
        complaint.status ===
        "In Progress"
    ).length;

  const completedCount =
    officerComplaints.filter(
      (complaint) =>
        complaint.status ===
          "Completed" ||
        complaint.status ===
          "Resolved"
    ).length;

  const highPriorityCount =
    officerComplaints.filter(
      (complaint) =>
        complaint.priority ===
        "High"
    ).length;

  // ==================================================
  // FILTER COMPLAINTS
  // ==================================================

  const filteredComplaints =
    officerComplaints.filter(
      (complaint) => {

        const search =
          searchTerm.toLowerCase();

        const matchesSearch =
          complaint.id
            .toLowerCase()
            .includes(search) ||
          complaint.type
            .toLowerCase()
            .includes(search) ||
          complaint.location
            .toLowerCase()
            .includes(search);

        const matchesStatus =
          statusFilter === "All" ||
          complaint.status ===
            statusFilter;

        const matchesPriority =
          priorityFilter === "All" ||
          complaint.priority ===
            priorityFilter;

        const matchesType =
          typeFilter === "All" ||
          complaint.type ===
            typeFilter;

        return (
          matchesSearch &&
          matchesStatus &&
          matchesPriority &&
          matchesType
        );
      }
    );

  // ==================================================
  // MAP LOCATIONS
  // ==================================================

  const officerMapLocations =
    useMemo(() => {

      return complaintLocations.filter(
        (location) =>
          location.assignedOfficerId ===
          currentOfficerId
      );

    }, [currentOfficerId]);

  // ==================================================
  // OPEN COMPLAINT
  // ==================================================

  const openComplaint = (
    complaint
  ) => {

    setSelectedComplaint(
      complaint
    );

    setCurrentPage(
      "details"
    );
  };

  // ==================================================
  // MY COMPLAINTS
  // ==================================================

  if (
    currentPage ===
    "complaints"
  ) {

    return (
      <MyComplaints
        complaints={
          complaints
        }
        onBack={() =>
          setCurrentPage(
            "dashboard"
          )
        }
        onViewComplaint={
          openComplaint
        }
      />
    );
  }

  // ==================================================
  // AI MAP MONITORING
  // ==================================================

  if (
    currentPage ===
    "map-monitoring"
  ) {

    return (
      <AIMapMonitoring
        onBack={() =>
          setCurrentPage(
            "dashboard"
          )
        }
      />
    );
  }

  // ==================================================
  // COMPLAINT DETAILS
  // ==================================================

  if (
    currentPage ===
    "details"
  ) {

    return (
      <ComplaintDetails
        complaint={
          selectedComplaint
        }
        onBack={() =>
          setCurrentPage(
            "complaints"
          )
        }
        onStatusUpdate={
          handleStatusUpdate
        }
      />
    );
  }

  // ==================================================
  // AI WORKER MONITORING
  // ==================================================

  if (
    currentPage ===
    "worker-monitoring"
  ) {

    return (
      <AIWorkerMonitoring
        workerTasks={
          workerTasks
        }
        onBack={() =>
          setCurrentPage(
            "dashboard"
          )
        }
      />
    );
  }

  // ==================================================
  // PROFILE
  // ==================================================

  if (
    currentPage ===
    "profile"
  ) {

    return (
      <Profile
        onBack={() =>
          setCurrentPage(
            "dashboard"
          )
        }
      />
    );
  }

  // ==================================================
  // HISTORY
  // ==================================================

  if (
    currentPage ===
    "history"
  ) {

    const completedComplaints =
      officerComplaints.filter(
        (complaint) =>
          complaint.status ===
            "Completed" ||
          complaint.status ===
            "Resolved"
      );

    return (
      <div className="officer-app">

        <Sidebar
          currentPage={
            currentPage
          }
          setCurrentPage={
            setCurrentPage
          }
        />

        <main className="main-content">

          <header className="top-header">

            <div>
              <h1>
                Complaint History
              </h1>

              <p>
                Previously completed
                complaints assigned
                to you.
              </p>
            </div>

            <div className="officer-profile">

              <div className="avatar">
                O
              </div>

              <div>
                <strong>
                  {
                    currentOfficerName
                  }
                </strong>

                <small>
                  {
                    currentOfficerDepartment
                  }
                </small>
              </div>

            </div>

          </header>

          <section className="card complaints-card">

            <div className="card-header">

              <div>

                <h2>
                  Completed
                  Complaints
                </h2>

                <p>
                  Complaints completed
                  by your assigned team
                </p>

              </div>

              <button
                className="view-all"
                onClick={() =>
                  setCurrentPage(
                    "dashboard"
                  )
                }
              >
                ← Dashboard
              </button>

            </div>

            <div className="table-container">

              <table>

                <thead>

                  <tr>

                    <th>
                      Complaint ID
                    </th>

                    <th>
                      Type
                    </th>

                    <th>
                      Location
                    </th>

                    <th>
                      Priority
                    </th>

                    <th>
                      Status
                    </th>

                    <th>
                      Officer
                    </th>

                  </tr>

                </thead>

                <tbody>

                  {completedComplaints.length >
                  0 ? (

                    completedComplaints.map(
                      (
                        complaint
                      ) => (

                        <tr
                          key={
                            complaint.id
                          }
                        >

                          <td className="complaint-id">
                            {
                              complaint.id
                            }
                          </td>

                          <td>
                            {
                              complaint.type
                            }
                          </td>

                          <td>
                            {
                              complaint.location
                            }
                          </td>

                          <td>

                            <span
                              className={`priority ${complaint.priority.toLowerCase()}`}
                            >
                              {
                                complaint.priority
                              }
                            </span>

                          </td>

                          <td>

                            <span className="status completed">
                              {
                                complaint.status
                              }
                            </span>

                          </td>

                          <td>
                            {
                              complaint.assignedOfficer
                            }
                          </td>

                        </tr>

                      )
                    )

                  ) : (

                    <tr>

                      <td
                        colSpan="6"
                        style={{
                          textAlign:
                            "center",
                          padding:
                            "40px",
                        }}
                      >
                        No completed
                        complaints assigned
                        to you yet.
                      </td>

                    </tr>

                  )}

                </tbody>

              </table>

            </div>

          </section>

        </main>

      </div>
    );
  }

  // ==================================================
  // DASHBOARD
  // ==================================================

  return (
    <div className="officer-app">

      {/* SIDEBAR */}

      <Sidebar
        currentPage={
          currentPage
        }
        setCurrentPage={
          setCurrentPage
        }
      />

      <main className="main-content">

        {/* HEADER */}

        <header className="top-header">

          <div>

            <h1>
              Good Morning,{" "}
              {
                currentOfficerName
              }! 👋
            </h1>

            <p>
              Here's your assigned
              work for today.
            </p>

          </div>

          <LiveDateTime />

          <div className="officer-profile">

            <div className="notification">
              🔔
            </div>

            <div className="avatar">
              O
            </div>

            <div>

              <strong>
                {
                  currentOfficerName
                }
              </strong>

              <small>
                {
                  currentOfficerDepartment
                }
              </small>

            </div>

            <span>⌄</span>

          </div>

        </header>

        {/* STATISTICS */}

        <section className="stats-grid">

          <div className="stat-card">

            <div className="stat-icon green">
              ▣
            </div>

            <div>

              <p>
                Total Assigned
              </p>

              <h2>
                {
                  totalAssigned
                }
              </h2>

              <span>
                Complaints assigned
                to you
              </span>

            </div>

          </div>

          <div className="stat-card">

            <div className="stat-icon yellow">
              ◷
            </div>

            <div>

              <p>
                Pending
              </p>

              <h2>
                {
                  pendingCount
                }
              </h2>

              <span>
                Awaiting action
              </span>

            </div>

          </div>

          <div className="stat-card">

            <div className="stat-icon blue">
              ✣
            </div>

            <div>

              <p>
                In Progress
              </p>

              <h2>
                {
                  inProgressCount
                }
              </h2>

              <span>
                Currently being
                handled
              </span>

            </div>

          </div>

          <div className="stat-card">

            <div className="stat-icon green">
              ✓
            </div>

            <div>

              <p>
                Completed
              </p>

              <h2>
                {
                  completedCount
                }
              </h2>

              <span>
                Resolved tasks
              </span>

            </div>

          </div>

          <div className="stat-card">

            <div className="stat-icon red">
              !
            </div>

            <div>

              <p>
                High Priority
              </p>

              <h2>
                {
                  highPriorityCount
                }
              </h2>

              <span>
                Need close attention
              </span>

            </div>

          </div>

        </section>

        {/* DASHBOARD GRID */}

        <section className="dashboard-grid">

          {/* ASSIGNED COMPLAINTS */}

          <div className="card complaints-card">

            <div className="card-header">

              <div>

                <h2>
                  Today's Assigned
                  Complaints
                </h2>

                <p>
                  Complaints assigned
                  to you by
                  CivicConnect AI
                </p>

              </div>

              <button
                className="view-all"
                onClick={() =>
                  setCurrentPage(
                    "complaints"
                  )
                }
              >
                View All →
              </button>

            </div>

            {/* FILTERS */}

            <div className="complaint-filters">

              <div className="search-box">

                <span>
                  ⌕
                </span>

                <input
                  type="text"
                  placeholder="Search ID, type, location"
                  value={
                    searchTerm
                  }
                  onChange={(e) =>
                    setSearchTerm(
                      e.target.value
                    )
                  }
                />

              </div>

              <select
                value={
                  statusFilter
                }
                onChange={(e) =>
                  setStatusFilter(
                    e.target.value
                  )
                }
              >

                <option value="All">
                  Status: All
                </option>

                <option value="Pending">
                  Status: Pending
                </option>

                <option value="In Progress">
                  Status: In Progress
                </option>

                <option value="Completed">
                  Status: Completed
                </option>

              </select>

              <select
                value={
                  priorityFilter
                }
                onChange={(e) =>
                  setPriorityFilter(
                    e.target.value
                  )
                }
              >

                <option value="All">
                  Priority: All
                </option>

                <option value="High">
                  Priority: High
                </option>

                <option value="Medium">
                  Priority: Medium
                </option>

                <option value="Low">
                  Priority: Low
                </option>

              </select>

              <select
                value={
                  typeFilter
                }
                onChange={(e) =>
                  setTypeFilter(
                    e.target.value
                  )
                }
              >

                <option value="All">
                  Type: All
                </option>

                <option value="Garbage">
                  Type: Garbage
                </option>

                <option value="Waste Collection">
                  Type: Waste Collection
                </option>

                <option value="Pothole">
                  Type: Pothole
                </option>

                <option value="Street Light">
                  Type: Street Light
                </option>

                <option value="Water Leakage">
                  Type: Water Leakage
                </option>

                <option value="Road Damage">
                  Type: Road Damage
                </option>

              </select>

            </div>

            {/* TABLE */}

            <div className="table-container">

              <table>

                <thead>

                  <tr>

                    <th>
                      Complaint ID
                    </th>

                    <th>
                      Type
                    </th>

                    <th>
                      Location
                    </th>

                    <th>
                      Status
                    </th>

                    <th>
                      Priority
                    </th>

                    <th>
                      Actions
                    </th>

                  </tr>

                </thead>

                <tbody>

                  {filteredComplaints.length >
                  0 ? (

                    filteredComplaints.map(
                      (
                        complaint
                      ) => (

                        <tr
                          key={
                            complaint.id
                          }
                        >

                          <td className="complaint-id">
                            {
                              complaint.id
                            }
                          </td>

                          <td>
                            {
                              complaint.type
                            }
                          </td>

                          <td>
                            {
                              complaint.location
                            }
                          </td>

                          <td>

                            <span
                              className={`status ${complaint.status
                                .toLowerCase()
                                .replace(
                                  " ",
                                  "-"
                                )}`}
                            >
                              {
                                complaint.status
                              }
                            </span>

                          </td>

                          <td>

                            <span
                              className={`priority ${complaint.priority.toLowerCase()}`}
                            >
                              {
                                complaint.priority
                              }
                            </span>

                          </td>

                          <td>

                            <button
                              className="view-btn"
                              onClick={() =>
                                openComplaint(
                                  complaint
                                )
                              }
                            >
                              👁 View
                            </button>

                          </td>

                        </tr>

                      )
                    )

                  ) : (

                    <tr>

                      <td
                        colSpan="6"
                        style={{
                          textAlign:
                            "center",
                          padding:
                            "30px",
                        }}
                      >
                        No complaints
                        found.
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

                <h2>
                  Complaint Locations
                </h2>

                <p>
                  Interactive map view
                </p>

              </div>

              <span className="satellite-label">
                🗺️ Live Map
              </span>

            </div>

            <div className="real-map">

              <DashboardMap
                locations={
                  officerMapLocations
                }
                currentOfficerName={
                  currentOfficerName
                }
              />

            </div>

          </div>

          {/* RECENT ACTIVITY */}

          <div className="card activity-card">

            <div className="card-header">

              <h2>
                Recent Activity
              </h2>

              <button
                className="view-all"
                onClick={() =>
                  setCurrentPage(
                    "history"
                  )
                }
              >
                View All →
              </button>

            </div>

            {officerComplaints.length >
            0 ? (

              officerComplaints.map(
                (
                  complaint,
                  index
                ) => (

                  <div
                    className="activity"
                    key={
                      complaint.id
                    }
                  >

                    <div
                      className={`activity-icon ${
                        complaint.status ===
                        "Completed"
                          ? "green"
                          : complaint.status ===
                            "In Progress"
                          ? "blue"
                          : "yellow"
                      }`}
                    >
                      {
                        complaint.status ===
                        "Completed"
                          ? "✓"
                          : complaint.status ===
                            "In Progress"
                          ? "✣"
                          : "!"
                      }
                    </div>

                    <div>

                      <strong>

                        {
                          complaint.status ===
                          "Completed"
                            ? `Complaint completed: ${complaint.id}`
                            : complaint.status ===
                              "In Progress"
                            ? `Work in progress: ${complaint.id}`
                            : `New complaint assigned: ${complaint.id}`
                        }

                      </strong>

                      <p>

                        {
                          complaint.type
                        }

                        {" • "}

                        {
                          complaint.location
                        }

                      </p>

                    </div>

                    <span>

                      {
                        index ===
                        0
                          ? "15 min ago"
                          : `${
                              30 +
                              index *
                                15
                            } min ago`
                      }

                    </span>

                  </div>

                )
              )

            ) : (

              <p
                style={{
                  padding:
                    "20px",
                  textAlign:
                    "center",
                }}
              >
                No recent activity.
              </p>

            )}

          </div>

          {/* QUICK ACTIONS */}

          <div className="card quick-card">

            <div className="card-header">

              <h2>
                Quick Actions
              </h2>

            </div>

            <div className="quick-grid">

              {/* VIEW COMPLAINTS */}

              <button
                onClick={() =>
                  setCurrentPage(
                    "complaints"
                  )
                }
              >

                <span>
                  ▣
                </span>

                <div>

                  <strong>
                    View My Complaints
                  </strong>

                  <small>
                    Check AI-assigned
                    complaints
                  </small>

                </div>

              </button>

              {/* WORKER MONITORING */}

              <button
                onClick={() =>
                  setCurrentPage(
                    "worker-monitoring"
                  )
                }
              >

                <span>
                  🤖
                </span>

                <div>

                  <strong>
                    AI Worker Monitoring
                  </strong>

                  <small>
                    Monitor AI-assigned
                    worker tasks
                  </small>

                </div>

              </button>

              {/* MAP MONITORING */}

              <button
                onClick={() =>
                  setCurrentPage(
                    "map-monitoring"
                  )
                }
              >

                <span>
                  🗺️
                </span>

                <div>

                  <strong>
                    AI Map Monitoring
                  </strong>

                  <small>
                    Monitor complaint
                    locations
                  </small>

                </div>

              </button>

              {/* DETAILS */}

              <button
                onClick={() => {

                  if (
                    officerComplaints.length >
                    0
                  ) {

                    openComplaint(
                      officerComplaints[0]
                    );

                  }

                }}
              >

                <span>
                  👁
                </span>

                <div>

                  <strong>
                    View Complaint Details
                  </strong>

                  <small>
                    Review AI analysis
                    and status
                  </small>

                </div>

              </button>

              {/* HISTORY */}

              <button
                onClick={() =>
                  setCurrentPage(
                    "history"
                  )
                }
              >

                <span>
                  ◷
                </span>

                <div>

                  <strong>
                    View History
                  </strong>

                  <small>
                    See completed
                    complaints
                  </small>

                </div>

              </button>

              {/* PROFILE */}

              <button
                onClick={() =>
                  setCurrentPage(
                    "profile"
                  )
                }
              >

                <span>
                  ●
                </span>

                <div>

                  <strong>
                    Officer Profile
                  </strong>

                  <small>
                    View your officer
                    information
                  </small>

                </div>

              </button>

            </div>

          </div>

        </section>

      </main>

    </div>
  );
}

export default App;