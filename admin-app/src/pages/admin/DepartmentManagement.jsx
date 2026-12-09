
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

import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ModalShell from "../../components/ModalShell";

import {
  useComplaints,
  useOfficers,
  useUrgentComplaints,
} from "../../data/complaintStore";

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

function normalizeText(value = "") {
  return String(value).trim().replace(/\s+/g, " ");
}

function toDepartmentViewModel(department, existingDepartment) {
  return {
    id: department.department_id ?? existingDepartment?.id ?? "",
    name: department.department_name ?? existingDepartment?.name ?? "",
    dataKey:
      existingDepartment?.dataKey ??
      department.department_name ??
      "",
    description: department.description ?? "",
    status: department.status ?? existingDepartment?.status ?? "active",

    // Optional fields: retained when the backend provides them.
    code: department.department_code ?? existingDepartment?.code ?? "",
    contact_email:
      department.contact_email ?? existingDepartment?.contact_email ?? "",
    contact_phone:
      department.contact_phone ?? existingDepartment?.contact_phone ?? "",
  };
}

function getErrorMessage(error) {
  return error instanceof Error
    ? error.message
    : "Unable to complete the department request. Please try again.";
}

function validateDepartment(values, departments, editingId) {
  const errors = {};

  const name = normalizeText(values.name);
  const description = normalizeText(values.description);

  if (!name) {
    errors.name = "Enter the department name.";
  } else if (name.length < 3 || name.length > 50) {
    errors.name = "Name must be between 3 and 50 characters.";
  } else if (
    departments.some(
      (item) =>
        item.id !== editingId &&
        item.name.toLowerCase() === name.toLowerCase()
    )
  ) {
    errors.name = "Another department already uses this name.";
  }

  if (description.length > 200) {
    errors.description = "Description cannot exceed 200 characters.";
  }

  return errors;
}

/* ------------------------------------------------------------------ */
/* Reusable form field                                                 */
/* ------------------------------------------------------------------ */

function FormField({ id, label, error, children }) {
  return (
    <div className="dm-field">
      <label htmlFor={id}>{label}</label>
      {children}

      {error && (
        <p className="dm-error" id={`${id}-error`}>
          {error}
        </p>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Add / Edit Department Modal                                         */
/* ------------------------------------------------------------------ */

function DepartmentFormModal({
  mode,
  department,
  departments,
  onSubmit,
  onClose,
  saving,
  errorMessage,
}) {
  const isEdit = mode === "edit";

  const [values, setValues] = useState(() => ({
    name: isEdit ? department.name : "",
    description: isEdit ? department.description || "" : "",
  }));

  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const errors = validateDepartment(
    values,
    departments,
    isEdit ? department.id : null
  );

  function showError(field) {
    return touched[field] || submitted ? errors[field] : undefined;
  }

  function change(field, value) {
    setValues((current) => ({
      ...current,
      [field]: value,
    }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);

    if (Object.keys(errors).length > 0) {
      const firstInvalid = Object.keys(errors)[0];
      document.getElementById(`dm-field-${firstInvalid}`)?.focus();
      return;
    }

    await onSubmit({
      name: normalizeText(values.name),
      description: normalizeText(values.description),
    });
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
          {isEdit
            ? `Edit department ${department.id}`
            : "Add Department"}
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
        {errorMessage && (
          <p className="dm-form-alert" role="alert">
            {errorMessage}
          </p>
        )}

        {submitted && Object.keys(errors).length > 0 && (
          <p className="dm-form-alert" role="alert">
            Please fix the highlighted fields before saving.
          </p>
        )}

        <div className="dm-form-grid">
          <FormField
            id="dm-field-name"
            label="Department name"
            error={showError("name")}
          >
            <input
              id="dm-field-name"
              className="dm-input"
              value={values.name}
              onChange={(event) => change("name", event.target.value)}
              onBlur={() =>
                setTouched((current) => ({
                  ...current,
                  name: true,
                }))
              }
              maxLength={50}
              required
              aria-invalid={Boolean(showError("name"))}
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
              onChange={(event) =>
                change("description", event.target.value)
              }
              onBlur={() =>
                setTouched((current) => ({
                  ...current,
                  description: true,
                }))
              }
              maxLength={200}
              aria-invalid={Boolean(showError("description"))}
            />
          </FormField>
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

          <button
            type="submit"
            className="ad-primary-btn"
            disabled={saving}
          >
            {saving
              ? "Saving..."
              : isEdit
                ? "Save changes"
                : "Add department"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Department Details Modal                                            */
/* ------------------------------------------------------------------ */

function DepartmentDetailsModal({
  department,
  metrics,
  onClose,
  onEdit,
}) {
  return (
    <ModalShell
      labelledBy="dm-details-title"
      onClose={onClose}
      className="dm-modal-wide"
    >
      <div className="ad-modal-head">
        <div className="dm-details-title">
          <span className="dm-icon-box dm-icon-box-lg" aria-hidden="true">
            <Building2 size={22} />
          </span>

          <div>
            <h2 id="dm-details-title">{department.name}</h2>
            <p className="dm-details-sub">
              {department.id}
              {department.code ? ` · ${department.code}` : ""}
            </p>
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
          <dd>
            {metrics.officers.length}
            {metrics.officers.length > 0 && (
              <span className="dm-dd-note">
                {" "}({metrics.activeOfficers} active)
              </span>
            )}
          </dd>
        </div>

        <div>
          <dt>Active assigned complaints</dt>
          <dd>{metrics.openComplaints.length}</dd>
        </div>

        <div>
          <dt>Description</dt>
          <dd className="dm-wrap">
            {department.description || "No description provided."}
          </dd>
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
          <dd>
            {department.status === "active" ? "Active" : "Inactive"}
          </dd>
        </div>
      </dl>

      <div className="ad-modal-actions dm-details-actions">
        <button
          type="button"
          className="ad-secondary-btn"
          onClick={onEdit}
        >
          Edit details
        </button>

        <button
          type="button"
          className="ad-primary-btn"
          onClick={onClose}
        >
          Close
        </button>
      </div>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Main Department Management Page                                     */
/* ------------------------------------------------------------------ */

function DepartmentManagement() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();

  const [departments, setDepartments] = useState([]);
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadingDetailsId, setLoadingDetailsId] = useState(null);
  const [updatingDepartmentId, setUpdatingDepartmentId] = useState(null);

  const [loadError, setLoadError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [modal, setModal] = useState(null);
  const [notice, setNotice] = useState(null);

  // Shared complaint and officer data.
  const complaints = useComplaints();
  const officers = useOfficers();
  const urgentComplaints = useUrgentComplaints();

  /* ---------- Notifications ---------- */

  function showUnavailable(label) {
    setNotice({
      type: "error",
      message: `${label} has not been implemented yet.`,
    });
  }

  useEffect(() => {
    if (!notice) return undefined;

    const timer = setTimeout(() => setNotice(null), 5000);

    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Department metrics ---------- */

  const departmentMetrics = useMemo(
    () => buildDepartmentMetrics(departments, officers, complaints),
    [departments, officers, complaints]
  );

  const stats = useMemo(() => {
    let officerCount = 0;
    let activeOfficerCount = 0;
    let openComplaintCount = 0;

    departmentMetrics.forEach((metrics) => {
      officerCount += metrics.officers.length;
      activeOfficerCount += metrics.activeOfficers;
      openComplaintCount += metrics.openComplaints.length;
    });

    return {
      total: departments.length,
      officers: officerCount,
      activeOfficers: activeOfficerCount,
      activeComplaints: openComplaintCount,
    };
  }, [departmentMetrics, departments.length]);

  /* ---------- Search and selection ---------- */

  const filteredDepartments = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    const compactQuery = query.replace(/[\s-]+/g, "");

    return departments.filter((department) => {
      return (
        query === "" ||
        department.id.toLowerCase().includes(query) ||
        department.name.toLowerCase().includes(query) ||
        department.id.toLowerCase().replace("-", "").includes(compactQuery)
      );
    });
  }, [departments, searchText]);

  const activeDepartment = modal?.departmentId
    ? departments.find(
        (department) => department.id === modal.departmentId
      )
    : null;

  /* ---------- Load departments ---------- */

  const applyDepartmentRecords = useCallback((records) => {
    setDepartments((current) =>
      records.map((record) =>
        toDepartmentViewModel(
          record,
          current.find(
            (department) => department.id === record.department_id
          )
        )
      )
    );
  }, []);

  const loadDepartments = useCallback(async () => {
    setLoading(true);
    setLoadError("");

    try {
      const records = await getDepartments();
      applyDepartmentRecords(records);
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setLoading(false);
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
          setLoadError(getErrorMessage(error));
        }
      } finally {
        if (isCurrent) {
          setLoading(false);
        }
      }
    }

    void loadInitialDepartments();
    return () => {
      isCurrent = false;
    };
  }, [applyDepartmentRecords]);

  /* ---------- Add department ---------- */

  async function handleAddDepartment(values) {
    setLoadError("");
    setSaving(true);

    try {
      await createDepartment({
        department_name: values.name,
        description: values.description,
      });

      setModal(null);
      setSearchText("");

      setNotice({
        type: "success",
        message: `Department added: ${values.name}.`,
      });

      await loadDepartments();
    } catch (error) {
      setNotice({
        type: "error",
        message: getErrorMessage(error),
      });
    } finally {
      setSaving(false);
    }
  }

  /* ---------- Edit department ---------- */

  async function handleEditDepartment(values) {
    if (!activeDepartment) return;

    setLoadError("");
    setSaving(true);

    try {
      await updateDepartment(activeDepartment.id, {
        department_name: values.name,
        description: values.description,
      });

      setModal(null);

      setNotice({
        type: "success",
        message: `Details updated for ${values.name}.`,
      });

      await loadDepartments();
    } catch (error) {
      setNotice({
        type: "error",
        message: getErrorMessage(error),
      });
    } finally {
      setSaving(false);
    }
  }

  async function handleDepartmentStatus(department) {
    const nextStatus =
      department.status === "active" ? "inactive" : "active";
    setLoadError("");
    setUpdatingDepartmentId(department.id);

    try {
      const updated = await updateDepartmentStatus(
        department.id,
        nextStatus
      );
      setDepartments((current) =>
        current.map((item) =>
          item.id === department.id
            ? toDepartmentViewModel(updated, item)
            : item
        )
      );
      setNotice({
        type: "success",
        message: `${updated.department_name} is now ${updated.status}.`,
      });
      await loadDepartments();
    } catch (error) {
      setNotice({
        type: "error",
        message: getErrorMessage(error),
      });
    } finally {
      setUpdatingDepartmentId(null);
    }
  }

  /* ---------- View department details ---------- */

  async function handleViewDetails(department) {
    setLoadError("");
    setLoadingDetailsId(department.id);

    try {
      const record = await getDepartment(department.id);

      setDepartments((current) =>
        current.map((item) =>
          item.id === department.id
            ? toDepartmentViewModel(record, item)
            : item
        )
      );

      setModal({
        type: "details",
        departmentId: department.id,
      });
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setLoadingDetailsId(null);
    }
  }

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
          subtitle="Manage departments, their officers and assigned complaints."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {loadError && (
            <div className="dm-load-error" role="alert">
              <span>{loadError}</span>

              <button
                type="button"
                className="ad-secondary-btn"
                onClick={() => void loadDepartments()}
                disabled={loading}
              >
                Retry
              </button>
            </div>
          )}

          {/* Department statistics */}

          <section
            className="ad-stats"
            aria-label="Department statistics"
          >
            <div className="ad-stat-card ad-tone-green">
              <span className="ad-stat-icon">
                <Building2 size={20} />
              </span>

              <span className="ad-stat-body">
                <span className="ad-stat-label">
                  Total Departments
                </span>

                <span className="ad-stat-value">
                  {stats.total}
                </span>

                <span className="ad-stat-note">
                  All configured departments
                </span>
              </span>
            </div>

            <div className="ad-stat-card ad-tone-teal dm-stat-static">
              <span className="ad-stat-icon">
                <Users size={20} />
              </span>

              <span className="ad-stat-body">
                <span className="ad-stat-label">
                  Officers
                </span>

                <span className="ad-stat-value">
                  {stats.officers}
                </span>

                <span className="ad-stat-note">
                  {stats.activeOfficers} active
                </span>
              </span>
            </div>

            <div className="ad-stat-card ad-tone-gold dm-stat-static">
              <span className="ad-stat-icon">
                <ClipboardList size={20} />
              </span>

              <span className="ad-stat-body">
                <span className="ad-stat-label">
                  Active Assigned Complaints
                </span>

                <span className="ad-stat-value">
                  {stats.activeComplaints}
                </span>

                <span className="ad-stat-note">
                  Across all departments
                </span>
              </span>
            </div>
          </section>

          {/* Department directory */}

          <section
            className="ad-card"
            aria-labelledby="dm-directory-title"
          >
            <div className="ad-card-head dm-directory-head">
              <div className="dm-directory-title">
                <h2 id="dm-directory-title">
                  Department Directory
                </h2>
              </div>

              <button
                type="button"
                className="ad-primary-btn dm-add-btn"
                onClick={() => {
                  setLoadError("");
                  setModal({ type: "add" });
                }}
                disabled={loading || saving}
              >
                <Plus size={15} aria-hidden="true" />
                Add Department
              </button>
            </div>

            {/* Search */}

            <div className="dm-filters">
              <div className="dm-field dm-field-search">
                <label htmlFor="dm-search">
                  Search
                </label>

                <div className="dm-search-box">
                  <Search size={14} aria-hidden="true" />

                  <input
                    id="dm-search"
                    type="search"
                    value={searchText}
                    onChange={(event) =>
                      setSearchText(event.target.value)
                    }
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

            {/* Search result information */}

            <p
              className="dm-summary"
              role="status"
              aria-live="polite"
            >
              {loading && departments.length === 0
                ? "Loading departments..."
                : loadError && departments.length === 0
                  ? "Unable to load departments"
                  : filteredDepartments.length === 0
                    ? "No departments found"
                    : `Showing ${filteredDepartments.length} of ${departments.length} departments`}
            </p>

            {/* Loading and empty states */}

            {loading && departments.length === 0 ? (
              <p role="status">
                Loading departments from the server...
              </p>
            ) : loadError && departments.length === 0 ? null : filteredDepartments.length === 0 ? (
              <div className="dm-empty">
                <Building2 size={28} aria-hidden="true" />

                <h3>No departments found</h3>

                <p>
                  {departments.length === 0
                    ? "No department records are available yet."
                    : `Nothing matches "${searchText.trim()}". Try a different search or clear the search.`}
                </p>
              </div>
            ) : (
              /* Department cards */

              <ul className="dm-grid">
                {filteredDepartments.map((department) => {
                  const metrics = departmentMetrics.get(department.id);

                  return (
                    <li key={department.id}>
                      <article
                        className={`dm-card ${
                          department.status === "inactive"
                            ? "dm-card-inactive"
                            : ""
                        }`}
                        aria-label={department.name}
                      >
                        <div className="dm-card-top">
                          <span
                            className="dm-icon-box"
                            aria-hidden="true"
                          >
                            <Building2 size={18} />
                          </span>

                          <div className="dm-card-name">
                            <h3>{department.name}</h3>

                            <span className="dm-dept-id">
                              {department.id}
                            </span>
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

                        <p className="dm-desc">
                          {department.description}
                        </p>

                        <div className="dm-metrics">
                          <p className="dm-metric">
                            <strong>
                              {metrics.officers.length}
                            </strong>

                            <span>
                              {metrics.officers.length === 1
                                ? "officer"
                                : "officers"}

                              {metrics.officers.length > 0 &&
                                ` · ${metrics.activeOfficers} active`}
                            </span>
                          </p>

                          <p className="dm-metric">
                            <strong>
                              {metrics.openComplaints.length}
                            </strong>

                            <span>
                              Active assigned{" "}
                              {metrics.openComplaints.length === 1
                                ? "complaint"
                                : "complaints"}
                            </span>
                          </p>
                        </div>

                        <div className="dm-card-actions">
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() =>
                              void handleViewDetails(department)
                            }
                            disabled={
                              loadingDetailsId === department.id
                            }
                            aria-label={`View details for ${department.name}`}
                          >
                            <Eye size={13} aria-hidden="true" />

                            {loadingDetailsId === department.id
                              ? "Loading..."
                              : "View"}
                          </button>

                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => {
                              setLoadError("");

                              setModal({
                                type: "edit",
                                departmentId: department.id,
                              });
                            }}
                            disabled={saving}
                            aria-label={`Edit ${department.name}`}
                          >
                            <Pencil size={13} aria-hidden="true" />
                            Edit
                          </button>

                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() =>
                              void handleDepartmentStatus(department)
                            }
                            disabled={
                              updatingDepartmentId === department.id
                            }
                            aria-label={`${
                              department.status === "active"
                                ? "Deactivate"
                                : "Activate"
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

      {/* Add department modal */}

      {modal?.type === "add" && (
        <DepartmentFormModal
          key="add"
          mode="add"
          departments={departments}
          onSubmit={handleAddDepartment}
          onClose={() => setModal(null)}
          saving={saving}
          errorMessage={loadError}
        />
      )}

      {/* Edit department modal */}

      {modal?.type === "edit" && activeDepartment && (
        <DepartmentFormModal
          key={`edit-${activeDepartment.id}`}
          mode="edit"
          department={activeDepartment}
          departments={departments}
          onSubmit={handleEditDepartment}
          onClose={() => setModal(null)}
          saving={saving}
          errorMessage={loadError}
        />
      )}

      {/* Department details modal */}

      {modal?.type === "details" && activeDepartment && (
        <DepartmentDetailsModal
          department={activeDepartment}
          metrics={departmentMetrics.get(activeDepartment.id)}
          onClose={() => setModal(null)}
          onEdit={() => {
            setLoadError("");

            setModal({
              type: "edit",
              departmentId: activeDepartment.id,
            });
          }}
        />
      )}

      {/* Notification */}

      {notice && (
        <div
          className="ad-toast"
          role="status"
          aria-live="polite"
        >
          {notice.message}
        </div>
      )}

      {/* Complaint details modal */}

      {selectedComplaint && (
        <ComplaintDetailsModal
          complaint={selectedComplaint}
          onClose={() => setSelectedComplaint(null)}
          onOpenFullPage={() =>
            showUnavailable("The full complaint details page")
          }
        />
      )}
    </div>
  );
}

export default DepartmentManagement;
