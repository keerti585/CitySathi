import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, badges, modal */
import "./AllComplaints.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, Eye, Search } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import {
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
  TYPE_META,
  priorityClass,
  statusClass,
} from "../../data/complaintsData";
import {
  useAdminData,
  useComplaints,
  useUrgentComplaints,
} from "../../data/complaintStore";
import { getSettings } from "../../data/settingsStore";

const PAGE_SIZE_OPTIONS = [10, 20, 50];

/* Builds [1, "start-ellipsis", 4, 5, 6, "end-ellipsis", 25] style lists. */
function getPageItems(current, total) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const items = [1];
  const start = Math.max(2, current - 1);
  const end = Math.min(total - 1, current + 1);
  if (start > 2) items.push("start-ellipsis");
  for (let p = start; p <= end; p += 1) items.push(p);
  if (end < total - 1) items.push("end-ellipsis");
  items.push(total);
  return items;
}

function AllComplaints() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [typeFilter, setTypeFilter] = useState("All");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => getSettings().dashboard.rowsPerPage);

  const resultsRef = useRef(null);

  const { loading: complaintsLoading, error: complaintsError } = useAdminData();
  const complaints = useComplaints();
  const urgentComplaints = useUrgentComplaints();
  const categoryOptions = useMemo(
    () => [...new Set(complaints.map((complaint) => complaint.type).filter(Boolean))].sort(),
    [complaints]
  );

  /* ---------- Filtering ---------- */

  const filteredComplaints = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return complaints.filter((c) => {
      const matchesSearch =
        query === "" ||
        c.id.toLowerCase().includes(query) ||
        c.type.toLowerCase().includes(query) ||
        c.location.toLowerCase().includes(query);
      const matchesStatus = statusFilter === "All" || c.status === statusFilter;
      const matchesPriority = priorityFilter === "All" || c.priority === priorityFilter;
      const matchesType = typeFilter === "All" || c.type === typeFilter;
      return matchesSearch && matchesStatus && matchesPriority && matchesType;
    });
  }, [complaints, searchText, statusFilter, priorityFilter, typeFilter]);

  const filtersActive =
    searchText.trim() !== "" ||
    statusFilter !== "All" ||
    priorityFilter !== "All" ||
    typeFilter !== "All";

  /* ---------- Pagination ---------- */

  const totalPages = Math.max(1, Math.ceil(filteredComplaints.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const pageItems = filteredComplaints.slice(startIndex, startIndex + pageSize);
  const firstShown = filteredComplaints.length === 0 ? 0 : startIndex + 1;
  const lastShown = startIndex + pageItems.length;
  const pageNumbers = getPageItems(currentPage, totalPages);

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

  function handleFilterChange(setter) {
    return (event) => {
      setter(event.target.value);
      setPage(1);
    };
  }

  function handlePageSizeChange(event) {
    setPageSize(Number(event.target.value));
    setPage(1);
  }

  function clearFilters() {
    setSearchText("");
    setStatusFilter("All");
    setPriorityFilter("All");
    setTypeFilter("All");
    setPage(1);
  }

  function goToPage(nextPage) {
    const target = Math.min(Math.max(1, nextPage), totalPages);
    setPage(target);
    // Bring the top of the table back into view if the user paged from far below it.
    if (resultsRef.current) {
      const rect = resultsRef.current.getBoundingClientRect();
      if (rect.top < 0) resultsRef.current.scrollIntoView({ block: "start" });
    }
  }

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="complaints"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />

      <div className="ad-main">
        <AdminHeader
          title="All Complaints"
          subtitle="Search, filter and review every complaint reported in your city."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {complaintsError && <p role="alert">{complaintsError}</p>}
          {complaintsLoading && <p role="status">Loading complaints...</p>}
          {/* ---------- Search + filters ---------- */}
          <section className="ad-card" aria-labelledby="ac-filter-title">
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

            <div className="ac-filters">
              <div className="ac-field ac-field-search">
                <label htmlFor="ac-search">Search</label>
                <div className="ac-search-box">
                  <Search size={14} aria-hidden="true" />
                  <input
                    id="ac-search"
                    type="search"
                    value={searchText}
                    onChange={handleFilterChange(setSearchText)}
                    placeholder="Complaint ID, type or location"
                    autoComplete="off"
                  />
                </div>
              </div>

              <div className="ac-field">
                <label htmlFor="ac-status">Status</label>
                <select
                  id="ac-status"
                  value={statusFilter}
                  onChange={handleFilterChange(setStatusFilter)}
                >
                  <option value="All">All statuses</option>
                  {STATUS_OPTIONS.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ac-field">
                <label htmlFor="ac-priority">Priority</label>
                <select
                  id="ac-priority"
                  value={priorityFilter}
                  onChange={handleFilterChange(setPriorityFilter)}
                >
                  <option value="All">All priorities</option>
                  {PRIORITY_OPTIONS.map((priority) => (
                    <option key={priority} value={priority}>
                      {priority}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ac-field">
                <label htmlFor="ac-category">Category</label>
                <select
                  id="ac-category"
                  value={typeFilter}
                  onChange={handleFilterChange(setTypeFilter)}
                >
                  <option value="All">All categories</option>
                  {categoryOptions.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </section>

          {/* ---------- Results ---------- */}
          <section
            className="ad-card ac-results"
            aria-labelledby="ac-results-title"
            ref={resultsRef}
          >
            <div className="ad-card-head ac-results-head">
              <h2 id="ac-results-title">Complaint Records</h2>
              <p className="ac-summary" role="status" aria-live="polite">
                {filteredComplaints.length === 0
                  ? "No complaints found"
                  : `Showing ${firstShown}â€“${lastShown} of ${filteredComplaints.length} complaints${
                      filtersActive ? " (filtered)" : ""
                    }`}
              </p>
            </div>

            {filteredComplaints.length === 0 ? (
              <div className="ac-empty">
                <Search size={28} aria-hidden="true" />
                <h3>No complaints found</h3>
                <p>
                  {complaints.length === 0
                    ? "No complaint records are available yet."
                    : searchText.trim() !== ""
                    ? `Nothing matches â€œ${searchText.trim()}â€ with the current filters.`
                    : "No complaints match the selected filters."}{" "}
                  {complaints.length > 0 && "Try a different search or clear the filters."}
                </p>
                <button type="button" className="ad-secondary-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            ) : (
              <>
                <div
                  className="ac-table-wrap"
                  role="region"
                  aria-label="Complaints table, scrollable"
                  tabIndex={0}
                >
                  <table className="ac-table">
                    <caption className="ac-sr-only">
                      Complaint records, page {currentPage} of {totalPages}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Complaint ID</th>
                        <th scope="col">Type</th>
                        <th scope="col">Location</th>
                        <th scope="col">Submitted</th>
                        <th scope="col">Status</th>
                        <th scope="col">Priority</th>
                        <th scope="col">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageItems.map((item) => (
                        <tr key={item.id}>
                          <td className="ad-id">{item.id}</td>
                          <td>
                            <span className="ac-type">
                              <span
                                className="ad-dot"
                                style={{ background: TYPE_META[item.type]?.color || "#8a9a90" }}
                                aria-hidden="true"
                              />
                              {item.type}
                            </span>
                          </td>
                          <td>{item.location}</td>
                          <td>{item.reportedOn}</td>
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
                              <Eye size={13} aria-hidden="true" /> View
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="ac-pagination-bar">
                  <div className="ac-rows">
                    <label htmlFor="ac-page-size">Rows per page</label>
                    <select id="ac-page-size" value={pageSize} onChange={handlePageSizeChange}>
                      {PAGE_SIZE_OPTIONS.map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </select>
                  </div>

                  <nav className="ac-pagination" aria-label="Complaints pagination">
                    <button
                      type="button"
                      className="ac-page-btn ac-page-step"
                      onClick={() => goToPage(currentPage - 1)}
                      disabled={currentPage === 1}
                      aria-label="Previous page"
                    >
                      <ChevronLeft size={15} aria-hidden="true" />
                      <span>Prev</span>
                    </button>

                    <ul className="ac-pages">
                      {pageNumbers.map((item) =>
                        typeof item === "number" ? (
                          <li key={item}>
                            <button
                              type="button"
                              className={`ac-page-btn ${item === currentPage ? "ac-page-current" : ""}`}
                              onClick={() => goToPage(item)}
                              aria-label={`Page ${item}`}
                              aria-current={item === currentPage ? "page" : undefined}
                            >
                              {item}
                            </button>
                          </li>
                        ) : (
                          <li key={item} className="ac-ellipsis" aria-hidden="true">
                            â€¦
                          </li>
                        )
                      )}
                    </ul>

                    <button
                      type="button"
                      className="ac-page-btn ac-page-step"
                      onClick={() => goToPage(currentPage + 1)}
                      disabled={currentPage === totalPages}
                      aria-label="Next page"
                    >
                      <span>Next</span>
                      <ChevronRight size={15} aria-hidden="true" />
                    </button>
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

export default AllComplaints;
