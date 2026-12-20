import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, badges, modal */
import "./OfficerManagement.css";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Building2,
  ClipboardList,
  Copy,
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
import { UNASSIGNED_DEPARTMENT, getComplaintDepartment } from "../../data/departmentsData";
import { getDepartments } from "../../services/adminDepartmentService";
import {
  createOfficer,
  getOfficer,
  getOfficers,
  updateOfficer,
  updateOfficerAvailability,
} from "../../services/adminOfficerService";
import { getRegions } from "../../services/adminRegionService";
import { useRefreshAdminComplaintData } from "../../components/adminComplaintDataContext";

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

function formatOfficerStatus(status) {
  if (status === "pending_setup") return "Pending setup";
  if (status === "active") return "Active";
  if (status === "inactive") return "Inactive";
  return typeof status === "string" && status
    ? status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
    : "Unknown";
}

function formatOfficerRecord(record) {
  const phoneNumber = typeof record.phone_number === "string" ? record.phone_number : "";
  const phoneDigits = normalizePhoneDigits(phoneNumber);
  const createdAt = record.created_at ? new Date(record.created_at) : null;
  const isActive =
    typeof record.is_active === "boolean"
      ? record.is_active
      : record.status !== "inactive";
  return {
    id: record.officer_id,
    name: record.name,
    email: record.email,
    phone: phoneDigits.length === 10 ? formatPhone(phoneDigits) : phoneNumber || "—",
    phone_number: phoneNumber,
    department_id: record.department_id,
    department: record.department_name || record.department_id || "Department unavailable",
    region_id: record.region_id,
    region_name: record.region_name,
    region: record.region_name || record.region_id || "Region unavailable",
    status: isActive ? "Active" : "Inactive",
    isActive,
    accountStatus: formatOfficerStatus(record.status),
    createdAt:
      createdAt && !Number.isNaN(createdAt.getTime())
        ? createdAt.toLocaleString()
        : "—",
    joinedOn:
      createdAt && !Number.isNaN(createdAt.getTime())
        ? createdAt.toLocaleDateString()
        : "—",
  };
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

function getOfficerRegionName(officer, regions) {
  if (officer.region_id) {
    return (
      regions.find((region) => region.region_id === officer.region_id)?.region_name ||
      officer.region_name ||
      officer.region ||
      officer.region_id
    );
  }
  return officer.region || "Unassigned";
}

function validateOfficer(
  values,
  officers,
  editingId,
  activeDepartments,
  activeRegions
) {
  const isEdit = editingId !== null;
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
  } else if (isEdit &&
    officers.some((officer) => officer.id !== editingId && officer.email.toLowerCase() === email)
  ) {
    errors.email = "Another officer already uses this email address.";
  }

  const phoneNumber = normalizePhoneDigits(values.phone_number || "");
  const phoneField = "phone_number";
  if (!phoneNumber) errors[phoneField] = "Enter a phone number.";
  else if (!/^[6-9]\d{9}$/.test(phoneNumber)) {
    errors[phoneField] = "Enter a valid 10-digit Indian mobile number starting with 6, 7, 8 or 9.";
  }

  if (!values.department_id) errors.department_id = "Select a department.";
  else if (
    !activeDepartments.some(
      (department) => department.department_id === values.department_id
    )
  ) {
    errors.department_id = "Select an active department.";
  }
  if (!values.region_id) errors.region_id = "Select a region.";
  else if (!activeRegions.some((region) => region.region_id === values.region_id)) {
    errors.region_id = "Select an active region.";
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

function OfficerFormModal({
  mode,
  officer,
  officers,
  departments,
  activeRegions,
  isLoadingDepartments,
  departmentLoadError,
  onRetryDepartments,
  isLoadingRegions,
  regionLoadError,
  onRetryRegions,
  isSaving,
  errorMessage,
  onSubmit,
  onClose,
}) {
  const isEdit = mode === "edit";

  const [values, setValues] = useState(() =>
    isEdit
      ? {
          name: officer.name,
          email: officer.email,
          phone_number: normalizePhoneDigits(officer.phone_number),
          department_id: officer.department_id || "",
          region_id: officer.region_id || "",
        }
      : {
          name: "",
          email: "",
          phone_number: "",
          department_id: "",
          region_id: "",
        }
  );
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const errors = validateOfficer(
    values,
    officers,
    isEdit ? officer.id : null,
    departments,
    activeRegions
  );
  const hasErrors = Object.keys(errors).length > 0;
  const canSubmit =
    !isSaving &&
    !isLoadingDepartments &&
    !departmentLoadError &&
    departments.length > 0 &&
    !isLoadingRegions &&
    !regionLoadError &&
    activeRegions.length > 0;

  function handleClose() {
    if (!isSaving) onClose();
  }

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

  function handlePhoneChange(event) {
    const value = event.target.value.replace(/\D/g, "").slice(0, 10);
    setValues((current) => ({ ...current, phone_number: value }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSaving) return;
    setSubmitted(true);

    if (hasErrors) {
      const fieldOrder = [
        "name",
        "email",
        "phone_number",
        "department_id",
        "region_id",
      ];
      const firstInvalid = fieldOrder.find((field) => errors[field]);
      const element = document.getElementById(`om-field-${firstInvalid}`);
      if (element) element.focus();
      return;
    }

    const commonValues = {
      name: values.name.trim().replace(/\s+/g, " "),
      email: values.email.trim().toLowerCase(),
      phone_number: normalizePhoneDigits(values.phone_number),
      department_id: values.department_id,
      region_id: values.region_id,
    };

    await onSubmit(commonValues);
  }

  const assignmentScopeChanged =
    isEdit &&
    (values.department_id !== officer.department_id ||
      values.region_id !== officer.region_id) &&
    officer.assignedIds.length > 0;

  return (
    <ModalShell
      labelledBy="om-form-title"
      onClose={handleClose}
      className="om-modal-wide"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <h2 id="om-form-title">{isEdit ? `Edit officer ${officer.id}` : "Add Officer"}</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={handleClose}
          disabled={isSaving}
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
        {errorMessage && (
          <p className="om-form-alert" role="alert">
            {errorMessage}
          </p>
        )}
        {departmentLoadError && (
          <p className="om-form-alert" role="alert">
            {departmentLoadError}{" "}
            <button
              type="button"
              className="ad-link-btn"
              onClick={onRetryDepartments}
              disabled={isLoadingDepartments || isSaving}
            >
              Retry
            </button>
          </p>
        )}
        {regionLoadError && (
          <p className="om-form-alert" role="alert">
            {regionLoadError}{" "}
            <button
              type="button"
              className="ad-link-btn"
              onClick={onRetryRegions}
              disabled={isLoadingRegions || isSaving}
            >
              Retry
            </button>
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
            id="om-field-phone_number"
            label="Phone number"
            required
            error={showError("phone_number")}
            hint="10-digit Indian mobile number"
          >
            <input
              id="om-field-phone_number"
              className="om-input"
              type="tel"
              inputMode="numeric"
              value={values.phone_number}
              onChange={handlePhoneChange}
              onBlur={handleBlur("phone_number")}
              autoComplete="tel-national"
              maxLength={10}
              aria-required="true"
              aria-invalid={
                showError("phone_number") ? "true" : undefined
              }
              aria-describedby={describedBy(
                "om-field-phone_number",
                showError("phone_number"),
                "10-digit Indian mobile number"
              )}
            />
          </FormField>

          <FormField
            id="om-field-department_id"
            label="Department"
            required
            error={showError("department_id")}
            hint={
              isLoadingDepartments
                ? "Loading active departments..."
                : departments.length === 0 && !departmentLoadError
                  ? "No active departments are available."
                  : undefined
            }
          >
            <select
              id="om-field-department_id"
              className="om-input"
              value={values.department_id}
              onChange={handleChange("department_id")}
              onBlur={handleBlur("department_id")}
              disabled={isLoadingDepartments || departments.length === 0}
              aria-required="true"
              aria-invalid={showError("department_id") ? "true" : undefined}
              aria-describedby={describedBy(
                "om-field-department_id",
                showError("department_id"),
                isLoadingDepartments ||
                  (departments.length === 0 && !departmentLoadError)
                  ? "om-field-department_id-hint"
                  : undefined
              )}
            >
              <option value="">Select a department</option>
              {departments.map((department) => (
                <option
                  key={department.department_id}
                  value={department.department_id}
                >
                  {department.department_name}
                </option>
              ))}
            </select>
          </FormField>
          <FormField
            id="om-field-region_id"
            label="Region"
            required
            error={showError("region_id")}
            hint={
              isLoadingRegions
                ? "Loading active regions..."
                : activeRegions.length === 0 && !regionLoadError
                  ? "No active regions are available."
                  : undefined
            }
          >
            <select
              id="om-field-region_id"
              className="om-input"
              value={values.region_id}
              onChange={handleChange("region_id")}
              onBlur={handleBlur("region_id")}
              disabled={isLoadingRegions || activeRegions.length === 0}
              aria-required="true"
              aria-invalid={showError("region_id") ? "true" : undefined}
              aria-describedby={describedBy(
                "om-field-region_id",
                showError("region_id"),
                isLoadingRegions ||
                  (activeRegions.length === 0 && !regionLoadError)
                  ? "om-field-region_id-hint"
                  : undefined
              )}
            >
              <option value="">Select a region</option>
              {activeRegions.map((region) => (
                <option key={region.region_id} value={region.region_id}>
                  {region.region_name}
                </option>
              ))}
            </select>
          </FormField>
        </div>

        {assignmentScopeChanged && (
          <p className="om-form-note">
            This officer has {officer.assignedIds.length} open assigned complaints. Saving a new department or region will not silently transfer them; existing complaint assignments will remain unchanged.
          </p>
        )}

        <div className="ad-modal-actions om-form-actions">
          <button
            type="button"
            className="ad-secondary-btn"
            onClick={handleClose}
            disabled={isSaving}
          >
            Cancel
          </button>
          <button type="submit" className="ad-primary-btn" disabled={!canSubmit}>
            {isSaving
              ? isEdit
                ? "Saving..."
                : "Creating..."
              : isEdit
                ? "Save changes"
                : "Add officer"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function formatSetupExpiry(value) {
  if (typeof value !== "string") return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function OfficerCreationResultModal({
  officer,
  regionName,
  directoryRefreshError,
  onClose,
}) {
  const [copyMessage, setCopyMessage] = useState("");

  async function copyCredential(value, label) {
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard access is unavailable.");
      }
      await navigator.clipboard.writeText(value);
      setCopyMessage(`${label} copied.`);
    } catch {
      setCopyMessage(
        `Unable to copy the ${label.toLowerCase()}. Select and copy it manually.`
      );
    }
  }

  const expiresAt = formatSetupExpiry(officer.setup_code_expires_at);

  return (
    <ModalShell
      labelledBy="om-created-title"
      onClose={onClose}
      className="om-modal-wide"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <h2 id="om-created-title">Officer created</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          aria-label="Close officer credentials"
          data-autofocus
        >
          <X size={18} />
        </button>
      </div>

      <p className="om-created-note">
        Share these credentials securely. The setup code is shown only in this
        view and will not be available after you close it.
      </p>
      <p className="om-created-note">
        The Officer can set a password at{" "}
        <a href="/officer/setup">the Officer setup page</a>.
      </p>
      {directoryRefreshError && (
        <p className="om-form-alert" role="alert">
          {directoryRefreshError}
        </p>
      )}
      <p className="om-created-region">Assigned region: {regionName}</p>

      <dl className="om-created-credentials">
        <div>
          <dt>Officer ID</dt>
          <dd>{officer.officer_id}</dd>
          <button
            type="button"
            className="ad-secondary-btn om-copy-btn"
            onClick={() => copyCredential(officer.officer_id, "Officer ID")}
          >
            <Copy size={14} aria-hidden="true" /> Copy ID
          </button>
        </div>
        <div>
          <dt>One-time setup code</dt>
          <dd className="om-setup-code">{officer.setup_code}</dd>
          <button
            type="button"
            className="ad-secondary-btn om-copy-btn"
            onClick={() => copyCredential(officer.setup_code, "Setup code")}
          >
            <Copy size={14} aria-hidden="true" /> Copy setup code
          </button>
        </div>
      </dl>

      {expiresAt && (
        <p className="om-created-expiry">
          Setup code expires: <strong>{expiresAt}</strong>
        </p>
      )}
      {copyMessage && (
        <p className="om-copy-status" role="status" aria-live="polite">
          {copyMessage}
        </p>
      )}

      <div className="ad-modal-actions om-form-actions">
        <button type="button" className="ad-primary-btn" onClick={onClose}>
          Done
        </button>
      </div>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Officer details modal                                               */
/* ------------------------------------------------------------------ */

function OfficerDetailsModal({
  officer,
  regionName,
  isLoading,
  errorMessage,
  onRetry,
  onClose,
  onEdit,
  onToggleStatus,
}) {
  const complaints = useComplaints();
  const complaintsById = useMemo(
    () => new Map(complaints.map((complaint) => [complaint.id, complaint])),
    [complaints]
  );
  const assigned = officer.assignedIds.map((id) => complaintsById.get(id)).filter(Boolean);
  const pending = assigned.filter((c) => c.status === "Pending").length;
  const inProgress = assigned.filter((c) => c.status === "In Progress").length;
  const isActive = officer.isActive;
  const statusAction =
    officer.status === "Active"
      ? "Deactivate"
      : officer.status === "Inactive"
      ? "Activate"
    : "Awaiting setup";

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

      {isLoading ? (
        <div className="om-empty" role="status">
          <p>Loading officer details...</p>
        </div>
      ) : errorMessage ? (
        <div className="om-empty" role="alert">
          <h3>Unable to load officer details</h3>
          <p>{errorMessage}</p>
          <button type="button" className="ad-secondary-btn" onClick={onRetry}>
            Retry
          </button>
        </div>
      ) : (
      <>
      <dl className="ad-details">
        <div>
          <dt>Availability</dt>
          <dd>
            <span className={officerBadgeClass(officer.status)}>{officer.status}</span>
          </dd>
        </div>
        <div>
          <dt>Account status</dt>
          <dd>{officer.accountStatus}</dd>
        </div>
        <div>
          <dt>Department</dt>
          <dd>{officer.department}</dd>
        </div>
        <div><dt>Region</dt><dd>{regionName}</dd></div>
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
          <dt>Created</dt>
          <dd>{officer.createdAt}</dd>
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
                    {complaint.type} · {complaint.location}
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
          disabled={officer.status === "Pending setup"}
          title={
            officer.status === "Pending setup"
              ? "The Officer must complete account setup first."
              : undefined
          }
        >
          {statusAction}
        </button>
        <button type="button" className="ad-primary-btn" onClick={onClose}>
          Close
        </button>
      </div>
      </>
      )}
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* Officer availability confirmation modal                             */
/* ------------------------------------------------------------------ */

function OfficerStatusModal({
  officer,
  targetIsActive,
  errorMessage,
  isSaving,
  onCancel,
  onConfirm,
}) {
  const count = officer.assignedIds.length;
  const action = targetIsActive ? "Activate" : "Deactivate";
  return (
    <ModalShell labelledBy="om-confirm-title" onClose={onCancel}>
      <div className="ad-modal-head">
        <h2 id="om-confirm-title">{action} officer?</h2>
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
        <strong>{officer.name}</strong> ({officer.id}) will be marked{" "}
        {targetIsActive ? "active and available for new assignments" : "inactive"}.
        {!targetIsActive && count > 0
          ? ` They currently have ${count} assigned complaints. Those assignments will remain unchanged.`
          : !targetIsActive
            ? " They have no assigned complaints."
            : ""}
      </p>

      {errorMessage && (
        <p className="om-form-alert" role="alert">
          {errorMessage}
        </p>
      )}
      <div className="ad-modal-actions">
        <button
          type="button"
          className="ad-secondary-btn"
          onClick={onCancel}
          disabled={isSaving}
          data-autofocus
        >
          Cancel
        </button>
        <button
          type="button"
          className={targetIsActive ? "ad-primary-btn" : "om-danger-btn"}
          onClick={onConfirm}
          disabled={isSaving}
        >
          {isSaving ? "Saving..." : action}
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
  const [activeDepartments, setActiveDepartments] = useState([]);
  const [regions, setRegions] = useState([]);
  const [isLoadingDepartments, setIsLoadingDepartments] = useState(false);
  const [departmentLoadError, setDepartmentLoadError] = useState("");
  const [isLoadingRegions, setIsLoadingRegions] = useState(false);
  const [regionLoadError, setRegionLoadError] = useState("");
  const [isLoadingOfficers, setIsLoadingOfficers] = useState(true);
  const [officerLoadError, setOfficerLoadError] = useState("");
  const [isCreatingOfficer, setIsCreatingOfficer] = useState(false);
  const [isSavingOfficer, setIsSavingOfficer] = useState(false);
  const [creationError, setCreationError] = useState("");
  const [creationRefreshError, setCreationRefreshError] = useState("");
  const [officerEditError, setOfficerEditError] = useState("");
  const [officerStatusError, setOfficerStatusError] = useState("");
  const [officerDetails, setOfficerDetails] = useState(null);
  const [isLoadingOfficerDetails, setIsLoadingOfficerDetails] = useState(false);
  const [officerDetailsError, setOfficerDetailsError] = useState("");
  const detailRequestId = useRef(0);
  const [createdOfficer, setCreatedOfficer] = useState(null);
  const [statusUpdatingId, setStatusUpdatingId] = useState(null);

  // Keep the complaint store synchronized from the database-backed directory.
  const officers = useOfficers();
  const complaints = useComplaints();
  const setOfficers = setSharedOfficers;
  const urgentComplaints = useUrgentComplaints();
  const refreshAdminData = useRefreshAdminComplaintData();

  const [searchText, setSearchText] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [regionFilter, setRegionFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");

  const departmentOptions = useMemo(
    () => [...new Set([
      ...officers.map((officer) => officer.department),
      ...complaints.map((complaint) => {
        const department = getComplaintDepartment(complaint);
        return department === UNASSIGNED_DEPARTMENT ? "" : department;
      }),
    ].filter(Boolean))].sort(),
    [officers, complaints]
  );
  const regionOptions = useMemo(
    () => [...new Set([
      ...regions.map((region) => region.region_name),
      ...officers.map((officer) => getOfficerRegionName(officer, regions)),
      ...complaints.map((complaint) => complaint.region || complaint.location),
    ].filter(Boolean))].sort(),
    [officers, complaints, regions]
  );
  const activeRegions = useMemo(
    () =>
      regions.filter(
        (region) =>
          region.status === "active" &&
          typeof region.region_id === "string" &&
          typeof region.region_name === "string"
      ),
    [regions]
  );

  // modal: null | { type: "details" | "add" | "edit" | "status", officerId?: string }
  const [modal, setModal] = useState(null);

  const loadActiveDepartments = useCallback(async () => {
    setIsLoadingDepartments(true);
    setDepartmentLoadError("");

    try {
      const records = await getDepartments();
      if (!Array.isArray(records)) {
        throw new Error("The department service returned an invalid response.");
      }
      setActiveDepartments(
        records.filter(
          (department) =>
            department.status === "active" &&
            typeof department.department_id === "string"
        )
      );
    } catch (error) {
      setDepartmentLoadError(
        error instanceof Error
          ? error.message
          : "Unable to load active departments. Please try again."
      );
    } finally {
      setIsLoadingDepartments(false);
    }
  }, []);

  const fetchRegions = useCallback(async () => {
    const records = await getRegions();
    if (!Array.isArray(records)) {
      throw new Error("The region service returned an invalid response.");
    }
    return records;
  }, []);

  const loadRegions = useCallback(async () => {
    setIsLoadingRegions(true);
    setRegionLoadError("");

    try {
      setRegions(await fetchRegions());
    } catch (error) {
      setRegionLoadError(
        error instanceof Error
          ? error.message
          : "Unable to load regions. Please try again."
      );
    } finally {
      setIsLoadingRegions(false);
    }
  }, [fetchRegions]);

  const fetchOfficers = useCallback(async () => {
    const records = await getOfficers();
    return records.map(formatOfficerRecord);
  }, []);

  const loadOfficers = useCallback(async () => {
    setIsLoadingOfficers(true);
    setOfficerLoadError("");

    try {
      const records = await fetchOfficers();
      setOfficers(records);
      return records;
    } catch (error) {
      setOfficerLoadError(
        error instanceof Error
          ? error.message
          : "Unable to load officers. Please try again."
      );
      throw error;
    } finally {
      setIsLoadingOfficers(false);
    }
  }, [fetchOfficers, setOfficers]);

  /* ---------- Derived data ---------- */

  const stats = useMemo(() => {
    const active = officers.filter((o) => o.status === "Active").length;
    const inactive = officers.filter((o) => o.status === "Inactive").length;
    const assigned = officers.reduce((sum, o) => sum + o.assignedIds.length, 0);
    return {
      total: officers.length,
      active,
      inactive,
      assigned,
    };
  }, [officers]);

  const officerStatusOptions = useMemo(
    () =>
      [...new Set(
        officers.flatMap((officer) => [
          officer.status,
          officer.accountStatus,
        ]).filter(
          (status) => typeof status === "string" && status.trim() !== ""
        )
      )].sort(),
    [officers]
  );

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
        getOfficerRegionName(officer, regions).toLowerCase().includes(query) ||
        (compactQuery !== "" && officer.phone.replace(/\s/g, "").includes(compactQuery));
      const matchesDepartment =
        departmentFilter === "All" || officer.department === departmentFilter;
      const matchesRegion =
        regionFilter === "All" ||
        getOfficerRegionName(officer, regions) === regionFilter;
      const matchesStatus =
        statusFilter === "All" ||
        (statusFilter === "Active" || statusFilter === "Inactive"
          ? officer.status === statusFilter
          : officer.accountStatus === statusFilter);
      return matchesSearch && matchesDepartment && matchesRegion && matchesStatus;
    });
  }, [officers, searchText, departmentFilter, regionFilter, statusFilter, regions]);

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

  useEffect(() => {
    let isMounted = true;

    fetchRegions()
      .then((records) => {
        if (isMounted) setRegions(records);
      })
      .catch((error) => {
        if (isMounted) {
          setRegionLoadError(
            error instanceof Error
              ? error.message
              : "Unable to load regions. Please try again."
          );
        }
      });

    return () => {
      isMounted = false;
    };
  }, [fetchRegions]);

  useEffect(() => {
    let isMounted = true;

    fetchOfficers()
      .then((records) => {
        if (isMounted) setOfficers(records);
      })
      .catch((error) => {
        if (isMounted) {
          setOfficerLoadError(
            error instanceof Error
              ? error.message
              : "Unable to load officers. Please try again."
          );
        }
      })
      .finally(() => {
        if (isMounted) setIsLoadingOfficers(false);
      });

    return () => {
      isMounted = false;
    };
  }, [fetchOfficers, setOfficers]);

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

  function openAddOfficer() {
    setCreationError("");
    setModal({ type: "add" });
    void loadActiveDepartments();
    void loadRegions();
  }

  async function handleAddOfficer(values) {
    if (isCreatingOfficer) return;
    setCreationError("");
    setCreationRefreshError("");
    setIsCreatingOfficer(true);

    try {
      const created = await createOfficer({
        name: values.name,
        email: values.email,
        phone_number: values.phone_number,
        department_id: values.department_id,
        region_id: values.region_id,
      });
      setCreatedOfficer(created);
      setNotice("");
      setModal({ type: "created" });

      try {
        const refreshedOfficers = await loadOfficers();
        if (refreshedOfficers.some((officer) => officer.id === created.officer_id)) {
          setNotice("Officer created and directory refreshed.");
        } else {
          setCreationRefreshError(
            "The officer was created, but was not present in the refreshed directory. Refresh the directory before continuing."
          );
        }
      } catch {
        setCreationRefreshError(
          "The officer was created, but the directory could not be refreshed. Close this dialog and retry the directory load."
        );
      }
    } catch (error) {
      setCreationError(
        error instanceof Error
          ? error.message
          : "Unable to create the officer. Please try again."
      );
    } finally {
      setIsCreatingOfficer(false);
    }
  }

  function closeCreatedOfficer() {
    setCreatedOfficer(null);
    setCreationRefreshError("");
    setModal(null);
  }

  async function loadOfficerDetails(officerId) {
    const requestId = ++detailRequestId.current;
    setOfficerDetails(null);
    setOfficerDetailsError("");
    setIsLoadingOfficerDetails(true);
    try {
      const record = await getOfficer(officerId);
      if (requestId === detailRequestId.current) {
        setOfficerDetails(formatOfficerRecord(record));
      }
    } catch (error) {
      if (requestId === detailRequestId.current) {
        setOfficerDetailsError(
          error instanceof Error
            ? error.message
            : "Unable to load officer details. Please try again."
        );
      }
    } finally {
      if (requestId === detailRequestId.current) {
        setIsLoadingOfficerDetails(false);
      }
    }
  }

  function openOfficerDetails(officer) {
    setModal({ type: "details", officerId: officer.id });
    void loadOfficerDetails(officer.id);
  }

  function handleEditOfficer(officer = activeOfficer) {
    if (!officer) return;
    setOfficerEditError("");
    setModal({ type: "edit", officerId: officer.id });
    void loadActiveDepartments();
    void loadRegions();
  }

  async function handleUpdateOfficer(values) {
    if (!activeOfficer || isSavingOfficer) return;
    setOfficerEditError("");
    setIsSavingOfficer(true);
    try {
      await updateOfficer(activeOfficer.id, values);
      setModal(null);
      try {
        await loadOfficers();
        setNotice("Officer details updated and directory refreshed.");
      } catch {
        setNotice(
          "Officer details were updated, but the directory could not be refreshed. Retry loading the directory."
        );
      }
    } catch (error) {
      setOfficerEditError(
        error instanceof Error
          ? error.message
          : "Unable to update the officer. Please try again."
      );
    } finally {
      setIsSavingOfficer(false);
    }
  }

  async function saveOfficerStatus(officer, status) {
    setStatusUpdatingId(officer.id);
    setOfficerLoadError("");
    try {
      await updateOfficerStatus(officer.id, status);
      await Promise.all([loadOfficers(), refreshAdminData()]);
      setNotice(
        `${officer.name} is now ${status === "active" ? "active" : "inactive"}.`
      );
      setModal(null);
    } catch (error) {
      setOfficerLoadError(
        error instanceof Error
          ? error.message
          : "Unable to update Officer status. Please try again."
      );
    } finally {
      setStatusUpdatingId(null);
    }
  }

  function handleToggleStatus(officer) {
    setOfficerStatusError("");
    setModal({
      type: "status",
      officerId: officer.id,
      targetIsActive: !officer.isActive,
    });
  }

  async function handleConfirmStatusChange() {
    if (!activeOfficer || isSavingOfficer) return;
    setOfficerStatusError("");
    setIsSavingOfficer(true);
    try {
      await updateOfficerAvailability(
        activeOfficer.id,
        modal.targetIsActive
      );
      setModal(null);
      try {
        await loadOfficers();
        setNotice(
          `Officer ${modal.targetIsActive ? "activated" : "deactivated"} and directory refreshed.`
        );
      } catch {
        setNotice(
          `Officer ${modal.targetIsActive ? "activated" : "deactivated"}, but the directory could not be refreshed. Retry loading the directory.`
        );
      }
    } catch (error) {
      setOfficerStatusError(
        error instanceof Error
          ? error.message
          : "Unable to change officer availability. Please try again."
      );
    } finally {
      setIsSavingOfficer(false);
    }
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
              </div>
              <button
                type="button"
                className="ad-primary-btn om-add-btn"
                onClick={openAddOfficer}
              >
                <UserPlus size={15} aria-hidden="true" /> Add Officer
              </button>
            </div>
            <p className="om-demo-note">
              Officer availability and account setup status are managed separately.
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
                  {regionOptions.map((region) => <option key={region} value={region}>{region}</option>)}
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
                  {departmentOptions.map((department) => (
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
                  {officerStatusOptions.map((status) => (
                    <option key={status} value={status}>{status}</option>
                  ))}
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
              {isLoadingOfficers
                ? "Loading officers..."
                : officerLoadError
                ? "Unable to load officers"
                : filteredOfficers.length === 0
                ? "No officers found"
                : `Showing ${filteredOfficers.length} of ${officers.length} officers${
                    filtersActive ? " (filtered)" : ""
                  }`}
            </p>

            {isLoadingOfficers ? (
              <div className="om-empty" role="status">
                <p>Loading officer records...</p>
              </div>
            ) : officerLoadError ? (
              <div className="om-empty" role="alert">
                <h3>Unable to load officers</h3>
                <p>{officerLoadError}</p>
                <button
                  type="button"
                  className="ad-secondary-btn"
                  onClick={() => void loadOfficers().catch(() => {})}
                >
                  Retry
                </button>
              </div>
            ) : filteredOfficers.length === 0 ? (
              <div className="om-empty">
                <Users size={28} aria-hidden="true" />
                <h3>No officers found</h3>
                <p>
                  {officers.length === 0
                    ? "No officer records are available yet."
                    : searchText.trim() !== ""
                    ? `Nothing matches “${searchText.trim()}” with the current filters.`
                    : "No officers match the selected filters."}{" "}
                  {officers.length > 0 && "Try a different search or clear the filters."}
                </p>
                <button type="button" className="ad-secondary-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            ) : (
              <ul className="om-grid">
                {filteredOfficers.map((officer) => {
                  const isActive = officer.isActive;
                  const statusAction = isActive ? "Deactivate" : "Activate";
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
                          <li>
                            <MapPin size={14} aria-hidden="true" />
                            <span className="om-sr-only">Region: </span>
                            {getOfficerRegionName(officer, regions)}
                          </li>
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
                            onClick={() => openOfficerDetails(officer)}
                            aria-label={`View details for ${officer.name}`}
                          >
                            <Eye size={13} aria-hidden="true" /> View
                          </button>
                          <button
                            type="button"
                            className="ad-view-btn"
                            onClick={() => handleEditOfficer(officer)}
                            aria-label={`Edit ${officer.name}`}
                          >
                            <Pencil size={13} aria-hidden="true" /> Edit
                          </button>
                          <button
                            type="button"
                            className={`ad-view-btn ${isActive ? "om-btn-warn" : ""}`}
                            onClick={() => handleToggleStatus(officer)}
                            disabled={
                              officer.status === "Pending setup" ||
                              statusUpdatingId === officer.id
                            }
                            aria-label={`${statusAction} for ${officer.name}`}
                          >
                            <Power size={13} aria-hidden="true" />{" "}
                            {statusUpdatingId === officer.id
                              ? "Updating..."
                              : statusAction}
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
          departments={activeDepartments}
          activeRegions={activeRegions}
          isLoadingDepartments={isLoadingDepartments}
          departmentLoadError={departmentLoadError}
          onRetryDepartments={loadActiveDepartments}
          isLoadingRegions={isLoadingRegions}
          regionLoadError={regionLoadError}
          onRetryRegions={loadRegions}
          isSaving={isCreatingOfficer}
          errorMessage={creationError}
          onSubmit={handleAddOfficer}
          onClose={() => setModal(null)}
        />
      )}

      {modal && modal.type === "created" && createdOfficer && (
        <OfficerCreationResultModal
          officer={createdOfficer}
          regionName={getOfficerRegionName(createdOfficer, regions)}
          directoryRefreshError={creationRefreshError}
          onClose={closeCreatedOfficer}
        />
      )}

      {modal && modal.type === "edit" && activeOfficer && (
        <OfficerFormModal
          key={`edit-${activeOfficer.id}`}
          mode="edit"
          officer={activeOfficer}
          officers={officers}
          departments={activeDepartments}
          activeRegions={activeRegions}
          isLoadingDepartments={isLoadingDepartments}
          departmentLoadError={departmentLoadError}
          onRetryDepartments={loadActiveDepartments}
          isLoadingRegions={isLoadingRegions}
          regionLoadError={regionLoadError}
          onRetryRegions={loadRegions}
          isSaving={isSavingOfficer}
          errorMessage={officerEditError}
          onSubmit={handleUpdateOfficer}
          onClose={() => setModal(null)}
        />
      )}

      {modal && modal.type === "details" && activeOfficer && (
        <OfficerDetailsModal
          key={`details-${activeOfficer.id}`}
          officer={{
            ...activeOfficer,
            ...(officerDetails || {}),
            assignedIds: activeOfficer.assignedIds,
          }}
          regionName={getOfficerRegionName(
            { ...activeOfficer, ...(officerDetails || {}) },
            regions
          )}
          isLoading={isLoadingOfficerDetails}
          errorMessage={officerDetailsError}
          onRetry={() => void loadOfficerDetails(activeOfficer.id)}
          onClose={() => setModal(null)}
          onEdit={() => handleEditOfficer(activeOfficer)}
          onToggleStatus={() => handleToggleStatus(activeOfficer)}
        />
      )}

      {modal && modal.type === "status" && activeOfficer && (
        <OfficerStatusModal
          key={`status-${activeOfficer.id}`}
          officer={activeOfficer}
          targetIsActive={modal.targetIsActive}
          errorMessage={officerStatusError}
          isSaving={isSavingOfficer}
          onCancel={() => setModal(null)}
          onConfirm={handleConfirmStatusChange}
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
