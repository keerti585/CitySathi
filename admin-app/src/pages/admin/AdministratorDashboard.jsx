import "./AdministratorDashboard.css";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  Building2,
  CheckCircle2,
  Clock,
  Eye,
  FileText,
  Loader,
  RefreshCw,
  Search,
} from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ProblemHotspotMap from "../../components/ProblemHotspotMap";
import {
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
  TYPE_META,
  getAdministratorCategoryOptions,
  priorityClass,
  statusClass,
} from "../../data/complaintsData";
import {
  getAllAdminComplaints,
  getAdminComplaint,
  getDashboardSummary,
  getProblemHotspots,
  getUrgentComplaints,
} from "../../services/adminComplaintService";
import { getDepartments } from "../../services/adminDepartmentService";
import { getComplaintLocation } from "../../utils/complaintLocation";

function AdministratorDashboard() {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [summary, setSummary] = useState(null);
  const [urgentAlerts, setUrgentAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [hotspots, setHotspots] = useState([]);
  const [hotspotsLoading, setHotspotsLoading] = useState(true);
  const [hotspotsError, setHotspotsError] = useState("");
  const [mapComplaints, setMapComplaints] = useState([]);
  const [mapComplaintsLoading, setMapComplaintsLoading] = useState(true);
  const [mapComplaintsError, setMapComplaintsError] = useState("");
  const [departmentOptions, setDepartmentOptions] = useState([]);
  const [departmentsError, setDepartmentsError] = useState("");
  const [hotspotDepartmentId, setHotspotDepartmentId] = useState("All");
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [detailError, setDetailError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [typeFilter, setTypeFilter] = useState("All");
  const [hotspotCategory, setHotspotCategory] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [analyticsRegion, setAnalyticsRegion] = useState("All");
  const [analyticsDepartment, setAnalyticsDepartment] = useState("All");

  async function loadSummary() {
    const [summaryResult, alertsResult] = await Promise.allSettled([
      getDashboardSummary(),
      getUrgentComplaints(),
    ]);
    if (summaryResult.status === "fulfilled") {
      setSummary(summaryResult.value);
    } else {
      setError(summaryResult.reason.message || "Unable to load dashboard data.");
    }
    if (alertsResult.status === "fulfilled") {
      setUrgentAlerts(alertsResult.value);
    }
    setLoading(false);
  }

  function refreshSummary() {
    setLoading(true);
    setError("");
    loadSummary();
  }

  useEffect(() => {
    let active = true;
    Promise.allSettled([getDashboardSummary(), getUrgentComplaints()]).then(
      ([summaryResult, alertsResult]) => {
        if (!active) return;
        if (summaryResult.status === "fulfilled") {
          setSummary(summaryResult.value);
        } else {
          setError(
            summaryResult.reason.message || "Unable to load dashboard data."
          );
        }
        if (alertsResult.status === "fulfilled") {
          setUrgentAlerts(alertsResult.value);
        }
        setLoading(false);
      }
    );
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    getProblemHotspots({
      category: hotspotCategory || undefined,
      departmentId: hotspotDepartmentId === "All" ? undefined : hotspotDepartmentId,
      status: statusFilter === "All" ? undefined : statusFilter,
      priority: priorityFilter === "All" ? undefined : priorityFilter,
      dateFrom,
      dateTo,
    })
      .then((data) => {
        if (active) {
          setHotspots(data);
          setHotspotsError("");
        }
      })
      .catch((requestError) => {
        if (active) {
          setHotspots([]);
          setHotspotsError(
            requestError.message || "Unable to load complaint hotspots."
          );
        }
      })
      .finally(() => {
        if (active) setHotspotsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [hotspotCategory, hotspotDepartmentId, statusFilter, priorityFilter, dateFrom, dateTo]);

  useEffect(() => {
    let active = true;
    getDepartments()
      .then((items) => {
        if (active) {
          setDepartmentOptions(items);
          setDepartmentsError("");
        }
      })
      .catch((requestError) => {
        if (active) setDepartmentsError(requestError.message || "Unable to load departments.");
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    getAllAdminComplaints({
      search: searchText.trim() || undefined,
      category: hotspotCategory || undefined,
      departmentId: hotspotDepartmentId === "All" ? undefined : hotspotDepartmentId,
      status: statusFilter === "All" ? undefined : statusFilter,
      priority: priorityFilter === "All" ? undefined : priorityFilter,
      dateFrom,
      dateTo,
    })
    .then((items) => {
      if (active) {
        setMapComplaints(items);
        setMapComplaintsError("");
      }
    })
      .catch((requestError) => {
        if (active) {
          setMapComplaints([]);
          setMapComplaintsError(requestError.message || "Unable to load complaint locations.");
        }
      })
      .finally(() => { if (active) setMapComplaintsLoading(false); });
    return () => { active = false; };
  }, [
      searchText,
      hotspotCategory,
      hotspotDepartmentId,
      statusFilter,
      priorityFilter,
      dateFrom,
      dateTo,
  ]);

  const stats = summary?.statuses || {
    pending: 0,
    in_progress: 0,
    resolved: 0,
  };
  const total = summary?.total || 0;
  const categoryData = useMemo(() => summary?.categories || [], [summary]);
  const categoryOptions = useMemo(
    () => getAdministratorCategoryOptions(categoryData),
    [categoryData]
  );
  const departments = summary?.departments || [];
  const regions = summary?.regions || [];
  const recent = useMemo(() => summary?.recent || [], [summary]);
  const mappedComplaints = useMemo(
    () => mapComplaints.filter((complaint) => getComplaintLocation(complaint).coords),
    [mapComplaints]
  );
  const mapExcludedCount = mapComplaints.length - mappedComplaints.length;
  const percent = (count) => (total ? Math.round((count / total) * 100) : 0);
  const filteredRecent = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return recent.filter((complaint) => {
      const matchesSearch =
        !query ||
        [complaint.id, complaint.type, complaint.location, complaint.status]
          .some((value) => String(value || "").toLowerCase().includes(query));
      return (
        matchesSearch &&
        (statusFilter === "All" || complaint.status === statusFilter) &&
        (priorityFilter === "All" || complaint.priority === priorityFilter) &&
        (typeFilter === "All" || complaint.type === typeFilter)
      );
    });
  }, [recent, searchText, statusFilter, priorityFilter, typeFilter]);

  const radius = 52;
  const circumference = 2 * Math.PI * radius;
  const donutSegments = useMemo(() => {
    return categoryData.map((item, index) => {
      const length = total ? (item.count / total) * circumference : 0;
      const offset = categoryData
        .slice(0, index)
        .reduce((sum, previous) => sum + (total ? (previous.count / total) * circumference : 0), 0);
      return {
        ...item,
        color: TYPE_META[item.category]?.color || "#8a9a90",
        offset,
        length,
      };
    });
  }, [categoryData, circumference, total]);

  const statCards = [
    { key: "All", label: "Total Complaints", value: total, icon: FileText, tone: "green", note: "All records" },
    { key: "Pending", label: "Pending", value: stats.pending, icon: Clock, tone: "gold", note: `${percent(stats.pending)}% of total` },
    { key: "In Progress", label: "In Progress", value: stats.in_progress, icon: Loader, tone: "teal", note: `${percent(stats.in_progress)}% of total` },
    { key: "Resolved", label: "Resolved", value: stats.resolved, icon: CheckCircle2, tone: "leaf", note: `${percent(stats.resolved)}% of total` },
  ];

  async function showComplaint(complaint) {
    setDetailError("");
    try {
      setSelectedComplaint(await getAdminComplaint(complaint.id));
    } catch (requestError) {
      setDetailError(requestError.message || "Unable to load complaint details.");
    }
  }

  function showUnavailable() {}

  function openHotspot(hotspot) {
    const params = new URLSearchParams({
      hotspot_latitude: String(hotspot.latitude),
      hotspot_longitude: String(hotspot.longitude),
    });
    navigate(`/admin/complaints?${params.toString()}`);
  }

  function resetFilters() {
    setMapComplaintsLoading(true);
    setSearchText("");
    setStatusFilter("All");
    setPriorityFilter("All");
    setTypeFilter("All");
  }

  function changeHotspotFilter(setter) {
    return (event) => {
      setHotspotsLoading(true);
      setHotspotsError("");
      setHotspots([]);
      setMapComplaintsLoading(true);
      setMapComplaintsError("");
      setter(event.target.value);
    };
  }

  function changeDashboardFilter(setter) {
    return (event) => {
      setMapComplaintsLoading(true);
      setMapComplaintsError("");
      setter(event.target.value);
    };
  }

  function changeDashboardSearch(event) {
    setMapComplaintsLoading(true);
    setMapComplaintsError("");
    setSearchText(event.target.value);
  }

  function selectDashboardStatus(value) {
    setMapComplaintsLoading(true);
    setMapComplaintsError("");
    setStatusFilter(value);
  }

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="dashboard"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />
      <div className="ad-main">
        <AdminHeader
          title="Welcome Administrator"
          subtitle="Live complaint activity from the CitySathi database."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentAlerts}
          onSelectComplaint={showComplaint}
        />
        <main className="ad-content">
          <div className="ad-card-head" style={{ justifyContent: "flex-end" }}>
            <button type="button" className="ad-secondary-btn" onClick={refreshSummary} disabled={loading}>
              <RefreshCw size={14} /> {loading ? "Refreshing..." : "Refresh"}
            </button>
          </div>
          {error && (
            <div className="ad-card" role="alert">
              <p>{error}</p>
              <button type="button" className="ad-secondary-btn" onClick={refreshSummary}>Try again</button>
            </div>
          )}

          <section className="ad-stats" aria-label="Complaint statistics">
            {statCards.map((card) => {
              const Icon = card.icon;
              return (
                <button
                  key={card.key}
                  type="button"
                  className={`ad-stat-card ad-tone-${card.tone} ${statusFilter === card.key ? "ad-stat-selected" : ""}`}
                  onClick={() => selectDashboardStatus(card.key)}
                  aria-pressed={statusFilter === card.key}
                >
                  <span className="ad-stat-icon"><Icon size={20} /></span>
                  <span className="ad-stat-body">
                    <span className="ad-stat-label">{card.label}</span>
                    <span className="ad-stat-value">{loading ? "—" : card.value}</span>
                    <span className="ad-stat-note">{card.note}</span>
                  </span>
                </button>
              );
            })}
          </section>

          <section className="ad-card ad-recent-full" aria-labelledby="ad-recent-title">
            <div className="ad-card-head">
              <h2 id="ad-recent-title">Recent Complaints</h2>
              <button type="button" className="ad-link-btn" onClick={() => navigate("/admin/complaints")}>View All</button>
            </div>
            <div className="ad-filters">
              <label className="ad-search">
                <Search size={14} />
                <input type="search" value={searchText} onChange={changeDashboardSearch} placeholder="Search ID, type, location" aria-label="Search recent complaints" />
              </label>
              <select value={statusFilter} onChange={changeDashboardFilter(setStatusFilter)} aria-label="Filter by status">
                <option value="All">Status: All</option>
                <option value="Pending">Pending</option>
                <option value="In Progress">In Progress</option>
                <option value="Resolved">Resolved</option>
              </select>
              <select value={priorityFilter} onChange={changeDashboardFilter(setPriorityFilter)} aria-label="Filter by priority">
                <option value="All">Priority: All</option>
                <option value="High">High</option>
                <option value="Medium">Medium</option>
                <option value="Low">Low</option>
              </select>
              <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)} aria-label="Filter by category">
                <option value="All">Type: All</option>
                {categoryOptions.map((item) => <option key={item} value={item}>{item}</option>)}
              </select>
            </div>
            {loading ? <div className="ad-empty-state" role="status">Loading recent complaints...</div> : (
              <div className="ad-table-wrap ad-recent-wrap">
                <table className="ad-table ad-recent-table">
                  <colgroup>
                    <col /><col /><col /><col /><col /><col />
                  </colgroup>
                  <thead><tr><th>Complaint ID</th><th>Type</th><th>Location</th><th>Status</th><th>Priority</th><th>Actions</th></tr></thead>
                  <tbody>
                    {filteredRecent.length === 0 ? (
                      <tr><td colSpan="6" className="ad-empty">{recent.length ? "No recent complaints match these filters." : "No complaints available yet."}</td></tr>
                    ) : filteredRecent.map((item) => (
                      <tr key={item.id}>
                        <td className="ad-id">{item.id || "ID unavailable"}</td>
                        <td>{item.type}</td>
                        <td>{item.location}</td>
                        <td><span className={statusClass(item.status)}>{item.status}</span></td>
                        <td><span className={priorityClass(item.priority)}>{item.priority}</span></td>
                        <td><button type="button" className="ad-view-btn" onClick={() => showComplaint(item)}><Eye size={13} /> View</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="ad-table-foot">
              <span>Showing {filteredRecent.length} of {recent.length} recent complaints</span>
              {(searchText || statusFilter !== "All" || priorityFilter !== "All" || typeFilter !== "All") && (
                <button type="button" className="ad-link-btn" onClick={resetFilters}>Clear filters</button>
              )}
            </div>
          </section>

          <div className="ad-grid-analysis">
            <section className="ad-card" aria-labelledby="ad-type-title">
              <div className="ad-card-head"><h2 id="ad-type-title">Complaints by Type</h2></div>
              {loading ? <p className="ad-empty-state">Loading complaint categories...</p> : (
                <div className="ad-chart-wrap">
                  <div className="ad-donut">
                    <svg viewBox="0 0 140 140" width="170" height="170" role="img" aria-label="Complaints by type">
                      <g transform="rotate(-90 70 70)">
                        <circle cx="70" cy="70" r={radius} fill="none" stroke="#e8eddc" strokeWidth="22" />
                        {donutSegments.map((segment) => (
                          <circle
                            key={segment.category}
                            cx="70"
                            cy="70"
                            r={radius}
                            fill="none"
                            stroke={segment.color}
                            strokeWidth="22"
                            strokeDasharray={`${segment.length} ${circumference - segment.length}`}
                            strokeDashoffset={-segment.offset}
                          />
                        ))}
                      </g>
                    </svg>
                    <div className="ad-donut-center"><strong>{total}</strong><span>Total</span></div>
                  </div>
                  <ul className="ad-legend">
                    {categoryData.length === 0 ? <li className="ad-empty-state">No complaint data available.</li> :
                      categoryData.map((item) => (
                        <li key={item.category}>
                          {item.category.trim().toLowerCase() === "pollution" ? (
                            <div className="ad-legend-btn ad-legend-static">
                              <span className="ad-dot" style={{ background: TYPE_META[item.category]?.color || "#8a9a90" }} />
                              <span className="ad-legend-name">{item.category}</span>
                              <span className="ad-legend-count">{item.count}</span>
                              <span className="ad-legend-pct">({percent(item.count)}%)</span>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className={`ad-legend-btn ${typeFilter === item.category ? "ad-legend-active" : ""}`}
                              onClick={() => setTypeFilter((current) => current === item.category ? "All" : item.category)}
                            >
                              <span className="ad-dot" style={{ background: TYPE_META[item.category]?.color || "#8a9a90" }} />
                              <span className="ad-legend-name">{item.category}</span>
                              <span className="ad-legend-count">{item.count}</span>
                              <span className="ad-legend-pct">({percent(item.count)}%)</span>
                            </button>
                          )}
                        </li>
                      ))}
                  </ul>
                </div>
              )}
            </section>

            <section className="ad-card" aria-labelledby="ad-hot-title">
              <div className="ad-card-head">
                <h2 id="ad-hot-title">Problem Hotspots</h2>
                <button type="button" className="ad-link-btn" onClick={() => navigate("/admin/map")}>View All</button>
              </div>
              <div className="ad-filters ad-hotspot-filters">
                <select value={hotspotCategory} onChange={changeHotspotFilter(setHotspotCategory)} aria-label="Filter hotspots by category">
                  <option value="">All categories</option>
                  {categoryOptions.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
                <select value={hotspotDepartmentId} onChange={changeHotspotFilter(setHotspotDepartmentId)} aria-label="Filter complaints by department">
                  <option value="All">All departments</option>
                  {departmentOptions.map((item) => item.department_id && (
                    <option key={item.department_id} value={item.department_id}>{item.department}</option>
                  ))}
                </select>
                <select value={statusFilter} onChange={changeHotspotFilter(setStatusFilter)} aria-label="Filter complaints by status">
                  <option value="All">All statuses</option>
                  {STATUS_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
                <select value={priorityFilter} onChange={changeHotspotFilter(setPriorityFilter)} aria-label="Filter complaints by priority">
                  <option value="All">All priorities</option>
                  {PRIORITY_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
                <label><span>From</span><input type="date" value={dateFrom} onChange={changeHotspotFilter(setDateFrom)} /></label>
                <label><span>To</span><input type="date" value={dateTo} onChange={changeHotspotFilter(setDateTo)} /></label>
              </div>
              {departmentsError && <p className="ad-error" role="alert">{departmentsError}</p>}
              {hotspotsError && <p className="ad-error" role="alert">{hotspotsError}</p>}
              {hotspotsLoading && <p className="ad-empty-state" role="status">Loading hotspot data...</p>}
              <ProblemHotspotMap
                complaints={mappedComplaints}
                onSelectComplaint={showComplaint}
                searchText={searchText}
                height={330}
              />
              {mapComplaintsError && <p className="ad-error" role="alert">{mapComplaintsError}</p>}
              {mapComplaintsLoading && <p className="ad-empty-state" role="status">Loading complaint locations...</p>}
              {!mapComplaintsLoading && mapExcludedCount > 0 && (
                <p className="ad-empty-state" role="status">
                  {mapExcludedCount} complaint{mapExcludedCount === 1 ? "" : "s"} excluded because coordinates are missing or invalid.
                </p>
              )}
              {!mapComplaintsLoading && !mapComplaintsError && mappedComplaints.length === 0 && (
                <p className="ad-empty-state" role="status">
                  No complaints with valid coordinates match these filters.
                </p>
              )}
              {!hotspotsLoading && hotspots.length > 0 && (
                <>
                  <ol className="ad-hot-list">
                    {hotspots.slice(0, 5).map((spot) => (
                      <li key={spot.hotspot_id}>
                        <span className="ad-dot" style={{ background: TYPE_META[spot.dominant_category]?.color || "#8a9a90" }} />
                        <span className="ad-hot-name">{spot.location || "Area unavailable"}<small>Mostly {spot.dominant_category}</small></span>
                        <strong>{spot.count}</strong>
                        <button type="button" className="ad-link-btn" onClick={() => openHotspot(spot)}>View</button>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </section>
          </div>

          <section className="ad-card" aria-labelledby="ad-dept-title">
            <div className="ad-card-head">
              <h2 id="ad-dept-title">Department-wise Complaints</h2>
              <button type="button" className="ad-link-btn" onClick={() => navigate("/admin/departments")}>View All</button>
            </div>
            <ul className="ad-dept-grid">
              {loading ? <li className="ad-empty-state">Loading departments...</li> : departments.length === 0 ? (
                <li className="ad-empty-state">No department assignments recorded yet.</li>
              ) : departments.map((department) => (
                <li key={department.department_id || department.department} className="ad-dept-item">
                  <span className="ad-dept-icon" style={{ color: "var(--ad-sidebar-dark)" }}><Building2 size={20} /></span>
                  <span className="ad-dept-name">{department.department}</span>
                  <strong className="ad-dept-count">{department.count}</strong>
                </li>
              ))}
            </ul>
          </section>

          <section className="ad-card" aria-labelledby="ad-region-title">
            <div className="ad-card-head">
              <h2 id="ad-region-title">Region &amp; Department Analytics</h2>
              <div className="ad-filters">
                <select aria-label="Analytics region filter" value={analyticsRegion} onChange={(event) => setAnalyticsRegion(event.target.value)}>
                  <option value="All">All Regions</option>
                  {regions.map((item) => <option key={item.region} value={item.region}>{item.region}</option>)}
                </select>
                <select aria-label="Analytics department filter" value={analyticsDepartment} onChange={(event) => setAnalyticsDepartment(event.target.value)}>
                  <option value="All">All Departments</option>
                  {departments.map((item) => <option key={item.department_id || item.department} value={item.department}>{item.department}</option>)}
                </select>
              </div>
            </div>
            <div className="ad-table-wrap">
              <table className="ad-table">
                <thead><tr><th>Region</th><th>Complaint Count</th></tr></thead>
                <tbody>
                  {regions.filter((item) => analyticsRegion === "All" || item.region === analyticsRegion).length === 0 ? (
                    <tr><td colSpan="2" className="ad-empty">No region data recorded.</td></tr>
                  ) : regions.filter((item) => analyticsRegion === "All" || item.region === analyticsRegion).map((item) => (
                    <tr key={item.region}><td>{item.region}</td><td>{item.count}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ad-table-wrap">
              <table className="ad-table">
                <thead><tr><th>Department</th><th>Complaint Count</th></tr></thead>
                <tbody>
                  {departments.filter((item) => analyticsDepartment === "All" || item.department === analyticsDepartment).length === 0 ? (
                    <tr><td colSpan="2" className="ad-empty">No department assignment data recorded.</td></tr>
                  ) : departments.filter((item) => analyticsDepartment === "All" || item.department === analyticsDepartment).map((item) => (
                    <tr key={item.department_id || item.department}><td>{item.department}</td><td>{item.count}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      </div>
      {selectedComplaint && (
        <ComplaintDetailsModal
          complaint={selectedComplaint}
          onClose={() => setSelectedComplaint(null)}
          onOpenFullPage={() => navigate(`/admin/complaints?complaint_id=${encodeURIComponent(selectedComplaint.id)}`)}
        />
      )}
      {detailError && <div className="ad-toast" role="alert">{detailError}</div>}
    </div>
  );
}

export default AdministratorDashboard;
