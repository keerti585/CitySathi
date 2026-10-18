import { useSyncExternalStore } from "react";

/* ------------------------------------------------------------------ */
/* Administrator settings, kept in this browser only.                  */
/*                                                                     */
/* There is no backend yet, so settings are saved in localStorage.     */
/* They are NOT stored on a server and do not follow the administrator */
/* to another browser or device.                                       */
/*                                                                     */
/* Only non-secret values are stored here: display name, contact       */
/* details and interface preferences. Passwords, tokens and API keys   */
/* must never be written to this store.                                */
/* ------------------------------------------------------------------ */

export const SETTINGS_KEY = "civicconnect.admin.settings.v1";
const SESSION_KEY = "civicconnect.admin.session-started";

/* The header already shows these labels, so they are the defaults. */
export const DEFAULT_ADMIN_NAME = "Administrator";
export const ADMIN_ROLE = "System Admin";

/* Only pages that exist today can be chosen as the landing page. */
export const LANDING_OPTIONS = [
  { path: "/admin/dashboard", label: "Dashboard" },
  { path: "/admin/complaints", label: "All Complaints" },
  { path: "/admin/tracking", label: "Assignment & Tracking" },
  { path: "/admin/officers", label: "Officer Management" },
  { path: "/admin/departments", label: "Department Management" },
  { path: "/admin/reports", label: "Reports & Analytics" },
];

/* Same page sizes the complaint tables already offer. */
export const ROWS_PER_PAGE_OPTIONS = [10, 20, 50];
export const DENSITY_OPTIONS = ["comfortable", "compact"];

export const NAME_PATTERN = /^\p{L}[\p{L} .'-]*$/u;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function createDefaultSettings() {
  return {
    profile: { name: DEFAULT_ADMIN_NAME, email: "", phone: "" },
    notifications: { highPriorityAlerts: true, assignmentUpdates: true, statusUpdates: true },
    dashboard: { landingPage: "/admin/dashboard", rowsPerPage: 10, density: "comfortable" },
  };
}

/* ---------------- Validation helpers (also used by the page) ---------------- */

export function collapseSpaces(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

export function isValidEmail(value) {
  const email = String(value ?? "").trim();
  return email.length <= 254 && EMAIL_PATTERN.test(email);
}

/* Accepts "98450 12345", "+91 98450 12345", "09845012345" and returns 10 digits (or fewer). */
export function normalizePhoneDigits(raw) {
  let digits = String(raw ?? "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits;
}

export function isValidPhone(raw) {
  return /^[6-9]\d{9}$/.test(normalizePhoneDigits(raw));
}

export function formatPhone(raw) {
  const digits = normalizePhoneDigits(raw);
  return `+91 ${digits.slice(0, 5)} ${digits.slice(5)}`;
}

/* ---------------- Reading stored data safely ---------------- */

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function pickBoolean(value, fallback) {
  return typeof value === "boolean" ? value : fallback;
}

/* Turns anything (including malformed or tampered data) into valid settings.
   Each field falls back to its default on its own, so one bad value never
   throws away the rest. */
export function sanitizeSettings(raw) {
  const defaults = createDefaultSettings();
  const source = isPlainObject(raw) ? raw : {};
  const profile = isPlainObject(source.profile) ? source.profile : {};
  const notifications = isPlainObject(source.notifications) ? source.notifications : {};
  const dashboard = isPlainObject(source.dashboard) ? source.dashboard : {};

  const name = typeof profile.name === "string" ? collapseSpaces(profile.name) : "";
  const email = typeof profile.email === "string" ? profile.email.trim().toLowerCase() : "";
  const phone = typeof profile.phone === "string" ? profile.phone : "";

  const rows = Number(dashboard.rowsPerPage);

  return {
    profile: {
      name: name.length >= 2 && name.length <= 60 && NAME_PATTERN.test(name) ? name : defaults.profile.name,
      email: isValidEmail(email) ? email : "",
      phone: isValidPhone(phone) ? formatPhone(phone) : "",
    },
    notifications: {
      highPriorityAlerts: pickBoolean(notifications.highPriorityAlerts, defaults.notifications.highPriorityAlerts),
      assignmentUpdates: pickBoolean(notifications.assignmentUpdates, defaults.notifications.assignmentUpdates),
      statusUpdates: pickBoolean(notifications.statusUpdates, defaults.notifications.statusUpdates),
    },
    dashboard: {
      landingPage: LANDING_OPTIONS.some((option) => option.path === dashboard.landingPage)
        ? dashboard.landingPage
        : defaults.dashboard.landingPage,
      rowsPerPage: ROWS_PER_PAGE_OPTIONS.includes(rows) ? rows : defaults.dashboard.rowsPerPage,
      density: DENSITY_OPTIONS.includes(dashboard.density) ? dashboard.density : defaults.dashboard.density,
    },
  };
}

function loadSettings() {
  try {
    const text = window.localStorage.getItem(SETTINGS_KEY);
    if (!text) return createDefaultSettings();
    return sanitizeSettings(JSON.parse(text));
  } catch {
    /* Storage blocked, or the stored text is not valid JSON. */
    return createDefaultSettings();
  }
}

function persist(settings) {
  try {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    return true;
  } catch {
    return false; // private mode, blocked storage or quota exceeded
  }
}

/* ---------------- Store ---------------- */

let settings = loadSettings();
const listeners = new Set();

/* Table density is applied to the whole app through an attribute on <html>,
   so it is already in place on every page after a refresh. */
function applyDensity() {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute("data-density", settings.dashboard.density);
  }
}

function emit(next) {
  settings = next;
  applyDensity();
  listeners.forEach((listener) => listener());
}

applyDensity();

/* Keep several open tabs in step. */
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event) => {
    if (event.key === null || event.key === SETTINGS_KEY) emit(loadSettings());
  });
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getSettings() {
  return settings;
}

export function useSettings() {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

/* Saves one section ("profile", "notifications" or "dashboard").
   `persisted` is false when the browser would not store the data: the change
   still applies until the page is refreshed. */
export function saveSection(section, values) {
  const next = sanitizeSettings({ ...settings, [section]: { ...settings[section], ...values } });
  const persisted = persist(next);
  emit(next);
  return { ok: true, persisted };
}

export function resetSection(section) {
  return saveSection(section, createDefaultSettings()[section]);
}

export function resetAllSettings() {
  let persisted = true;
  try {
    window.localStorage.removeItem(SETTINGS_KEY);
  } catch {
    persisted = false;
  }
  emit(createDefaultSettings());
  return { ok: true, persisted };
}

/* ---------------- Landing page: "first admin page of this login" ---------------- */
/* The login page is not changed. Instead, the first time the dashboard route is
   opened in a browser session, LandingGate can send the administrator to their
   chosen page. Logging out starts a new session. */

export function hasAdminSessionStarted() {
  try {
    return window.sessionStorage.getItem(SESSION_KEY) === "1";
  } catch {
    return true; // cannot remember it, so never redirect
  }
}

export function markAdminSessionStarted() {
  try {
    window.sessionStorage.setItem(SESSION_KEY, "1");
  } catch {
    /* ignore */
  }
}

export function endAdminSession() {
  try {
    window.sessionStorage.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
}