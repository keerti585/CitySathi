import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, badges, modal */
import "./ComplaintTracking.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Eye,
  Loader,
  RefreshCw,
  Search,
  UserCheck,
  UserPlus,
  UserX,
  X,
} from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ModalShell from "../../components/ModalShell";
import {
  PRIORITY_OPTIONS,
  STATUS_OPTIONS,
  TYPE_META,
  priorityClass,
  statusClass,
} from "../../data/complaintsData";
import { DEPARTMENTS } from "../../data/officersData";
import { UNASSIGNED_DEPARTMENT, getComplaintDepartment } from "../../data/departmentsData";
import {
  assignOfficer,
  changeStatus,
  getAllowedNextStatuses,
  getEligibleOfficers,
  useComplaintStore,
} from "../../data/complaintStore";
import { getSettings } from "../../data/settingsStore";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const PAGE_SIZE_OPTIONS = [10, 20, 50];
const DASH = "â€”";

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

/* The complaint records have no separate title field, so the short description
   is used as the title. A real `title` field is used automatically if added. */
function complaintTitle(complaint) {
  const text = complaint.title || complaint.description;
  return typeof text === "string" ? text.trim() : "";
}

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

function plural(count, singular, pluralForm) {
  return count === 1 ? singular : pluralForm;
}

/* ------------------------------------------------------------------ */
/* Small presentational pieces                                         */
/* ------------------------------------------------------------------ */

function StatCard({ label, value, note, icon: Icon, tone }) {
  return (
    <div
      className={`ad-stat-card ad-tone-${tone} ct-stat-static`}
      role="group"
      aria-label={`${label}: ${value}`}
    >
      <span className="ad-stat-icon">
        <Icon size={20} aria-hidden="true" />
      </span>
      <span className="ad-stat-body">
        <span className="ad-stat-label">{label}</span>
        <span className="ad-stat-value">{value}</span>
        <span className="ad-stat-note">{note}</span>
      </span>
    </div>
  );
}

function ModalHead({ id, title, onClose, closeLabel }) {
  return (
    <div className="ad-modal-head">
      <h2 id={id}>{title}</h2>
      <button type="button" className="ad-icon-btn" onClick={onClose} aria-label={closeLabel}>
        <X size={18} />
      </button>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Assign / reassign modal                                             */
/* ------------------------------------------------------------------ */

function AssignModal({ row, officers, onSubmit, onClose }) {
  const { complaint, department, officer: current } = row;
  const eligible = useMemo(() => getEligibleOfficers(officers, complaint), [officers, complaint]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");

  const noEligible = eligible.length === 0;
  const currentIsEligible = Boolean(current) && eligible.some((officer) => officer.id === current.id);

  let currentNote = "";
  if (current && !currentIsEligible) {
    currentNote =
      current.status !== "Active"
        ? `${current.name} is now inactive. Pick an active officer to reassign this complaint.`
        : `${current.name} belongs to ${current.department}, not ${department}. Pick an eligible officer to reassign.`;
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (!selected) {
      setError("Select an officer to continue.");
      return;
    }
    if (current && selected === current.id) {
      setError(`${current.name} is already assigned. Choose a different officer to reassign.`);
      return;
    }
    const result = onSubmit(selected);
    if (!result.ok) setError(result.error);
  }

  return (
    <ModalShell labelledBy="ct-assign-title" onClose={onClose} className="ct-modal" closeOnBackdrop={false}>
      <ModalHead
        id="ct-assign-title"
        title={current ? "Reassign Officer" : "Assign Officer"}
        onClose={onClose}
        closeLabel="Close assignment form"
      />

      <form onSubmit={handleSubmit} noValidate>
        <dl className="ad-details">
          <div>
            <dt>Complaint</dt>
            <dd>{complaint.id}</dd>
          </div>
          <div>
            <dt>Department</dt>
            <dd>{department || DASH}</dd>
          </div>
          <div className="ct-dd-wide">
            <dt>Title</dt>
            <dd className="ct-wrap">{complaintTitle(complaint) || DASH}</dd>
          </div>
          <div className="ct-dd-wide">
            <dt>Current assignment</dt>
            <dd>
              {current ? (
                <>
                  {current.name} ({current.id})
                  {current.status !== "Active" && <span className="ct-tag ct-tag-muted">Inactive</span>}
                </>
              ) : (
                "Not assigned"
              )}
            </dd>
          </div>
        </dl>

        {currentNote && <p className="ct-note ct-note-warn">{currentNote}</p>}

        {noEligible ? (
          <p className="ct-note ct-note-error" role="alert">
            No eligible officer is available. {department ? `${department} has` : "This complaint has"} no
            active officers, so it cannot be assigned. Activate or add an officer in Officer Management
            first.
          </p>
        ) : (
          <div className="ct-field">
            <label htmlFor="ct-officer">
              Officer <span className="ct-required" aria-hidden="true">*</span>
            </label>
            <select
              id="ct-officer"
              className="ct-input"
              value={selected}
              onChange={(event) => {
                setSelected(event.target.value);
                setError("");
              }}
              aria-required="true"
              aria-invalid={error ? "true" : undefined}
              aria-describedby={error ? "ct-officer-error" : "ct-officer-hint"}
              data-autofocus
            >
              <option value="">Select an officer</option>
              {eligible.map((officer) => (
                <option key={officer.id} value={officer.id}>
                  {officer.name} ({officer.id}) Â· {officer.assignedIds.length} open
                  {current && current.id === officer.id ? " Â· current" : ""}
                </option>
              ))}
            </select>
            {error ? (
              <p className="ct-error" id="ct-officer-error" role="alert">
                {error}
              </p>
            ) : (
              <p className="ct-hint" id="ct-officer-hint">
                Only active officers in {department} are listed. Assigning does not change the complaint
                status.
              </p>
            )}
          </div>
        )}

        {noEligible && error && (
          <p className="ct-error" role="alert">
            {error}
          </p>
        )}

        <div className="ad-modal-actions ct-actions">
          <button type="button" className="ad-secondary-btn" onClick={onClose} data-autofocus={noEligible ? true : undefined}>
            Cancel
          </button>
          <button type="submit" className="ad-primary-btn" disabled={noEligible}>
            {current ? "Reassign" : "Assign"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Status modal                                                        */
/* ------------------------------------------------------------------ */

function StatusModal({ row, onSubmit, onClose }) {
  const { complaint, officer } = row;
  const options = getAllowedNextStatuses(complaint.status);
  const needsOfficer = (status) => status === "In Progress" && !officer;
  const usable = options.filter((status) => !needsOfficer(status));

  const [next, setNext] = useState("");
  const [error, setError] = useState("");

  function handleSubmit(event) {
    event.preventDefault();
    if (!next) {
      setError("Select the new status.");
      return;
    }
    const result = onSubmit(next);
    if (!result.ok) setError(result.error);
  }

  return (
    <ModalShell labelledBy="ct-status-title" onClose={onClose} className="ct-modal" closeOnBackdrop={false}>
      <ModalHead id="ct-status-title" title="Update Status" onClose={onClose} closeLabel="Close status form" />

      <form onSubmit={handleSubmit} noValidate>
        <dl className="ad-details">
          <div>
            <dt>Complaint</dt>
            <dd>{complaint.id}</dd>
          </div>
          <div>
            <dt>Current status</dt>
            <dd>
              <span className={statusClass(complaint.status)}>{complaint.status}</span>
            </dd>
          </div>
          <div className="ct-dd-wide">
            <dt>Assigned officer</dt>
            <dd>{officer ? `${officer.name} (${officer.id})` : "Not assigned"}</dd>
          </div>
        </dl>

        <div className="ct-field">
          <label htmlFor="ct-new-status">
            New status <span className="ct-required" aria-hidden="true">*</span>
          </label>
          <select
            id="ct-new-status"
            className="ct-input"
            value={next}
            onChange={(event) => {
              setNext(event.target.value);
              setError("");
            }}
            aria-required="true"
            aria-invalid={error ? "true" : undefined}
            aria-describedby={error ? "ct-status-error" : "ct-status-hint"}
            data-autofocus
          >
            <option value="">Select a status</option>
            {options.map((status) => (
              <option key={status} value={status} disabled={needsOfficer(status)}>
                {status === "Pending" && complaint.status === "Resolved" ? "Pending (reopen)" : status}
                {needsOfficer(status) ? " (assign an officer first)" : ""}
              </option>
            ))}
          </select>
          {error ? (
            <p className="ct-error" id="ct-status-error" role="alert">
              {error}
            </p>
          ) : (
            <p className="ct-hint" id="ct-status-hint">
              Workflow: Pending â†’ In Progress â†’ Resolved. A resolved complaint can be reopened as Pending.
            </p>
          )}
        </div>

        {usable.length === 0 && (
          <p className="ct-note ct-note-warn">
            This complaint has no officer yet, so it cannot start work. Close this form and use Assign
            Officer first.
          </p>
        )}
        {next === "Resolved" && (
          <p className="ct-note">
            The complaint will be marked Resolved. Its officer stays on record, but it no longer counts
            as open work for that officer.
          </p>
        )}

        <div className="ad-modal-actions ct-actions">
          <button type="button" className="ad-secondary-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="ad-primary-btn" disabled={usable.length === 0}>
            Update status
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function ComplaintTracking() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  const [searchText, setSearchText] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [assignmentFilter, setAssignmentFilter] = useState("All");

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(() => getSettings().dashboard.rowsPerPage);

  // modal: null | { type: "assign" | "status", id: string }
  const [modal, setModal] = useState(null);

  const resultsRef = useRef(null);

  /* Shared in-memory store: every admin page reads the same records. */
  const store = useComplaintStore();

  /* ---------- Derived data ---------- */

  const rows = useMemo(
    () =>
      store.complaints.map((complaint) => {
        const department = getComplaintDepartment(complaint);
        const officerId = store.assignments[complaint.id];
        return {
          id: complaint.id,
          complaint,
          title: complaintTitle(complaint),
          department: department === UNASSIGNED_DEPARTMENT ? "" : department,
          officer: officerId ? store.officersById.get(officerId) || null : null,
        };
      }),
    [store]
  );

  const stats = useMemo(() => {
    let assigned = 0;
    let assignedOpen = 0;
    let unassignedOpen = 0;
    let inProgress = 0;
    let resolved = 0;
    rows.forEach((row) => {
      const open = row.complaint.status !== "Resolved";
      if (row.officer) {
        assigned += 1;
        if (open) assignedOpen += 1;
      } else if (open) {
        unassignedOpen += 1;
      }
      if (row.complaint.status === "In Progress") inProgress += 1;
      if (row.complaint.status === "Resolved") resolved += 1;
    });
    const total = rows.length;
    return {
      total,
      assigned,
      assignedOpen,
      unassigned: total - assigned,
      unassignedOpen,
      inProgress,
      resolved,
    };
  }, [rows]);

  const departmentOptions = useMemo(() => {
    const extra = [...new Set(rows.map((row) => row.department).filter(Boolean))].filter(
      (name) => !DEPARTMENTS.includes(name)
    );
    return [...DEPARTMENTS, ...extra];
  }, [rows]);

  const filteredRows = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return rows.filter((row) => {
      const matchesSearch =
        query === "" ||
        String(row.id).toLowerCase().includes(query) ||
        row.title.toLowerCase().includes(query) ||
        String(row.complaint.location || "").toLowerCase().includes(query);
      const matchesDepartment =
        departmentFilter === "All" || normalize(row.department) === normalize(departmentFilter);
      const matchesStatus = statusFilter === "All" || row.complaint.status === statusFilter;
      const matchesPriority = priorityFilter === "All" || row.complaint.priority === priorityFilter;
      const matchesAssignment =
        assignmentFilter === "All" ||
        (assignmentFilter === "Assigned" && row.officer !== null) ||
        (assignmentFilter === "Unassigned" && row.officer === null);
      return matchesSearch && matchesDepartment && matchesStatus && matchesPriority && matchesAssignment;
    });
  }, [rows, searchText, departmentFilter, statusFilter, priorityFilter, assignmentFilter]);

  const filtersActive =
    searchText.trim() !== "" ||
    departmentFilter !== "All" ||
    statusFilter !== "All" ||
    priorityFilter !== "All" ||
    assignmentFilter !== "All";

  /* ---------- Pagination ---------- */

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * pageSize;
  const pageItems = filteredRows.slice(startIndex, startIndex + pageSize);
  const firstShown = filteredRows.length === 0 ? 0 : startIndex + 1;
  const lastShown = startIndex + pageItems.length;
  const pageNumbers = getPageItems(currentPage, totalPages);

  /* The modal always reads the latest row from the store. */
  const modalRow = modal ? rows.find((row) => row.id === modal.id) : undefined;

  /* ---------- Effects ---------- */

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Handlers ---------- */

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet. It will be added in a later step.`);
    setSidebarOpen(false);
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
    setDepartmentFilter("All");
    setStatusFilter("All");
    setPriorityFilter("All");
    setAssignmentFilter("All");
    setPage(1);
  }

  function goToPage(nextPage) {
    const target = Math.min(Math.max(1, nextPage), totalPages);
    setPage(target);
    if (resultsRef.current) {
      const rect = resultsRef.current.getBoundingClientRect();
      if (rect.top < 0) resultsRef.current.scrollIntoView({ block: "start" });
    }
  }

  function handleAssign(officerId) {
    const result = assignOfficer(modal.id, officerId);
    if (result.ok) {
      setNotice(
        result.previous
          ? `${modal.id} reassigned from ${result.previous.name} to ${result.officer.name}.`
          : `${modal.id} assigned to ${result.officer.name}.`
      );
      setModal(null);
    }
    return result;
  }

  function handleStatus(nextStatus) {
    const result = changeStatus(modal.id, nextStatus);
    if (result.ok) {
      setNotice(`${modal.id} status changed from ${result.previousStatus} to ${result.status}.`);
      setModal(null);
    }
    return result;
  }

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div className="ad-root">
      <AdminSidebar
        activeKey="tracking"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />

      <div className="ad-main">
        <AdminHeader
          title="Complaint Assignment & Tracking"
          subtitle="Assign complaints to officers and follow each one through to resolution."
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={store.urgent}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {/* ---------- Summary ---------- */}
          <section className="ad-stats ct-stats" aria-label="Assignment statistics">
            <StatCard
              label="Total Complaints"
              value={stats.total}
              note="All complaints in the demo data"
              icon={ClipboardList}
              tone="green"
            />
            <StatCard
              label="Unassigned Complaints"
              value={stats.unassigned}
              note={`${stats.unassignedOpen} open Â· ${stats.unassigned - stats.unassignedOpen} resolved with no officer on record`}
              icon={UserX}
              tone="gold"
            />
            <StatCard
              label="Assigned Complaints"
              value={stats.assigned}
              note={`${stats.assignedOpen} open with an officer`}
              icon={UserCheck}
              tone="leaf"
            />
            <StatCard
              label="In Progress"
              value={stats.inProgress}
              note="Being worked on"
              icon={Loader}
              tone="teal"
            />
            <StatCard
              label="Resolved Complaints"
              value={stats.resolved}
              note="Completed"
              icon={CheckCircle2}
              tone="leaf"
            />
          </section>

          {/* ---------- Filters ---------- */}
          <section className="ad-card" aria-labelledby="ct-filter-title">
            <div className="ad-card-head">
              <div className="ct-title-row">
                <h2 id="ct-filter-title">Search &amp; Filters</h2>
                <span className="ad-sim-tag">Demo data</span>
              </div>
              <button type="button" className="ad-link-btn" onClick={clearFilters} disabled={!filtersActive}>
                Clear filters
              </button>
            </div>
            <p className="ct-demo-note">
              Assignments and status changes are shared by all admin pages while this browser tab stays
              open. They are kept in memory only: nothing is saved to a database, and a page refresh
              restores the original sample data.
            </p>

            <div className="ct-filters">
              <div className="ct-field ct-field-search">
                <label htmlFor="ct-search">Search</label>
                <div className="ct-search-box">
                  <Search size={14} aria-hidden="true" />
                  <input
                    id="ct-search"
                    type="search"
                    value={searchText}
                    onChange={handleFilterChange(setSearchText)}
                    placeholder="Complaint ID, title or location"
                    autoComplete="off"
                  />
                </div>
              </div>

              <div className="ct-field">
                <label htmlFor="ct-department">Department</label>
                <select id="ct-department" value={departmentFilter} onChange={handleFilterChange(setDepartmentFilter)}>
                  <option value="All">All departments</option>
                  {departmentOptions.map((department) => (
                    <option key={department} value={department}>
                      {department}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ct-field">
                <label htmlFor="ct-status">Status</label>
                <select id="ct-status" value={statusFilter} onChange={handleFilterChange(setStatusFilter)}>
                  <option value="All">All statuses</option>
                  {STATUS_OPTIONS.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ct-field">
                <label htmlFor="ct-priority">Priority</label>
                <select id="ct-priority" value={priorityFilter} onChange={handleFilterChange(setPriorityFilter)}>
                  <option value="All">All priorities</option>
                  {PRIORITY_OPTIONS.map((priority) => (
                    <option key={priority} value={priority}>
                      {priority}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ct-field">
                <label htmlFor="ct-assignment">Assignment</label>
                <select
                  id="ct-assignment"
                  value={assignmentFilter}
                  onChange={handleFilterChange(setAssignmentFilter)}
                >
                  <option value="All">All</option>
                  <option value="Assigned">Assigned</option>
                  <option value="Unassigned">Unassigned</option>
                </select>
              </div>
            </div>
          </section>

          {/* ---------- Directory ---------- */}
          <section className="ad-card ct-results" aria-labelledby="ct-results-title" ref={resultsRef}>
            <div className="ad-card-head ct-results-head">
              <h2 id="ct-results-title">Complaint Directory</h2>
              <p className="ct-summary" role="status" aria-live="polite">
                {filteredRows.length === 0
                  ? "No complaints found"
                  : `Showing ${firstShown}â€“${lastShown} of ${filteredRows.length} complaints${
                      filtersActive ? " (filtered)" : ""
                    }`}
              </p>
            </div>

            {filteredRows.length === 0 ? (
              <div className="ct-empty">
                <Search size={28} aria-hidden="true" />
                <h3>No complaints found</h3>
                <p>
                  {searchText.trim() !== ""
                    ? `Nothing matches â€œ${searchText.trim()}â€ with the current filters.`
                    : "No complaints match the selected filters."}{" "}
                  Try a different search or clear the filters.
                </p>
                <button type="button" className="ad-secondary-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            ) : (
              <>
                <div className="ct-table-wrap" role="region" aria-label="Complaints table, scrollable" tabIndex={0}>
                  <table className="ct-table">
                    <caption className="ct-sr-only">
                      Complaint assignment and tracking, page {currentPage} of {totalPages}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Complaint ID</th>
                        <th scope="col">Title</th>
                        <th scope="col">Category</th>
                        <th scope="col">Department</th>
                        <th scope="col">Assigned Officer</th>
                        <th scope="col">Priority</th>
                        <th scope="col">Status</th>
                        <th scope="col">Submitted</th>
                        <th scope="col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageItems.map((row) => {
                        const { complaint, officer } = row;
                        const resolved = complaint.status === "Resolved";
                        const meta = TYPE_META[complaint.type];
                        return (
                          <tr key={row.id}>
                            <td className="ad-id">{row.id}</td>
                            <td className="ct-title-cell">
                              <span className="ct-title" title={row.title || undefined}>
                                {row.title || DASH}
                              </span>
                              {complaint.location && <span className="ct-sub">{complaint.location}</span>}
                            </td>
                            <td>
                              {complaint.type ? (
                                <span className="ct-type">
                                  <span
                                    className="ad-dot"
                                    style={{ background: meta ? meta.color : "#8a9a90" }}
                                    aria-hidden="true"
                                  />
                                  {complaint.type}
                                </span>
                              ) : (
                                DASH
                              )}
                            </td>
                            <td className="ct-dept-cell">{row.department || DASH}</td>
                            <td className="ct-officer-cell">
                              {officer ? (
                                <>
                                  <span>{officer.name}</span>
                                  <span className="ct-sub">{officer.id}</span>
                                  {officer.status !== "Active" && (
                                    <span className="ct-tag ct-tag-muted">Inactive</span>
                                  )}
                                </>
                              ) : (
                                <span className="ct-tag ct-tag-unassigned">Unassigned</span>
                              )}
                            </td>
                            <td>
                              {complaint.priority ? (
                                <span className={priorityClass(complaint.priority)}>{complaint.priority}</span>
                              ) : (
                                DASH
                              )}
                            </td>
                            <td>
                              <span className={statusClass(complaint.status)}>{complaint.status || DASH}</span>
                            </td>
                            <td>{complaint.reportedOn || DASH}</td>
                            <td>
                              <div className="ct-row-actions">
                                <button
                                  type="button"
                                  className="ad-view-btn"
                                  onClick={() => setSelectedComplaint(complaint)}
                                  aria-label={`View details for ${row.id}`}
                                >
                                  <Eye size={13} aria-hidden="true" /> View
                                </button>
                                <button
                                  type="button"
                                  className="ad-view-btn"
                                  onClick={() => setModal({ type: "assign", id: row.id })}
                                  disabled={resolved}
                                  title={resolved ? "Resolved complaints cannot be assigned. Reopen it first." : undefined}
                                  aria-label={`${officer ? "Reassign officer for" : "Assign officer to"} ${row.id}`}
                                >
                                  <UserPlus size={13} aria-hidden="true" /> {officer ? "Reassign" : "Assign"}
                                </button>
                                <button
                                  type="button"
                                  className="ad-view-btn"
                                  onClick={() => setModal({ type: "status", id: row.id })}
                                  aria-label={`Update status for ${row.id}`}
                                >
                                  <RefreshCw size={13} aria-hidden="true" /> Status
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <div className="ct-pagination-bar">
                  <div className="ct-rows">
                    <label htmlFor="ct-page-size">Rows per page</label>
                    <select id="ct-page-size" value={pageSize} onChange={handlePageSizeChange}>
                      {PAGE_SIZE_OPTIONS.map((size) => (
                        <option key={size} value={size}>
                          {size}
                        </option>
                      ))}
                    </select>
                  </div>

                  <nav className="ct-pagination" aria-label="Complaints pagination">
                    <button
                      type="button"
                      className="ct-page-btn ct-page-step"
                      onClick={() => goToPage(currentPage - 1)}
                      disabled={currentPage === 1}
                      aria-label="Previous page"
                    >
                      <ChevronLeft size={15} aria-hidden="true" />
                      <span>Prev</span>
                    </button>

                    <ul className="ct-pages">
                      {pageNumbers.map((item) =>
                        typeof item === "number" ? (
                          <li key={item}>
                            <button
                              type="button"
                              className={`ct-page-btn ${item === currentPage ? "ct-page-current" : ""}`}
                              onClick={() => goToPage(item)}
                              aria-label={`Page ${item}`}
                              aria-current={item === currentPage ? "page" : undefined}
                            >
                              {item}
                            </button>
                          </li>
                        ) : (
                          <li key={item} className="ct-ellipsis" aria-hidden="true">
                            â€¦
                          </li>
                        )
                      )}
                    </ul>

                    <button
                      type="button"
                      className="ct-page-btn ct-page-step"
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

      {/* ---------------- Modals ---------------- */}
      {modal && modal.type === "assign" && modalRow && (
        <AssignModal
          key={`assign-${modalRow.id}`}
          row={modalRow}
          officers={store.officers}
          onSubmit={handleAssign}
          onClose={() => setModal(null)}
        />
      )}

      {modal && modal.type === "status" && modalRow && (
        <StatusModal
          key={`status-${modalRow.id}`}
          row={modalRow}
          onSubmit={handleStatus}
          onClose={() => setModal(null)}
        />
      )}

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

export default ComplaintTracking;
