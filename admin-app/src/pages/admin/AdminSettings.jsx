import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, buttons, modal */
import "./AdminSettings.css";
import { useEffect, useState } from "react";
import { Bell, Eye, EyeOff, Info, LayoutDashboard, ShieldCheck, User, X } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ModalShell from "../../components/ModalShell";
import { useUrgentComplaints } from "../../data/complaintStore";
import {
  ADMIN_ROLE,
  LANDING_OPTIONS,
  NAME_PATTERN,
  ROWS_PER_PAGE_OPTIONS,
  collapseSpaces,
  createDefaultSettings,
  formatPhone,
  isValidEmail,
  isValidPhone,
  resetAllSettings,
  resetSection,
  saveSection,
  useSettings,
} from "../../data/settingsStore";

/* ------------------------------------------------------------------ */
/* Constants and helpers                                               */
/* ------------------------------------------------------------------ */

const TABS = [
  { key: "profile", label: "Profile", icon: User },
  { key: "security", label: "Security", icon: ShieldCheck },
  { key: "notifications", label: "Notifications", icon: Bell },
  { key: "dashboard", label: "Dashboard Preferences", icon: LayoutDashboard },
  { key: "about", label: "About", icon: Info },
];

const NOTIFICATION_ITEMS = [
  {
    key: "highPriorityAlerts",
    label: "High-priority complaint alerts",
    description: "Show Pending complaints with High priority in the bell at the top of every admin page.",
  },
  {
    key: "assignmentUpdates",
    label: "Assignment updates",
    description:
      "List officer assignments and reassignments made in this browser session in the header bell.",
  },
  {
    key: "statusUpdates",
    label: "Status updates",
    description: "List complaint status changes made in this browser session in the header bell.",
  },
];

const PASSWORD_MAX = 64;

const PASSWORD_RULES = [
  { id: "length", label: "At least 8 characters", test: (value) => value.length >= 8 },
  { id: "upper", label: "One uppercase letter", test: (value) => /[A-Z]/.test(value) },
  { id: "lower", label: "One lowercase letter", test: (value) => /[a-z]/.test(value) },
  { id: "number", label: "One number", test: (value) => /\d/.test(value) },
  { id: "special", label: "One special character", test: (value) => /[^A-Za-z0-9\s]/.test(value) },
];

function describedBy(id, error, hint) {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}

function validateProfile(values) {
  const errors = {};

  const name = collapseSpaces(values.name);
  if (!name) errors.name = "Enter your name.";
  else if (name.length < 2) errors.name = "Name must be at least 2 characters.";
  else if (name.length > 60) errors.name = "Name must be 60 characters or fewer.";
  else if (!NAME_PATTERN.test(name)) {
    errors.name = "Use letters, spaces, dots, hyphens and apostrophes only.";
  }

  const email = values.email.trim();
  if (!email) errors.email = "Enter an email address.";
  else if (!isValidEmail(email)) errors.email = "Enter a valid email address, for example name@example.com.";

  const phone = values.phone.trim();
  if (phone && !isValidPhone(phone)) {
    errors.phone = "Enter a valid 10-digit mobile number, or leave this blank.";
  }

  return errors;
}

function validatePassword({ current, next, confirm }) {
  const errors = {};

  if (!current) errors.current = "Enter your current password.";

  if (!next) errors.next = "Enter a new password.";
  else if (next.length > PASSWORD_MAX) errors.next = `Use ${PASSWORD_MAX} characters or fewer.`;
  else if (!PASSWORD_RULES.every((rule) => rule.test(next))) {
    errors.next = "The new password does not meet all of the requirements below.";
  } else if (current && next === current) {
    errors.next = "The new password must be different from the current password.";
  }

  if (!confirm) errors.confirm = "Confirm the new password.";
  else if (next && confirm !== next) errors.confirm = "The passwords do not match.";

  return errors;
}

/* ------------------------------------------------------------------ */
/* Small shared pieces                                                 */
/* ------------------------------------------------------------------ */

function FormField({ id, label, required, error, hint, children }) {
  return (
    <div className="st-field">
      <label htmlFor={id}>
        {label}
        {required && (
          <span className="st-required" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </label>
      {children}
      {error ? (
        <p className="st-error" id={`${id}-error`}>
          {error}
        </p>
      ) : (
        hint && (
          <p className="st-hint" id={`${id}-hint`}>
            {hint}
          </p>
        )
      )}
    </div>
  );
}

function PasswordField({ id, label, value, onChange, onBlur, error, hint, autoComplete, shown, onToggle }) {
  return (
    <FormField id={id} label={label} required error={error} hint={hint}>
      <div className="st-password">
        <input
          id={id}
          className="st-input"
          type={shown ? "text" : "password"}
          value={value}
          onChange={onChange}
          onBlur={onBlur}
          autoComplete={autoComplete}
          maxLength={PASSWORD_MAX + 20}
          aria-required="true"
          aria-invalid={error ? "true" : undefined}
          aria-describedby={describedBy(id, error, hint)}
        />
        <button
          type="button"
          className="st-eye"
          onClick={onToggle}
          aria-label={`${shown ? "Hide" : "Show"} ${label.toLowerCase()}`}
          aria-pressed={shown}
        >
          {shown ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
        </button>
      </div>
    </FormField>
  );
}

function LocalNote({ children }) {
  return (
    <p className="st-local-note">
      <span className="ad-sim-tag">Local demo setting</span> {children}
    </p>
  );
}

function SectionHead({ id, title, subtitle }) {
  return (
    <div className="st-section-head">
      <h2 id={id}>{title}</h2>
      {subtitle && <p>{subtitle}</p>}
    </div>
  );
}

function ConfirmModal({ id, title, children, confirmLabel, onConfirm, onCancel }) {
  return (
    <ModalShell labelledBy={id} onClose={onCancel}>
      <div className="ad-modal-head">
        <h2 id={id}>{title}</h2>
        <button type="button" className="ad-icon-btn" onClick={onCancel} aria-label="Close confirmation">
          <X size={18} />
        </button>
      </div>
      <div className="st-confirm-text">{children}</div>
      <div className="ad-modal-actions">
        <button type="button" className="ad-secondary-btn" onClick={onCancel} data-autofocus>
          Cancel
        </button>
        <button type="button" className="st-danger-btn" onClick={onConfirm}>
          {confirmLabel}
        </button>
      </div>
    </ModalShell>
  );
}

/* ------------------------------------------------------------------ */
/* A. Profile                                                          */
/* ------------------------------------------------------------------ */

function ProfileSection({ profile, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [values, setValues] = useState(profile);
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);

  const shown = editing ? values : profile;
  const errors = validateProfile(values);
  const hasErrors = Object.keys(errors).length > 0;

  function showError(field) {
    return editing && (touched[field] || submitted) ? errors[field] : undefined;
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

  function startEdit() {
    setValues(profile);
    setTouched({});
    setSubmitted(false);
    setEditing(true);
  }

  function cancel() {
    setEditing(false);
    setTouched({});
    setSubmitted(false);
  }

  function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);

    if (hasErrors) {
      const first = ["name", "email", "phone"].find((field) => errors[field]);
      const element = document.getElementById(`st-${first}`);
      if (element) element.focus();
      return;
    }

    const result = saveSection("profile", {
      name: collapseSpaces(values.name),
      email: values.email.trim().toLowerCase(),
      phone: values.phone.trim() ? formatPhone(values.phone) : "",
    });
    setEditing(false);
    onSaved(
      result.persisted
        ? "Profile saved in this browser."
        : "Profile updated for this session only. Browser storage is unavailable, so it will be lost on refresh."
    );
  }

  return (
    <section aria-labelledby="st-profile-title">
      <SectionHead
        id="st-profile-title"
        title="Administrator Profile"
        subtitle="How you appear in the CivicConnect admin area."
      />
      <LocalNote>
        Saved in this browser only. The demo has no sign-in service, so this is not an account record on a
        server.
      </LocalNote>

      <form onSubmit={handleSubmit} noValidate>
        {editing && submitted && hasErrors && (
          <p className="st-form-alert" role="alert">
            Please fix the highlighted fields before saving.
          </p>
        )}

        <div className="st-form-grid">
          <FormField id="st-name" label="Name" required error={showError("name")}>
            <input
              id="st-name"
              className="st-input"
              type="text"
              value={shown.name}
              onChange={handleChange("name")}
              onBlur={handleBlur("name")}
              disabled={!editing}
              maxLength={60}
              autoComplete="name"
              aria-required="true"
              aria-invalid={showError("name") ? "true" : undefined}
              aria-describedby={describedBy("st-name", showError("name"))}
            />
          </FormField>

          <FormField
            id="st-role"
            label="Role"
            hint="Assigned by the system. It cannot be changed here."
          >
            <input id="st-role" className="st-input" type="text" value={ADMIN_ROLE} disabled aria-describedby="st-role-hint" />
          </FormField>

          <FormField id="st-email" label="Email" required error={showError("email")}>
            <input
              id="st-email"
              className="st-input"
              type="email"
              value={shown.email}
              onChange={handleChange("email")}
              onBlur={handleBlur("email")}
              disabled={!editing}
              placeholder={editing ? "name@example.com" : "Not set"}
              maxLength={254}
              autoComplete="email"
              aria-required="true"
              aria-invalid={showError("email") ? "true" : undefined}
              aria-describedby={describedBy("st-email", showError("email"))}
            />
          </FormField>

          <FormField
            id="st-phone"
            label="Contact number"
            error={showError("phone")}
            hint="Optional. 10-digit mobile number."
          >
            <input
              id="st-phone"
              className="st-input"
              type="tel"
              value={shown.phone}
              onChange={handleChange("phone")}
              onBlur={handleBlur("phone")}
              disabled={!editing}
              placeholder={editing ? "98450 12345" : "Not set"}
              autoComplete="tel"
              aria-invalid={showError("phone") ? "true" : undefined}
              aria-describedby={describedBy("st-phone", showError("phone"), "Optional. 10-digit mobile number.")}
            />
          </FormField>
        </div>

        <div className="ad-modal-actions st-actions">
          {editing ? (
            <>
              <button type="button" className="ad-secondary-btn" onClick={cancel}>
                Cancel
              </button>
              <button type="submit" className="ad-primary-btn">
                Save Changes
              </button>
            </>
          ) : (
            <button type="button" className="ad-primary-btn" onClick={startEdit}>
              Edit Profile
            </button>
          )}
        </div>
      </form>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* B. Security                                                         */
/* ------------------------------------------------------------------ */

function SecuritySection() {
  const [values, setValues] = useState({ current: "", next: "", confirm: "" });
  const [shown, setShown] = useState({ current: false, next: false, confirm: false });
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const [checked, setChecked] = useState(false);

  const errors = validatePassword(values);
  const hasErrors = Object.keys(errors).length > 0;

  function showError(field) {
    return touched[field] || submitted ? errors[field] : undefined;
  }

  function handleChange(field) {
    return (event) => {
      const { value } = event.target;
      setValues((current) => ({ ...current, [field]: value }));
      setChecked(false);
    };
  }

  function handleBlur(field) {
    return () => setTouched((current) => ({ ...current, [field]: true }));
  }

  function toggle(field) {
    return () => setShown((current) => ({ ...current, [field]: !current[field] }));
  }

  function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);
    setChecked(false);

    if (hasErrors) {
      const first = ["current", "next", "confirm"].find((field) => errors[field]);
      const ids = { current: "st-current-password", next: "st-new-password", confirm: "st-confirm-password" };
      const element = document.getElementById(ids[first]);
      if (element) element.focus();
      return;
    }

    /* No backend: nothing is sent, changed or stored. The typed values are
       cleared straight away and never leave this component's memory. */
    setValues({ current: "", next: "", confirm: "" });
    setShown({ current: false, next: false, confirm: false });
    setTouched({});
    setSubmitted(false);
    setChecked(true);
  }

  return (
    <section aria-labelledby="st-security-title">
      <SectionHead
        id="st-security-title"
        title="Security"
        subtitle="Check a new password against the password rules."
      />

      <p className="st-note st-note-warn">
        <strong>Passwords cannot be changed in this demo.</strong> There is no authentication backend yet,
        so the current password cannot be verified and no account is updated. Changing a real password
        needs a backend endpoint (for example in the FastAPI service). Nothing you type here is sent,
        saved or kept.
      </p>

      {checked && (
        <p className="st-note st-note-info" role="status">
          <strong>Your entries passed the checks, but no password was changed.</strong> The fields were
          cleared. This is validation only until backend authentication is connected.
        </p>
      )}

      <form onSubmit={handleSubmit} noValidate>
        {submitted && hasErrors && (
          <p className="st-form-alert" role="alert">
            Please fix the highlighted fields.
          </p>
        )}

        <div className="st-form-stack">
          <PasswordField
            id="st-current-password"
            label="Current password"
            value={values.current}
            onChange={handleChange("current")}
            onBlur={handleBlur("current")}
            error={showError("current")}
            autoComplete="current-password"
            shown={shown.current}
            onToggle={toggle("current")}
          />
          <PasswordField
            id="st-new-password"
            label="New password"
            value={values.next}
            onChange={handleChange("next")}
            onBlur={handleBlur("next")}
            error={showError("next")}
            autoComplete="new-password"
            shown={shown.next}
            onToggle={toggle("next")}
          />

          <ul className="st-rules" aria-label="Password requirements">
            {PASSWORD_RULES.map((rule) => {
              const ok = rule.test(values.next);
              return (
                <li key={rule.id} className={ok ? "st-rule st-rule-ok" : "st-rule"}>
                  <span aria-hidden="true">{ok ? "âœ“" : "â€¢"}</span> {rule.label}
                  <span className="st-sr-only">{ok ? " (met)" : " (not met)"}</span>
                </li>
              );
            })}
          </ul>

          <PasswordField
            id="st-confirm-password"
            label="Confirm new password"
            value={values.confirm}
            onChange={handleChange("confirm")}
            onBlur={handleBlur("confirm")}
            error={showError("confirm")}
            autoComplete="new-password"
            shown={shown.confirm}
            onToggle={toggle("confirm")}
          />
        </div>

        <div className="ad-modal-actions st-actions">
          <button type="submit" className="ad-primary-btn">
            Check password
          </button>
        </div>
      </form>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* C. Notifications                                                    */
/* ------------------------------------------------------------------ */

function NotificationsSection({ saved, onSaved, onRequestReset }) {
  const [draft, setDraft] = useState(saved);
  const dirty = NOTIFICATION_ITEMS.some((item) => draft[item.key] !== saved[item.key]);

  function handleSave(event) {
    event.preventDefault();
    const result = saveSection("notifications", draft);
    onSaved(
      result.persisted
        ? "Notification preferences saved in this browser."
        : "Notification preferences applied for this session only. Browser storage is unavailable."
    );
  }

  return (
    <section aria-labelledby="st-notify-title">
      <SectionHead
        id="st-notify-title"
        title="Notification Preferences"
        subtitle="Choose what appears in the bell at the top of the admin pages."
      />
      <LocalNote>
        Saved in this browser only. Email, SMS and push delivery need a backend and are not available.
      </LocalNote>

      <form onSubmit={handleSave}>
        <ul className="st-switch-list">
          {NOTIFICATION_ITEMS.map((item) => (
            <li key={item.key}>
              <div className="st-switch-row">
                <span className="st-switch-text">
                  <strong id={`st-sw-${item.key}-label`}>{item.label}</strong>
                  <small id={`st-sw-${item.key}-desc`}>{item.description}</small>
                </span>
                <input
                  type="checkbox"
                  role="switch"
                  className="st-switch"
                  checked={draft[item.key]}
                  onChange={(event) => setDraft((current) => ({ ...current, [item.key]: event.target.checked }))}
                  aria-labelledby={`st-sw-${item.key}-label`}
                  aria-describedby={`st-sw-${item.key}-desc`}
                />
              </div>
            </li>
          ))}
          <li>
            <div className="st-switch-row st-switch-row-off">
              <span className="st-switch-text">
                <strong id="st-sw-new-label">
                  New complaint notifications <span className="st-tag">Needs backend</span>
                </strong>
                <small id="st-sw-new-desc">
                  Complaints are fixed sample data in this demo, so nothing new can arrive. This switch will
                  be enabled when complaints come from the backend.
                </small>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="st-switch"
                checked={false}
                disabled
                readOnly
                aria-labelledby="st-sw-new-label"
                aria-describedby="st-sw-new-desc"
              />
            </div>
          </li>
        </ul>

        <div className="ad-modal-actions st-actions">
          <button type="button" className="ad-link-btn st-reset" onClick={onRequestReset}>
            Reset to defaults
          </button>
          <button type="button" className="ad-secondary-btn" onClick={() => setDraft(saved)} disabled={!dirty}>
            Discard changes
          </button>
          <button type="submit" className="ad-primary-btn" disabled={!dirty}>
            Save Changes
          </button>
        </div>
      </form>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* D. Dashboard preferences                                            */
/* ------------------------------------------------------------------ */

function DashboardSection({ saved, onSaved, onRequestReset }) {
  const [draft, setDraft] = useState(saved);
  const dirty =
    draft.landingPage !== saved.landingPage ||
    draft.rowsPerPage !== saved.rowsPerPage ||
    draft.density !== saved.density;

  function handleSave(event) {
    event.preventDefault();
    const result = saveSection("dashboard", draft);
    onSaved(
      result.persisted
        ? "Dashboard preferences saved in this browser."
        : "Dashboard preferences applied for this session only. Browser storage is unavailable."
    );
  }

  return (
    <section aria-labelledby="st-dash-title">
      <SectionHead
        id="st-dash-title"
        title="Dashboard Preferences"
        subtitle="Choose how the admin pages open and how tables look."
      />
      <LocalNote>Saved in this browser only.</LocalNote>

      <form onSubmit={handleSave}>
        <div className="st-form-stack">
          <FormField
            id="st-landing"
            label="Default landing page"
            hint="Opens right after you log in. Clicking Dashboard in the sidebar still opens the dashboard."
          >
            <select
              id="st-landing"
              className="st-input"
              value={draft.landingPage}
              onChange={(event) => setDraft((current) => ({ ...current, landingPage: event.target.value }))}
              aria-describedby="st-landing-hint"
            >
              {LANDING_OPTIONS.map((option) => (
                <option key={option.path} value={option.path}>
                  {option.label}
                </option>
              ))}
            </select>
          </FormField>

          <FormField
            id="st-rows"
            label="Table rows per page"
            hint="Starting page size for All Complaints and Assignment & Tracking. You can still change it on each page."
          >
            <select
              id="st-rows"
              className="st-input"
              value={draft.rowsPerPage}
              onChange={(event) =>
                setDraft((current) => ({ ...current, rowsPerPage: Number(event.target.value) }))
              }
              aria-describedby="st-rows-hint"
            >
              {ROWS_PER_PAGE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size} rows
                </option>
              ))}
            </select>
          </FormField>

          <fieldset className="st-fieldset">
            <legend>Table density</legend>
            <p className="st-hint" id="st-density-hint">
              Row spacing in the tables on the Dashboard, All Complaints, Assignment &amp; Tracking and
              Reports pages.
            </p>
            <div className="st-radio-row" role="radiogroup" aria-describedby="st-density-hint">
              {[
                { value: "comfortable", label: "Comfortable", note: "Roomy rows (current default)" },
                { value: "compact", label: "Compact", note: "Tighter rows, more on screen" },
              ].map((option) => (
                <label
                  key={option.value}
                  className={`st-radio ${draft.density === option.value ? "st-radio-on" : ""}`}
                >
                  <input
                    type="radio"
                    name="st-density"
                    value={option.value}
                    checked={draft.density === option.value}
                    onChange={() => setDraft((current) => ({ ...current, density: option.value }))}
                  />
                  <span>
                    <strong>{option.label}</strong>
                    <small>{option.note}</small>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>

          <p className="st-hint">
            Theme: CivicConnect currently has a light theme only, so there is no theme switch.
          </p>
        </div>

        <div className="ad-modal-actions st-actions">
          <button type="button" className="ad-link-btn st-reset" onClick={onRequestReset}>
            Reset to defaults
          </button>
          <button type="button" className="ad-secondary-btn" onClick={() => setDraft(saved)} disabled={!dirty}>
            Discard changes
          </button>
          <button type="submit" className="ad-primary-btn" disabled={!dirty}>
            Save Changes
          </button>
        </div>
      </form>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* E. About                                                            */
/* ------------------------------------------------------------------ */

function AboutSection({ onRequestResetAll }) {
  return (
    <section aria-labelledby="st-about-title">
      <SectionHead id="st-about-title" title="About CivicConnect" />

      <dl className="ad-details st-about">
        <div className="st-dd-wide">
          <dt>Application</dt>
          <dd>CivicConnect</dd>
        </div>
        <div className="st-dd-wide">
          <dt>Description</dt>
          <dd>AI-based smart city complaint analysis and management system, built as a college mini-project.</dd>
        </div>
        <div>
          <dt>Built with</dt>
          <dd>React, Vite and React Router</dd>
        </div>
        <div>
          <dt>Data</dt>
          <dd>Sample data in the browser. No backend or database is connected yet.</dd>
        </div>
      </dl>

      <div className="st-danger-zone">
        <h3>Reset all local settings</h3>
        <p>
          Clears the profile, notification and dashboard settings saved in this browser. Complaint and
          officer demo data are not affected.
        </p>
        <button type="button" className="st-danger-btn" onClick={onRequestResetAll}>
          Reset all settings
        </button>
      </div>
    </section>
  );
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function AdminSettings() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [activeTab, setActiveTab] = useState("profile");
  const [confirm, setConfirm] = useState(null); // null | "notifications" | "dashboard" | "all"

  const settings = useSettings();
  const urgentComplaints = useUrgentComplaints();

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet. It will be added in a later step.`);
  }

  function handleTabKeyDown(event, index) {
    let next = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = (index + 1) % TABS.length;
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = TABS.length - 1;
    if (next === null) return;
    event.preventDefault();
    setActiveTab(TABS[next].key);
    const element = document.getElementById(`st-tab-${TABS[next].key}`);
    if (element) element.focus();
  }

  function handleConfirmReset() {
    const target = confirm;
    setConfirm(null);
    const result = target === "all" ? resetAllSettings() : resetSection(target);
    const label =
      target === "all"
        ? "All settings were reset to their defaults."
        : target === "notifications"
          ? "Notification preferences were reset to their defaults."
          : "Dashboard preferences were reset to their defaults.";
    setNotice(result.persisted ? label : `${label} Browser storage is unavailable, so this lasts for this session only.`);
  }

  const defaults = createDefaultSettings();

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="settings"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />

      <div className="ad-main">
        <AdminHeader
          title="Settings"
          subtitle="Manage your profile, notifications and how the admin pages look."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          <div className="st-layout">
            <div className="st-tabs" role="tablist" aria-label="Settings sections" aria-orientation="vertical">
              {TABS.map((tab, index) => {
                const Icon = tab.icon;
                const active = tab.key === activeTab;
                return (
                  <button
                    key={tab.key}
                    type="button"
                    role="tab"
                    id={`st-tab-${tab.key}`}
                    className={`st-tab ${active ? "st-tab-active" : ""}`}
                    aria-selected={active}
                    aria-controls={`st-panel-${tab.key}`}
                    tabIndex={active ? 0 : -1}
                    onClick={() => setActiveTab(tab.key)}
                    onKeyDown={(event) => handleTabKeyDown(event, index)}
                  >
                    <Icon size={16} aria-hidden="true" />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="ad-card st-panel">
              {/* Panels stay mounted (just hidden) so half-typed forms survive a tab switch. */}
              <div
                role="tabpanel"
                id="st-panel-profile"
                aria-labelledby="st-tab-profile"
                hidden={activeTab !== "profile"}
              >
                <ProfileSection
                  key={JSON.stringify(settings.profile)}
                  profile={settings.profile}
                  onSaved={setNotice}
                />
              </div>

              <div
                role="tabpanel"
                id="st-panel-security"
                aria-labelledby="st-tab-security"
                hidden={activeTab !== "security"}
              >
                <SecuritySection />
              </div>

              <div
                role="tabpanel"
                id="st-panel-notifications"
                aria-labelledby="st-tab-notifications"
                hidden={activeTab !== "notifications"}
              >
                <NotificationsSection
                  key={JSON.stringify(settings.notifications)}
                  saved={settings.notifications}
                  onSaved={setNotice}
                  onRequestReset={() => setConfirm("notifications")}
                />
              </div>

              <div
                role="tabpanel"
                id="st-panel-dashboard"
                aria-labelledby="st-tab-dashboard"
                hidden={activeTab !== "dashboard"}
              >
                <DashboardSection
                  key={JSON.stringify(settings.dashboard)}
                  saved={settings.dashboard}
                  onSaved={setNotice}
                  onRequestReset={() => setConfirm("dashboard")}
                />
              </div>

              <div role="tabpanel" id="st-panel-about" aria-labelledby="st-tab-about" hidden={activeTab !== "about"}>
                <AboutSection onRequestResetAll={() => setConfirm("all")} />
              </div>
            </div>
          </div>
        </main>
      </div>

      {confirm && (
        <ConfirmModal
          id="st-confirm-title"
          title={confirm === "all" ? "Reset all settings?" : "Reset to defaults?"}
          confirmLabel={confirm === "all" ? "Reset all" : "Reset"}
          onConfirm={handleConfirmReset}
          onCancel={() => setConfirm(null)}
        >
          {confirm === "notifications" && (
            <p>
              Notification preferences will return to their defaults (all on). Your profile and other
              preferences are not changed.
            </p>
          )}
          {confirm === "dashboard" && (
            <p>
              Landing page, rows per page and table density will return to {defaults.dashboard.rowsPerPage}{" "}
              rows, comfortable density and the Dashboard.
            </p>
          )}
          {confirm === "all" && (
            <p>
              Your profile, notification preferences and dashboard preferences saved in this browser will be
              cleared and replaced by the defaults.
            </p>
          )}
        </ConfirmModal>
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

export default AdminSettings;
