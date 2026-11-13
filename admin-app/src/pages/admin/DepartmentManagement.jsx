import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, badges, modal */
import "./DepartmentManagement.css";
import { useEffect, useMemo, useState } from "react";
import { Building2, ClipboardList, Eye, Pencil, Plus, Power, Search, Users, X } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ModalShell from "../../components/ModalShell";
import { statusClass } from "../../data/complaintsData";
import { useComplaints, useOfficers, useUrgentComplaints } from "../../data/complaintStore";
import {
  INITIAL_DEPARTMENTS,
  buildDepartmentMetrics,
  getNextDepartmentId,
} from "../../data/departmentsData";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const DETAIL_LIST_LIMIT = 5;
const ID_PATTERN = /^DEP-\d{3}$/;
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} &.,'()/-]*$/u;

function normalizeText(value) {
  return value.trim().replace(/\s+/g, " ");
}

function departmentBadgeClass(status) {
  return status === "Active" ? "ad-badge ad-badge-resolved" : "ad-badge dm-badge-inactive";
}

function validateDepartment(values, departments, editingId) {
  const errors = {};

  const id = values.id.trim().toUpperCase();
  if (!id) errors.id = "Enter a department ID.";
  else if (!ID_PATTERN.test(id)) {
    errors.id = "Use the format DEP-007: DEP, a hyphen and three digits.";
  } else if (
    departments.some((department) => department.id !== editingId && department.id.toUpperCase() === id)
  ) {
    errors.id = "This department ID is already in use.";
  }

  const name = normalizeText(values.name);
  if (!name) errors.name = "Enter the department name.";
  else if (name.length < 3) errors.name = "Name must be at least 3 characters.";
  else if (name.length > 50) errors.name = "Name must be 50 characters or fewer.";
  else if (!NAME_PATTERN.test(name)) {
    errors.name = "Use letters, numbers, spaces and basic punctuation only.";
  } else {
    const key = name.toLowerCase();
    const clash = departments.some(
      (department) =>
        department.id !== editingId &&
        (department.name.toLowerCase() === key || department.dataKey.toLowerCase() === key)
    );
    if (clash) errors.name = "Another department already uses this name.";
  }

  const description = normalizeText(values.description);
  if (!description) errors.description = "Enter a short description.";
  else if (description.length < 10) errors.description = "Description must be at least 10 characters.";
  else if (description.length > 200) errors.description = "Description must be 200 characters or fewer.";

  return errors;
}

function describedBy(id, error, hint) {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Form field wrapper                                                  */
/* ------------------------------------------------------------------ */

function FormField({ id, label, required, error, hint, wide, children }) {
  return (
    <div className={`dm-field ${wide ? "dm-field-wide" : ""}`}>
      <label htmlFor={id}>
        {label}
        {required && (
          <span className="dm-required" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p className="dm-error" id={`${id}-error`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="dm-hint" id={`${id}-hint`}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Add / edit form modal                                               */
/* ------------------------------------------------------------------ */

function DepartmentFormModal({ mode, department, departments, onSubmit, onClose }) {
  const isEdit = mode === "edit";

  const [values, setValues] = useState(() =>
    isEdit
      ? {
          id: department.id,
          name: department.name,
          description: department.description,
          status: department.status,
        }
      : { id: getNextDepartmentId(departments), name: "", description: "", status: "Active" }
  );
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const errors = validateDepartment(values, departments, isEdit ? department.id : null);
  const hasErrors = Object.keys(errors).length > 0;

  function showError(field) {
    return touched[field] || submitted ? errors[field] : undefined;
  }

  function handleChange(field) {
    return (event) => {
      const { value } = event.target;
      setValues((current) => ({ ...current, [field]: value }));
    };
  }

  function handleBlur(field) {
    return () => setTouched((current) => ({ ...current, [field]: true }));
  }

  function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);

    if (hasErrors) {
      const firstInvalid = ["id", "name", "description"].find((field) => errors[field]);
      const element = document.getElementById(`dm-field-${firstInvalid}`);
      if (element) element.focus();
      return;
    }

    const payload = {
      name: normalizeText(values.name),
      description: normalizeText(values.description),
    };
    if (!isEdit) {
      payload.id = values.id.trim().toUpperCase();
      payload.status = values.status;
    }
    onSubmit(payload);
  }

  const renamed = isEdit && normalizeText(values.name) !== department.dataKey;

  return (
    <ModalShell
      labelledBy="dm-form-title"
      onClose={onClose}
      className="dm-modal-wide"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <h2 id="dm-form-title">{isEdit ? `Edit department ${department.id}` : "Add Department"}</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          aria-label="Close department form"
        >
          <X size={18} />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate>
        {submitted && hasErrors && (
          <p className="dm-form-alert" role="alert">
            Please fix the highlighted fields before saving.
          </p>
        )}

        <div className="dm-form-grid">
          <FormField
            id="dm-field-id"
            label="Department ID"
            required
            error={showError("id")}
            hint={isEdit ? "The ID cannot be changed." : "Format: DEP-007"}
          >
            <input
              id="dm-field-id"
              className="dm-input"
              type="text"
              value={values.id}
              onChange={handleChange("id")}
              onBlur={handleBlur("id")}
              autoComplete="off"
              maxLength={7}
              disabled={isEdit}
              aria-required="true"
              aria-invalid={showError("id") ? "true" : undefined}
              aria-describedby={describedBy(
                "dm-field-id",
                showError("id"),
                isEdit ? "The ID cannot be changed." : "Format: DEP-007"
              )}
              data-autofocus={isEdit ? undefined : true}
            />
          </FormField>

          {!isEdit && (
            <FormField id="dm-field-status" label="Initial status">
              <select
                id="dm-field-status"
                className="dm-input"
                value={values.status}
                onChange={handleChange("status")}
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </FormField>
          )}

          <FormField
            id="dm-field-name"
            label="Department name"
            required
            wide
            error={showError("name")}
          >
            <input
              id="dm-field-name"
              className="dm-input"
              type="text"
              value={values.name}
              onChange={handleChange("name")}
              onBlur={handleBlur("name")}
              autoComplete="off"
              maxLength={50}
              aria-required="true"
              aria-invalid={showError("name") ? "true" : undefined}
              aria-describedby={describedBy("dm-field-name", showError("name"))}
              data-autofocus={isEdit ? true : undefined}
            />
          </FormField>

          <FormField
            id="dm-field-description"
            label="Description"
            required
            wide
            error={showError("description")}
            hint="10 to 200 characters"
          >
            <textarea
              id="dm-field-description"
              className="dm-input dm-textarea"
              rows={3}
              value={values.description}
              onChange={handleChange("description")}
              onBlur={handleBlur("description")}
              maxLength={200}
              aria-required="true"
              aria-invalid={showError("description") ? "true" : undefined}
              aria-describedby={describedBy(
                "dm-field-description",
                showError("description"),
                "10 to 200 characters"
              )}
            />
          </FormField>
        </div>

        {renamed && (
          <p className="dm-form-note">
            Officers and complaints stay linked to this department through its original data name â€œ
            {department.dataKey}â€. In this demo, the Officer Management page keeps showing that name.
          </p>
        )}

        <div className="ad-modal-actions dm-form-actions">
          <button type="button" className="ad-secondary-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="ad-primary-btn">
            {isEdit ? "Save changes" : "Add department"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Details modal                                                       */
/* ------------------------------------------------------------------ */

function DepartmentDetailsModal({ department, metrics, onClose, onEdit, onToggleStatus }) {
  const isActive = department.status === "Active";
  const { officers, activeOfficers, openComplaints, pending, inProgress } = metrics;

  return (
    <ModalShell labelledBy="dm-details-title" onClose={onClose} className="dm-modal-wide">
      <div className="ad-modal-head">
        <div className="dm-details-title">
          <span className="dm-icon-box dm-icon-box-lg" aria-hidden="true">
            <Building2 size={22} />
          </span>
          <div>
            <h2 id="dm-details-title">{department.name}</h2>
            <p className="dm-details-sub">{department.id}</p>
          </div>
        </div>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          aria-label="Close department details"
          data-autofocus
        >
          <X size={18} />
        </button>
      </div>

      <dl className="ad-details">
        <div>
          <dt>Status</dt>
          <dd>
            <span className={departmentBadgeClass(department.status)}>{department.status}</span>
          </dd>
        </div>
        <div>
          <dt>Department ID</dt>
          <dd>{department.id}</dd>
        </div>
        <div>
          <dt>Officers</dt>
          <dd>
            {officers.length}
            {officers.length > 0 && (
              <span className="dm-dd-note"> ({activeOfficers} active)</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Open complaints</dt>
          <dd>
            {openComplaints.length}
            {openComplaints.length > 0 && (
              <span className="dm-dd-note">
                {" "}
                ({pending} pending, {inProgress} in progress)
              </span>
            )}
          </dd>
        </div>
        <div className="dm-dd-wide">
          <dt>Description</dt>
          <dd className="dm-wrap">{department.description}</dd>
        </div>
      </dl>

      <section className="dm-list-block" aria-labelledby="dm-officers-title">
        <h3 id="dm-officers-title">Officers</h3>
        {officers.length === 0 ? (
          <p className="dm-list-empty">No officers belong to this department.</p>
        ) : (
          <>
            <ul>
              {officers.slice(0, DETAIL_LIST_LIMIT).map((officer) => (
                <li key={officer.id}>
                  <strong>{officer.id}</strong>
                  <span className="dm-list-text">{officer.name}</span>
                  <span className={departmentBadgeClass(officer.status)}>{officer.status}</span>
                </li>
              ))}
            </ul>
            {officers.length > DETAIL_LIST_LIMIT && (
              <p className="dm-list-more">
                and {officers.length - DETAIL_LIST_LIMIT} more. See Officer Management for the full list.
              </p>
            )}
          </>
        )}
      </section>

      <section className="dm-list-block" aria-labelledby="dm-complaints-title">
        <h3 id="dm-complaints-title">Open complaints</h3>
        {openComplaints.length === 0 ? (
          <p className="dm-list-empty">There are no open complaints for this department.</p>
        ) : (
          <>
            <ul>
              {openComplaints.slice(0, DETAIL_LIST_LIMIT).map((complaint) => (
                <li key={complaint.id}>
                  <strong>{complaint.id}</strong>
                  <span className="dm-list-text">
                    {complaint.type} Â· {complaint.location}
                  </span>
                  <span className={statusClass(complaint.status)}>{complaint.status}</span>
                </li>
              ))}
            </ul>
            {openComplaints.length > DETAIL_LIST_LIMIT && (
              <p className="dm-list-more">
                and {openComplaints.length - DETAIL_LIST_LIMIT} more. See All Complaints for the full list.
              </p>
            )}
          </>
        )}
      </section>

      <div className="ad-modal-actions dm-details-actions">
        <button type="button" className="ad-secondary-btn" onClick={onEdit}>
          Edit details
        </button>
        <button
          type="button"
          className={`ad-secondary-btn ${isActive ? "dm-btn-warn" : ""}`}
          onClick={onToggleStatus}
        >
          {isActive ? "Deactivate" : "Activate"}
        </button>
        <button type="button" className="ad-primary-btn" onClick={onClose}>
          Close
        </button>
      </div>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Deactivate confirmation modal                                       */
/* ------------------------------------------------------------------ */

function DeactivateModal({ department, metrics, onCancel, onConfirm }) {
  const officerCount = metrics.officers.length;
  const complaintCount = metrics.openComplaints.length;

  return (
    <ModalShell labelledBy="dm-confirm-title" onClose={onCancel}>
      <div className="ad-modal-head">
        <h2 id="dm-confirm-title">Deactivate department?</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onCancel}
          aria-label="Close confirmation"
        >
          <X size={18} />
        </button>
      </div>

      <p className="dm-confirm-text">
        <strong>{department.name}</strong> ({department.id}) will be marked inactive.
        {officerCount > 0 || complaintCount > 0
          ? ` It currently has ${officerCount} ${officerCount === 1 ? "officer" : "officers"} and ${complaintCount} open ${complaintCount === 1 ? "complaint" : "complaints"}.`
          : " It has no officers or open complaints."}
      </p>
      <p className="dm-confirm-text">
        Officers and complaints are not reassigned or changed automatically. This demo only changes
        the department status.
      </p>

      <div className="ad-modal-actions">
        <button type="button" className="ad-secondary-btn" onClick={onCancel} data-autofocus>
          Cancel
        </button>
        <button type="button" className="dm-danger-btn" onClick={onConfirm}>
          Deactivate
        </button>
      </div>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function DepartmentManagement() {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  // Officers and complaints come from the shared in-memory store (src/data/complaintStore.js),
  // so assignments and status changes made on other pages are reflected here.
  const complaints = useComplaints();
  const officers = useOfficers();
  const urgentComplaints = useUrgentComplaints();

  // Demo data held in React state. Changes last until the page is refreshed or left.
  const [departments, setDepartments] = useState(INITIAL_DEPARTMENTS);

  const [searchText, setSearchText] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");

  // modal: null | { type: "details" | "add" | "edit" | "deactivate", departmentId?: string }
  const [modal, setModal] = useState(null);

  /* ---------- Derived data ---------- */

  const metricsById = useMemo(
    () => buildDepartmentMetrics(departments, officers, complaints),
    [departments, officers, complaints]
  );

  const stats = useMemo(() => {
    let officerTotal = 0;
    let activeOfficers = 0;
    let openComplaints = 0;
    departments.forEach((department) => {
      const entry = metricsById.get(department.id);
      if (!entry) return;
      officerTotal += entry.officers.length;
      activeOfficers += entry.activeOfficers;
      openComplaints += entry.openComplaints.length;
    });
    const active = departments.filter((d) => d.status === "Active").length;
    return {
      total: departments.length,
      active,
      officers: officerTotal,
      activeOfficers,
      openComplaints,
    };
  }, [departments, metricsById]);

  const filteredDepartments = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    const compactQuery = query.replace(/[\s-]+/g, "");
    return departments.filter((department) => {
      const matchesSearch =
        query === "" ||
        department.id.toLowerCase().includes(query) ||
        department.name.toLowerCase().includes(query) ||
        (compactQuery !== "" && department.id.toLowerCase().replace("-", "").includes(compactQuery));
      const matchesStatus = statusFilter === "All" || department.status === statusFilter;
      return matchesSearch && matchesStatus;
    });
  }, [departments, searchText, statusFilter]);

  const filtersActive = searchText.trim() !== "" || statusFilter !== "All";

  const activeDepartment =
    modal && modal.departmentId
      ? departments.find((department) => department.id === modal.departmentId)
      : undefined;

  /* ---------- Effects ---------- */

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Handlers ---------- */

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet. It will be added in a later step.`);
    setSidebarOpen(false);
  }

  function clearFilters() {
    setSearchText("");
    setStatusFilter("All");
  }

  function updateDepartment(id, changes) {
    setDepartments((list) => list.map((d) => (d.id === id ? { ...d, ...changes } : d)));
  }

  function handleAddDepartment(values) {
    const newDepartment = {
      id: values.id,
      name: values.name,
      dataKey: values.name,
      description: values.description,
      status: values.status,
    };
    setDepartments((list) => [...list, newDepartment]);
    clearFilters(); // make sure the new department is visible
    setModal(null);
    setNotice(`Department added: ${newDepartment.name} (${newDepartment.id}).`);
  }

  function handleEditDepartment(values) {
    updateDepartment(activeDepartment.id, values);
    setModal(null);
    setNotice(`Details updated for ${values.name} (${activeDepartment.id}).`);
  }

  function handleToggleStatus(department) {
    if (department.status === "Active") {
      setModal({ type: "deactivate", departmentId: department.id });
    } else {
      updateDepartment(department.id, { status: "Active" });
      setModal(null);
      setNotice(`${department.name} is now active.`);
    }
  }

  function handleConfirmDeactivate() {
    updateDepartment(activeDepartment.id, { status: "Inactive" });
    setNotice(`${activeDepartment.name} is now inactive.`);
    setModal(null);
  }

  const filterCards = [
    {
      key: "All",
      label: "Total Departments",
      value: stats.total,
      icon: Building2,
      tone: "green",
      note: "All departments",
    },
    {
      key: "Active",
      label: "Active Departments",
      value: stats.active,
      icon: Power,
      tone: "leaf",
      note: `${stats.total - stats.active} inactive`,
    },
  ];

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div className="ad-root">
      <AdminSidebar
        activeKey="departments"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />

      <div className="ad-main">
        <AdminHeader
          title="Department Management"
          subtitle="Review departments, their officers and open complaints, and control their status."
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {/* ---------- Summary ---------- */}
          <section className="ad-stats" aria-label="Department statistics">
            {filterCards.map((card) => {
              const Icon = card.icon;
              const selected = statusFilter === card.key;
              return (
                <button
                  key={card.key}
                  type="button"
                  className={`ad-stat-card ad-tone-${card.tone} ${selected ? "ad-stat-selected" : ""}`}
                  onClick={() => setStatusFilter(card.key)}
                  aria-pressed={selected}
                  aria-label={`${card.label}: ${card.value}. Filter the directory.`}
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

            <div className="ad-stat-card ad-tone-teal dm-stat-static">
              <span className="ad-stat-icon">
                <Users size={20} />
              </span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Officers</span>
                <span className="ad-stat-value">{stats.officers}</span>
                <span className="ad-stat-note">{stats.activeOfficers} active</span>
              </span>
            </div>

            <div className="ad-stat-card ad-tone-gold dm-stat-static">
              <span className="ad-stat-icon">
                <ClipboardList size={20} />
              </span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Open Complaints</span>
                <span className="ad-stat-value">{stats.openComplaints}</span>
                <span className="ad-stat-note">Pending and in progress</span>
              </span>
            </div>
          </section>

          {/* ---------- Directory ---------- */}
          <section className="ad-card" aria-labelledby="dm-directory-title">
            <div className="ad-card-head dm-directory-head">
              <div className="dm-directory-title">
                <h2 id="dm-directory-title">Department Directory</h2>
                <span className="ad-sim-tag">Demo data</span>
              </div>
              <button
                type="button"
                className="ad-primary-btn dm-add-btn"
                onClick={() => setModal({ type: "add" })}
              >
                <Plus size={15} aria-hidden="true" /> Add Department
              </button>
            </div>
            <p className="dm-demo-note">
              Department changes stay on this page until you refresh or leave it. Nothing is saved to a
              database or sent to a server. Officer and complaint counts come from the shared sample data.
            </p>

            <div className="dm-filters">
              <div className="dm-field dm-field-search">
                <label htmlFor="dm-search">Search</label>
                <div className="dm-search-box">
                  <Search size={14} aria-hidden="true" />
                  <input
                    id="dm-search"
                    type="search"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Department ID or name"
                    autoComplete="off"
                  />
                </div>
              </div>

              <div className="dm-field">
                <label htmlFor="dm-status-filter">Status</label>
                <select
                  id="dm-status-filter"
                  className="dm-input"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="All">All statuses</option>
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>

              <button
                type="button"
                className="ad-link-btn dm-clear-btn"
                onClick={clearFilters}
                disabled={!filtersActive}
              >
                Clear filters
              </button>
            </div>

            <p className="dm-summary" role="status" aria-live="polite">
              {filteredDepartments.length === 0
                ? "No departments found"
                : `Showing ${filteredDepartments.length} of ${departments.length} departments${
                    filtersActive ? " (filtered)" : ""
                  }`}
            </p>

            {filteredDepartments.length === 0 ? (
              <div className="dm-empty">
                <Building2 size={28} aria-hidden="true" />
                <h3>No departments found</h3>
                <p>
                  {searchText.trim() !== ""
                    ? `Nothing matches â€œ${searchText.trim()}â€ with the current filters.`
                    : "No departments match the selected status."}{" "}
                  Try a different search or clear the filters.
                </p>
                <button type="button" className="ad-secondary-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            ) : (
              <ul className="dm-grid">
                {filteredDepartments.map((department) => {
                  const isActive = department.status === "Active";
                  const entry = metricsById.get(department.id);
                  return (
                    <li key={department.id}>
                      <article
                        className={`dm-card ${isActive ? "" : "dm-card-inactive"}`}
                        aria-label={`${department.name}, ${department.status}`}
                      >
                        <div className="dm-card-top">
                          <span className="dm-icon-box" aria-hidden="true">
                            <Building2 size={18} />
                          </span>
                          <div className="dm-card-name">
                            <h3>{department.name}</h3>
                            <span className="dm-dept-id">{department.id}</span>
                          </div>
                          <span className={departmentBadgeClass(department.status)}>
                            {department.status}
                          </span>
                        </div>

                        <p className="dm-desc">{department.description}</p>

                        <div className="dm-metrics">
                          <p className="dm-metric">
                            <strong>{entry.officers.length}</strong>
                            <span>
                              {entry.officers.length === 1 ? "officer" : "officers"}
                              {entry.officers.length > 0 && ` Â· ${entry.activeOfficers} active`}
                            </span>
                          </p>
                          <p className="dm-metric">
                            <strong>{entry.openComplaints.length}</strong>
                            <span>open {entry.openComplaints.length === 1 ? "complaint" : "complaints"}</span>
                          </p>
                        </div>

                        <div className="dm-card-actions">
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => setModal({ type: "details", departmentId: department.id })}
                            aria-label={`View details for ${department.name}`}
                          >
                            <Eye size={13} aria-hidden="true" /> View
                          </button>
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => setModal({ type: "edit", departmentId: department.id })}
                            aria-label={`Edit ${department.name}`}
                          >
                            <Pencil size={13} aria-hidden="true" /> Edit
                          </button>
                          <button
                            type="button"
                            className={`ad-view-btn ${isActive ? "dm-btn-warn" : ""}`}
                            onClick={() => handleToggleStatus(department)}
                            aria-label={`${isActive ? "Deactivate" : "Activate"} ${department.name}`}
                          >
                            <Power size={13} aria-hidden="true" /> {isActive ? "Deactivate" : "Activate"}
                          </button>
                        </div>
                      </article>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </main>
      </div>

      {/* ---------------- Modals (one at a time) ---------------- */}
      {modal && modal.type === "add" && (
        <DepartmentFormModal
          key="add"
          mode="add"
          departments={departments}
          onSubmit={handleAddDepartment}
          onClose={() => setModal(null)}
        />
      )}

      {modal && modal.type === "edit" && activeDepartment && (
        <DepartmentFormModal
          key={`edit-${activeDepartment.id}`}
          mode="edit"
          department={activeDepartment}
          departments={departments}
          onSubmit={handleEditDepartment}
          onClose={() => setModal(null)}
        />
      )}

      {modal && modal.type === "details" && activeDepartment && (
        <DepartmentDetailsModal
          key={`details-${activeDepartment.id}`}
          department={activeDepartment}
          metrics={metricsById.get(activeDepartment.id)}
          onClose={() => setModal(null)}
          onEdit={() => setModal({ type: "edit", departmentId: activeDepartment.id })}
          onToggleStatus={() => handleToggleStatus(activeDepartment)}
        />
      )}

      {modal && modal.type === "deactivate" && activeDepartment && (
        <DeactivateModal
          key={`deactivate-${activeDepartment.id}`}
          department={activeDepartment}
          metrics={metricsById.get(activeDepartment.id)}
          onCancel={() => setModal(null)}
          onConfirm={handleConfirmDeactivate}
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

export default DepartmentManagement;
