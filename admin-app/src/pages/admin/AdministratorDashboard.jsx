import "./AdministratorDashboard.css";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { Search, FileText, Clock, Loader, CheckCircle2, MapPin, Eye, Building2 } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import {
  TYPE_META,
  statusClass,
  priorityClass,
} from "../../data/complaintsData";
import { UNASSIGNED_DEPARTMENT, getComplaintDepartment } from "../../data/departmentsData";
import {
  useAdminData,
  useComplaints,
  useOfficers,
  useUrgentComplaints,
} from "../../data/complaintStore";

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

  const complaints = useComplaints();
  const officers = useOfficers();
  const urgentComplaints = useUrgentComplaints();
  const { loading: complaintsLoading, error: complaintsError } = useAdminData();
  const [analyticsRegion, setAnalyticsRegion] = useState("All");
  const [analyticsDepartment, setAnalyticsDepartment] = useState("All");
  const complaintTypes = useMemo(
    () => [...new Set(complaints.map((complaint) => complaint.type).filter(Boolean))].sort(),
    [complaints]
  );

  /* ---------- Derived statistics (all from the same dataset) ---------- */

  const stats = useMemo(() => {
    const total = complaints.length;
    const pending = complaints.filter((c) => c.status === "Pending").length;
    const inProgress = complaints.filter((c) => c.status === "In Progress").length;
    const resolved = complaints.filter((c) => c.status === "Resolved").length;
    return { total, pending, inProgress, resolved };
  }, [complaints]);

  const categoryData = useMemo(() => {
    return complaintTypes.map((type) => ({
      type,
      color: TYPE_META[type]?.color || "#8a9a90",
      count: complaints.filter((complaint) => complaint.type === type).length,
    }));
  }, [complaints, complaintTypes]);

  const departmentData = useMemo(() => {
    const departmentNames = [...new Set([
      ...complaints.map(getComplaintDepartment),
      ...officers.map((officer) => officer.department),
    ].filter((department) => department && department !== UNASSIGNED_DEPARTMENT))].sort();
    return departmentNames.map((name) => ({
      name,
      icon: Building2,
      count: complaints.filter((complaint) => getComplaintDepartment(complaint) === name).length,
    }));
  }, [complaints, officers]);

  const hotspots = useMemo(() => {
    const locations = [...new Set(complaints.map((complaint) => complaint.region || complaint.location).filter(Boolean))];
    return locations.map((location) => {
      const items = complaints.filter((c) => (c.region || c.location) === location);
      const typeCounts = {};
      items.forEach((c) => {
        typeCounts[c.type] = (typeCounts[c.type] || 0) + 1;
      });
      const dominantType = Object.keys(typeCounts).sort((a, b) => typeCounts[b] - typeCounts[a])[0];
      return { location, count: items.length, dominantType };
    }).sort((a, b) => b.count - a.count);
  }, [complaints]);

  const regions = useMemo(() => [...new Set([
    ...complaints.map((item) => item.region || item.location),
    ...officers.map((item) => item.region),
  ].filter(Boolean))].sort(), [complaints, officers]);
  const departments = useMemo(() => [...new Set([
    ...complaints.map(getComplaintDepartment).filter((department) => department !== UNASSIGNED_DEPARTMENT),
    ...officers.map((item) => item.department),
  ].filter(Boolean))].sort(), [complaints, officers]);

  const analyticsRows = useMemo(() => regions.map((region) => {
    const regionComplaints = complaints.filter((item) => (item.region || item.location) === region && (analyticsDepartment === "All" || getComplaintDepartment(item) === analyticsDepartment));
    const regionOfficers = officers.filter((item) => item.region === region && (analyticsDepartment === "All" || item.department === analyticsDepartment));
    return { region, complaints: regionComplaints.length, pending: regionComplaints.filter((item) => item.status === "Pending").length, resolved: regionComplaints.filter((item) => item.status === "Resolved").length, officers: regionOfficers.length };
  }).filter((row) => analyticsRegion === "All" || row.region === analyticsRegion), [complaints, officers, regions, analyticsRegion, analyticsDepartment]);

  const departmentAnalytics = departments.filter((department) => analyticsDepartment === "All" || department === analyticsDepartment).map((department) => ({
    department,
    complaints: complaints.filter((item) => getComplaintDepartment(item) === department && (analyticsRegion === "All" || (item.region || item.location) === analyticsRegion)).length,
    officers: officers.filter((item) => item.department === department && (analyticsRegion === "All" || item.region === analyticsRegion)).length,
    workload: officers.filter((item) => item.department === department && (analyticsRegion === "All" || item.region === analyticsRegion)).reduce((sum, item) => sum + item.assignedIds.length, 0),
  }));
  const assignedOpenIds = new Set(officers.flatMap((officer) => officer.assignedIds));
  const unassignedCount = complaints.filter((item) => item.status !== "Resolved" && (analyticsRegion === "All" || (item.region || item.location) === analyticsRegion) && (analyticsDepartment === "All" || getComplaintDepartment(item) === analyticsDepartment) && !assignedOpenIds.has(item.id)).length;
  const unassignedOpenComplaints = complaints.filter(
    (item) =>
      item.status !== "Resolved" &&
      (!assignedOpenIds.has(item.id) || item.assignmentReason)
  );
  const percentage = (count) => (stats.total ? Math.round((count / stats.total) * 100) : 0);

  /* ---------- Donut chart geometry ---------- */

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const donutSegments = useMemo(() => {
    if (stats.total === 0) return [];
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
      note: `${percentage(stats.pending)}% of total`,
    },
    {
      key: "In Progress",
      label: "In Progress",
      value: stats.inProgress,
      icon: Loader,
      tone: "teal",
      note: `${percentage(stats.inProgress)}% of total`,
    },
    {
      key: "Resolved",
      label: "Resolved",
      value: stats.resolved,
      icon: CheckCircle2,
      tone: "leaf",
      note: `${percentage(stats.resolved)}% of total`,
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
          {complaintsError && <p role="alert">{complaintsError}</p>}
          {complaintsLoading && <p role="status">Loading complaints and assignments...</p>}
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

          {unassignedOpenComplaints.length > 0 && (
            <section className="ad-card" aria-labelledby="ad-unassigned-title">
              <div className="ad-card-head">
                <h2 id="ad-unassigned-title">Unassigned complaints</h2>
                <button
                  type="button"
                  className="ad-link-btn"
                  onClick={() => navigate("/admin/tracking")}
                >
                  Review assignments
                </button>
              </div>
              <ul>
                {unassignedOpenComplaints.slice(0, 6).map((complaint) => (
                  <li key={complaint.id}>
                    <strong>{complaint.id}</strong>
                    {" — "}{complaint.type || "Uncategorized"}
                    {" · "}{getComplaintDepartment(complaint)}
                    {" · "}{complaint.region || "Region unidentified"}
                    <p>{complaint.assignmentReason || "No officer has been assigned yet."}</p>
                  </li>
                ))}
              </ul>
            </section>
          )}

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
                  {categoryData.length === 0 ? (
                    <li className="ad-empty-state">No complaint data available.</li>
                  ) : categoryData.map((item) => (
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
                          ({percentage(item.count)}%)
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
                  {complaintTypes.map((type) => (
                    <option key={type} value={type}>
                      {type}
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
                          {complaints.length === 0
                            ? "No complaints available."
                            : "No complaints match the current filters."}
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
                {departmentData.length === 0 ? (
                  <li className="ad-empty-state">No department data available.</li>
                ) : departmentData.map((dept) => {
                  const Icon = dept.icon;
                  return (
                    <li key={dept.name} className="ad-dept-item">
                      <span className="ad-dept-icon" style={{ color: "var(--ad-sidebar-dark)" }}>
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
                >
                  <span className="ad-map-empty" role="status">
                    {hotspots.length ? "Location map data is not available." : "No complaint location data available."}
                  </span>
                  <button
                    type="button"
                    className="ad-map-btn"
                    onClick={() => navigate("/admin/map")}
                  >
                    <MapPin size={12} /> View Map
                  </button>
                </div>

                <ol className="ad-hot-list">
                  {hotspots.length === 0 ? (
                    <li className="ad-empty-state">No complaint locations available.</li>
                  ) : hotspots.slice(0, 5).map((spot) => (
                    <li key={spot.location}>
                      <span className="ad-dot" style={{ background: TYPE_META[spot.dominantType]?.color }} />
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
                <select aria-label="Analytics region filter" value={analyticsRegion} onChange={(event) => setAnalyticsRegion(event.target.value)}><option value="All">All Regions</option>{regions.map((region) => <option key={region}>{region}</option>)}</select>
                <select aria-label="Analytics department filter" value={analyticsDepartment} onChange={(event) => setAnalyticsDepartment(event.target.value)}><option value="All">All Departments</option>{departments.map((department) => <option key={department}>{department}</option>)}</select>
              </div>
            </div>
            <p className="ad-table-foot">Unassigned open complaints: <strong>{unassignedCount}</strong></p>
            <div className="ad-table-wrap"><table className="ad-table"><thead><tr><th>Region</th><th>Complaints</th><th>Pending</th><th>Resolved</th><th>Officers</th></tr></thead><tbody>{analyticsRows.length === 0 ? <tr><td colSpan="5" className="ad-empty">No region data available.</td></tr> : analyticsRows.map((row) => <tr key={row.region}><td>{row.region}</td><td>{row.complaints}</td><td>{row.pending}</td><td>{row.resolved}</td><td>{row.officers}</td></tr>)}</tbody></table></div>
            <div className="ad-table-wrap"><table className="ad-table"><thead><tr><th>Department</th><th>Complaints</th><th>Officers</th><th>Open workload</th></tr></thead><tbody>{departmentAnalytics.length === 0 ? <tr><td colSpan="4" className="ad-empty">No department data available.</td></tr> : departmentAnalytics.map((row) => <tr key={row.department}><td>{row.department}</td><td>{row.complaints}</td><td>{row.officers}</td><td>{row.workload}</td></tr>)}</tbody></table></div>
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
