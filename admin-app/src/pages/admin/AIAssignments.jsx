import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, badges, modal */
import "./AIAssignments.css";
import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Flag,
  Search,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ModalShell from "../../components/ModalShell";
import {
  replaceComplaintData,
  useComplaintStore,
} from "../../data/complaintStore";
import { assignAdminComplaint } from "../../services/adminComplaintService";
import { PRIORITY_OPTIONS, STATUS_OPTIONS, priorityClass, statusClass } from "../../data/complaintsData";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const PAGE_SIZE = 10;

const ASSIGNMENT_FILTERS = [
  { value: "All", label: "All assignments" },
  { value: "needs-action", label: "Needs action (unassigned or reassign)" },
  { value: "unassigned", label: "Unassigned" },
  { value: "needs-reassignment", label: "Needs reassignment" },
  { value: "assigned", label: "Assigned to an active officer" },
];

const STATE_ORDER = { unassigned: 0, "needs-reassignment": 1, assigned: 2 };

function complaintNumber(id) {
  return Number(String(id).replace(/\D/g, "")) || 0;
}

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

function recommendationChip(rec) {
  if (rec.state === "assigned") return { label: "Assigned", className: "ai-chip ai-chip-ok" };
  if (rec.state === "needs-reassignment") {
    return { label: "Officer needs review", className: "ai-chip ai-chip-none" };
  }
  if (rec.assignmentStatus === "pending_region_verification") {
    return { label: "Region lookup pending", className: "ai-chip ai-chip-none" };
  }
  return { label: "Assignment pending", className: "ai-chip ai-chip-muted" };
}

function matchesAssignmentFilter(rec, filter) {
  switch (filter) {
    case "needs-action":
      return rec.state === "unassigned" || rec.state === "needs-reassignment";
    case "unassigned":
      return rec.state === "unassigned";
    case "needs-reassignment":
      return rec.state === "needs-reassignment";
    case "assigned":
      return rec.state === "assigned";
    default:
      return true;
  }
}

function getAssignmentRecord(complaint, snapshot) {
  const officer = complaint.assignedOfficerId
    ? snapshot.officersById.get(complaint.assignedOfficerId) || null
    : null;
  const assignmentStatus = complaint.assignmentStatus || "pending_assignment";
  const state =
    assignmentStatus === "assigned"
      ? officer?.status === "Active"
        ? "assigned"
        : "needs-reassignment"
      : "unassigned";
  return {
    state,
    assignmentStatus,
    department: complaint.department || "Unassigned",
    officer,
    officerId: complaint.assignedOfficerId || "",
    problem: complaint.assignmentReason || "",
    reasons: [
      complaint.assignmentReason ||
        (state === "assigned"
          ? "Automatically assigned using the complaint's category and matching region."
          : "The complaint remains saved and unassigned until its region and department can be resolved."),
    ],
  };
}

/* ------------------------------------------------------------------ */
/* Officer cell shown in the table                                     */
/* ------------------------------------------------------------------ */

function OfficerCell({ rec }) {
  if (rec.state === "unassigned") {
    return <span className="ai-state ai-state-unassigned">Unassigned</span>;
  }
  const name = rec.officer ? rec.officer.name : `Unknown officer`;
  return (
    <span className="ai-officer-cell">
      <strong>{name}</strong>
      <span className="ai-muted">{rec.officerId}</span>
      {rec.state === "needs-reassignment" && (
        <span className="ai-state ai-state-reassign">
          {rec.officer ? "Needs reassignment" : "Officer record missing"}
        </span>
      )}
    </span>
  );
}

/* ------------------------------------------------------------------ */
/* Recommendation modal                                                */
/* ------------------------------------------------------------------ */

function RecommendationModal({ row, onClose, officers, onAssign }) {
  const { complaint, rec } = row;
  const [selectedOfficerId, setSelectedOfficerId] = useState(
    complaint.assignedOfficerId || ""
  );
  const [assignmentPending, setAssignmentPending] = useState(false);
  const [assignmentMessage, setAssignmentMessage] = useState("");
  const departmentId = complaint.department_id || complaint.assigned_department_id;
  const regionId = complaint.region_id;
  const eligibleOfficers = officers.filter(
    (officer) =>
      officer.status === "Active" &&
      officer.department_id === departmentId &&
      officer.region_id === regionId
  );

  async function assignSelectedOfficer() {
    setAssignmentPending(true);
    setAssignmentMessage("");
    try {
      await onAssign(complaint, selectedOfficerId);
      setAssignmentMessage("Officer assignment saved.");
    } catch (error) {
      setAssignmentMessage(
        error instanceof Error ? error.message : "Unable to assign this officer."
      );
    } finally {
      setAssignmentPending(false);
    }
  }

  return (
    <ModalShell labelledBy="ai-modal-title" onClose={onClose} className="ai-modal-wide">
      <div className="ad-modal-head">
        <h2 id="ai-modal-title">Assignment details: {complaint.id}</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          aria-label="Close assignment review"
          data-autofocus
        >
          <X size={18} />
        </button>
      </div>

      <dl className="ad-details">
        <div>
          <dt>Type</dt>
          <dd>{complaint.type}</dd>
        </div>
        <div>
          <dt>Department</dt>
          <dd>{rec.department}</dd>
        </div>
        <div>
          <dt>Priority</dt>
          <dd>
            <span className={priorityClass(complaint.priority)}>{complaint.priority}</span>
          </dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>
            <span className={statusClass(complaint.status)}>{complaint.status}</span>
          </dd>
        </div>
        <div>
          <dt>Location</dt>
          <dd>{complaint.location}</dd>
        </div>
        <div>
          <dt>Reported on</dt>
          <dd>{complaint.reportedOn}</dd>
        </div>
        <div className="ad-details-wide">
          <dt>Assignment status</dt>
          <dd>
            {rec.assignmentStatus.replace(/_/g, " ")}
          </dd>
        </div>
        <div>
          <dt>Assigned officer</dt>
          <dd>{rec.officer ? `${rec.officer.name} (${rec.officerId})` : "Not assigned"}</dd>
        </div>
        <div className="ad-details-wide">
          <dt>Assignment information</dt>
          <dd>{rec.problem || rec.reasons[0]}</dd>
        </div>
      </dl>

      <section className={`ai-panel ai-panel-${rec.state}`} aria-labelledby="ai-rec-title">
        <h3 id="ai-rec-title">
          Automatic assignment
        </h3>

        <ul className="ai-reasons">
          {rec.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>

      </section>

      <p className="ai-footnote">
        This view reflects persisted assignment data from the backend. No estimated
        officer recommendations are applied here.
      </p>

      <section className="ai-panel ai-panel-unassigned" aria-labelledby="ai-manual-title">
        <h3 id="ai-manual-title">Manual assignment</h3>
        {!departmentId || !regionId ? (
          <p>
            A department and matching region must be recorded before an officer can
            be assigned.
          </p>
        ) : eligibleOfficers.length === 0 ? (
          <p>
            No active officer is available for {rec.department} in{" "}
            {complaint.region_name || complaint.region || regionId}. Add or activate
            an officer for this exact department and region before assigning.
          </p>
        ) : complaint.status === "Resolved" ? (
          <p>Reopen this complaint before assigning an officer.</p>
        ) : (
          <>
            <label className="ai-field" htmlFor="ai-manual-officer">
              <span>Officer</span>
              <select
                id="ai-manual-officer"
                className="ai-input"
                value={selectedOfficerId}
                onChange={(event) => setSelectedOfficerId(event.target.value)}
                disabled={assignmentPending}
              >
                <option value="">Select an active officer</option>
                {eligibleOfficers.map((officer) => (
                  <option key={officer.id} value={officer.id}>
                    {officer.name} ({officer.id})
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              className="ad-primary-btn"
              onClick={assignSelectedOfficer}
              disabled={
                !selectedOfficerId ||
                selectedOfficerId === complaint.assignedOfficerId ||
                assignmentPending
              }
            >
              {assignmentPending ? "Saving assignment..." : "Assign officer"}
            </button>
          </>
        )}
        {assignmentMessage && (
          <p role="status" aria-live="polite">
            {assignmentMessage}
          </p>
        )}
      </section>

      <div className="ad-modal-actions">
        <button type="button" className="ad-primary-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function AIAssignments() {
  const snapshot = useComplaintStore();

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedId, setSelectedId] = useState(null);

  const [searchText, setSearchText] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [assignmentFilter, setAssignmentFilter] = useState("All");
  const [page, setPage] = useState(1);

  /* ---------- Rows reflect persisted backend assignments ---------- */

  const rows = useMemo(() => {
    return snapshot.complaints
      .map((complaint) => ({
        complaint,
        rec: getAssignmentRecord(complaint, snapshot),
      }))
      .sort(
        (a, b) =>
          STATE_ORDER[a.rec.state] - STATE_ORDER[b.rec.state] ||
          complaintNumber(b.complaint.id) - complaintNumber(a.complaint.id)
      );
  }, [snapshot]);

  const rowsById = useMemo(() => new Map(rows.map((row) => [row.complaint.id, row])), [rows]);

  const departments = useMemo(
    () => Array.from(new Set(rows.map((row) => row.rec.department))).sort(),
    [rows]
  );

  /* ---------- Summary ---------- */

  const summary = useMemo(() => {
    let unassigned = 0;
    let reassign = 0;
    let assigned = 0;
    let highUnassigned = 0;
    let highReassign = 0;
    rows.forEach(({ complaint, rec }) => {
      const isHigh = complaint.priority === "High";
      if (rec.state === "unassigned") {
        unassigned += 1;
        if (isHigh) highUnassigned += 1;
      }
      if (rec.state === "needs-reassignment") {
        reassign += 1;
        if (isHigh) highReassign += 1;
      }
      if (rec.state === "assigned") assigned += 1;
    });
    const activeOfficers = snapshot.officers.filter((officer) => officer.status === "Active").length;
    return {
      unassigned,
      reassign,
      assigned,
      highUnassigned,
      highReassign,
      activeOfficers,
      totalOfficers: snapshot.officers.length,
    };
  }, [rows, snapshot.officers]);

  /* ---------- Filtering + pagination ---------- */

  const filteredRows = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return rows.filter(({ complaint, rec }) => {
      const matchesSearch =
        query === "" ||
        complaint.id.toLowerCase().includes(query) ||
        String(complaint.description || "").toLowerCase().includes(query) ||
        String(complaint.type || "").toLowerCase().includes(query) ||
        String(complaint.location || "").toLowerCase().includes(query) ||
        String(rec.department || "").toLowerCase().includes(query) ||
        (rec.officer && rec.officer.name.toLowerCase().includes(query)) ||
        (rec.officerId && rec.officerId.toLowerCase().includes(query));
      return (
        matchesSearch &&
        (departmentFilter === "All" || rec.department === departmentFilter) &&
        (statusFilter === "All" || complaint.status === statusFilter) &&
        (priorityFilter === "All" || complaint.priority === priorityFilter) &&
        matchesAssignmentFilter(rec, assignmentFilter)
      );
    });
  }, [rows, searchText, departmentFilter, statusFilter, priorityFilter, assignmentFilter]);

  const filtersActive =
    searchText.trim() !== "" ||
    departmentFilter !== "All" ||
    statusFilter !== "All" ||
    priorityFilter !== "All" ||
    assignmentFilter !== "All";

  const totalPages = Math.max(1, Math.ceil(filteredRows.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * PAGE_SIZE;
  const pageRows = filteredRows.slice(startIndex, startIndex + PAGE_SIZE);
  const firstShown = filteredRows.length === 0 ? 0 : startIndex + 1;
  const lastShown = startIndex + pageRows.length;

  const selectedRow = selectedId ? rowsById.get(selectedId) : undefined;

  /* ---------- Effects ---------- */

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Handlers ---------- */

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet. It will be added in a later step.`);
    setSidebarOpen(false);
  }

  function changeFilter(setter) {
    return (event) => {
      setter(event.target.value);
      setPage(1);
    };
  }

  function clearFilters() {
    setSearchText("");
    setDepartmentFilter("All");
    setStatusFilter("All");
    setPriorityFilter("All");
    setAssignmentFilter("All");
    setPage(1);
  }

  function applyQuickFilter(assignment, priority) {
    setAssignmentFilter(assignment);
    setPriorityFilter(priority);
    setPage(1);
  }

  const summaryCards = [
    {
      key: "unassigned",
      label: "Unassigned Complaints",
      value: summary.unassigned,
      icon: ClipboardList,
      tone: "gold",
      note: summary.reassign > 0 ? `+${summary.reassign} need reassignment` : "Open, no officer yet",
      pressed: assignmentFilter === "unassigned" && priorityFilter === "All",
      onClick: () => applyQuickFilter("unassigned", "All"),
    },
    {
      key: "officers",
      label: "Eligible Active Officers",
      value: summary.activeOfficers,
      icon: Users,
      tone: "green",
      note: `of ${summary.totalOfficers} officers`,
    },
    {
      key: "assigned",
      label: "Automatically Assigned",
      value: summary.assigned,
      icon: UserCheck,
      tone: "teal",
      note: "Persisted backend assignments",
      pressed: assignmentFilter === "assigned",
      onClick: () => applyQuickFilter("assigned", "All"),
    },
    {
      key: "high",
      label: "High-Priority Unassigned",
      value: summary.highUnassigned,
      icon: Flag,
      tone: "leaf",
      note:
        summary.highReassign > 0
          ? `+${summary.highReassign} need reassignment`
          : "Open, no officer yet",
      pressed: assignmentFilter === "unassigned" && priorityFilter === "High",
      onClick: () => applyQuickFilter("unassigned", "High"),
    },
  ];

  const needsAction = summary.unassigned + summary.reassign;
  const pageNumbers = getPageItems(currentPage, totalPages);

  async function manuallyAssign(complaint, officerId) {
    const updated = await assignAdminComplaint(complaint.id, {
      departmentId: complaint.department_id || complaint.assigned_department_id,
      officerId,
    });
    replaceComplaintData({
      complaints: snapshot.complaints.map((item) =>
        item.id === complaint.id
          ? {
              ...item,
              department_id: updated.department_id,
              department_name: updated.department_name,
              department: updated.department_name,
              region_id: updated.region_id,
              region_name: updated.region_name,
              assignedOfficerId: updated.assigned_officer_id,
              assignedOfficerName: updated.assigned_officer_name,
              assignmentStatus: updated.assignment_status,
              assignmentReason: updated.assignment_reason || "",
              assignment_history: updated.assignment_history,
            }
          : item
      ),
      officers: snapshot.officers,
    });
    setNotice(
      `${updated.assigned_officer_name} assigned to ${complaint.id}.`
    );
  }

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div className="ad-root">
      <AdminSidebar
        activeKey="ai"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />

      <div className="ad-main">
        <AdminHeader
          title="Automatic Assignment Monitor"
          subtitle="Monitor complaint routing by region, department and officer workload."
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={snapshot.urgent}
          onSelectComplaint={(complaint) => setSelectedId(complaint.id)}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {/* ---------- Summary ---------- */}
          <section className="ad-stats" aria-label="Assignment summary">
            {summaryCards.map((card) => {
              const Icon = card.icon;
              const body = (
                <>
                  <span className="ad-stat-icon">
                    <Icon size={20} />
                  </span>
                  <span className="ad-stat-body">
                    <span className="ad-stat-label">{card.label}</span>
                    <span className="ad-stat-value">{card.value}</span>
                    <span className="ad-stat-note">{card.note}</span>
                  </span>
                </>
              );
              return card.onClick ? (
                <button
                  key={card.key}
                  type="button"
                  className={`ad-stat-card ad-tone-${card.tone} ${card.pressed ? "ad-stat-selected" : ""}`}
                  onClick={card.onClick}
                  aria-pressed={card.pressed}
                  aria-label={`${card.label}: ${card.value}. Filter the table.`}
                >
                  {body}
                </button>
              ) : (
                <div key={card.key} className={`ad-stat-card ad-tone-${card.tone} ai-stat-static`}>
                  {body}
                </div>
              );
            })}
          </section>

          {needsAction === 0 && (
            <div className="ai-callout" role="status">
              <strong>No unassigned complaints require attention.</strong> Assignment
              information below is loaded from the backend.
            </div>
          )}

          {/* ---------- Complaint table ---------- */}
          <section className="ad-card" aria-labelledby="ai-table-title">
            <div className="ad-card-head ai-head">
              <div className="ai-head-title">
                <h2 id="ai-table-title">Complaints</h2>
                <span className="ad-sim-tag">Live assignment data</span>
              </div>
              <button
                type="button"
                className="ad-link-btn"
                onClick={clearFilters}
                disabled={!filtersActive}
              >
                Clear filters
              </button>
            </div>

            <details className="ai-how">
              <summary>How automatic assignment works</summary>
              <ul>
                <li>The backend uses the complaint category to resolve an active department.</li>
                <li>A valid active region polygon must uniquely contain the complaint coordinates.</li>
                <li>Exactly one active Officer with a completed account must match that department and region.</li>
                <li>When any prerequisite is missing or ambiguous, the complaint stays saved and pending.</li>
              </ul>
            </details>

            <div className="ai-filters">
              <div className="ai-field ai-field-search">
                <label htmlFor="ai-search">Search</label>
                <div className="ai-search-box">
                  <Search size={14} aria-hidden="true" />
                  <input
                    id="ai-search"
                    type="search"
                    value={searchText}
                    onChange={changeFilter(setSearchText)}
                    placeholder="ID, description, department or officer"
                    autoComplete="off"
                  />
                </div>
              </div>

              <div className="ai-field">
                <label htmlFor="ai-department">Department</label>
                <select
                  id="ai-department"
                  className="ai-input"
                  value={departmentFilter}
                  onChange={changeFilter(setDepartmentFilter)}
                >
                  <option value="All">All departments</option>
                  {departments.map((department) => (
                    <option key={department} value={department}>
                      {department}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ai-field">
                <label htmlFor="ai-status">Status</label>
                <select
                  id="ai-status"
                  className="ai-input"
                  value={statusFilter}
                  onChange={changeFilter(setStatusFilter)}
                >
                  <option value="All">All statuses</option>
                  {STATUS_OPTIONS.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ai-field">
                <label htmlFor="ai-priority">Priority</label>
                <select
                  id="ai-priority"
                  className="ai-input"
                  value={priorityFilter}
                  onChange={changeFilter(setPriorityFilter)}
                >
                  <option value="All">All priorities</option>
                  {PRIORITY_OPTIONS.map((priority) => (
                    <option key={priority} value={priority}>
                      {priority}
                    </option>
                  ))}
                </select>
              </div>

              <div className="ai-field">
                <label htmlFor="ai-assignment">Assignment</label>
                <select
                  id="ai-assignment"
                  className="ai-input"
                  value={assignmentFilter}
                  onChange={changeFilter(setAssignmentFilter)}
                >
                  {ASSIGNMENT_FILTERS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <p className="ai-summary" role="status" aria-live="polite">
              {filteredRows.length === 0
                ? "No complaints found"
                : `Showing ${firstShown}â€“${lastShown} of ${filteredRows.length} complaints${
                    filtersActive ? " (filtered)" : ""
                  }. Complaints needing attention are listed first.`}
            </p>

            {filteredRows.length === 0 ? (
              <div className="ai-empty">
                <Search size={28} aria-hidden="true" />
                <h3>No complaints found</h3>
                <p>
                  {searchText.trim() !== ""
                    ? `Nothing matches â€œ${searchText.trim()}â€ with the current filters.`
                    : "No complaints match the selected filters."}{" "}
                  {assignmentFilter !== "All" && needsAction === 0
                    ? "All open complaints currently have an eligible officer. "
                    : ""}
                  Try a different search or clear the filters.
                </p>
                <button type="button" className="ad-secondary-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            ) : (
              <>
                <div
                  className="ai-table-wrap"
                  role="region"
                  aria-label="Complaints table, scrollable"
                  tabIndex={0}
                >
                  <table className="ai-table">
                    <caption className="ai-sr-only">
                      Complaints and persisted assignment states, page {currentPage} of {totalPages}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Complaint</th>
                        <th scope="col">Description</th>
                        <th scope="col">Department</th>
                        <th scope="col">Priority</th>
                        <th scope="col">Status</th>
                        <th scope="col">Assigned officer</th>
                        <th scope="col">Assignment state</th>
                        <th scope="col">Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {pageRows.map(({ complaint, rec }) => {
                        const chip = recommendationChip(rec);
                        return (
                          <tr key={complaint.id}>
                            <td className="ad-id">{complaint.id}</td>
                            <td>
                              <span className="ai-desc">
                                <strong>{complaint.type}</strong>
                                <span className="ai-muted">{complaint.description}</span>
                              </span>
                            </td>
                            <td>{rec.department}</td>
                            <td>
                              <span className={priorityClass(complaint.priority)}>
                                {complaint.priority}
                              </span>
                            </td>
                            <td>
                              <span className={statusClass(complaint.status)}>{complaint.status}</span>
                            </td>
                            <td>
                              <OfficerCell rec={rec} />
                            </td>
                            <td>
                              <span className={chip.className}>{chip.label}</span>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="ad-view-btn"
                                onClick={() => setSelectedId(complaint.id)}
                                aria-label={`Review assignment for ${complaint.id}`}
                              >
                                <UserCheck size={13} aria-hidden="true" /> Review
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <nav className="ai-pagination" aria-label="Complaints pagination">
                  <button
                    type="button"
                    className="ai-page-btn ai-page-step"
                    onClick={() => setPage(Math.max(1, currentPage - 1))}
                    disabled={currentPage === 1}
                    aria-label="Previous page"
                  >
                    <ChevronLeft size={15} aria-hidden="true" />
                    <span>Prev</span>
                  </button>
                  <ul className="ai-pages">
                    {pageNumbers.map((item) =>
                      typeof item === "number" ? (
                        <li key={item}>
                          <button
                            type="button"
                            className={`ai-page-btn ${item === currentPage ? "ai-page-current" : ""}`}
                            onClick={() => setPage(item)}
                            aria-label={`Page ${item}`}
                            aria-current={item === currentPage ? "page" : undefined}
                          >
                            {item}
                          </button>
                        </li>
                      ) : (
                        <li key={item} className="ai-ellipsis" aria-hidden="true">
                          â€¦
                        </li>
                      )
                    )}
                  </ul>
                  <button
                    type="button"
                    className="ai-page-btn ai-page-step"
                    onClick={() => setPage(Math.min(totalPages, currentPage + 1))}
                    disabled={currentPage === totalPages}
                    aria-label="Next page"
                  >
                    <span>Next</span>
                    <ChevronRight size={15} aria-hidden="true" />
                  </button>
                </nav>
              </>
            )}
          </section>
        </main>
      </div>

      {selectedRow && (
        <RecommendationModal
          key={selectedRow.complaint.id}
          row={selectedRow}
          officers={snapshot.officers}
          onAssign={manuallyAssign}
          onClose={() => setSelectedId(null)}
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

export default AIAssignments;
