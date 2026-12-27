import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, buttons, modal */
import "./AdminSettings.css";
import { useEffect, useState } from "react";
import { Bell, Clock3, Eye, EyeOff, ShieldCheck, User, X } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ModalShell from "../../components/ModalShell";
import { useUrgentComplaints } from "../../data/complaintStore";
import {
  ADMIN_ROLE,
  NAME_PATTERN,
  collapseSpaces,
  createDefaultSettings,
  formatPhone,
  isValidPhone,
  hydrateSettings,
  useSettings,
} from "../../data/settingsStore";
import { getAdminSettings, saveAdminSettings } from "../../services/adminSettingsService";

/* ------------------------------------------------------------------ */
/* Constants and helpers                                               */
/* ------------------------------------------------------------------ */

const TABS = [
  { key: "profile", label: "Profile", icon: User },
  { key: "security", label: "Security", icon: ShieldCheck },
  { key: "notifications", label: "Notifications", icon: Bell },
  { key: "resolution", label: "Resolution Deadlines", icon: Clock3 },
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
    description: "Show complaint assignments and reassignments in the Administrator notification bell.",
  },
  {
    key: "statusUpdates",
    label: "Status updates",
    description: "Show complaint status changes in the Administrator notification bell.",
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

function ProfileSection({ profile, onSave }) {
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

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);

    if (hasErrors) {
      const first = ["name", "phone"].find((field) => errors[field]);
      const element = document.getElementById(`st-${first}`);
      if (element) element.focus();
      return;
    }

    const saved = await onSave("profile", {
      name: collapseSpaces(values.name),
      email: values.email.trim().toLowerCase(),
      phone: values.phone.trim() ? formatPhone(values.phone) : "",
    }, "Profile settings saved.");
    if (saved) setEditing(false);
  }

  return (
    <section aria-labelledby="st-profile-title">
      <SectionHead
        id="st-profile-title"
        title="Administrator Profile"
        subtitle="How you appear in the CitySathi admin area."
      />
      <p className="st-hint">Your name is used as your Administrator profile name. Contact details do not change your sign-in credentials.</p>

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

          <FormField
            id="st-email"
            label="Sign-in email"
            hint="Managed by Administrator authentication and cannot be changed here."
          >
            <input
              id="st-email"
              className="st-input"
              type="email"
              value={shown.email}
              disabled
              aria-describedby="st-email-hint"
              maxLength={254}
              autoComplete="email"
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
                  <span aria-hidden="true">{ok ? "✓" : "•"}</span> {rule.label}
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

function ResolutionSection({ saved, onSave }) {
  const [draft, setDraft] = useState(saved);
  const dirty = ["highDays", "mediumDays", "lowDays", "reminderIntervalDays"].some(
    (key) => draft[key] !== saved[key]
  );

  async function handleSave(event) {
    event.preventDefault();
    await onSave("resolution", draft, "Complaint resolution deadlines saved.");
  }

  function setDays(key) {
    return (event) => {
      const value = Number(event.target.value);
      setDraft((current) => ({
        ...current,
        [key]: Number.isInteger(value) ? value : 1,
      }));
    };
  }

  return (
    <section aria-labelledby="st-resolution-title">
      <SectionHead
        id="st-resolution-title"
        title="Complaint Resolution Deadlines"
        subtitle="Set maximum resolution time and overdue reminder frequency."
      />
      <form onSubmit={handleSave}>
        <div className="st-grid">
          {[
            ["highDays", "High priority"],
            ["mediumDays", "Medium priority"],
            ["lowDays", "Low priority"],
            ["reminderIntervalDays", "Reminder interval"],
          ].map(([key, label]) => (
            <FormField key={key} id={`st-${key}`} label={label} required>
              <input
                id={`st-${key}`}
                className="st-input"
                type="number"
                min="1"
                max="365"
                value={draft[key]}
                onChange={setDays(key)}
              />
            </FormField>
          ))}
        </div>
        <div className="st-actions">
          <button type="submit" className="st-primary-btn" disabled={!dirty}>
            Save deadline settings
          </button>
        </div>
      </form>
    </section>
  );
}

function NotificationsSection({ saved, onSave, onRequestReset }) {
  const [draft, setDraft] = useState(saved);
  const dirty = NOTIFICATION_ITEMS.some((item) => draft[item.key] !== saved[item.key]);

  async function handleSave(event) {
    event.preventDefault();
    await onSave("notifications", draft, "Notification preferences saved.");
  }

  return (
    <section aria-labelledby="st-notify-title">
      <SectionHead
        id="st-notify-title"
        title="Notification Preferences"
        subtitle="Choose what appears in the bell at the top of the admin pages."
      />
      <p className="st-hint">Preferences are saved to your Administrator account. Notifications appear in the portal bell and notification page.</p>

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
                <strong id="st-sw-new-label">New complaint notifications</strong>
                <small id="st-sw-new-desc">
                  New complaint notifications require the Citizen submission service to publish a complaint-created event.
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
/* Page                                                                */
/* ------------------------------------------------------------------ */

function AdminSettings() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [notice, setNotice] = useState("");
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [activeTab, setActiveTab] = useState("profile");
  const [confirmReset, setConfirmReset] = useState(false);

  const settings = useSettings();
  const urgentComplaints = useUrgentComplaints();

  useEffect(() => {
    let active = true;
    getAdminSettings()
      .then((result) => {
        if (!active) return;
        hydrateSettings(result);
        setSettingsError("");
        setSettingsLoaded(true);
      })
      .catch((requestError) => {
        if (!active) return;
        setSettingsError(requestError.message || "Unable to load Administrator settings.");
        setSettingsLoaded(true);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4500);
    return () => clearTimeout(timer);
  }, [notice]);

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet. It will be added in a later step.`);
  }

  async function saveSectionToBackend(section, values, successMessage) {
    try {
      const saved = await saveAdminSettings({ ...settings, [section]: values });
      hydrateSettings(saved);
      setSettingsError("");
      setNotice(successMessage);
      return true;
    } catch (requestError) {
      setSettingsError(requestError.message || "Unable to save Administrator settings.");
      return false;
    }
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

  async function handleConfirmReset() {
    setConfirmReset(false);
    try {
      const defaults = createDefaultSettings();
      const updated = { ...settings, notifications: defaults.notifications };
      hydrateSettings(await saveAdminSettings(updated));
      setSettingsError("");
      setNotice("Notification preferences were reset to their defaults.");
    } catch (requestError) {
      setSettingsError(requestError.message || "Unable to reset Administrator settings.");
    }
  }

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
          subtitle="Manage your profile, security checks and notification preferences."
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
              {!settingsLoaded && <p className="st-hint" role="status">Loading settings...</p>}
              {settingsError && (
                <div className="st-form-alert" role="alert">
                  {settingsError}
                  <button type="button" className="ad-link-btn" onClick={() => {
                    setSettingsLoaded(false);
                    getAdminSettings().then((result) => {
                      hydrateSettings(result);
                      setSettingsError("");
                      setSettingsLoaded(true);
                    }).catch((requestError) => {
                      setSettingsError(requestError.message || "Unable to load Administrator settings.");
                      setSettingsLoaded(true);
                    });
                  }}>Retry</button>
                </div>
              )}
              {/* Panels stay mounted (just hidden) so half-typed forms survive a tab switch. */}
              <div
                role="tabpanel"
                id="st-panel-profile"
                aria-labelledby="st-tab-profile"
                hidden={!settingsLoaded || Boolean(settingsError) || activeTab !== "profile"}
              >
                <ProfileSection
                  key={JSON.stringify(settings.profile)}
                  profile={settings.profile}
                  onSave={saveSectionToBackend}
                />
              </div>

              <div
                role="tabpanel"
                id="st-panel-security"
                aria-labelledby="st-tab-security"
                hidden={!settingsLoaded || Boolean(settingsError) || activeTab !== "security"}
              >
                <SecuritySection />
              </div>

              <div
                role="tabpanel"
                id="st-panel-notifications"
                aria-labelledby="st-tab-notifications"
                hidden={!settingsLoaded || Boolean(settingsError) || activeTab !== "notifications"}
              >
                <NotificationsSection
                  key={JSON.stringify(settings.notifications)}
                  saved={settings.notifications}
                  onSave={saveSectionToBackend}
                  onRequestReset={() => setConfirmReset(true)}
                />
              </div>
              <div
                role="tabpanel"
                id="st-panel-resolution"
                aria-labelledby="st-tab-resolution"
                hidden={!settingsLoaded || Boolean(settingsError) || activeTab !== "resolution"}
              >
                <ResolutionSection
                  key={JSON.stringify(settings.resolution)}
                  saved={settings.resolution}
                  onSave={saveSectionToBackend}
                />
              </div>
            </div>
          </div>
        </main>
      </div>

      {confirmReset && (
        <ConfirmModal
          id="st-confirm-title"
          title="Reset notification preferences?"
          confirmLabel="Reset preferences"
          onConfirm={handleConfirmReset}
          onCancel={() => setConfirmReset(false)}
        >
          <p>
            Notification preferences will return to their defaults (all on). Your profile and other
            settings will not change.
          </p>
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
