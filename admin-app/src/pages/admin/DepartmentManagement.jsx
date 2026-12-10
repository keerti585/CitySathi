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

import { statusClass } from "../../data/complaintsData";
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
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

const DETAIL_LIST_LIMIT = 5;

function normalizeText(value = "") {
  return String(value).trim().replace(/\s+/g, " ");
}

function getErrorMessage(error) {
  return error instanceof Error
    ? error.message
    : "Unable to complete the department request. Please try again.";
}

function officerBadgeClass(status) {
  return status === "Active"
    ? "ad-badge ad-badge-resolved"
    : "ad-badge dm-badge-inactive";
}

function toDepartmentViewModel(department, existingDepartment) {
  return {
    id: department.department_id,
    name: department.department_name,
    dataKey:
      existingDepartment?.dataKey ??
      department.department_name,
    description: department.description ?? "",
    status: department.status,
  };
}

function validateDepartment(values) {
  const errors = {};

  const name = normalizeText(values.name);
  const description = normalizeText(values.description);

  if (!name) {
    errors.name = "Enter the department name.";
  } else if (name.length < 3 || name.length > 50) {
    errors.name = "Name must be between 3 and 50 characters.";
  }

  if (description.length > 200) {
    errors.description =
      "Description cannot exceed 200 characters.";
  }

  return errors;
}

/* ------------------------------------------------------------------ */
/* Form field                                                         */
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
/* Add / Edit Department Modal                                        */
/* ------------------------------------------------------------------ */

function DepartmentFormModal({
  mode,
  department,
  onSubmit,
  onClose,
  saving,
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
    return touched[field] || submitted
      ? errors[field]
      : undefined;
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
      const firstInvalid = ["name", "description"].find(
        (field) => errors[field]
      );

      if (firstInvalid) {
        document
          .getElementById(`dm-field-${firstInvalid}`)
          ?.focus();
      }

      return;
    }

    await onSubmit({
      name: normalizeText(values.name),
      description:
        normalizeText(values.description) || null,
    });
  }

  const renamed =
    isEdit &&
    normalizeText(values.name) !== department.dataKey;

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
              onChange={(event) =>
                change("name", event.target.value)
              }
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
              aria-invalid={Boolean(
                showError("description")
              )}
            />
          </FormField>
        </div>

        {renamed && (
          <p className="dm-form-note">
            Officers and complaints stay linked to this
            department through its original data name
            "{department.dataKey}". Officer Management
            continues to use that name for linked records.
          </p>
        )}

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
/* Department Details Modal                                           */
/* ------------------------------------------------------------------ */

function DepartmentDetailsModal({
  department,
  metrics,
  onClose,
  onEdit,
}) {
  const {
    officers = [],
    activeOfficers = 0,
    openComplaints = [],
    pending = 0,
    inProgress = 0,
  } = metrics || {};

  return (
    <ModalShell
      labelledBy="dm-details-title"
      onClose={onClose}
      className="dm-modal-wide"
    >
      <div className="ad-modal-head">
        <div className="dm-details-title">
          <span
            className="dm-icon-box dm-icon-box-lg"
            aria-hidden="true"
          >
            <Building2 size={22} />
          </span>

          <div>
            <h2 id="dm-details-title">
              {department.name}
            </h2>

            <p className="dm-details-sub">
              {department.id}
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
            {officers.length}

            {officers.length > 0 && (
              <span className="dm-dd-note">
                {" "}({activeOfficers} active)
              </span>
            )}
          </dd>
        </div>

        <div>
          <dt>Open complaints</dt>

          <dd>
            {openComplaints.length}

            {openComplaints.length > 0 && (
              <span className="dm-dd-note">
                {" "}({pending} pending, {inProgress} in
                progress)
              </span>
            )}
          </dd>
        </div>

        <div>
          <dt>Description</dt>

          <dd className="dm-wrap">
            {department.description ||
              "No description provided."}
          </dd>
        </div>
      </dl>

      <section
        className="dm-list-block"
        aria-labelledby="dm-officers-title"
      >
        <h3 id="dm-officers-title">Officers</h3>

        {officers.length === 0 ? (
          <p className="dm-list-empty">
            No officers belong to this department.
          </p>
        ) : (
          <>
            <ul>
              {officers
                .slice(0, DETAIL_LIST_LIMIT)
                .map((officer) => (
                  <li key={officer.id}>
                    <strong>{officer.id}</strong>

                    <span className="dm-list-text">
                      {officer.name}
                    </span>

                    <span
                      className={officerBadgeClass(
                        officer.status
                      )}
                    >
                      {officer.status}
                    </span>
                  </li>
                ))}
            </ul>

            {officers.length > DETAIL_LIST_LIMIT && (
              <p className="dm-list-more">
                and {officers.length - DETAIL_LIST_LIMIT}{" "}
                more. See Officer Management for the full
                list.
              </p>
            )}
          </>
        )}
      </section>

      <section
        className="dm-list-block"
        aria-labelledby="dm-complaints-title"
      >
        <h3 id="dm-complaints-title">
          Open complaints
        </h3>

        {openComplaints.length === 0 ? (
          <p className="dm-list-empty">
            There are no open complaints for this department.
          </p>
        ) : (
          <>
            <ul>
              {openComplaints
                .slice(0, DETAIL_LIST_LIMIT)
                .map((complaint) => (
                  <li key={complaint.id}>
                    <strong>{complaint.id}</strong>

                    <span className="dm-list-text">
                      {complaint.type} · {complaint.location}
                    </span>

                    <span
                      className={statusClass(
                        complaint.status
                      )}
                    >
                      {complaint.status}
                    </span>
                  </li>
                ))}
            </ul>

            {openComplaints.length > DETAIL_LIST_LIMIT && (
              <p className="dm-list-more">
                and {openComplaints.length - DETAIL_LIST_LIMIT}{" "}
                more. See All Complaints for the full list.
              </p>
            )}
          </>
        )}
      </section>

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
/* Main Department Management Page                                    */
/* ------------------------------------------------------------------ */

function DepartmentManagement() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();

  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] =
    useState(null);

  const complaints = useComplaints();
  const officers = useOfficers();
  const urgentComplaints = useUrgentComplaints();

  const [departments, setDepartments] = useState([]);

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadingDetailsId, setLoadingDetailsId] = useState(null);
  const [updatingDepartmentId, setUpdatingDepartmentId] = useState(null);

  const [loadError, setLoadError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [modal, setModal] = useState(null);

  /* ---------- Derived data ---------- */

  const metricsById = useMemo(
    () =>
      buildDepartmentMetrics(
        departments,
        officers,
        complaints
      ),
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
      return (
        query === "" ||
        department.id.toLowerCase().includes(query) ||
        department.name.toLowerCase().includes(query) ||
        (
          compactQuery !== "" &&
          department.id
            .toLowerCase()
            .replace("-", "")
            .includes(compactQuery)
        )
      );
    });
  }, [departments, searchText]);

  const filtersActive = searchText.trim() !== "";

  const activeDepartment =
    modal?.departmentId
      ? departments.find(
          (department) =>
            department.id === modal.departmentId
        )
      : undefined;

  /* ---------- Department API ---------- */

  const applyDepartmentRecords = useCallback(
    (records) => {
      const departmentRecords = Array.isArray(records)
        ? records
        : records?.departments || [];

      setDepartments((current) =>
        departmentRecords.map((record) =>
          toDepartmentViewModel(
            record,
            current.find(
              (department) =>
                department.id === record.department_id
            )
          )
        )
      );
    },
    []
  );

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

  /* ---------- Notice ---------- */

  useEffect(() => {
    if (!notice) return undefined;

    const timer = setTimeout(
      () => setNotice(""),
      4000
    );

    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Handlers ---------- */

  function showUnavailable(label) {
    setNotice(
      `${label} has not been implemented yet. It will be added in a later step.`
    );
  }

  function clearFilters() {
    setSearchText("");
  }

  async function handleAddDepartment(values) {
    setLoadError("");
    setSaving(true);

    try {
      const created = await createDepartment({
        department_name: values.name,
        description: values.description,
      });

      const newDepartment =
        toDepartmentViewModel(created);

      setDepartments((list) => [
        ...list,
        newDepartment,
      ]);

      clearFilters();
      setModal(null);

      setNotice(
        `Department added: ${newDepartment.name} (${newDepartment.id}).`
      );

      await loadDepartments();
    } catch (error) {
      setLoadError(getErrorMessage(error));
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
      const updated = await updateDepartment(
        activeDepartment.id,
        {
          department_name: values.name,
          description: values.description,
        }
      );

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
      setLoadError(getErrorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  async function handleViewDetails(department) {
    setLoadError("");
    setLoadingDetailsId(department.id);

    try {
      const record = await getDepartment(
        department.id
      );

      setDepartments((list) =>
        list.map((item) =>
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

  async function handleDepartmentStatus(department) {
    const nextStatus =
      department.status === "active"
        ? "inactive"
        : "active";

    setLoadError("");
    setUpdatingDepartmentId(department.id);

    try {
      const updated = await updateDepartmentStatus(
        department.id,
        nextStatus
      );

      setDepartments((list) =>
        list.map((item) =>
          item.id === department.id
            ? toDepartmentViewModel(updated, item)
            : item
        )
      );

      setNotice(
        `${updated.department_name} is now ${updated.status}.`
      );

      await loadDepartments();
    } catch (error) {
      setLoadError(getErrorMessage(error));
    } finally {
      setUpdatingDepartmentId(null);
    }
  }

  /* ---------- UI ---------- */

  return (
    <div
      className={`ad-root ${
        sidebarOpen ? "ad-root-sidebar-open" : ""
      }`}
    >
      <AdminSidebar
        activeKey="departments"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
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
                onClick={loadDepartments}
                disabled={loading}
              >
                Retry
              </button>
            </div>
          )}

          {/* Statistics */}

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
                  Open Complaints
                </span>

                <span className="ad-stat-value">
                  {stats.openComplaints}
                </span>

                <span className="ad-stat-note">
                  Pending and in progress
                </span>
              </span>
            </div>
          </section>

          {/* Department Directory */}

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
                onClick={clearFilters}
                disabled={!searchText}
              >
                Clear filters
              </button>
            </div>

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
                    : `Showing ${filteredDepartments.length} of ${departments.length} departments${
                        filtersActive ? " (filtered)" : ""
                      }`}
            </p>

            {loading && departments.length === 0 ? (
              <p role="status">
                Loading departments...
              </p>
            ) : loadError && departments.length === 0 ? (
              <div className="dm-empty">
                <Building2 size={28} aria-hidden="true" />

                <h3>Unable to load departments</h3>

                <p>
                  Please check your connection and try
                  again.
                </p>

                <button
                  type="button"
                  className="ad-secondary-btn"
                  onClick={loadDepartments}
                >
                  Retry
                </button>
              </div>
            ) : filteredDepartments.length === 0 ? (
              <div className="dm-empty">
                <Building2 size={28} aria-hidden="true" />

                <h3>No departments found</h3>

                <p>
                  {departments.length === 0
                    ? "No department records are available yet."
                    : searchText.trim() !== ""
                      ? `Nothing matches "${searchText.trim()}" with the current filters.`
                      : "No departments match your search."}{" "}
                  {departments.length > 0 &&
                    "Try a different search or clear the filters."}
                </p>

                <button
                  type="button"
                  className="ad-secondary-btn"
                  onClick={clearFilters}
                >
                  Clear filters
                </button>
              </div>
            ) : (
              /* Department cards */

              <ul className="dm-grid">
                {filteredDepartments.map((department) => {
                  const entry = metricsById.get(
                    department.id
                  );

                  const departmentOfficers =
                    entry?.officers || [];

                  const departmentComplaints =
                    entry?.openComplaints || [];

                  const activeCount =
                    entry?.activeOfficers || 0;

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
                          {department.description ||
                            "No description provided."}
                        </p>

                        <div className="dm-metrics">
                          <p className="dm-metric">
                            <strong>
                              {departmentOfficers.length}
                            </strong>

                            <span>
                              {departmentOfficers.length === 1
                                ? "officer"
                                : "officers"}

                              {departmentOfficers.length > 0 &&
                                ` · ${activeCount} active`}
                            </span>
                          </p>

                          <p className="dm-metric">
                            <strong>
                              {departmentComplaints.length}
                            </strong>

                            <span>
                              open{" "}
                              {departmentComplaints.length === 1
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
                              void handleViewDetails(
                                department
                              )
                            }
                            disabled={
                              loadingDetailsId ===
                              department.id
                            }
                            aria-label={`View details for ${department.name}`}
                          >
                            <Eye
                              size={13}
                              aria-hidden="true"
                            />

                            {loadingDetailsId ===
                            department.id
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
                            <Pencil
                              size={13}
                              aria-hidden="true"
                            />
                            Edit
                          </button>

                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() =>
                              void handleDepartmentStatus(
                                department
                              )
                            }
                            disabled={
                              updatingDepartmentId ===
                              department.id
                            }
                            aria-label={`${
                              department.status === "active"
                                ? "Deactivate"
                                : "Activate"
                            } ${department.name}`}
                          >
                            {updatingDepartmentId ===
                            department.id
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

      {/* Add Department Modal */}

      {modal?.type === "add" && (
        <DepartmentFormModal
          key="add"
          mode="add"
          onSubmit={handleAddDepartment}
          onClose={() => setModal(null)}
          saving={saving}
          errorMessage={loadError}
        />
      )}

      {/* Edit Department Modal */}

      {modal?.type === "edit" && activeDepartment && (
        <DepartmentFormModal
          key={`edit-${activeDepartment.id}`}
          mode="edit"
          department={activeDepartment}
          onSubmit={handleEditDepartment}
          onClose={() => setModal(null)}
          saving={saving}
          errorMessage={loadError}
        />
      )}

      {/* Department Details Modal */}

      {modal?.type === "details" && activeDepartment && (
        <DepartmentDetailsModal
          department={activeDepartment}
          metrics={metricsById.get(
            activeDepartment.id
          )}
          onClose={() => setModal(null)}
          onEdit={() =>
            setModal({
              type: "edit",
              departmentId: activeDepartment.id,
            })
          }
        />
      )}

      {/* Complaint Details Modal */}

      {selectedComplaint && (
        <ComplaintDetailsModal
          complaint={selectedComplaint}
          onClose={() => setSelectedComplaint(null)}
          onOpenFullPage={() =>
            showUnavailable(
              "The full complaint details page"
            )
          }
        />
      )}

      {/* Success / Error Notice */}

      {notice && (
        <div
          className="ad-toast"
          role="status"
          aria-live="polite"
        >
          {notice}
        </div>
      )}
    </div>
  );
}

export default DepartmentManagement;