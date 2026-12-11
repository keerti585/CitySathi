import "./AdministratorDashboard.css";
import "./AllComplaints.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, Eye, Search } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import {
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
  TYPE_META,
  getAdministratorCategoryOptions,
  priorityClass,
  statusClass,
} from "../../data/complaintsData";
import { getSettings } from "../../data/settingsStore";
import { getDepartments } from "../../services/adminDepartmentService";
import { getRegions } from "../../services/adminRegionService";
import {
  getAdminComplaint,
  getAdminComplaints,
  getUrgentComplaints,
} from "../../services/adminComplaintService";

const PAGE_SIZE_OPTIONS = [10, 20, 50];
const CATEGORY_OPTIONS = getAdministratorCategoryOptions();

function getPageItems(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, index) => index + 1);
  const items = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) items.push("start-ellipsis");
  for (let pageNumber = start; pageNumber <= end; pageNumber += 1) {
    items.push(pageNumber);
  }
  if (end < total - 1) items.push("end-ellipsis");
  items.push(total);
  return items;
}

function AllComplaints() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [searchParams, setSearchParams] = useSearchParams();
  const [urgentAlerts, setUrgentAlerts] = useState([]);
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [searchText, setSearchText] = useState(
    () => searchParams.get("complaint_id") || ""
  );
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [categoryFilter, setCategoryFilter] = useState("All");
  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [regionFilter, setRegionFilter] = useState("All");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sort, setSort] = useState("newest");
  const [hotspotLatitude, setHotspotLatitude] = useState(
    searchParams.get("hotspot_latitude") || ""
  );
  const [hotspotLongitude, setHotspotLongitude] = useState(
    searchParams.get("hotspot_longitude") || ""
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(
    () => getSettings().dashboard.rowsPerPage
  );
  const [result, setResult] = useState(null);
  const [departments, setDepartments] = useState([]);
  const [regions, setRegions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [departmentLoading, setDepartmentLoading] = useState(true);
  const [error, setError] = useState("");
  const [departmentError, setDepartmentError] = useState("");
  const [regionError, setRegionError] = useState("");
  const [detailError, setDetailError] = useState("");
  const [refreshVersion, setRefreshVersion] = useState(0);
  const resultsRef = useRef(null);

  const hotspotLat = Number(hotspotLatitude);
  const hotspotLng = Number(hotspotLongitude);
  const hasHotspotFilter =
    hotspotLatitude !== "" &&
    hotspotLongitude !== "" &&
    Number.isFinite(hotspotLat) &&
    Number.isFinite(hotspotLng);

  useEffect(() => {
    let active = true;
    getUrgentComplaints()
      .then((items) => {
        if (active) setUrgentAlerts(items);
      })
      .catch(() => {
        if (active) setUrgentAlerts([]);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    getRegions()
      .then((items) => {
        if (active) setRegions(Array.isArray(items) ? items : []);
      })
      .catch((requestError) => {
        if (active) setRegionError(requestError.message || "Unable to load regions.");
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    getDepartments()
      .then((items) => {
        if (active) setDepartments(Array.isArray(items) ? items : []);
      })
      .catch((requestError) => {
        if (active) setDepartmentError(requestError.message || "Unable to load departments.");
      })
      .finally(() => {
        if (active) setDepartmentLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      setLoading(true);
      setError("");
      getAdminComplaints({
        page,
        pageSize,
        search: searchText.trim(),
        category: categoryFilter === "All" ? undefined : categoryFilter,
        status: statusFilter === "All" ? undefined : statusFilter,
        priority: priorityFilter === "All" ? undefined : priorityFilter,
        departmentId: departmentFilter === "All" ? undefined : departmentFilter,
        regionId: regionFilter === "All" ? undefined : regionFilter,
        dateFrom,
        dateTo,
        sort,
        hotspotLatitude: hasHotspotFilter ? hotspotLat : undefined,
        hotspotLongitude: hasHotspotFilter ? hotspotLng : undefined,
      })
        .then((data) => {
          if (active) setResult(data);
        })
        .catch((requestError) => {
          if (active) setError(requestError.message || "Unable to load complaints.");
        })
        .finally(() => {
          if (active) setLoading(false);
        });
    }, searchText ? 250 : 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [
    page,
    pageSize,
    searchText,
    categoryFilter,
    statusFilter,
    priorityFilter,
    departmentFilter,
    regionFilter,
    dateFrom,
    dateTo,
    sort,
    hotspotLat,
    hotspotLng,
    hasHotspotFilter,
    refreshVersion,
  ]);

  useEffect(() => {
    const complaintId = searchParams.get("complaint_id");
    if (!complaintId) return undefined;
    let active = true;
    getAdminComplaint(complaintId)
      .then((complaint) => {
        if (active) setSelectedComplaint(complaint);
      })
      .catch((requestError) => {
        if (active) setDetailError(requestError.message || "Unable to load complaint details.");
      });
    return () => {
      active = false;
    };
  }, [searchParams]);

  const items = result?.items || [];
  const total = result?.total || 0;
  const totalPages = Math.max(1, result?.total_pages || 1);
  const currentPage = Math.min(page, totalPages);
  const firstShown = total === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const lastShown = firstShown === 0 ? 0 : firstShown + items.length - 1;
  const pageNumbers = useMemo(
    () => getPageItems(currentPage, totalPages),
    [currentPage, totalPages]
  );
  const filtersActive =
    searchText.trim() !== "" ||
    statusFilter !== "All" ||
    priorityFilter !== "All" ||
    categoryFilter !== "All" ||
    departmentFilter !== "All" ||
    regionFilter !== "All" ||
    dateFrom !== "" ||
    dateTo !== "" ||
    sort !== "newest" ||
    hasHotspotFilter;

  function updateFilter(setter) {
    return (event) => {
      setter(event.target.value);
      setPage(1);
    };
  }

  function clearFilters() {
    setSearchText("");
    setStatusFilter("All");
    setPriorityFilter("All");
    setCategoryFilter("All");
    setDepartmentFilter("All");
    setRegionFilter("All");
    setDateFrom("");
    setDateTo("");
    setSort("newest");
    setHotspotLatitude("");
    setHotspotLongitude("");
    setPage(1);
    setSearchParams({}, { replace: true });
  }

  async function showComplaint(complaintId) {
    setDetailError("");
    try {
      setSelectedComplaint(await getAdminComplaint(complaintId));
    } catch (requestError) {
      setDetailError(requestError.message || "Unable to load complaint details.");
    }
  }

  function goToPage(nextPage) {
    const target = Math.min(Math.max(1, nextPage), totalPages);
    setPage(target);
    if (resultsRef.current?.getBoundingClientRect().top < 0) {
      resultsRef.current.scrollIntoView({ block: "start" });
    }
  }

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="complaints"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      <div className="ad-main">
        <AdminHeader
          title="All Complaints"
          subtitle="Search, filter and review citizen complaints from MongoDB."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentAlerts}
          onSelectComplaint={(complaint) => showComplaint(complaint.id)}
        />
        <main className="ad-content">
          <section className="ad-card ac-filter-card" aria-labelledby="ac-filter-title">
            <div className="ad-card-head">
              <h2 id="ac-filter-title">Search &amp; Filters</h2>
              <button
                type="button"
                className="ad-link-btn"
                onClick={clearFilters}
                disabled={!filtersActive}
              >
                Clear filters
              </button>
            </div>
            {hasHotspotFilter && (
              <p className="ac-hotspot-note">
                Showing complaints grouped near the selected hotspot.
              </p>
            )}
            {departmentError && <p className="ac-error" role="alert">{departmentError}</p>}
            {regionError && <p className="ac-error" role="alert">{regionError}</p>}
            <div className="ac-filters">
              <div className="ac-field ac-field-search">
                <label htmlFor="ac-search">Search</label>
                <div className="ac-search-box">
                  <Search size={14} aria-hidden="true" />
                  <input
                    id="ac-search"
                    type="search"
                    value={searchText}
                    onChange={updateFilter(setSearchText)}
                    placeholder="Complaint ID, category or location"
                    autoComplete="off"
                  />
                </div>
              </div>
              <div className="ac-field">
                <label htmlFor="ac-status">Status</label>
                <select id="ac-status" value={statusFilter} onChange={updateFilter(setStatusFilter)}>
                  <option value="All">All statuses</option>
                  {STATUS_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
              <div className="ac-field">
                <label htmlFor="ac-priority">Priority</label>
                <select id="ac-priority" value={priorityFilter} onChange={updateFilter(setPriorityFilter)}>
                  <option value="All">All priorities</option>
                  {PRIORITY_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
              <div className="ac-field">
                <label htmlFor="ac-category">Category</label>
                <select id="ac-category" value={categoryFilter} onChange={updateFilter(setCategoryFilter)}>
                  <option value="All">All categories</option>
                  {CATEGORY_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
                </select>
              </div>
              <div className="ac-field">
                <label htmlFor="ac-department">Department</label>
                <select id="ac-department" value={departmentFilter} onChange={updateFilter(setDepartmentFilter)} disabled={departmentLoading}>
                  <option value="All">All departments</option>
                  {departments.map((item) => (
                    <option key={item.department_id} value={item.department_id}>
                      {item.department_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="ac-field">
                <label htmlFor="ac-region">Region</label>
                <select
                  id="ac-region"
                  value={regionFilter}
                  onChange={updateFilter(setRegionFilter)}
                >
                  <option value="All">All regions</option>
                  {regions.map((region) => (
                    <option key={region.region_id} value={region.region_id}>
                      {region.region_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="ac-field">
                <label htmlFor="ac-date-from">From date</label>
                <input id="ac-date-from" type="date" value={dateFrom} onChange={updateFilter(setDateFrom)} />
              </div>
              <div className="ac-field">
                <label htmlFor="ac-date-to">To date</label>
                <input id="ac-date-to" type="date" value={dateTo} onChange={updateFilter(setDateTo)} />
              </div>
              <div className="ac-field">
                <label htmlFor="ac-sort">Sort</label>
                <select id="ac-sort" value={sort} onChange={updateFilter(setSort)}>
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </div>
            </div>
          </section>

          <section className="ad-card ac-results" aria-labelledby="ac-results-title" ref={resultsRef}>
            <div className="ad-card-head ac-results-head">
              <h2 id="ac-results-title">Complaint Records</h2>
              <p className="ac-summary" role="status" aria-live="polite">
                {loading ? "Loading complaints..." : total === 0 ? "No complaints found" : `Showing ${firstShown}–${lastShown} of ${total} complaints${filtersActive ? " (filtered)" : ""}`}
              </p>
            </div>
            {error ? (
              <div className="ac-empty" role="alert">
                <h3>Unable to load complaints</h3>
                <p>{error}</p>
                <button type="button" className="ad-secondary-btn" onClick={() => setRefreshVersion((value) => value + 1)}>Try again</button>
              </div>
            ) : loading && !result ? (
              <div className="ac-empty" role="status">Loading complaint records...</div>
            ) : items.length === 0 ? (
              <div className="ac-empty">
                <Search size={28} aria-hidden="true" />
                <h3>No complaints found</h3>
                <p>{filtersActive ? "No records match these filters." : "No citizen-submitted complaint records are available yet."}</p>
                {filtersActive && <button type="button" className="ad-secondary-btn" onClick={clearFilters}>Clear filters</button>}
              </div>
            ) : (
              <>
                <div className="ac-table-wrap" role="region" aria-label="Complaints table, scrollable" tabIndex={0}>
                  <table className="ac-table">
                    <caption className="ac-sr-only">Complaint records, page {currentPage} of {totalPages}</caption>
                    <colgroup>
                      <col className="ac-col-id" />
                      <col className="ac-col-type" />
                      <col className="ac-col-location" />
                      <col className="ac-col-region" />
                      <col className="ac-col-submitted" />
                      <col className="ac-col-department" />
                      <col className="ac-col-officer" />
                      <col className="ac-col-assignment" />
                      <col className="ac-col-assigned-on" />
                      <col className="ac-col-status" />
                      <col className="ac-col-priority" />
                      <col className="ac-col-action" />
                    </colgroup>
                    <thead>
                      <tr><th>Complaint ID</th><th>Type</th><th>Location</th><th>Region</th><th>Submitted</th><th>Department</th><th>Officer</th><th>Assignment</th><th>Assigned on</th><th>Status</th><th>Priority</th><th>Action</th></tr>
                    </thead>
                    <tbody>
                      {items.map((item) => (
                        <tr key={item.id}>
                          <td className="ad-id">{item.id}</td>
                          <td><span className="ac-type"><span className="ad-dot" style={{ background: TYPE_META[item.type]?.color || "#8a9a90" }} />{item.type}</span></td>
                          <td className="ac-location-cell" title={item.location}>{item.location}</td>
                          <td>{item.regionLabel}</td>
                          <td>{item.reportedOn}</td>
                          <td>
                            <span>{item.department}</span>
                            {item.department_id && (
                              <small className="ac-department-id">{item.department_id}</small>
                            )}
                          </td>
                          <td>{item.assigned_officer_name || "Unassigned"}</td>
                          <td>{item.assigned_officer_id ? "Assigned" : "Unassigned"}</td>
                          <td>
                            {item.assignment_history?.length
                              ? (() => {
                                  const date = new Date(
                                    item.assignment_history[item.assignment_history.length - 1].assigned_at
                                  );
                                  return Number.isNaN(date.getTime())
                                    ? "—"
                                    : date.toLocaleString("en-IN");
                                })()
                              : "—"}
                          </td>
                          <td><span className={statusClass(item.status)}>{item.status}</span></td>
                          <td><span className={priorityClass(item.priority)}>{item.priority}</span></td>
                          <td><button type="button" className="ad-view-btn" onClick={() => showComplaint(item.id)} aria-label={`View details for ${item.id}`}><Eye size={13} /> View</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="ac-pagination-bar">
                  <div className="ac-rows">
                    <label htmlFor="ac-page-size">Rows per page</label>
                    <select id="ac-page-size" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>
                      {PAGE_SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
                    </select>
                  </div>
                  <nav className="ac-pagination" aria-label="Complaints pagination">
                    <button type="button" className="ac-page-btn ac-page-step" onClick={() => goToPage(currentPage - 1)} disabled={currentPage === 1}><ChevronLeft size={15} /><span>Prev</span></button>
                    <ul className="ac-pages">
                      {pageNumbers.map((item) => typeof item === "number" ? (
                        <li key={item}><button type="button" className={`ac-page-btn ${item === currentPage ? "ac-page-current" : ""}`} onClick={() => goToPage(item)} aria-current={item === currentPage ? "page" : undefined}>{item}</button></li>
                      ) : <li key={item} className="ac-ellipsis" aria-hidden="true">…</li>)}
                    </ul>
                    <button type="button" className="ac-page-btn ac-page-step" onClick={() => goToPage(currentPage + 1)} disabled={currentPage === totalPages}><span>Next</span><ChevronRight size={15} /></button>
                  </nav>
                </div>
              </>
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
      {detailError && <div className="ad-toast" role="alert">{detailError}</div>}
    </div>
  );
}

export default AllComplaints;
