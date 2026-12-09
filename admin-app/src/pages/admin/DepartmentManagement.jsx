import "./AdministratorDashboard.css";
import "./DepartmentManagement.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Building2,
  ClipboardList,
  Eye,
  Pencil,
  Plus,
  Search,
  Users,
  X,
} from "lucide-react";
import AdminHeader from "../../components/AdminHeader";
import AdminSidebar from "../../components/AdminSidebar";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ModalShell from "../../components/ModalShell";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import { statusClass } from "../../data/complaintsData";
import { useComplaints, useOfficers, useUrgentComplaints } from "../../data/complaintStore";
import { buildDepartmentMetrics } from "../../data/departmentsData";
import {
  createDepartment,
  getDepartment,
  getDepartments,
  updateDepartmentAICategories,
  updateDepartment,
  updateDepartmentStatus,
} from "../../services/adminDepartmentService";

const DETAIL_LIST_LIMIT = 5;
const AI_CATEGORIES = [
  { value: "pothole", label: "Pothole" },
  { value: "garbage", label: "Garbage" },
  { value: "streetlight", label: "Street light" },
  { value: "water_issue", label: "Water issue" },
];

function normalizeText(value) {
  return value.trim().replace(/\s+/g, " ");
}

function toDepartmentViewModel(department, existingDepartment) {
  return {
    id: department.department_id,
    name: department.department_name,
    dataKey: existingDepartment?.dataKey ?? department.department_name,
    description: department.description ?? "",
    status: department.status,
    aiCategories: Array.isArray(department.ai_categories)
      ? department.ai_categories
      : existingDepartment?.aiCategories ?? [],
  };
}

function getErrorMessage(error) {
  return error instanceof Error
    ? error.message
    : "Unable to complete the department request. Please try again.";
}

function validateDepartment(values) {
  const errors = {};
  const name = normalizeText(values.name);
  const description = normalizeText(values.description);

  if (!name) errors.name = "Enter the department name.";
  else if (name.length > 100) errors.name = "Name must be 100 characters or fewer.";
  if (description.length > 500) {
    errors.description = "Description must be 500 characters or fewer.";
  }

  return errors;
}

function FormField({ id, label, required, error, hint, children }) {
  return (
    <div className="dm-field">
      <label htmlFor={id}>
        {label}
        {required && <span className="dm-required" aria-hidden="true"> *</span>}
      </label>
      {children}
      {error ? (
        <p className="dm-error" id={`${id}-error`}>{error}</p>
      ) : hint ? (
        <p className="dm-hint" id={`${id}-hint`}>{hint}</p>
      ) : null}
    </div>
  );
}

function DepartmentFormModal({
  mode,
  department,
  onSubmit,
  onClose,
  isSaving,
  errorMessage,
}) {
  const isEdit = mode === "edit";
  const [values, setValues] = useState(() => ({
    name: isEdit ? department.name : "",
    description: isEdit ? department.description : "",
  }));
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const errors = validateDepartment(values);

  function showError(field) {
    return touched[field] || submitted ? errors[field] : undefined;
  }

  function handleChange(field) {
    return (event) => {
      setValues((current) => ({ ...current, [field]: event.target.value }));
    };
  }

  function handleBlur(field) {
    return () => setTouched((current) => ({ ...current, [field]: true }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);

    if (Object.keys(errors).length > 0) {
      const firstInvalid = ["name", "description"].find((field) => errors[field]);
      document.getElementById(`dm-field-${firstInvalid}`)?.focus();
      return;
    }

    await onSubmit({
      name: normalizeText(values.name),
      description: normalizeText(values.description) || null,
    });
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
          disabled={isSaving}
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
        {errorMessage && <p className="dm-form-alert" role="alert">{errorMessage}</p>}
        <div className="dm-form-grid">
          <FormField id="dm-field-name" label="Department name" required error={showError("name")}>
            <input
              id="dm-field-name"
              className="dm-input"
              type="text"
              value={values.name}
              onChange={handleChange("name")}
              onBlur={handleBlur("name")}
              autoComplete="off"
              maxLength={100}
              aria-required="true"
              aria-invalid={showError("name") ? "true" : undefined}
              aria-describedby={showError("name") ? "dm-field-name-error" : undefined}
              data-autofocus
            />
          </FormField>
          <FormField
            id="dm-field-description"
            label="Description"
            error={showError("description")}
            hint="Optional, up to 500 characters"
          >
            <textarea
              id="dm-field-description"
              className="dm-input dm-textarea"
              rows={3}
              value={values.description}
              onChange={handleChange("description")}
              onBlur={handleBlur("description")}
              maxLength={500}
              aria-invalid={showError("description") ? "true" : undefined}
              aria-describedby={
                showError("description")
                  ? "dm-field-description-error"
                  : "dm-field-description-hint"
              }
            />
          </FormField>
        </div>

        {renamed && (
          <p className="dm-form-note">
            Existing officer and complaint links remain associated with the original department name
            “{department.dataKey}”.
          </p>
        )}

        <div className="ad-modal-actions dm-form-actions">
          <button type="button" className="ad-secondary-btn" onClick={onClose} disabled={isSaving}>
            Cancel
          </button>
          <button type="submit" className="ad-primary-btn" disabled={isSaving}>
            {isSaving ? "Saving..." : isEdit ? "Save changes" : "Add department"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function officerBadgeClass(status) {
  return status === "Active" ? "ad-badge ad-badge-resolved" : "ad-badge dm-badge-inactive";
}

function DepartmentDetailsModal({
  department,
  metrics,
  onClose,
  onEdit,
  onEditCategories,
}) {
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
          <dt>Status</dt>
          <dd>{department.status}</dd>
        </div>
        <div>
          <dt>Officers</dt>
          <dd>{officers.length} ({activeOfficers} active)</dd>
        </div>
        <div>
          <dt>Open complaints</dt>
          <dd>{openComplaints.length} ({pending} pending, {inProgress} in progress)</dd>
        </div>
        <div className="dm-dd-wide">
          <dt>Description</dt>
          <dd className="dm-wrap">{department.description || "No description provided."}</dd>
        </div>
        <div className="dm-dd-wide">
          <dt>AI complaint categories</dt>
          <dd className="dm-wrap">
            {department.aiCategories.length
              ? department.aiCategories
                  .map((category) =>
                    AI_CATEGORIES.find((item) => item.value === category)?.label || category
                  )
                  .join(", ")
              : "No AI categories mapped."}
          </dd>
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
                  <span className={officerBadgeClass(officer.status)}>{officer.status}</span>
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
                  <span className="dm-list-text">{complaint.type} · {complaint.location}</span>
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
        <button type="button" className="ad-secondary-btn" onClick={onEditCategories}>
          Configure AI categories
        </button>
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

function DepartmentAICategoriesModal({
  department,
  onSubmit,
  onClose,
  isSaving,
  errorMessage,
}) {
  const [selected, setSelected] = useState(() => new Set(department.aiCategories));

  function toggleCategory(category) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });
  }

  return (
    <ModalShell
      labelledBy="dm-categories-title"
      onClose={onClose}
      className="dm-modal-wide"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <div>
          <h2 id="dm-categories-title">AI categories for {department.name}</h2>
          <p className="dm-details-sub">{department.id}</p>
        </div>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          disabled={isSaving}
          aria-label="Close category mapping"
        >
          <X size={18} />
        </button>
      </div>
      {errorMessage && <p className="dm-form-alert" role="alert">{errorMessage}</p>}
      <p className="dm-hint">
        Each supported AI category can map to one active department. Existing
        department records are used; no department is selected automatically
        unless Admin configures it here.
      </p>
      <div className="dm-category-options">
        {AI_CATEGORIES.map((category) => (
          <label key={category.value}>
            <input
              type="checkbox"
              checked={selected.has(category.value)}
              onChange={() => toggleCategory(category.value)}
              disabled={isSaving}
            />
            <span>{category.label}</span>
          </label>
        ))}
      </div>
      {department.status !== "active" && (
        <p className="dm-form-alert" role="alert">
          This department is inactive, so its categories will not be used for automatic assignment.
        </p>
      )}
      <div className="ad-modal-actions dm-details-actions">
        <button type="button" className="ad-secondary-btn" onClick={onClose} disabled={isSaving}>
          Cancel
        </button>
        <button
          type="button"
          className="ad-primary-btn"
          onClick={() => void onSubmit([...selected])}
          disabled={isSaving}
        >
          {isSaving ? "Saving..." : "Save category mapping"}
        </button>
      </div>
    </ModalShell>
  );
}

function DepartmentManagement() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [departments, setDepartments] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [updatingDepartmentId, setUpdatingDepartmentId] = useState(null);
  const [loadingDetailsId, setLoadingDetailsId] = useState(null);
  const [apiError, setApiError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  const complaints = useComplaints();
  const officers = useOfficers();
  const urgentComplaints = useUrgentComplaints();

  const applyDepartmentRecords = useCallback((records) => {
    if (!Array.isArray(records)) {
      throw new Error("The department service returned an invalid response.");
    }
    setDepartments((current) =>
      records.map((record) =>
        toDepartmentViewModel(
          record,
          current.find((department) => department.id === record.department_id)
        )
      )
    );
  }, []);

  const loadDepartments = useCallback(async () => {
    setIsLoading(true);
    setApiError("");
    try {
      applyDepartmentRecords(await getDepartments());
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, [applyDepartmentRecords]);

  useEffect(() => {
    let active = true;

    async function loadInitialDepartments() {
      try {
        const records = await getDepartments();
        if (active) applyDepartmentRecords(records);
      } catch (error) {
        if (active) setApiError(getErrorMessage(error));
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void loadInitialDepartments();
    return () => {
      active = false;
    };
  }, [applyDepartmentRecords]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const metricsById = useMemo(
    () => buildDepartmentMetrics(departments, officers, complaints),
    [departments, officers, complaints]
  );
  const filteredDepartments = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return departments.filter((department) =>
      `${department.id} ${department.name}`.toLowerCase().includes(query)
    );
  }, [departments, searchText]);
  const activeDepartment = modal?.departmentId
    ? departments.find((department) => department.id === modal.departmentId)
    : null;
  const stats = useMemo(() => {
    let officerCount = 0;
    let activeOfficerCount = 0;
    let openComplaintCount = 0;

    departments.forEach((department) => {
      const metrics = metricsById.get(department.id);
      if (!metrics) return;
      officerCount += metrics.officers.length;
      activeOfficerCount += metrics.activeOfficers;
      openComplaintCount += metrics.openComplaints.length;
    });

    return { officerCount, activeOfficerCount, openComplaintCount };
  }, [departments, metricsById]);

  async function handleAddDepartment(values) {
    setApiError("");
    setIsSaving(true);
    try {
      const created = await createDepartment({
        department_name: values.name,
        description: values.description,
      });
      applyDepartmentRecords([...departments, created]);
      setSearchText("");
      setModal(null);
      setNotice(`Department added: ${created.department_name} (${created.department_id}).`);
      await loadDepartments();
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleEditDepartment(values) {
    if (!activeDepartment) return;

    setApiError("");
    setIsSaving(true);
    try {
      const updated = await updateDepartment(activeDepartment.id, {
        department_name: values.name,
        description: values.description,
      });
      applyDepartmentRecords(
        departments.map((department) => (
          department.id === activeDepartment.id
            ? updated
            : {
                department_id: department.id,
                department_name: department.name,
                description: department.description,
                status: department.status,
              }
        ))
      );
      setModal(null);
      setNotice(`Details updated for ${updated.department_name} (${updated.department_id}).`);
      await loadDepartments();
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  async function handleViewDetails(department) {
    setApiError("");
    setLoadingDetailsId(department.id);
    try {
      const record = await getDepartment(department.id);
      applyDepartmentRecords(
        departments.map((item) => item.id === department.id ? record : {
          department_id: item.id,
          department_name: item.name,
          description: item.description,
          status: item.status,
        })
      );
      setModal({ type: "details", departmentId: department.id });
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setLoadingDetailsId(null);
    }
  }

  async function handleDepartmentStatus(department) {
    const nextStatus = department.status === "active" ? "inactive" : "active";
    setApiError("");
    setUpdatingDepartmentId(department.id);
    try {
      const updated = await updateDepartmentStatus(department.id, nextStatus);
      applyDepartmentRecords(
        departments.map((item) => item.id === department.id ? updated : {
          department_id: item.id,
          department_name: item.name,
          description: item.description,
          status: item.status,
        })
      );
      setNotice(`${updated.department_name} is now ${updated.status}.`);
      await loadDepartments();
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setUpdatingDepartmentId(null);
    }
  }

  async function handleSaveAICategories(aiCategories) {
    if (!activeDepartment) return;
    setApiError("");
    setIsSaving(true);
    try {
      const updated = await updateDepartmentAICategories(
        activeDepartment.id,
        aiCategories
      );
      applyDepartmentRecords(
        departments.map((department) =>
          department.id === activeDepartment.id
            ? updated
            : {
                department_id: department.id,
                department_name: department.name,
                description: department.description,
                status: department.status,
                ai_categories: department.aiCategories,
              }
        )
      );
      setModal({ type: "details", departmentId: activeDepartment.id });
      setNotice(`AI categories updated for ${updated.department_name}.`);
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet.`);
  }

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
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
        />
        <main className="ad-content">
          {apiError && (
            <p className="dm-form-alert" role="alert">
              {apiError}{" "}
              {departments.length === 0 && (
                <button type="button" className="ad-link-btn" onClick={() => void loadDepartments()}>
                  Retry
                </button>
              )}
            </p>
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
                <span className="ad-stat-value">{stats.officerCount}</span>
                <span className="ad-stat-note">{stats.activeOfficerCount} active</span>
              </span>
            </div>
            <div className="ad-stat-card ad-tone-gold dm-stat-static">
              <span className="ad-stat-icon"><ClipboardList size={20} /></span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Open Complaints</span>
                <span className="ad-stat-value">{stats.openComplaintCount}</span>
                <span className="ad-stat-note">Pending and in progress</span>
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
                onClick={() => {
                  setApiError("");
                  setModal({ type: "add" });
                }}
                disabled={isLoading || isSaving}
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
                    placeholder="Department ID or name"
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
              {isLoading && departments.length === 0
                ? "Loading departments..."
                : `Showing ${filteredDepartments.length} of ${departments.length} departments`}
            </p>
            {isLoading && departments.length === 0 ? (
              <p role="status">Loading departments...</p>
            ) : filteredDepartments.length === 0 ? (
              <div className="dm-empty">
                <Building2 size={28} aria-hidden="true" />
                <h3>No departments found</h3>
                <p>
                  {departments.length === 0
                    ? "No department records are available yet."
                    : searchText.trim()
                      ? `Nothing matches “${searchText.trim()}”.`
                      : "No departments match your search."}
                </p>
                {departments.length > 0 && (
                  <button
                    type="button"
                    className="ad-secondary-btn"
                    onClick={() => setSearchText("")}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              <ul className="dm-grid">
                {filteredDepartments.map((department) => {
                  const metrics = metricsById.get(department.id);
                  return (
                    <li key={department.id}>
                      <article
                        className={`dm-card ${department.status === "inactive" ? "dm-card-inactive" : ""}`}
                        aria-label={department.name}
                      >
                        <div className="dm-card-top">
                          <span className="dm-icon-box" aria-hidden="true"><Building2 size={18} /></span>
                          <div className="dm-card-name">
                            <h3>{department.name}</h3>
                            <span className="dm-dept-id">{department.id}</span>
                          </div>
                          <span
                            className={
                              department.status === "active"
                                ? "ad-badge ad-badge-resolved"
                                : "ad-badge dm-badge-inactive"
                            }
                          >
                            {department.status}
                          </span>
                        </div>
                        <p className="dm-desc">{department.description}</p>
                        <div className="dm-metrics">
                          <p className="dm-metric">
                            <strong>{metrics.officers.length}</strong>
                            <span>
                              {metrics.officers.length === 1 ? "officer" : "officers"}
                              {metrics.officers.length > 0 && ` · ${metrics.activeOfficers} active`}
                            </span>
                          </p>
                          <p className="dm-metric">
                            <strong>{metrics.openComplaints.length}</strong>
                            <span>
                              open {metrics.openComplaints.length === 1 ? "complaint" : "complaints"}
                            </span>
                          </p>
                        </div>
                        <div className="dm-card-actions">
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => void handleViewDetails(department)}
                            disabled={loadingDetailsId === department.id}
                            aria-label={`View details for ${department.name}`}
                          >
                            <Eye size={13} aria-hidden="true" />
                            {loadingDetailsId === department.id ? "Loading..." : "View"}
                          </button>
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => {
                              setApiError("");
                              setModal({ type: "edit", departmentId: department.id });
                            }}
                            disabled={isSaving}
                            aria-label={`Edit ${department.name}`}
                          >
                            <Pencil size={13} aria-hidden="true" /> Edit
                          </button>
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => void handleDepartmentStatus(department)}
                            disabled={updatingDepartmentId === department.id}
                            aria-label={`${department.status === "active" ? "Deactivate" : "Activate"} ${department.name}`}
                          >
                            {updatingDepartmentId === department.id
                              ? "Updating..."
                              : department.status === "active"
                                ? "Deactivate"
                                : "Activate"}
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

      {modal?.type === "add" && (
        <DepartmentFormModal
          key="add"
          mode="add"
          onSubmit={handleAddDepartment}
          onClose={() => setModal(null)}
          isSaving={isSaving}
          errorMessage={apiError}
        />
      )}
      {modal?.type === "edit" && activeDepartment && (
        <DepartmentFormModal
          key={`edit-${activeDepartment.id}`}
          mode="edit"
          department={activeDepartment}
          onSubmit={handleEditDepartment}
          onClose={() => setModal(null)}
          isSaving={isSaving}
          errorMessage={apiError}
        />
      )}
      {modal?.type === "details" && activeDepartment && (
        <DepartmentDetailsModal
          department={activeDepartment}
          metrics={metricsById.get(activeDepartment.id)}
          onClose={() => setModal(null)}
          onEdit={() => setModal({ type: "edit", departmentId: activeDepartment.id })}
          onEditCategories={() =>
            setModal({ type: "categories", departmentId: activeDepartment.id })
          }
        />
      )}
      {modal?.type === "categories" && activeDepartment && (
        <DepartmentAICategoriesModal
          department={activeDepartment}
          onSubmit={handleSaveAICategories}
          onClose={() => setModal({ type: "details", departmentId: activeDepartment.id })}
          isSaving={isSaving}
          errorMessage={apiError}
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
