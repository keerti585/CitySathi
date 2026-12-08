import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, badges, modal */
import "./DepartmentManagement.css";
import { useEffect, useMemo, useState } from "react";
import { Building2, ClipboardList, Eye, Loader, Pencil, Plus, Search, Trash2, Users, X } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ModalShell from "../../components/ModalShell";
import {
  createDepartment,
  deleteDepartment,
  fetchDepartments,
  updateDepartment,
} from "../../services/departments";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const ID_PATTERN = /^DEP-\d{3}$/;
const NAME_PATTERN = /^[\p{L}\p{N}][\p{L}\p{N} &.,'()/-]*$/u;

function normalizeText(value) {
  return value.trim().replace(/\s+/g, " ");
}

function toDepartmentView(department) {
  return {
    ...department,
    id: department.department_id,
    name: department.department_name,
    dataKey: department.department_name,
    code: department.department_code,
  };
}

function getNextDepartmentId(departments) {
  const highest = departments.reduce((max, department) => {
    const match = /^DEP-(\d+)$/i.exec(department.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return `DEP-${String(highest + 1).padStart(3, "0")}`;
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

  const code = values.code.trim().toUpperCase();
  if (!code) errors.code = "Enter a department code.";
  else if (!/^[A-Z0-9][A-Z0-9_-]{1,19}$/.test(code)) {
    errors.code = "Use 2 to 20 letters, numbers, hyphens or underscores.";
  } else if (
    departments.some(
      (department) =>
        department.id !== editingId &&
        department.code?.toUpperCase() === code
    )
  ) {
    errors.code = "This department code is already in use.";
  }

  const email = values.contact_email.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    errors.contact_email = "Enter a valid contact email address.";
  }

  const phone = values.contact_phone.trim();
  if (phone && !/^[0-9+() -]{7,20}$/.test(phone)) {
    errors.contact_phone = "Enter a valid contact phone number.";
  }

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

function DepartmentFormModal({ mode, department, departments, onSubmit, onClose, saving }) {
  const isEdit = mode === "edit";

  const [values, setValues] = useState(() =>
    isEdit
      ? {
          id: department.id,
          name: department.name,
          code: department.code,
          description: department.description,
          contact_email: department.contact_email || "",
          contact_phone: department.contact_phone || "",
          is_active: department.is_active,
        }
      : {
          id: getNextDepartmentId(departments),
          name: "",
          code: "",
          description: "",
          contact_email: "",
          contact_phone: "",
          is_active: true,
        }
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
      const firstInvalid = ["id", "name", "code", "description", "contact_email", "contact_phone"].find((field) => errors[field]);
      const element = document.getElementById(`dm-field-${firstInvalid}`);
      if (element) element.focus();
      return;
    }

    const payload = {
      department_name: normalizeText(values.name),
      department_code: values.code.trim().toUpperCase(),
      description: normalizeText(values.description),
      contact_email: values.contact_email.trim().toLowerCase(),
      contact_phone: values.contact_phone.trim(),
      is_active: values.is_active,
    };
    if (!isEdit) payload.department_id = values.id.trim().toUpperCase();
    onSubmit(payload);
  }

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

          <FormField
            id="dm-field-code"
            label="Department code"
            required
            error={showError("code")}
            hint="2 to 20 letters, numbers, hyphens or underscores"
          >
            <input
              id="dm-field-code"
              className="dm-input"
              type="text"
              value={values.code}
              onChange={handleChange("code")}
              onBlur={handleBlur("code")}
              autoComplete="off"
              maxLength={20}
              aria-invalid={showError("code") ? "true" : undefined}
              aria-describedby={describedBy(
                "dm-field-code",
                showError("code"),
                "2 to 20 letters, numbers, hyphens or underscores"
              )}
            />
          </FormField>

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
            id="dm-field-contact_email"
            label="Contact email"
            error={showError("contact_email")}
          >
            <input
              id="dm-field-contact_email"
              className="dm-input"
              type="email"
              value={values.contact_email}
              onChange={handleChange("contact_email")}
              onBlur={handleBlur("contact_email")}
              maxLength={254}
              aria-invalid={showError("contact_email") ? "true" : undefined}
            />
          </FormField>

          <FormField
            id="dm-field-contact_phone"
            label="Contact phone"
            error={showError("contact_phone")}
          >
            <input
              id="dm-field-contact_phone"
              className="dm-input"
              type="tel"
              value={values.contact_phone}
              onChange={handleChange("contact_phone")}
              onBlur={handleBlur("contact_phone")}
              maxLength={20}
              aria-invalid={showError("contact_phone") ? "true" : undefined}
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

          <label className="dm-active-toggle">
            <input
              type="checkbox"
              checked={values.is_active}
              onChange={(event) =>
                setValues((current) => ({ ...current, is_active: event.target.checked }))
              }
            />
            <span>Department is active</span>
          </label>
        </div>

        <div className="ad-modal-actions dm-form-actions">
          <button type="button" className="ad-secondary-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="ad-primary-btn" disabled={saving}>
            {saving ? "Saving..." : isEdit ? "Save changes" : "Add department"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Details modal                                                       */
/* ------------------------------------------------------------------ */

function DepartmentDetailsModal({ department, onClose, onEdit }) {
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
          <dt>Department ID</dt>
          <dd>{department.id}</dd>
        </div>
        <div>
          <dt>Officers</dt>
          <dd>
            {department.officer_count}
            {department.officer_count > 0 && (
              <span className="dm-dd-note"> ({department.active_officer_count} active)</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Active assigned complaints</dt>
          <dd>{department.active_assigned_complaint_count}</dd>
        </div>
        <div className="dm-dd-wide">
          <dt>Description</dt>
          <dd className="dm-wrap">{department.description || "No description provided."}</dd>
        </div>
        <div>
          <dt>Contact email</dt>
          <dd className="dm-wrap">{department.contact_email || "Not provided"}</dd>
        </div>
        <div>
          <dt>Contact phone</dt>
          <dd>{department.contact_phone || "Not provided"}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{department.is_active ? "Active" : "Inactive"}</dd>
        </div>
      </dl>

      <div className="ad-modal-actions dm-details-actions">
        <button type="button" className="ad-secondary-btn" onClick={onEdit}>
          Edit details
        </button>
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
  // modal: null | { type: "details" | "add" | "edit", departmentId?: string }
  const [modal, setModal] = useState(null);

  /* ---------- Derived data ---------- */

  const stats = useMemo(() => {
    return {
      total: departments.length,
      officers: departments.reduce((total, item) => total + item.officer_count, 0),
      activeOfficers: departments.reduce((total, item) => total + item.active_officer_count, 0),
      openComplaints: departments.reduce(
        (total, item) => total + item.active_assigned_complaint_count,
        0
      ),
    };
  }, [departments]);

  const filteredDepartments = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    const compactQuery = query.replace(/[\s-]+/g, "");
    return departments.filter((department) => {
      const matchesSearch =
        query === "" ||
        department.id.toLowerCase().includes(query) ||
        department.name.toLowerCase().includes(query) ||
        (department.code || "").toLowerCase().includes(query) ||
        (compactQuery !== "" && department.id.toLowerCase().replace("-", "").includes(compactQuery));
      return matchesSearch;
    });
  }, [departments, searchText]);

  const filtersActive = searchText.trim() !== "";

  const activeDepartment =
    modal && modal.departmentId
      ? departments.find((department) => department.id === modal.departmentId)
      : undefined;

  /* ---------- Effects ---------- */

  async function loadDepartments() {
    setLoading(true);
    setLoadError("");
    try {
      const records = await fetchDepartments();
      setDepartments(records.map(toDepartmentView));
    } catch (error) {
      setLoadError(error.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    fetchDepartments()
      .then((records) => {
        if (active) setDepartments(records.map(toDepartmentView));
      })
      .catch((error) => {
        if (active) setLoadError(error.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Handlers ---------- */

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet. It will be added in a later step.`);
    setSidebarOpen(false);
  }

  function clearFilters() {
    setSearchText("");
  }

  async function handleAddDepartment(values) {
    setSaving(true);
    try {
      const created = toDepartmentView(await createDepartment(values));
      setDepartments((list) => [...list, created].sort((a, b) => a.name.localeCompare(b.name)));
      clearFilters();
      setModal(null);
      setNotice({ type: "success", message: `Department added: ${created.name} (${created.id}).` });
    } catch (error) {
      setNotice({ type: "error", message: error.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleEditDepartment(values) {
    setSaving(true);
    try {
      const updated = toDepartmentView(
        await updateDepartment(activeDepartment.id, values)
      );
      setDepartments((list) =>
        list.map((item) => item.id === updated.id ? updated : item)
          .sort((a, b) => a.name.localeCompare(b.name))
      );
      setModal(null);
      setNotice({
        type: "success",
        message: `Details updated for ${updated.name} (${updated.id}).`,
      });
    } catch (error) {
      setNotice({ type: "error", message: error.message });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteDepartment(department) {
    const confirmed = window.confirm(
      `Delete ${department.name} (${department.id})? This cannot be undone.`
    );
    if (!confirmed) return;

    setSaving(true);
    try {
      await deleteDepartment(department.id);
      setDepartments((list) => list.filter((item) => item.id !== department.id));
      setNotice({
        type: "success",
        message: `${department.name} was deleted.`,
      });
    } catch (error) {
      setNotice({ type: "error", message: error.message });
    } finally {
      setSaving(false);
    }
  }

  const filterCards = [
    {
      key: "All",
      label: "Total Departments",
      value: stats.total,
      icon: Building2,
      tone: "green",
      note: "All configured departments",
    },
  ];

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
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
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={[]}
          onSelectComplaint={() => {}}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {/* ---------- Summary ---------- */}
          <section className="ad-stats" aria-label="Department statistics">
            {filterCards.map((card) => {
              const Icon = card.icon;
              return (
                <div
                  key={card.key}
                  className={`ad-stat-card ad-tone-${card.tone}`}
                  aria-label={`${card.label}: ${card.value}.`}
                >
                  <span className="ad-stat-icon">
                    <Icon size={20} />
                  </span>
                  <span className="ad-stat-body">
                    <span className="ad-stat-label">{card.label}</span>
                    <span className="ad-stat-value">{card.value}</span>
                    <span className="ad-stat-note">{card.note}</span>
                  </span>
                </div>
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
                <span className="ad-stat-label">Active Assigned Complaints</span>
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
              </div>
              <button
                type="button"
                className="ad-primary-btn dm-add-btn"
                onClick={() => setModal({ type: "add" })}
                disabled={loading || saving}
              >
                <Plus size={15} aria-hidden="true" /> Add Department
              </button>
            </div>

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
              {loading
                ? "Loading departments..."
                : `Showing ${filteredDepartments.length} of ${departments.length} departments${
                    filtersActive ? " (filtered)" : ""
                  }`}
            </p>

            {loadError && (
              <div className="dm-load-error" role="alert">
                <span>{loadError}</span>
                <button type="button" className="ad-secondary-btn" onClick={loadDepartments}>
                  Retry
                </button>
              </div>
            )}

            {loading ? (
              <div className="dm-empty" role="status">
                <Loader size={24} className="dm-spinner" aria-hidden="true" />
                <p>Loading departments from the server...</p>
              </div>
            ) : filteredDepartments.length === 0 ? (
              <div className="dm-empty">
                <Building2 size={28} aria-hidden="true" />
                <h3>No departments found</h3>
                <p>
                  {loadError
                    ? "The department list could not be loaded."
                    : searchText.trim() !== ""
                    ? `Nothing matches â€œ${searchText.trim()}â€ with the current filters.`
                    : "No departments have been added yet."}{" "}
                  {!loadError && "Use Add Department to create one."}
                </p>
                {filtersActive && (
                  <button type="button" className="ad-secondary-btn" onClick={clearFilters}>
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              <ul className="dm-grid">
                {filteredDepartments.map((department) => {
                  return (
                    <li key={department.id}>
                      <article
                        className={`dm-card ${department.is_active ? "" : "dm-card-inactive"}`}
                        aria-label={department.name}
                      >
                        <div className="dm-card-top">
                          <span className="dm-icon-box" aria-hidden="true">
                            <Building2 size={18} />
                          </span>
                          <div className="dm-card-name">
                            <h3>{department.name}</h3>
                            <span className="dm-dept-id">{department.id}</span>
                            <span className="dm-card-code">{department.code}</span>
                          </div>
                          <span className={department.is_active ? "ad-badge ad-badge-resolved" : "ad-badge dm-badge-inactive"}>
                            {department.is_active ? "Active" : "Inactive"}
                          </span>
                        </div>

                        <p className="dm-desc">{department.description}</p>

                        <div className="dm-metrics">
                          <p className="dm-metric">
                            <strong>{department.officer_count}</strong>
                            <span>
                              {department.officer_count === 1 ? "officer" : "officers"}
                              {department.officer_count > 0 && ` · ${department.active_officer_count} active`}
                            </span>
                          </p>
                          <p className="dm-metric">
                            <strong>{department.active_assigned_complaint_count}</strong>
                            <span>active assigned {department.active_assigned_complaint_count === 1 ? "complaint" : "complaints"}</span>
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
                            disabled={saving}
                            aria-label={`Edit ${department.name}`}
                          >
                            <Pencil size={13} aria-hidden="true" /> Edit
                          </button>
                          <button
                            type="button"
                            className="ad-view-btn dm-delete-btn"
                            onClick={() => handleDeleteDepartment(department)}
                            disabled={saving}
                            aria-label={`Delete ${department.name}`}
                          >
                            <Trash2 size={13} aria-hidden="true" /> Delete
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
          saving={saving}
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
          saving={saving}
        />
      )}

      {modal && modal.type === "details" && activeDepartment && (
        <DepartmentDetailsModal
          key={`details-${activeDepartment.id}`}
          department={activeDepartment}
          onClose={() => setModal(null)}
          onEdit={() => setModal({ type: "edit", departmentId: activeDepartment.id })}
        />
      )}

      {notice && (
        <div
          className={`ad-toast ${notice.type === "error" ? "dm-toast-error" : ""}`}
          role={notice.type === "error" ? "alert" : "status"}
          aria-live="polite"
        >
          {notice.message}
        </div>
      )}
    </div>
  );
}

export default DepartmentManagement;
