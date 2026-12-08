import "./AdministratorDashboard.css";
import "./ComplaintMap.css";
import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { ClipboardList, Flag, MapPin, Search } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ProblemHotspotMap from "../../components/ProblemHotspotMap";
import { PRIORITY_OPTIONS, STATUS_OPTIONS, TYPE_META } from "../../data/complaintsData";
import { getDepartments } from "../../services/adminDepartmentService";
import {
  getAdminComplaint,
  getDashboardSummary,
  getProblemHotspots,
  getUrgentComplaints,
} from "../../services/adminComplaintService";

function ComplaintMap() {
  const navigate = useNavigate();
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [hotspots, setHotspots] = useState([]);
  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState("");
  const [departments, setDepartments] = useState([]);
  const [urgentAlerts, setUrgentAlerts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [hotspotError, setHotspotError] = useState("");
  const [error, setError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [category, setCategory] = useState("All");
  const [departmentId, setDepartmentId] = useState("All");
  const [status, setStatus] = useState("All");
  const [priority, setPriority] = useState("All");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [viewMode, setViewMode] = useState("normal");
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  useEffect(() => {
    let active = true;
    Promise.allSettled([
      getDashboardSummary(),
      getDepartments(),
      getUrgentComplaints(),
    ]).then(([summaryResult, departmentResult, urgentResult]) => {
      if (!active) return;
      if (summaryResult.status === "fulfilled") setSummary(summaryResult.value);
      else setSummaryError(summaryResult.reason.message || "Unable to load complaint statistics.");
      if (departmentResult.status === "fulfilled") setDepartments(departmentResult.value);
      if (urgentResult.status === "fulfilled") setUrgentAlerts(urgentResult.value);
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    getProblemHotspots({
      category: category === "All" ? undefined : category,
      departmentId: departmentId === "All" ? undefined : departmentId,
      status: status === "All" ? undefined : status,
      priority: priority === "All" ? undefined : priority,
      dateFrom,
      dateTo,
    })
      .then((items) => {
        if (active) setHotspots(items);
      })
      .catch((requestError) => {
        if (active) {
          setHotspots([]);
          setHotspotError(requestError.message || "Unable to load hotspot data.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [category, departmentId, status, priority, dateFrom, dateTo]);

  const filteredHotspots = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    if (!query) return hotspots;
    return hotspots.filter((hotspot) =>
      [
        hotspot.location,
        hotspot.dominant_category,
        ...hotspot.categories.map((item) => item.category),
        ...hotspot.complaint_ids,
      ].some((value) => String(value || "").toLowerCase().includes(query))
    );
  }, [hotspots, searchText]);

  const totalComplaints = summary?.total || 0;
  const mappedCount = filteredHotspots.reduce((sum, item) => sum + item.count, 0);

  function openHotspot(hotspot) {
    const query = new URLSearchParams({
      hotspot_latitude: String(hotspot.latitude),
      hotspot_longitude: String(hotspot.longitude),
    });
    navigate(`/admin/complaints?${query.toString()}`);
  }

  async function showComplaint(complaint) {
    try {
      setSelectedComplaint(await getAdminComplaint(complaint.id));
    } catch (requestError) {
      setError(requestError.message || "Unable to load complaint details.");
    }
  }

  function clearFilters() {
    setLoading(true);
    setHotspotError("");
    setHotspots([]);
    setSearchText("");
    setCategory("All");
    setDepartmentId("All");
    setStatus("All");
    setPriority("All");
    setDateFrom("");
    setDateTo("");
  }

  function changeFilter(setter) {
    return (event) => {
      setLoading(true);
      setHotspotError("");
      setHotspots([]);
      setter(event.target.value);
    };
  }

  const filterActive =
    searchText ||
    category !== "All" ||
    departmentId !== "All" ||
    status !== "All" ||
    priority !== "All" ||
    dateFrom ||
    dateTo;
  const mapEmptyMessage = loading
    ? "Loading complaint locations..."
    : hotspotError
      ? "Complaint locations are unavailable."
      : filteredHotspots.length === 0 && filterActive
        ? "No complaint hotspots match these filters."
        : summary?.total === 0
          ? "No complaints recorded yet"
          : summary
            ? "No complaint coordinates match these filters. Reports without coordinates are omitted."
            : "Complaint summary is unavailable.";

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar activeKey="map" isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <div className="ad-main">
        <AdminHeader
          title="Problem Hotspots"
          subtitle="Nearby citizen reports are grouped; only records with valid coordinates appear on the map."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentAlerts}
          onSelectComplaint={showComplaint}
        />
        <main className="ad-content cm-content">
          <section className="ad-stats" aria-label="Hotspot summary">
            <div className="ad-stat-card ad-tone-green cm-stat-static">
              <span className="ad-stat-icon"><ClipboardList size={20} /></span>
              <span className="ad-stat-body"><span className="ad-stat-label">Total Complaints</span><span className="ad-stat-value">{totalComplaints}</span><span className="ad-stat-note">All stored reports</span></span>
            </div>
            <div className="ad-stat-card ad-tone-leaf cm-stat-static">
              <span className="ad-stat-icon"><MapPin size={20} /></span>
              <span className="ad-stat-body"><span className="ad-stat-label">Reports in Matched Hotspots</span><span className="ad-stat-value">{mappedCount}</span><span className="ad-stat-note">Valid coordinates only</span></span>
            </div>
            <div className="ad-stat-card ad-tone-gold cm-stat-static">
              <span className="ad-stat-icon"><Flag size={20} /></span>
              <span className="ad-stat-body"><span className="ad-stat-label">Hotspot Areas</span><span className="ad-stat-value">{filteredHotspots.length}</span><span className="ad-stat-note">Grouped nearby reports</span></span>
            </div>
          </section>

          <section className="ad-card" aria-labelledby="cm-filter-title">
            <div className="ad-card-head cm-head">
              <h2 id="cm-filter-title">Search &amp; Filters</h2>
              <button type="button" className="ad-link-btn" onClick={clearFilters} disabled={!filterActive}>Clear Filters</button>
            </div>
            <div className="cm-filters">
              <div className="cm-field cm-field-search">
                <label htmlFor="cm-search">Search</label>
                <div className="cm-search-box"><Search size={14} /><input id="cm-search" value={searchText} onChange={(event) => setSearchText(event.target.value)} placeholder="Hotspot, complaint ID or category" /></div>
              </div>
              <div className="cm-field"><label htmlFor="cm-category">Category</label><select id="cm-category" value={category} onChange={changeFilter(setCategory)}><option value="All">All categories</option>{Object.keys(TYPE_META).map((value) => <option key={value} value={value}>{value}</option>)}</select></div>
              <div className="cm-field"><label htmlFor="cm-department">Department</label><select id="cm-department" value={departmentId} onChange={changeFilter(setDepartmentId)}><option value="All">All departments</option>{departments.map((item) => <option key={item.department_id} value={item.department_id}>{item.department_name}</option>)}</select></div>
              <div className="cm-field"><label htmlFor="cm-status">Status</label><select id="cm-status" value={status} onChange={changeFilter(setStatus)}><option value="All">All statuses</option>{STATUS_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}</select></div>
              <div className="cm-field"><label htmlFor="cm-priority">Priority</label><select id="cm-priority" value={priority} onChange={changeFilter(setPriority)}><option value="All">All priorities</option>{PRIORITY_OPTIONS.map((item) => <option key={item} value={item}>{item}</option>)}</select></div>
              <div className="cm-field"><label htmlFor="cm-date-from">From</label><input id="cm-date-from" type="date" value={dateFrom} onChange={changeFilter(setDateFrom)} /></div>
              <div className="cm-field"><label htmlFor="cm-date-to">To</label><input id="cm-date-to" type="date" value={dateTo} onChange={changeFilter(setDateTo)} /></div>
              <div className="cm-field"><label htmlFor="cm-view-mode">Map layer</label><select id="cm-view-mode" value={viewMode} onChange={(event) => setViewMode(event.target.value)}><option value="normal">Normal</option><option value="satellite">Satellite</option></select></div>
            </div>
          </section>

          {summaryError && <div className="ad-card ad-error" role="alert"><p>{summaryError}</p></div>}
          {hotspotError && <div className="ad-card ad-error" role="alert"><p>{hotspotError}</p></div>}
          {error && <div className="ad-card ad-error" role="alert"><p>{error}</p></div>}
          <section className="ad-card" aria-labelledby="cm-map-title">
            <div className="ad-card-head"><h2 id="cm-map-title">Complaint Density Map</h2><span className="cm-summary">{loading ? "Loading hotspots..." : `${filteredHotspots.length} hotspot areas`}</span></div>
            {loading && <div className="cm-empty" role="status">Loading coordinate data...</div>}
            <ProblemHotspotMap
              hotspots={filteredHotspots}
              onOpenComplaints={openHotspot}
              height={500}
              viewMode={viewMode}
              emptyMessage={mapEmptyMessage}
            />
            {!loading && filteredHotspots.length > 0 && (
              <div className="hotspot-legend"><span><i className="hotspot-low" /> Low density</span><span><i className="hotspot-medium" /> Medium density</span><span><i className="hotspot-high" /> High density</span><span><i className="hotspot-critical" /> Very high density</span></div>
            )}
          </section>

          <section className="ad-card" aria-labelledby="cm-list-title">
            <div className="ad-card-head"><h2 id="cm-list-title">Hotspot Details</h2><span className="cm-summary">Open a hotspot to review its complaints in All Complaints.</span></div>
            {filteredHotspots.length === 0 ? <p className="cm-empty">No hotspot details to display.</p> : (
              <div className="cm-table-wrap">
                <table className="ad-table">
                  <thead><tr><th>Area</th><th>Complaint Count</th><th>Most Reported Issue</th><th>Coordinates</th><th>Complaint IDs</th><th>Action</th></tr></thead>
                  <tbody>
                    {filteredHotspots.map((spot) => (
                      <tr key={spot.hotspot_id}>
                        <td>{spot.location || "Area unavailable"}</td>
                        <td>{spot.count}</td>
                        <td>{spot.dominant_category}</td>
                        <td>{spot.latitude.toFixed(5)}, {spot.longitude.toFixed(5)}</td>
                        <td>{spot.complaint_ids.slice(0, 5).join(", ")}{spot.complaint_ids.length > 5 ? ` +${spot.complaint_ids.length - 5}` : ""}</td>
                        <td><button type="button" className="ad-view-btn" onClick={() => openHotspot(spot)}>View complaints</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </main>
      </div>
      {selectedComplaint && (
        <ComplaintDetailsModal complaint={selectedComplaint} onClose={() => setSelectedComplaint(null)} />
      )}
    </div>
  );
}

export default ComplaintMap;
