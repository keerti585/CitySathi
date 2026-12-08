import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, badges, modal */
import "./DepartmentManagement.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Building2, ClipboardList, Eye, Pencil, Plus, Search, Users, X } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ModalShell from "../../components/ModalShell";
import { statusClass } from "../../data/complaintsData";
import { useComplaints, useOfficers, useUrgentComplaints } from "../../data/complaintStore";
import { buildDepartmentMetrics } from "../../data/departmentsData";
import {
  createDepartment,
  getDepartment,
  getDepartments,
  updateDepartment,
  updateDepartmentStatus,
} from "../../services/adminDepartmentService";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const DETAIL_LIST_LIMIT = 5;

function officerBadgeClass(status) {
  return status === "Active" ? "ad-badge ad-badge-resolved" : "ad-badge dm-badge-inactive";
}

function toDepartmentViewModel(department, existingDepartment) {
  return {
    id: department.department_id,
    name: department.department_name,
    dataKey: existingDepartment?.dataKey ?? department.department_name,
    description: department.description ?? "",
    status: department.status,
  };
}

function getErrorMessage(error) {
  return error instanceof Error
    ? error.message
    : "Unable to complete the department request. Please try again.";
}

function normalizeText(value) {
  return value.trim().replace(/\s+/g, " ");
}

function validateDepartment(values) {
  const errors = {};

  const name = normalizeText(values.name);
  if (!name) errors.name = "Enter the department name.";
  else if (name.length > 100) errors.name = "Name must be 100 characters or fewer.";

  const description = normalizeText(values.description);
  if (description.length > 500) {
    errors.description = "Description must be 500 characters or fewer.";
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

function DepartmentFormModal({
  mode,
  department,
  onSubmit,
  onClose,
  isSaving,
  errorMessage,
}) {
  const isEdit = mode === "edit";

  const [values, setValues] = useState(() =>
    isEdit
      ? {
          name: department.name,
          description: department.description,
        }
      : { name: "", description: "" }
  );
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const errors = validateDepartment(values);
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

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);

    if (hasErrors) {
      const firstInvalid = ["name", "description"].find((field) => errors[field]);
      const element = document.getElementById(`dm-field-${firstInvalid}`);
      if (element) element.focus();
      return;
    }

    const payload = {
      name: normalizeText(values.name),
      description: normalizeText(values.description) || null,
    };
    await onSubmit(payload);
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
        {submitted && hasErrors && (
          <p className="dm-form-alert" role="alert">
            Please fix the highlighted fields before saving.
          </p>
        )}
        {errorMessage && (
          <p className="dm-form-alert" role="alert">
            {errorMessage}
          </p>
        )}

        <div className="dm-form-grid">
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
              maxLength={100}
              aria-required="true"
              aria-invalid={showError("name") ? "true" : undefined}
              aria-describedby={describedBy("dm-field-name", showError("name"))}
              data-autofocus
            />
          </FormField>

          <FormField
            id="dm-field-description"
            label="Description"
            wide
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
              aria-describedby={describedBy(
                "dm-field-description",
                showError("description"),
                "Optional, up to 500 characters"
              )}
            />
          </FormField>
        </div>

        {renamed && (
          <p className="dm-form-note">
            Officers and complaints stay linked to this department through its original data name â€œ
            {department.dataKey}â€. Officer Management continues to use that name for linked records.
          </p>
        )}

        <div className="ad-modal-actions dm-form-actions">
          <button
            type="button"
            className="ad-secondary-btn"
            onClick={onClose}
            disabled={isSaving}
          >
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

/* ------------------------------------------------------------------ */
/* Details modal                                                       */
/* ------------------------------------------------------------------ */

function DepartmentDetailsModal({ department, metrics, onClose, onEdit }) {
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
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  // Officers and complaints come from the shared in-memory store (src/data/complaintStore.js),
  // so assignments and status changes made on other pages are reflected here.
  const complaints = useComplaints();
  const officers = useOfficers();
  const urgentComplaints = useUrgentComplaints();

  const [departments, setDepartments] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [updatingDepartmentId, setUpdatingDepartmentId] = useState(null);
  const [loadingDetailsId, setLoadingDetailsId] = useState(null);
  const [apiError, setApiError] = useState("");

  const [searchText, setSearchText] = useState("");
  // modal: null | { type: "details" | "add" | "edit", departmentId?: string }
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
    return {
      total: departments.length,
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
      return matchesSearch;
    });
  }, [departments, searchText]);

  const filtersActive = searchText.trim() !== "";

  const activeDepartment =
    modal && modal.departmentId
      ? departments.find((department) => department.id === modal.departmentId)
      : undefined;

  /* ---------- Effects ---------- */

  const applyDepartmentRecords = useCallback((records) => {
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
      const records = await getDepartments();
      applyDepartmentRecords(records);
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, [applyDepartmentRecords]);

  useEffect(() => {
    let isCurrent = true;

    async function loadInitialDepartments() {
      try {
        const records = await getDepartments();
        if (isCurrent) {
          applyDepartmentRecords(records);
        }
      } catch (error) {
        if (isCurrent) {
          setApiError(getErrorMessage(error));
        }
      } finally {
        if (isCurrent) {
          setIsLoading(false);
        }
      }
    }

    void loadInitialDepartments();
    return () => {
      isCurrent = false;
    };
  }, [applyDepartmentRecords]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Handlers ---------- */

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet. It will be added in a later step.`);
  }

  function clearFilters() {
    setSearchText("");
  }

  async function handleAddDepartment(values) {
    setApiError("");
    setIsSaving(true);
    try {
      const created = await createDepartment({
        department_name: values.name,
        description: values.description,
      });
      const newDepartment = toDepartmentViewModel(created);
      setDepartments((list) => [...list, newDepartment]);
      clearFilters();
      setModal(null);
      setNotice(`Department added: ${newDepartment.name} (${newDepartment.id}).`);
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
      setDepartments((list) =>
        list.map((item) =>
          item.id === activeDepartment.id
            ? toDepartmentViewModel(updated, item)
            : item
        )
      );
      setModal(null);
      setNotice(
        `Details updated for ${updated.department_name} (${updated.department_id}).`
      );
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
      setDepartments((list) =>
        list.map((item) =>
          item.id === department.id ? toDepartmentViewModel(record, item) : item
        )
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
      setDepartments((list) =>
        list.map((item) =>
          item.id === department.id ? toDepartmentViewModel(updated, item) : item
        )
      );
      setNotice(`${updated.department_name} is now ${updated.status}.`);
      await loadDepartments();
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setUpdatingDepartmentId(null);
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
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {apiError && !modal && (
            <p className="dm-form-alert" role="alert">
              {apiError}{" "}
              {departments.length === 0 && (
                <button
                  type="button"
                  className="ad-link-btn"
                  onClick={() => void loadDepartments()}
                >
                  Retry
                </button>
              )}
            </p>
          )}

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
              </div>
              <button
                type="button"
                className="ad-primary-btn dm-add-btn"
                onClick={() => {
                  setApiError("");
                  setModal({ type: "add" });
                }}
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
              {isLoading && departments.length === 0
                ? "Loading departments..."
                : apiError && departments.length === 0
                ? "Unable to load departments"
                : filteredDepartments.length === 0
                ? "No departments found"
                : `Showing ${filteredDepartments.length} of ${departments.length} departments${
                    filtersActive ? " (filtered)" : ""
                  }`}
            </p>

            {isLoading && departments.length === 0 ? (
              <p role="status">Loading departments...</p>
            ) : apiError && departments.length === 0 ? null : filteredDepartments.length === 0 ? (
              <div className="dm-empty">
                <Building2 size={28} aria-hidden="true" />
                <h3>No departments found</h3>
                <p>
                  {departments.length === 0
                    ? "No department records are available yet."
                    : searchText.trim() !== ""
                    ? `Nothing matches â€œ${searchText.trim()}â€ with the current filters.`
                    : "No departments match your search."}{" "}
                  {departments.length > 0 && "Try a different search or clear the filters."}
                </p>
                <button type="button" className="ad-secondary-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            ) : (
              <ul className="dm-grid">
                {filteredDepartments.map((department) => {
                  const entry = metricsById.get(department.id);
                  return (
                    <li key={department.id}>
                      <article
                        className={`dm-card ${
                          department.status === "inactive" ? "dm-card-inactive" : ""
                        }`}
                        aria-label={department.name}
                      >
                        <div className="dm-card-top">
                          <span className="dm-icon-box" aria-hidden="true">
                            <Building2 size={18} />
                          </span>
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
                            aria-label={`Edit ${department.name}`}
                          >
                            <Pencil size={13} aria-hidden="true" /> Edit
                          </button>
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => void handleDepartmentStatus(department)}
                            disabled={updatingDepartmentId === department.id}
                            aria-label={`${
                              department.status === "active" ? "Deactivate" : "Activate"
                            } ${department.name}`}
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

      {/* ---------------- Modals (one at a time) ---------------- */}
      {modal && modal.type === "add" && (
        <DepartmentFormModal
          key="add"
          mode="add"
          onSubmit={handleAddDepartment}
          onClose={() => setModal(null)}
          isSaving={isSaving}
          errorMessage={apiError}
        />
      )}

      {modal && modal.type === "edit" && activeDepartment && (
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

      {modal && modal.type === "details" && activeDepartment && (
        <DepartmentDetailsModal
          key={`details-${activeDepartment.id}`}
          department={activeDepartment}
          metrics={metricsById.get(activeDepartment.id)}
          onClose={() => setModal(null)}
          onEdit={() => setModal({ type: "edit", departmentId: activeDepartment.id })}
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
