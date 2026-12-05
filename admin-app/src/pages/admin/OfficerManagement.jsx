import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, badges, modal */
import "./OfficerManagement.css";
import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  ClipboardList,
  Eye,
  Mail,
  MapPin,
  Pencil,
  Phone,
  Power,
  Search,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  X,
} from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ModalShell from "../../components/ModalShell";
import { statusClass } from "../../data/complaintsData";
import {
  setOfficers as setSharedOfficers,
  useComplaints,
  useOfficers,
  useUrgentComplaints,
} from "../../data/complaintStore";
import { DEPARTMENTS, REGIONS, formatJoinDate, getNextOfficerId } from "../../data/officersData";

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const DETAIL_LIST_LIMIT = 5;
const NAME_PATTERN = /^\p{L}[\p{L} .'-]*$/u;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function getInitials(name) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0][0];
  const last = parts.length > 1 ? parts[parts.length - 1][0] : "";
  return `${first}${last}`.toUpperCase();
}

function officerBadgeClass(status) {
  return status === "Active" ? "ad-badge ad-badge-resolved" : "ad-badge om-badge-inactive";
}

/* Accepts "98450 12345", "+91 98450 12345", "09845012345" and returns 10 digits (or less). */
function normalizePhoneDigits(raw) {
  let digits = raw.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

function formatPhone(digits) {
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

function validateOfficer(values, officers, editingId) {
  const errors = {};

  const name = values.name.trim().replace(/\s+/g, " ");
  if (!name) errors.name = "Enter the officer's full name.";
  else if (name.length < 3) errors.name = "Name must be at least 3 characters.";
  else if (name.length > 60) errors.name = "Name must be 60 characters or fewer.";
  else if (!NAME_PATTERN.test(name)) {
    errors.name = "Use letters, spaces, dots, hyphens and apostrophes only.";
  }

  const email = values.email.trim().toLowerCase();
  if (!email) errors.email = "Enter an email address.";
  else if (!EMAIL_PATTERN.test(email)) {
    errors.email = "Enter a valid email address, for example name@example.com.";
  } else if (
    officers.some((officer) => officer.id !== editingId && officer.email.toLowerCase() === email)
  ) {
    errors.email = "Another officer already uses this email address.";
  }

  const digits = normalizePhoneDigits(values.phone);
  if (!values.phone.trim()) errors.phone = "Enter a phone number.";
  else if (!/^[6-9]\d{9}$/.test(digits)) errors.phone = "Enter a valid 10-digit mobile number.";

  if (!DEPARTMENTS.includes(values.department)) errors.department = "Select a department.";
  if (!REGIONS.includes(values.region)) errors.region = "Select a region.";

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
    <div className={`om-field ${wide ? "om-field-wide" : ""}`}>
      <label htmlFor={id}>
        {label}
        {required && (
          <span className="om-required" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p className="om-error" id={`${id}-error`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="om-hint" id={`${id}-hint`}>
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

function OfficerFormModal({ mode, officer, officers, onSubmit, onClose }) {
  const isEdit = mode === "edit";

  const [values, setValues] = useState(() =>
    isEdit
      ? {
          name: officer.name,
          email: officer.email,
          phone: officer.phone,
          department: officer.department,
          region: officer.region,
          status: officer.status,
        }
      : { name: "", email: "", phone: "", department: "", region: "", status: "Active" }
  );
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const errors = validateOfficer(values, officers, isEdit ? officer.id : null);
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
      const firstInvalid = ["name", "email", "phone", "department", "region"].find((field) => errors[field]);
      const element = document.getElementById(`om-field-${firstInvalid}`);
      if (element) element.focus();
      return;
    }

    const payload = {
      name: values.name.trim().replace(/\s+/g, " "),
      email: values.email.trim().toLowerCase(),
      phone: formatPhone(normalizePhoneDigits(values.phone)),
      department: values.department,
      region: values.region,
    };
    if (!isEdit) payload.status = values.status;
    onSubmit(payload);
  }

  const assignmentScopeChanged =
    isEdit && (values.department !== officer.department || values.region !== officer.region) && officer.assignedIds.length > 0;

  return (
    <ModalShell
      labelledBy="om-form-title"
      onClose={onClose}
      className="om-modal-wide"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <h2 id="om-form-title">{isEdit ? `Edit officer ${officer.id}` : "Add Officer"}</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          aria-label="Close officer form"
        >
          <X size={18} />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate>
        {submitted && hasErrors && (
          <p className="om-form-alert" role="alert">
            Please fix the highlighted fields before saving.
          </p>
        )}

        <div className="om-form-grid">
          <FormField id="om-field-name" label="Full name" required wide error={showError("name")}>
            <input
              id="om-field-name"
              className="om-input"
              type="text"
              value={values.name}
              onChange={handleChange("name")}
              onBlur={handleBlur("name")}
              autoComplete="off"
              maxLength={60}
              aria-required="true"
              aria-invalid={showError("name") ? "true" : undefined}
              aria-describedby={describedBy("om-field-name", showError("name"))}
              data-autofocus
            />
          </FormField>

          <FormField id="om-field-email" label="Email" required wide error={showError("email")}>
            <input
              id="om-field-email"
              className="om-input"
              type="email"
              value={values.email}
              onChange={handleChange("email")}
              onBlur={handleBlur("email")}
              autoComplete="off"
              aria-required="true"
              aria-invalid={showError("email") ? "true" : undefined}
              aria-describedby={describedBy("om-field-email", showError("email"))}
            />
          </FormField>

          <FormField
            id="om-field-phone"
            label="Phone"
            required
            error={showError("phone")}
            hint="10-digit mobile number"
          >
            <input
              id="om-field-phone"
              className="om-input"
              type="tel"
              value={values.phone}
              onChange={handleChange("phone")}
              onBlur={handleBlur("phone")}
              autoComplete="off"
              aria-required="true"
              aria-invalid={showError("phone") ? "true" : undefined}
              aria-describedby={describedBy(
                "om-field-phone",
                showError("phone"),
                "10-digit mobile number"
              )}
            />
          </FormField>

          <FormField
            id="om-field-department"
            label="Department"
            required
            error={showError("department")}
          >
            <select
              id="om-field-department"
              className="om-input"
              value={values.department}
              onChange={handleChange("department")}
              onBlur={handleBlur("department")}
              aria-required="true"
              aria-invalid={showError("department") ? "true" : undefined}
              aria-describedby={describedBy("om-field-department", showError("department"))}
            >
              <option value="">Select a department</option>
              {DEPARTMENTS.map((department) => (
                <option key={department} value={department}>
                  {department}
                </option>
              ))}
            </select>
          </FormField>

          <FormField id="om-field-region" label="Assigned region" required error={showError("region")}>
            <select id="om-field-region" className="om-input" value={values.region} onChange={handleChange("region")} onBlur={handleBlur("region")}>
              <option value="">Select a region</option>
              {REGIONS.map((region) => <option key={region} value={region}>{region}</option>)}
            </select>
          </FormField>

          {!isEdit && (
            <FormField id="om-field-status" label="Initial status">
              <select
                id="om-field-status"
                className="om-input"
                value={values.status}
                onChange={handleChange("status")}
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </FormField>
          )}
        </div>

        {assignmentScopeChanged && (
          <p className="om-form-note">
            This officer has {officer.assignedIds.length} open assigned complaints. Saving a new department or region will not silently transfer them; review the affected complaints in Assignment &amp; Tracking.
          </p>
        )}

        <div className="ad-modal-actions om-form-actions">
          <button type="button" className="ad-secondary-btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="ad-primary-btn">
            {isEdit ? "Save changes" : "Add officer"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Officer details modal                                               */
/* ------------------------------------------------------------------ */

function OfficerDetailsModal({ officer, onClose, onEdit, onToggleStatus }) {
  const complaints = useComplaints();
  const complaintsById = useMemo(
    () => new Map(complaints.map((complaint) => [complaint.id, complaint])),
    [complaints]
  );
  const assigned = officer.assignedIds.map((id) => complaintsById.get(id)).filter(Boolean);
  const pending = assigned.filter((c) => c.status === "Pending").length;
  const inProgress = assigned.filter((c) => c.status === "In Progress").length;
  const isActive = officer.status === "Active";

  return (
    <ModalShell labelledBy="om-details-title" onClose={onClose} className="om-modal-wide">
      <div className="ad-modal-head">
        <div className="om-details-title">
          <span className="om-avatar om-avatar-lg" aria-hidden="true">
            {getInitials(officer.name)}
          </span>
          <div>
            <h2 id="om-details-title">{officer.name}</h2>
            <p className="om-details-sub">{officer.id}</p>
          </div>
        </div>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          aria-label="Close officer details"
          data-autofocus
        >
          <X size={18} />
        </button>
      </div>

      <dl className="ad-details">
        <div>
          <dt>Status</dt>
          <dd>
            <span className={officerBadgeClass(officer.status)}>{officer.status}</span>
          </dd>
        </div>
        <div>
          <dt>Department</dt>
          <dd>{officer.department}</dd>
        </div>
        <div><dt>Region</dt><dd>{officer.region || "Unassigned"}</dd></div>
        <div>
          <dt>Email</dt>
          <dd className="om-wrap">
            <a href={`mailto:${officer.email}`}>{officer.email}</a>
          </dd>
        </div>
        <div>
          <dt>Phone</dt>
          <dd>
            <a href={`tel:${officer.phone.replace(/\s/g, "")}`}>{officer.phone}</a>
          </dd>
        </div>
        <div>
          <dt>Joined</dt>
          <dd>{officer.joinedOn}</dd>
        </div>
        <div>
          <dt>Assigned complaints</dt>
          <dd>
            {assigned.length}
            {assigned.length > 0 && (
              <span className="om-dd-note">
                {" "}
                ({pending} pending, {inProgress} in progress)
              </span>
            )}
          </dd>
        </div>
      </dl>

      <section className="om-assigned-list" aria-labelledby="om-assigned-title">
        <h3 id="om-assigned-title">Assigned complaints</h3>
        {assigned.length === 0 ? (
          <p className="om-assigned-empty">
            {isActive
              ? "No complaints are assigned to this officer yet."
              : "This officer is inactive and has no assigned complaints."}
          </p>
        ) : (
          <>
            <ul>
              {assigned.slice(0, DETAIL_LIST_LIMIT).map((complaint) => (
                <li key={complaint.id}>
                  <strong>{complaint.id}</strong>
                  <span className="om-assigned-text">
                    {complaint.type} Â· {complaint.location}
                  </span>
                  <span className={statusClass(complaint.status)}>{complaint.status}</span>
                </li>
              ))}
            </ul>
            {assigned.length > DETAIL_LIST_LIMIT && (
              <p className="om-assigned-more">
                and {assigned.length - DETAIL_LIST_LIMIT} more. See All Complaints for the full list.
              </p>
            )}
          </>
        )}
      </section>

      <div className="ad-modal-actions om-details-actions">
        <button type="button" className="ad-secondary-btn" onClick={onEdit}>
          Edit details
        </button>
        <button
          type="button"
          className={`ad-secondary-btn ${isActive ? "om-btn-warn" : ""}`}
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

function DeactivateModal({ officer, onCancel, onConfirm }) {
  const count = officer.assignedIds.length;
  return (
    <ModalShell labelledBy="om-confirm-title" onClose={onCancel}>
      <div className="ad-modal-head">
        <h2 id="om-confirm-title">Deactivate officer?</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onCancel}
          aria-label="Close confirmation"
        >
          <X size={18} />
        </button>
      </div>

      <p className="om-confirm-text">
        <strong>{officer.name}</strong> ({officer.id}) will be marked inactive.
        {count > 0
          ? ` They currently have ${count} assigned complaints. In this demo those complaints are not reassigned automatically.`
          : " They have no assigned complaints."}
      </p>

      <div className="ad-modal-actions">
        <button type="button" className="ad-secondary-btn" onClick={onCancel} data-autofocus>
          Cancel
        </button>
        <button type="button" className="om-danger-btn" onClick={onConfirm}>
          Deactivate
        </button>
      </div>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function OfficerManagement() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  // Officers live in the shared store (src/data/complaintStore.js), so assignments made on the
  // Complaint Tracking page show up here. Changes last until the browser is refreshed.
  const officers = useOfficers();
  const setOfficers = setSharedOfficers;
  const urgentComplaints = useUrgentComplaints();

  const [searchText, setSearchText] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [regionFilter, setRegionFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");

  // modal: null | { type: "details" | "add" | "edit" | "deactivate", officerId?: string }
  const [modal, setModal] = useState(null);

  /* ---------- Derived data ---------- */

  const stats = useMemo(() => {
    const active = officers.filter((o) => o.status === "Active").length;
    const assigned = officers.reduce((sum, o) => sum + o.assignedIds.length, 0);
    return { total: officers.length, active, inactive: officers.length - active, assigned };
  }, [officers]);

  const filteredOfficers = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    const compactQuery = query.replace(/\s+/g, "");
    return officers.filter((officer) => {
      const matchesSearch =
        query === "" ||
        officer.id.toLowerCase().includes(query) ||
        officer.name.toLowerCase().includes(query) ||
        officer.email.toLowerCase().includes(query) ||
        officer.department.toLowerCase().includes(query) ||
        (officer.region || "").toLowerCase().includes(query) ||
        (compactQuery !== "" && officer.phone.replace(/\s/g, "").includes(compactQuery));
      const matchesDepartment =
        departmentFilter === "All" || officer.department === departmentFilter;
      const matchesRegion = regionFilter === "All" || officer.region === regionFilter;
      const matchesStatus = statusFilter === "All" || officer.status === statusFilter;
      return matchesSearch && matchesDepartment && matchesRegion && matchesStatus;
    });
  }, [officers, searchText, departmentFilter, regionFilter, statusFilter]);

  const filtersActive =
    searchText.trim() !== "" || departmentFilter !== "All" || regionFilter !== "All" || statusFilter !== "All";

  const activeOfficer = modal && modal.officerId
    ? officers.find((officer) => officer.id === modal.officerId)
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
  }

  function clearFilters() {
    setSearchText("");
    setDepartmentFilter("All");
    setRegionFilter("All");
    setStatusFilter("All");
  }

  function updateOfficer(id, changes) {
    setOfficers((list) => list.map((o) => (o.id === id ? { ...o, ...changes } : o)));
  }

  function handleAddOfficer(values) {
    const newOfficer = {
      id: getNextOfficerId(officers),
      ...values,
      joinedOn: formatJoinDate(),
      assignedIds: [],
    };
    setOfficers((list) => [...list, newOfficer]);
    clearFilters(); // make sure the new officer is visible
    setModal(null);
    setNotice(`Officer added: ${newOfficer.name} (${newOfficer.id}).`);
  }

  function handleEditOfficer(values) {
    updateOfficer(activeOfficer.id, values);
    setModal(null);
    setNotice(`Details updated for ${values.name} (${activeOfficer.id}).`);
  }

  function handleToggleStatus(officer) {
    if (officer.status === "Active") {
      setModal({ type: "deactivate", officerId: officer.id });
    } else {
      updateOfficer(officer.id, { status: "Active" });
      setNotice(`${officer.name} is now active.`);
    }
  }

  function handleConfirmDeactivate() {
    updateOfficer(activeOfficer.id, { status: "Inactive" });
    setNotice(`${activeOfficer.name} is now inactive.`);
    setModal(null);
  }

  const statCards = [
    {
      key: "All",
      label: "Total Officers",
      value: stats.total,
      icon: Users,
      tone: "green",
      note: "All departments",
    },
    {
      key: "Active",
      label: "Active",
      value: stats.active,
      icon: UserCheck,
      tone: "leaf",
      note: "Available for assignment",
    },
    {
      key: "Inactive",
      label: "Inactive",
      value: stats.inactive,
      icon: UserX,
      tone: "gold",
      note: "Not taking complaints",
    },
  ];

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="officers"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />

      <div className="ad-main">
        <AdminHeader
          title="Region & Officer Management"
          subtitle="View officers, update their details and control who can take complaints."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {/* ---------- Summary ---------- */}
          <section className="ad-stats" aria-label="Officer statistics">
            {statCards.map((card) => {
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

            <div className="ad-stat-card ad-tone-teal om-stat-static">
              <span className="ad-stat-icon">
                <ClipboardList size={20} />
              </span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Assigned Complaints</span>
                <span className="ad-stat-value">{stats.assigned}</span>
                <span className="ad-stat-note">Open with officers</span>
              </span>
            </div>
          </section>

          {/* ---------- Directory ---------- */}
          <section className="ad-card" aria-labelledby="om-directory-title">
            <div className="ad-card-head om-directory-head">
              <div className="om-directory-title">
                <h2 id="om-directory-title">Officer Directory</h2>
                <span className="ad-sim-tag">Demo data</span>
              </div>
              <button
                type="button"
                className="ad-primary-btn om-add-btn"
                onClick={() => setModal({ type: "add" })}
              >
                <UserPlus size={15} aria-hidden="true" /> Add Officer
              </button>
            </div>
            <p className="om-demo-note">
              Changes are shared with the other admin pages and last until you refresh the browser. Nothing is sent to a server.
            </p>

            <div className="om-filters">
              <div className="om-field om-field-search">
                <label htmlFor="om-search">Search</label>
                <div className="om-search-box">
                  <Search size={14} aria-hidden="true" />
                  <input
                    id="om-search"
                    type="search"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Name, officer ID, email or phone"
                    autoComplete="off"
                  />
                </div>
              </div>

              <div className="om-field">
                <label htmlFor="om-region-filter">Region</label>
                <select id="om-region-filter" className="om-input" value={regionFilter} onChange={(e) => setRegionFilter(e.target.value)}>
                  <option value="All">All Regions</option>
                  {REGIONS.map((region) => <option key={region} value={region}>{region}</option>)}
                </select>
              </div>

              <div className="om-field">
                <label htmlFor="om-department-filter">Department</label>
                <select
                  id="om-department-filter"
                  className="om-input"
                  value={departmentFilter}
                  onChange={(e) => setDepartmentFilter(e.target.value)}
                >
                  <option value="All">All departments</option>
                  {DEPARTMENTS.map((department) => (
                    <option key={department} value={department}>
                      {department}
                    </option>
                  ))}
                </select>
              </div>

              <div className="om-field">
                <label htmlFor="om-status-filter">Status</label>
                <select
                  id="om-status-filter"
                  className="om-input"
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
                className="ad-link-btn om-clear-btn"
                onClick={clearFilters}
                disabled={!filtersActive}
              >
                Clear filters
              </button>
            </div>

            <p className="om-summary" role="status" aria-live="polite">
              {filteredOfficers.length === 0
                ? "No officers found"
                : `Showing ${filteredOfficers.length} of ${officers.length} officers${
                    filtersActive ? " (filtered)" : ""
                  }`}
            </p>

            {filteredOfficers.length === 0 ? (
              <div className="om-empty">
                <Users size={28} aria-hidden="true" />
                <h3>No officers found</h3>
                <p>
                  {searchText.trim() !== ""
                    ? `Nothing matches â€œ${searchText.trim()}â€ with the current filters.`
                    : "No officers match the selected filters."}{" "}
                  Try a different search or clear the filters.
                </p>
                <button type="button" className="ad-secondary-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            ) : (
              <ul className="om-grid">
                {filteredOfficers.map((officer) => {
                  const isActive = officer.status === "Active";
                  return (
                    <li key={officer.id}>
                      <article
                        className={`om-card ${isActive ? "" : "om-card-inactive"}`}
                        aria-label={`${officer.name}, ${officer.status}`}
                      >
                        <div className="om-card-top">
                          <span className="om-avatar" aria-hidden="true">
                            {getInitials(officer.name)}
                          </span>
                          <div className="om-card-name">
                            <h3>{officer.name}</h3>
                            <span className="om-officer-id">{officer.id}</span>
                          </div>
                          <span className={officerBadgeClass(officer.status)}>{officer.status}</span>
                        </div>

                        <ul className="om-meta">
                          <li>
                            <Building2 size={14} aria-hidden="true" />
                            <span className="om-sr-only">Department: </span>
                            {officer.department}
                          </li>
                          <li><MapPin size={14} aria-hidden="true" /><span className="om-sr-only">Region: </span>{officer.region || "Unassigned"}</li>
                          <li>
                            <Mail size={14} aria-hidden="true" />
                            <span className="om-sr-only">Email: </span>
                            <a href={`mailto:${officer.email}`}>{officer.email}</a>
                          </li>
                          <li>
                            <Phone size={14} aria-hidden="true" />
                            <span className="om-sr-only">Phone: </span>
                            <a href={`tel:${officer.phone.replace(/\s/g, "")}`}>{officer.phone}</a>
                          </li>
                        </ul>

                        <p className="om-assigned">
                          <strong>{officer.assignedIds.length}</strong>
                          <span>assigned complaints</span>
                        </p>

                        <div className="om-card-actions">
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => setModal({ type: "details", officerId: officer.id })}
                            aria-label={`View details for ${officer.name}`}
                          >
                            <Eye size={13} aria-hidden="true" /> View
                          </button>
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => setModal({ type: "edit", officerId: officer.id })}
                            aria-label={`Edit ${officer.name}`}
                          >
                            <Pencil size={13} aria-hidden="true" /> Edit
                          </button>
                          <button
                            type="button"
                            className={`ad-view-btn ${isActive ? "om-btn-warn" : ""}`}
                            onClick={() => handleToggleStatus(officer)}
                            aria-label={`${isActive ? "Deactivate" : "Activate"} ${officer.name}`}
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
        <OfficerFormModal
          key="add"
          mode="add"
          officers={officers}
          onSubmit={handleAddOfficer}
          onClose={() => setModal(null)}
        />
      )}

      {modal && modal.type === "edit" && activeOfficer && (
        <OfficerFormModal
          key={`edit-${activeOfficer.id}`}
          mode="edit"
          officer={activeOfficer}
          officers={officers}
          onSubmit={handleEditOfficer}
          onClose={() => setModal(null)}
        />
      )}

      {modal && modal.type === "details" && activeOfficer && (
        <OfficerDetailsModal
          key={`details-${activeOfficer.id}`}
          officer={activeOfficer}
          onClose={() => setModal(null)}
          onEdit={() => setModal({ type: "edit", officerId: activeOfficer.id })}
          onToggleStatus={() => handleToggleStatus(activeOfficer)}
        />
      )}

      {modal && modal.type === "deactivate" && activeOfficer && (
        <DeactivateModal
          key={`deactivate-${activeOfficer.id}`}
          officer={activeOfficer}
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

export default OfficerManagement;
