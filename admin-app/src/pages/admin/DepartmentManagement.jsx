import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  ClipboardList,
  Eye,
  Pencil,
  Plus,
  Search,
  Trash2,
  Users,
  X,
} from "lucide-react";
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

const ID_PATTERN = /^DEP-\d{3}$/;
const CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{1,19}$/;

function normalizeText(value) {
  return value.trim().replace(/\s+/g, " ");
}

function toDepartmentView(department) {
  return {
    ...department,
    id: department.department_id,
    name: department.department_name,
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
  const name = normalizeText(values.name);
  const code = values.code.trim().toUpperCase();
  const description = normalizeText(values.description);

  if (!id) errors.id = "Enter a department ID.";
  else if (!ID_PATTERN.test(id)) errors.id = "Use the format DEP-007.";
  else if (departments.some((item) => item.id !== editingId && item.id.toUpperCase() === id)) {
    errors.id = "This department ID is already in use.";
  }

  if (!name) errors.name = "Enter the department name.";
  else if (name.length < 3 || name.length > 50) {
    errors.name = "Name must be between 3 and 50 characters.";
  } else if (
    departments.some(
      (item) => item.id !== editingId && item.name.toLowerCase() === name.toLowerCase()
    )
  ) {
    errors.name = "Another department already uses this name.";
  }

  if (!code) errors.code = "Enter a department code.";
  else if (!CODE_PATTERN.test(code)) {
    errors.code = "Use 2 to 20 letters, numbers, hyphens or underscores.";
  } else if (
    departments.some(
      (item) => item.id !== editingId && item.code?.toUpperCase() === code
    )
  ) {
    errors.code = "This department code is already in use.";
  }

  if (!description) errors.description = "Enter a short description.";
  else if (description.length < 10 || description.length > 200) {
    errors.description = "Description must be between 10 and 200 characters.";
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

function FormField({ id, label, error, children }) {
  return (
    <div className="dm-field">
      <label htmlFor={id}>{label}</label>
      {children}
      {error && <p className="dm-error" id={`${id}-error`}>{error}</p>}
    </div>
  );
}

function DepartmentFormModal({
  mode,
  department,
  departments,
  onSubmit,
  onClose,
  saving,
}) {
  const isEdit = mode === "edit";
  const [values, setValues] = useState(() =>
    isEdit
      ? {
          id: department.id,
          name: department.name,
          code: department.code,
          description: department.description || "",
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

  function showError(field) {
    return touched[field] || submitted ? errors[field] : undefined;
  }

  function change(field, value) {
    setValues((current) => ({ ...current, [field]: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(errors).length > 0) return;

    const payload = {
      department_name: normalizeText(values.name),
      department_code: values.code.trim().toUpperCase(),
      description: normalizeText(values.description),
      contact_phone: values.contact_phone.trim(),
      is_active: values.is_active,
    };
    const email = values.contact_email.trim().toLowerCase();
    if (email) payload.contact_email = email;
    if (!isEdit) payload.department_id = values.id.trim().toUpperCase();
    await onSubmit(payload);
  }

  return (
    <ModalShell
      labelledBy="dm-form-title"
      onClose={onClose}
      className="dm-modal-wide"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <h2 id="dm-form-title">
          {isEdit ? `Edit department ${department.id}` : "Add Department"}
        </h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          disabled={saving}
          aria-label="Close department form"
        >
          <X size={18} />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate>
        {submitted && Object.keys(errors).length > 0 && (
          <p className="dm-form-alert" role="alert">
            Please fix the highlighted fields before saving.
          </p>
        )}
        <div className="dm-form-grid">
          <FormField id="dm-field-id" label="Department ID" error={showError("id")}>
            <input
              id="dm-field-id"
              className="dm-input"
              value={values.id}
              onChange={(event) => change("id", event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, id: true }))}
              disabled={isEdit}
              maxLength={7}
              aria-invalid={Boolean(showError("id"))}
            />
          </FormField>
          <FormField id="dm-field-code" label="Department code" error={showError("code")}>
            <input
              id="dm-field-code"
              className="dm-input"
              value={values.code}
              onChange={(event) => change("code", event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, code: true }))}
              maxLength={20}
              aria-invalid={Boolean(showError("code"))}
            />
          </FormField>
          <FormField id="dm-field-name" label="Department name" error={showError("name")}>
            <input
              id="dm-field-name"
              className="dm-input"
              value={values.name}
              onChange={(event) => change("name", event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, name: true }))}
              maxLength={50}
              aria-invalid={Boolean(showError("name"))}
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
              onChange={(event) => change("contact_email", event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, contact_email: true }))}
              aria-invalid={Boolean(showError("contact_email"))}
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
              onChange={(event) => change("contact_phone", event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, contact_phone: true }))}
              maxLength={20}
              aria-invalid={Boolean(showError("contact_phone"))}
            />
          </FormField>
          <FormField
            id="dm-field-description"
            label="Description"
            error={showError("description")}
          >
            <textarea
              id="dm-field-description"
              className="dm-input dm-textarea"
              rows={3}
              value={values.description}
              onChange={(event) => change("description", event.target.value)}
              onBlur={() => setTouched((current) => ({ ...current, description: true }))}
              maxLength={200}
              aria-invalid={Boolean(showError("description"))}
            />
          </FormField>
          <label className="dm-active-toggle">
            <input
              type="checkbox"
              checked={values.is_active}
              onChange={(event) => change("is_active", event.target.checked)}
            />
            <span>Department is active</span>
          </label>
        </div>
        <div className="ad-modal-actions dm-form-actions">
          <button
            type="button"
            className="ad-secondary-btn"
            onClick={onClose}
            disabled={saving}
          >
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
            <p className="dm-details-sub">{department.id} · {department.code}</p>
          </div>
        </div>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          aria-label="Close department details"
        >
          <X size={18} />
        </button>
      </div>
      <dl className="ad-details">
        <div>
          <dt>Officers</dt>
          <dd>{department.officer_count} ({department.active_officer_count} active)</dd>
        </div>
        <div>
          <dt>Active assigned complaints</dt>
          <dd>{department.active_assigned_complaint_count}</dd>
        </div>
        <div>
          <dt>Description</dt>
          <dd className="dm-wrap">{department.description || "No description provided."}</dd>
        </div>
        <div>
          <dt>Contact email</dt>
          <dd>{department.contact_email || "Not provided"}</dd>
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

function getErrorMessage(error) {
  return error instanceof Error
    ? error.message
    : "Unable to complete the department request. Please try again.";
}

function DepartmentManagement() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [departments, setDepartments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState(null);

  const loadDepartments = async () => {
    setLoading(true);
    setLoadError("");
    try {
      const records = await fetchDepartments();
      setDepartments(records.map(toDepartmentView));
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    let active = true;
    fetchDepartments()
      .then((records) => {
        if (active) setDepartments(records.map(toDepartmentView));
      })
      .catch((error) => {
        if (active) setLoadError(getErrorMessage(error));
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

  const filteredDepartments = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return departments.filter((department) =>
      `${department.id} ${department.name} ${department.code}`.toLowerCase().includes(query)
    );
  }, [departments, searchText]);
  const activeDepartment = modal?.departmentId
    ? departments.find((department) => department.id === modal.departmentId)
    : null;
  const stats = useMemo(
    () => ({
      officers: departments.reduce((total, item) => total + item.officer_count, 0),
      activeOfficers: departments.reduce(
        (total, item) => total + item.active_officer_count,
        0
      ),
      activeComplaints: departments.reduce(
        (total, item) => total + item.active_assigned_complaint_count,
        0
      ),
    }),
    [departments]
  );

  async function handleAddDepartment(values) {
    setSaving(true);
    try {
      const created = toDepartmentView(await createDepartment(values));
      setDepartments((items) => [...items, created].sort((a, b) => a.name.localeCompare(b.name)));
      setSearchText("");
      setModal(null);
      setNotice({ type: "success", message: `Department added: ${created.name} (${created.id}).` });
    } catch (error) {
      setNotice({ type: "error", message: getErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  async function handleEditDepartment(values) {
    if (!activeDepartment) return;
    setSaving(true);
    try {
      const updated = toDepartmentView(
        await updateDepartment(activeDepartment.id, values)
      );
      setDepartments((items) =>
        items.map((item) => item.id === updated.id ? updated : item)
          .sort((a, b) => a.name.localeCompare(b.name))
      );
      setModal(null);
      setNotice({ type: "success", message: `Details updated for ${updated.name}.` });
    } catch (error) {
      setNotice({ type: "error", message: getErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteDepartment(department) {
    if (!window.confirm(`Delete ${department.name} (${department.id})? This cannot be undone.`)) {
      return;
    }
    setSaving(true);
    try {
      await deleteDepartment(department.id);
      setDepartments((items) => items.filter((item) => item.id !== department.id));
      setNotice({ type: "success", message: `${department.name} was deleted.` });
    } catch (error) {
      setNotice({ type: "error", message: getErrorMessage(error) });
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="departments"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={(label) => setNotice({
          type: "error",
          message: `${label} has not been implemented yet.`,
        })}
      />
      <div className="ad-main">
        <AdminHeader
          title="Department Management"
          subtitle="Manage departments, their officers, assigned complaints and status."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={[]}
          onSelectComplaint={() => {}}
        />
        <main className="ad-content">
          {loadError && (
            <div className="dm-load-error" role="alert">
              <span>{loadError}</span>
              <button type="button" className="ad-secondary-btn" onClick={loadDepartments}>
                Retry
              </button>
            </div>
          )}

          <section className="ad-stats" aria-label="Department statistics">
            <div className="ad-stat-card ad-tone-green">
              <span className="ad-stat-icon"><Building2 size={20} /></span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Total Departments</span>
                <span className="ad-stat-value">{departments.length}</span>
                <span className="ad-stat-note">All configured departments</span>
              </span>
            </div>
            <div className="ad-stat-card ad-tone-teal dm-stat-static">
              <span className="ad-stat-icon"><Users size={20} /></span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Officers</span>
                <span className="ad-stat-value">{stats.officers}</span>
                <span className="ad-stat-note">{stats.activeOfficers} active</span>
              </span>
            </div>
            <div className="ad-stat-card ad-tone-gold dm-stat-static">
              <span className="ad-stat-icon"><ClipboardList size={20} /></span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Active Assigned Complaints</span>
                <span className="ad-stat-value">{stats.activeComplaints}</span>
                <span className="ad-stat-note">Across all departments</span>
              </span>
            </div>
          </section>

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
                    onChange={(event) => setSearchText(event.target.value)}
                    placeholder="Department ID, name or code"
                    autoComplete="off"
                  />
                </div>
              </div>
              <button
                type="button"
                className="ad-link-btn dm-clear-btn"
                onClick={() => setSearchText("")}
                disabled={!searchText}
              >
                Clear filters
              </button>
            </div>
            <p className="dm-summary" role="status" aria-live="polite">
              {loading
                ? "Loading departments..."
                : `Showing ${filteredDepartments.length} of ${departments.length} departments`}
            </p>
            {loading ? (
              <p role="status">Loading departments from the server...</p>
            ) : filteredDepartments.length === 0 ? (
              <div className="dm-empty">
                <Building2 size={28} aria-hidden="true" />
                <h3>No departments found</h3>
                <p>
                  {loadError
                    ? "The department list could not be loaded."
                    : departments.length === 0
                      ? "No departments have been added yet."
                      : "Nothing matches your search."}
                </p>
              </div>
            ) : (
              <ul className="dm-grid">
                {filteredDepartments.map((department) => (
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
                        <span className={department.is_active
                          ? "ad-badge ad-badge-resolved"
                          : "ad-badge dm-badge-inactive"}>
                          {department.is_active ? "Active" : "Inactive"}
                        </span>
                      </div>
                      <p className="dm-desc">{department.description}</p>
                      <div className="dm-metrics">
                        <p className="dm-metric">
                          <strong>{department.officer_count}</strong>
                          <span>
                            {department.officer_count === 1 ? "officer" : "officers"}
                            {department.officer_count > 0 &&
                              ` · ${department.active_officer_count} active`}
                          </span>
                        </p>
                        <p className="dm-metric">
                          <strong>{department.active_assigned_complaint_count}</strong>
                          <span>active assigned complaints</span>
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
                ))}
              </ul>
            )}
          </section>
        </main>
      </div>

      {modal?.type === "add" && (
        <DepartmentFormModal
          key="add"
          mode="add"
          departments={departments}
          onSubmit={handleAddDepartment}
          onClose={() => setModal(null)}
          saving={saving}
        />
      )}
      {modal?.type === "edit" && activeDepartment && (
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
      {modal?.type === "details" && activeDepartment && (
        <DepartmentDetailsModal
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
