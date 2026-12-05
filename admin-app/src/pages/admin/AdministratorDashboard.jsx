import "./AdministratorDashboard.css";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search, FileText, Clock, Loader, CheckCircle2, MapPin, Eye } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import {
  CATEGORY_COUNTS,
  TYPE_META,
  LOCATIONS,
  HOTSPOT_POSITIONS,
  statusClass,
  priorityClass,
} from "../../data/complaintsData";
import { useComplaints, useOfficers, useUrgentComplaints } from "../../data/complaintStore";
import { DEPARTMENTS, REGIONS } from "../../data/officersData";

/* ------------------------------------------------------------------ */
/* Component                                                           */
/* ------------------------------------------------------------------ */

function AdministratorDashboard() {
  const navigate = useNavigate();

  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [typeFilter, setTypeFilter] = useState("All");

  // Shared in-memory store (src/data/complaintStore.js), the same records every admin page reads.
  // Replace with a FastAPI request later.
  const complaints = useComplaints();
  const officers = useOfficers();
  const urgentComplaints = useUrgentComplaints();
  const [analyticsRegion, setAnalyticsRegion] = useState("All");
  const [analyticsDepartment, setAnalyticsDepartment] = useState("All");

  /* ---------- Derived statistics (all from the same dataset) ---------- */

  const stats = useMemo(() => {
    const total = complaints.length;
    const pending = complaints.filter((c) => c.status === "Pending").length;
    const inProgress = complaints.filter((c) => c.status === "In Progress").length;
    const resolved = complaints.filter((c) => c.status === "Resolved").length;
    return { total, pending, inProgress, resolved };
  }, [complaints]);

  const categoryData = useMemo(() => {
    return CATEGORY_COUNTS.map((item) => ({
      type: item.type,
      color: TYPE_META[item.type].color,
      count: complaints.filter((c) => c.type === item.type).length,
    }));
  }, [complaints]);

  const departmentData = useMemo(() => {
    return CATEGORY_COUNTS.map((item) => {
      const meta = TYPE_META[item.type];
      return {
        type: item.type,
        name: meta.shortDepartment,
        icon: meta.icon,
        count: complaints.filter((c) => TYPE_META[c.type].department === meta.department).length,
      };
    });
  }, [complaints]);

  const hotspots = useMemo(() => {
    return LOCATIONS.map((location) => {
      const items = complaints.filter((c) => c.location === location);
      const typeCounts = {};
      items.forEach((c) => {
        typeCounts[c.type] = (typeCounts[c.type] || 0) + 1;
      });
      let dominantType = "Pothole";
      let best = -1;
      Object.keys(typeCounts).forEach((type) => {
        if (typeCounts[type] > best) {
          best = typeCounts[type];
          dominantType = type;
        }
      });
      return { location, count: items.length, dominantType };
    }).sort((a, b) => b.count - a.count);
  }, [complaints]);

  const maxHotspot = hotspots.length > 0 ? hotspots[0].count : 1;

  const analyticsRows = useMemo(() => REGIONS.map((region) => {
    const regionComplaints = complaints.filter((item) => (item.region || item.location) === region && (analyticsDepartment === "All" || TYPE_META[item.type]?.department === analyticsDepartment));
    const regionOfficers = officers.filter((item) => item.region === region && (analyticsDepartment === "All" || item.department === analyticsDepartment));
    return { region, complaints: regionComplaints.length, pending: regionComplaints.filter((item) => item.status === "Pending").length, resolved: regionComplaints.filter((item) => item.status === "Resolved").length, officers: regionOfficers.length };
  }).filter((row) => analyticsRegion === "All" || row.region === analyticsRegion), [complaints, officers, analyticsRegion, analyticsDepartment]);

  const departmentAnalytics = DEPARTMENTS.filter((department) => analyticsDepartment === "All" || department === analyticsDepartment).map((department) => ({
    department,
    complaints: complaints.filter((item) => TYPE_META[item.type]?.department === department && (analyticsRegion === "All" || (item.region || item.location) === analyticsRegion)).length,
    officers: officers.filter((item) => item.department === department && (analyticsRegion === "All" || item.region === analyticsRegion)).length,
    workload: officers.filter((item) => item.department === department && (analyticsRegion === "All" || item.region === analyticsRegion)).reduce((sum, item) => sum + item.assignedIds.length, 0),
  }));
  const assignedOpenIds = new Set(officers.flatMap((officer) => officer.assignedIds));
  const unassignedCount = complaints.filter((item) => item.status !== "Resolved" && (analyticsRegion === "All" || (item.region || item.location) === analyticsRegion) && (analyticsDepartment === "All" || TYPE_META[item.type]?.department === analyticsDepartment) && !assignedOpenIds.has(item.id)).length;

  /* ---------- Donut chart geometry ---------- */

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const donutSegments = useMemo(() => {
    let offset = 0;
    return categoryData.map((item) => {
      const length = (item.count / stats.total) * circumference;
      const segment = { ...item, length, offset };
      offset += length;
      return segment;
    });
  }, [categoryData, stats.total, circumference]);

  /* ---------- Filtering ---------- */

  const filteredComplaints = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return complaints.filter((c) => {
      const matchesSearch =
        query === "" ||
        c.id.toLowerCase().includes(query) ||
        c.type.toLowerCase().includes(query) ||
        c.location.toLowerCase().includes(query) ||
        c.status.toLowerCase().includes(query);
      const matchesStatus = statusFilter === "All" || c.status === statusFilter;
      const matchesPriority = priorityFilter === "All" || c.priority === priorityFilter;
      const matchesType = typeFilter === "All" || c.type === typeFilter;
      return matchesSearch && matchesStatus && matchesPriority && matchesType;
    });
  }, [complaints, searchText, statusFilter, priorityFilter, typeFilter]);

  // The dashboard only previews the latest complaints. "View All" opens the full page.
  const visibleComplaints = filteredComplaints.slice(0, 8);

  const filtersActive =
    searchText !== "" || statusFilter !== "All" || priorityFilter !== "All" || typeFilter !== "All";

  /* ---------- Effects ---------- */

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Handlers ---------- */

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet. It will be added in a later step.`);
  }

  function handleStatCard(status) {
    setStatusFilter(status);
  }

  function handleLegendClick(type) {
    setTypeFilter((current) => (current === type ? "All" : type));
  }

  function clearFilters() {
    setSearchText("");
    setStatusFilter("All");
    setPriorityFilter("All");
    setTypeFilter("All");
  }

  const statCards = [
    {
      key: "All",
      label: "Total Complaints",
      value: stats.total,
      icon: FileText,
      tone: "green",
      note: "All records",
    },
    {
      key: "Pending",
      label: "Pending",
      value: stats.pending,
      icon: Clock,
      tone: "gold",
      note: `${Math.round((stats.pending / stats.total) * 100)}% of total`,
    },
    {
      key: "In Progress",
      label: "In Progress",
      value: stats.inProgress,
      icon: Loader,
      tone: "teal",
      note: `${Math.round((stats.inProgress / stats.total) * 100)}% of total`,
    },
    {
      key: "Resolved",
      label: "Resolved",
      value: stats.resolved,
      icon: CheckCircle2,
      tone: "leaf",
      note: `${Math.round((stats.resolved / stats.total) * 100)}% of total`,
    },
  ];

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="dashboard"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />

      {/* ---------------- Main ---------------- */}
      <div className="ad-main">
        <AdminHeader
          title="Welcome, Administrator ðŸ‘‹"
          subtitle="Here's what's happening in your city today."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {/* ---------- Statistics ---------- */}
          <section className="ad-stats" aria-label="Complaint statistics">
            {statCards.map((card) => {
              const Icon = card.icon;
              const selected = statusFilter === card.key;
              return (
                <button
                  key={card.key}
                  type="button"
                  className={`ad-stat-card ad-tone-${card.tone} ${selected ? "ad-stat-selected" : ""}`}
                  onClick={() => handleStatCard(card.key)}
                  aria-pressed={selected}
                  aria-label={`${card.label}: ${card.value}. Filter recent complaints.`}
                >
                  <span className="ad-stat-icon">
                    <Icon size={20} />
                  </span>
                  <span className="ad-stat-body">
                    <span className="ad-stat-label">{card.label}</span>
                    <span className="ad-stat-value">{card.value}</span>
                    <span className="ad-stat-note">{card.note}</span>
                  </span>
                </button>
              );
            })}
          </section>

          {/* ---------- Chart + Recent complaints ---------- */}
          <div className="ad-grid-top">
            <section className="ad-card" aria-labelledby="ad-type-title">
              <div className="ad-card-head">
                <h2 id="ad-type-title">Complaints by Type</h2>
              </div>
              <div className="ad-chart-wrap">
                <div className="ad-donut">
                  <svg
                    viewBox="0 0 140 140"
                    width="170"
                    height="170"
                    role="img"
                    aria-label="Donut chart of complaints by type"
                  >
                    <g transform="rotate(-90 70 70)">
                      <circle
                        cx="70"
                        cy="70"
                        r={radius}
                        fill="none"
                        stroke="#e8eddc"
                        strokeWidth="22"
                      />
                      {donutSegments.map((segment) => (
                        <circle
                          key={segment.type}
                          cx="70"
                          cy="70"
                          r={radius}
                          fill="none"
                          stroke={segment.color}
                          strokeWidth="22"
                          strokeDasharray={`${segment.length} ${circumference - segment.length}`}
                          strokeDashoffset={-segment.offset}
                          opacity={typeFilter === "All" || typeFilter === segment.type ? 1 : 0.3}
                        />
                      ))}
                    </g>
                  </svg>
                  <div className="ad-donut-center">
                    <strong>{stats.total}</strong>
                    <span>Total</span>
                  </div>
                </div>

                <ul className="ad-legend">
                  {categoryData.map((item) => (
                    <li key={item.type}>
                      <button
                        type="button"
                        className={`ad-legend-btn ${typeFilter === item.type ? "ad-legend-active" : ""}`}
                        onClick={() => handleLegendClick(item.type)}
                        aria-pressed={typeFilter === item.type}
                        title={`Filter recent complaints by ${item.type}`}
                      >
                        <span className="ad-dot" style={{ background: item.color }} />
                        <span className="ad-legend-name">{item.type}</span>
                        <span className="ad-legend-count">{item.count}</span>
                        <span className="ad-legend-pct">
                          ({Math.round((item.count / stats.total) * 100)}%)
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            <section className="ad-card" aria-labelledby="ad-recent-title">
              <div className="ad-card-head">
                <h2 id="ad-recent-title">Recent Complaints</h2>
                <button
                  type="button"
                  className="ad-link-btn"
                  onClick={() => navigate("/admin/complaints")}
                >
                  View All
                </button>
              </div>

              <div className="ad-filters">
                <label className="ad-search">
                  <Search size={14} />
                  <input
                    type="search"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Search ID, type, location"
                    aria-label="Search complaints"
                  />
                </label>
                <select
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  aria-label="Filter by status"
                >
                  <option value="All">Status: All</option>
                  <option value="Pending">Pending</option>
                  <option value="In Progress">In Progress</option>
                  <option value="Resolved">Resolved</option>
                </select>
                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  aria-label="Filter by priority"
                >
                  <option value="All">Priority: All</option>
                  <option value="High">High</option>
                  <option value="Medium">Medium</option>
                  <option value="Low">Low</option>
                </select>
                <select
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                  aria-label="Filter by type"
                >
                  <option value="All">Type: All</option>
                  {CATEGORY_COUNTS.map((item) => (
                    <option key={item.type} value={item.type}>
                      {item.type}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ad-table-wrap">
                <table className="ad-table">
                  <thead>
                    <tr>
                      <th scope="col">Complaint ID</th>
                      <th scope="col">Type</th>
                      <th scope="col">Location</th>
                      <th scope="col">Status</th>
                      <th scope="col">Priority</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleComplaints.length === 0 ? (
                      <tr>
                        <td colSpan="6" className="ad-empty">
                          No complaints match the current filters.
                        </td>
                      </tr>
                    ) : (
                      visibleComplaints.map((item) => (
                        <tr key={item.id}>
                          <td className="ad-id">{item.id}</td>
                          <td>{item.type}</td>
                          <td>{item.location}</td>
                          <td>
                            <span className={statusClass(item.status)}>{item.status}</span>
                          </td>
                          <td>
                            <span className={priorityClass(item.priority)}>{item.priority}</span>
                          </td>
                          <td>
                            <button
                              type="button"
                              className="ad-view-btn"
                              onClick={() => setSelectedComplaint(item)}
                              aria-label={`View details for ${item.id}`}
                            >
                              <Eye size={13} /> View
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>

              <div className="ad-table-foot">
                <span>
                  Showing {visibleComplaints.length} of {filteredComplaints.length} complaints
                  {filtersActive ? " (filtered)" : ""}
                </span>
                {filtersActive && (
                  <button type="button" className="ad-link-btn" onClick={clearFilters}>
                    Clear filters
                  </button>
                )}
              </div>
            </section>
          </div>

          {/* ---------- Departments + Hotspots ---------- */}
          <div className="ad-grid-bottom">
            <section className="ad-card" aria-labelledby="ad-dept-title">
              <div className="ad-card-head">
                <h2 id="ad-dept-title">Department-wise Complaints</h2>
                <button
                  type="button"
                  className="ad-link-btn"
                  onClick={() => navigate("/admin/departments")}
                >
                  View All
                </button>
              </div>
              <ul className="ad-dept-grid">
                {departmentData.map((dept) => {
                  const Icon = dept.icon;
                  return (
                    <li key={dept.type} className="ad-dept-item">
                      <span className="ad-dept-icon" style={{ color: TYPE_META[dept.type].color }}>
                        <Icon size={20} />
                      </span>
                      <span className="ad-dept-name">{dept.name}</span>
                      <strong className="ad-dept-count">{dept.count}</strong>
                    </li>
                  );
                })}
              </ul>
            </section>

            <section className="ad-card" aria-labelledby="ad-hot-title">
              <div className="ad-card-head">
                <h2 id="ad-hot-title">Problem Hotspots</h2>
                <button
                  type="button"
                  className="ad-link-btn"
                  onClick={() => navigate("/admin/map")}
                >
                  View All
                </button>
              </div>

              <div className="ad-hot-body">
                <div
                  className="ad-map"
                  role="img"
                  aria-label="Simulated hotspot preview. Not a real map."
                >
                  <svg
                    className="ad-map-svg"
                    viewBox="0 0 200 120"
                    width="200"
                    height="120"
                    preserveAspectRatio="none"
                    aria-hidden="true"
                  >
                    <rect width="200" height="120" fill="#eaf0dc" />
                    <path d="M0 90 C40 70 70 100 110 80 S170 60 200 70" stroke="#bcd9d4" strokeWidth="9" fill="none" />
                    <path d="M0 30 L200 50" stroke="#fffdf2" strokeWidth="4" />
                    <path d="M60 0 L90 120" stroke="#fffdf2" strokeWidth="4" />
                    <path d="M130 0 L110 120" stroke="#fffdf2" strokeWidth="3" />
                    <path d="M0 65 L200 95" stroke="#fffdf2" strokeWidth="2.5" />
                    <rect x="150" y="8" width="38" height="22" rx="4" fill="#d3e5c6" />
                    <rect x="10" y="95" width="34" height="18" rx="4" fill="#d3e5c6" />
                  </svg>

                  {hotspots.map((spot) => {
                    const pos = HOTSPOT_POSITIONS[spot.location];
                    const size = 12 + Math.round((spot.count / maxHotspot) * 10);
                    return (
                      <span
                        key={spot.location}
                        className="ad-marker"
                        style={{
                          left: `${pos.x}%`,
                          top: `${pos.y}%`,
                          width: size,
                          height: size,
                          background: TYPE_META[spot.dominantType].color,
                        }}
                        title={`${spot.location}: ${spot.count} complaints (mostly ${spot.dominantType})`}
                      />
                    );
                  })}

                  <button
                    type="button"
                    className="ad-map-btn"
                    onClick={() => navigate("/admin/map")}
                  >
                    <MapPin size={12} /> View Map
                  </button>
                  <span className="ad-map-tag">Simulated preview</span>
                </div>

                <ol className="ad-hot-list">
                  {hotspots.slice(0, 5).map((spot) => (
                    <li key={spot.location}>
                      <span className="ad-dot" style={{ background: TYPE_META[spot.dominantType].color }} />
                      <span className="ad-hot-name">
                        {spot.location}
                        <small>Mostly {spot.dominantType}</small>
                      </span>
                      <strong>{spot.count}</strong>
                    </li>
                  ))}
                </ol>
              </div>
            </section>
          </div>

          <section className="ad-card" aria-labelledby="ad-region-analytics-title">
            <div className="ad-card-head"><h2 id="ad-region-analytics-title">Region & Department Analytics</h2>
              <div className="ad-filters">
                <select aria-label="Analytics region filter" value={analyticsRegion} onChange={(event) => setAnalyticsRegion(event.target.value)}><option value="All">All Regions</option>{REGIONS.map((region) => <option key={region}>{region}</option>)}</select>
                <select aria-label="Analytics department filter" value={analyticsDepartment} onChange={(event) => setAnalyticsDepartment(event.target.value)}><option value="All">All Departments</option>{DEPARTMENTS.map((department) => <option key={department}>{department}</option>)}</select>
              </div>
            </div>
            <p className="ad-table-foot">Unassigned open complaints: <strong>{unassignedCount}</strong></p>
            <div className="ad-table-wrap"><table className="ad-table"><thead><tr><th>Region</th><th>Complaints</th><th>Pending</th><th>Resolved</th><th>Officers</th></tr></thead><tbody>{analyticsRows.map((row) => <tr key={row.region}><td>{row.region}</td><td>{row.complaints}</td><td>{row.pending}</td><td>{row.resolved}</td><td>{row.officers}</td></tr>)}</tbody></table></div>
            <div className="ad-table-wrap"><table className="ad-table"><thead><tr><th>Department</th><th>Complaints</th><th>Officers</th><th>Open workload</th></tr></thead><tbody>{departmentAnalytics.map((row) => <tr key={row.department}><td>{row.department}</td><td>{row.complaints}</td><td>{row.officers}</td><td>{row.workload}</td></tr>)}</tbody></table></div>
          </section>
        </main>
      </div>

      {selectedComplaint && (
        <ComplaintDetailsModal
          complaint={selectedComplaint}
          onClose={() => setSelectedComplaint(null)}
          onOpenFullPage={() => showUnavailable("The full complaint details page")}
        />
      )}

      {notice && (
        <div className="ad-toast" role="status" aria-live="polite">
          {notice}
        </div>
      )}
    </div>
  );
}

export default AdministratorDashboard;
