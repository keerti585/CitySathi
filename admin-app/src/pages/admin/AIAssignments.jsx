import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, badges, modal */
import "./AIAssignments.css";
import { useEffect, useMemo, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  Flag,
  Search,
  Sparkles,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ModalShell from "../../components/ModalShell";
import { assignOfficer, useComplaintStore } from "../../data/complaintStore";
import { PRIORITY_OPTIONS, STATUS_OPTIONS, priorityClass, statusClass } from "../../data/complaintsData";
import { PRIORITY_RANK, buildWorkloads, recommend } from "../../utils/assignmentEngine";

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
  { value: "ready", label: "Recommendation ready" },
];

/* Complaints that need attention come first, then High priority, then newest. */
const STATE_ORDER = { unassigned: 0, "needs-reassignment": 1, assigned: 2, resolved: 3 };

function complaintNumber(id) {
  return Number(String(id).replace(/\D/g, "")) || 0;
}

function getInitials(name) {
  const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return `${parts[0][0]}${parts.length > 1 ? parts[parts.length - 1][0] : ""}`.toUpperCase();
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
  if (rec.status === "ready") return { label: "Ready", className: "ai-chip ai-chip-ready" };
  if (rec.status === "keep") return { label: "Balanced", className: "ai-chip ai-chip-ok" };
  if (rec.status === "none") return { label: "No officer", className: "ai-chip ai-chip-none" };
  return { label: "Closed", className: "ai-chip ai-chip-muted" };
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
    case "ready":
      return rec.status === "ready";
    default:
      return true;
  }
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

function RecommendationModal({ row, onClose, onAssigned }) {
  const { complaint, rec } = row;
  const [manualId, setManualId] = useState("");
  const [error, setError] = useState("");

  const manualOptions = rec.eligible.filter((candidate) => !candidate.isCurrent);
  const canAssign = rec.status !== "not-assignable";

  function submit(officerId) {
    setError("");
    const result = assignOfficer(complaint.id, officerId);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onAssigned(result, complaint);
  }

  const suggested = rec.recommended;

  return (
    <ModalShell labelledBy="ai-modal-title" onClose={onClose} className="ai-modal-wide">
      <div className="ad-modal-head">
        <h2 id="ai-modal-title">Assignment review: {complaint.id}</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          aria-label="Close assignment review"
          data-autofocus={rec.status === "ready" ? undefined : "true"}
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
          <dt>Description</dt>
          <dd>{complaint.description}</dd>
        </div>
        <div className="ad-details-wide">
          <dt>Current officer</dt>
          <dd>
            {rec.state === "unassigned" && "Nobody is assigned yet."}
            {rec.state !== "unassigned" &&
              `${rec.officer ? rec.officer.name : "Unknown officer"} (${rec.officerId})`}
            {rec.problem && <span className="ai-problem"> {rec.problem}</span>}
          </dd>
        </div>
      </dl>

      <section className={`ai-panel ai-panel-${rec.status}`} aria-labelledby="ai-rec-title">
        <h3 id="ai-rec-title">
          <Sparkles size={14} aria-hidden="true" /> {rec.headline}
        </h3>

        {rec.status === "ready" && suggested && (
          <div className="ai-suggested">
            <span className="ai-avatar" aria-hidden="true">
              {getInitials(suggested.officer.name)}
            </span>
            <div className="ai-suggested-name">
              <strong>{suggested.officer.name}</strong>
              <span className="ai-muted">
                {suggested.officer.id} Â· {suggested.officer.department}
              </span>
            </div>
            <dl className="ai-workload">
              <div>
                <dt>Open now</dt>
                <dd>{suggested.load.open}</dd>
              </div>
              <div>
                <dt>After</dt>
                <dd>{suggested.load.open + 1}</dd>
              </div>
              <div>
                <dt>In progress</dt>
                <dd>{suggested.load.inProgress}</dd>
              </div>
              <div>
                <dt>High priority</dt>
                <dd>{suggested.load.high}</dd>
              </div>
            </dl>
          </div>
        )}

        <ul className="ai-reasons">
          {rec.reasons.map((reason) => (
            <li key={reason}>{reason}</li>
          ))}
        </ul>

        {rec.status === "ready" && suggested && (
          <div className="ai-approve-row">
            <button
              type="button"
              className="ad-primary-btn"
              onClick={() => submit(suggested.officer.id)}
              data-autofocus="true"
            >
              Approve assignment
            </button>
            <span className="ai-muted">
              Only the assigned officer changes. The status stays {complaint.status}.
            </span>
          </div>
        )}
      </section>

      {rec.eligible.length > 0 && (
        <div className="ai-compare-wrap">
          <table className="ai-compare">
            <caption>Eligible officers in {rec.department}, ranked by open workload</caption>
            <thead>
              <tr>
                <th scope="col">Officer</th>
                <th scope="col">Open</th>
                <th scope="col">Pending</th>
                <th scope="col">In progress</th>
                <th scope="col">High priority</th>
                <th scope="col">Note</th>
              </tr>
            </thead>
            <tbody>
              {rec.eligible.map((candidate) => (
                <tr key={candidate.officer.id}>
                  <th scope="row">
                    {candidate.officer.name}
                    <span className="ai-muted"> {candidate.officer.id}</span>
                  </th>
                  <td>{candidate.load.open}</td>
                  <td>{candidate.load.pending}</td>
                  <td>{candidate.load.inProgress}</td>
                  <td>{candidate.load.high}</td>
                  <td>
                    {candidate.isCurrent && <span className="ai-tag">Current</span>}
                    {suggested && candidate.officer.id === suggested.officer.id && (
                      <span className="ai-tag ai-tag-gold">Recommended</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {canAssign && (
        <section className="ai-manual" aria-labelledby="ai-manual-title">
          <h3 id="ai-manual-title">Assign manually instead</h3>
          {manualOptions.length === 0 ? (
            <p className="ai-muted">No other eligible officer is available to choose from.</p>
          ) : (
            <div className="ai-manual-row">
              <label htmlFor="ai-manual-officer" className="ai-sr-only">
                Choose an eligible officer
              </label>
              <select
                id="ai-manual-officer"
                className="ai-input"
                value={manualOptions.some((c) => c.officer.id === manualId) ? manualId : ""}
                onChange={(event) => setManualId(event.target.value)}
              >
                <option value="">Choose an officer</option>
                {manualOptions.map((candidate) => (
                  <option key={candidate.officer.id} value={candidate.officer.id}>
                    {candidate.officer.name} ({candidate.officer.id}), {candidate.load.open} open
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="ad-secondary-btn"
                disabled={!manualOptions.some((c) => c.officer.id === manualId)}
                onClick={() => submit(manualId)}
              >
                Assign manually
              </button>
            </div>
          )}
        </section>
      )}

      {error && (
        <p className="ai-error" role="alert">
          {error}
        </p>
      )}

      <p className="ai-footnote">
        Rule-based suggestion based on department, officer availability and open workload. It is not
        a trained AI model.
      </p>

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
  const [confirmation, setConfirmation] = useState(null);
  const [selectedId, setSelectedId] = useState(null);

  const [searchText, setSearchText] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [assignmentFilter, setAssignmentFilter] = useState("All");
  const [page, setPage] = useState(1);

  /* ---------- Rows: every complaint with its live recommendation ---------- */

  const rows = useMemo(() => {
    const workloads = buildWorkloads(snapshot);
    return snapshot.complaints
      .map((complaint) => ({ complaint, rec: recommend(complaint, snapshot, workloads) }))
      .sort(
        (a, b) =>
          STATE_ORDER[a.rec.state] - STATE_ORDER[b.rec.state] ||
          (PRIORITY_RANK[b.complaint.priority] || 0) - (PRIORITY_RANK[a.complaint.priority] || 0) ||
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
    let ready = 0;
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
      if (rec.status === "ready") ready += 1;
    });
    const activeOfficers = snapshot.officers.filter((officer) => officer.status === "Active").length;
    return {
      unassigned,
      reassign,
      ready,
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

  function handleAssigned(result, complaint) {
    setConfirmation({
      complaintId: complaint.id,
      officerName: result.officer.name,
      officerId: result.officer.id,
      previousName: result.previous ? result.previous.name : null,
      status: complaint.status,
    });
    setSelectedId(null);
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
      key: "ready",
      label: "Recommendations Ready",
      value: summary.ready,
      icon: Sparkles,
      tone: "teal",
      note: "Can be approved now",
      pressed: assignmentFilter === "ready",
      onClick: () => applyQuickFilter("ready", "All"),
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
          title="AI Assignments"
          subtitle="Rule-based officer recommendations from department, availability and workload."
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={snapshot.urgent}
          onSelectComplaint={(complaint) => setSelectedId(complaint.id)}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {confirmation && (
            <div className="ai-confirm" role="status" aria-live="polite">
              <p>
                <strong>Assignment saved.</strong> {confirmation.complaintId} is now assigned to{" "}
                {confirmation.officerName} ({confirmation.officerId})
                {confirmation.previousName ? `, moved from ${confirmation.previousName}` : ""}. The
                complaint status is unchanged ({confirmation.status}).
              </p>
              <button
                type="button"
                className="ad-icon-btn"
                onClick={() => setConfirmation(null)}
                aria-label="Dismiss confirmation"
              >
                <X size={16} />
              </button>
            </div>
          )}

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
              <strong>Nothing needs assignment right now.</strong> Every open complaint has an
              active officer from its department. If you deactivate an officer on Officer
              Management, their open complaints will appear here as &ldquo;Needs
              reassignment&rdquo; with a suggested replacement.
            </div>
          )}

          {/* ---------- Complaint table ---------- */}
          <section className="ad-card" aria-labelledby="ai-table-title">
            <div className="ad-card-head ai-head">
              <div className="ai-head-title">
                <h2 id="ai-table-title">Complaints</h2>
                <span className="ad-sim-tag">Rule-based demo</span>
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
              <summary>How recommendations work</summary>
              <ul>
                <li>Only active officers from the complaint&apos;s department are considered.</li>
                <li>Resolved complaints are never assigned or reassigned.</li>
                <li>The officer with the fewest open (Pending or In Progress) complaints is preferred.</li>
                <li>
                  Ties: for High-priority complaints the officer with fewer High-priority open
                  complaints wins, otherwise the lower officer ID wins.
                </li>
                <li>
                  A complaint that already has an eligible officer is only moved when that makes
                  the workload more even.
                </li>
                <li>
                  Approving changes only the assigned officer, never the status. This is a
                  rule-based demo: no trained AI model or external service is used, and assignments
                  reset when the page is refreshed.
                </li>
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
                      Complaints and assignment recommendations, page {currentPage} of {totalPages}
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Complaint</th>
                        <th scope="col">Description</th>
                        <th scope="col">Department</th>
                        <th scope="col">Priority</th>
                        <th scope="col">Status</th>
                        <th scope="col">Assigned officer</th>
                        <th scope="col">Suggestion</th>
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
          onClose={() => setSelectedId(null)}
          onAssigned={handleAssigned}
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
