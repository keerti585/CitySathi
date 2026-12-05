import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, stat cards, badges, buttons */
import "./ReportsAnalytics.css";
import { useEffect, useMemo, useState } from "react";
import { Activity, BadgeCheck, Ban, ClipboardList, Clock, Download, Percent } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import { TYPE_META } from "../../data/complaintsData";
import { useComplaints, useUrgentComplaints } from "../../data/complaintStore";
import { INITIAL_DEPARTMENTS, getComplaintDepartment } from "../../data/departmentsData";

/* ------------------------------------------------------------------ */
/* Constants                                                           */
/* ------------------------------------------------------------------ */

const MONTH_LABELS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTH_INDEX = Object.fromEntries(MONTH_LABELS.map((label, index) => [label.toLowerCase(), index]));

/* Status values used by complaintsData.js: Pending, In Progress, Resolved.
   "Rejected" is not used by the demo data, but is counted if it ever appears. */
const STATUS_ORDER = ["Pending", "In Progress", "Resolved", "Rejected"];
const STATUS_COLORS = {
  Pending: "#d4a62a",
  "In Progress": "#3f8f8a",
  Resolved: "#2f8f5b",
  Rejected: "#b23a30",
};
const FALLBACK_COLOR = "#8a9a90";
const UNKNOWN_STATUS = "Unknown";

const CSV_HEADERS = [
  "Department",
  "Total Complaints",
  "Pending",
  "In Progress",
  "Resolved",
  "Resolution Rate (%)",
];

function statusColor(status) {
  return STATUS_COLORS[status] || FALLBACK_COLOR;
}

/* ------------------------------------------------------------------ */
/* Date helpers                                                        */
/* ------------------------------------------------------------------ */

function buildDate(year, monthIndex, day) {
  const date = new Date(year, monthIndex, day);
  const valid =
    date.getFullYear() === year && date.getMonth() === monthIndex && date.getDate() === day;
  return valid ? date : null;
}

/* Understands "17 Oct 2026" (the format used by complaintsData.js), ISO
   "2026-10-17" and Date objects. Anything else returns null. */
function parseReportedOn(value) {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    return new Date(value.getFullYear(), value.getMonth(), value.getDate());
  }
  if (typeof value !== "string") return null;
  const text = value.trim();

  let match = /^(\d{1,2})\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})$/.exec(text);
  if (match) {
    const monthIndex = MONTH_INDEX[match[2].slice(0, 3).toLowerCase()];
    if (monthIndex === undefined) return null;
    return buildDate(Number(match[3]), monthIndex, Number(match[1]));
  }

  match = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (match) return buildDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]));

  return null;
}

/* Value of <input type="date"> ("2026-10-17") -> local Date, or null. */
function parseInputDate(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value || "");
  if (!match) return null;
  return buildDate(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

function toInputValue(date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate()
  ).padStart(2, "0")}`;
}

function formatDate(date) {
  return `${String(date.getDate()).padStart(2, "0")} ${MONTH_LABELS[date.getMonth()]} ${date.getFullYear()}`;
}

/* ------------------------------------------------------------------ */
/* Prepared records (built once from the shared complaints data)       */
/* ------------------------------------------------------------------ */

const CANONICAL_DEPARTMENTS = new Map(
  INITIAL_DEPARTMENTS.map((department) => [department.dataKey.toLowerCase(), department.dataKey])
);

function canonicalDepartment(name) {
  return CANONICAL_DEPARTMENTS.get(name.toLowerCase()) || name;
}

/* Skips duplicate complaint IDs so nothing is counted twice, and tolerates
   missing status, department or date. The shared records are never modified. */
function prepareRecords(complaints) {
  const seen = new Set();
  const records = [];
  complaints.forEach((complaint) => {
    if (!complaint) return;
    if (complaint.id !== undefined && complaint.id !== null) {
      if (seen.has(complaint.id)) return;
      seen.add(complaint.id);
    }
    const date = parseReportedOn(complaint.reportedOn);
    records.push({
      id: complaint.id,
      status:
        typeof complaint.status === "string" && complaint.status.trim() !== ""
          ? complaint.status.trim()
          : UNKNOWN_STATUS,
      department: canonicalDepartment(getComplaintDepartment(complaint)),
      date,
      time: date ? date.getTime() : null,
    });
  });
  return records;
}

const DEPARTMENT_COLORS = new Map();
Object.values(TYPE_META).forEach((meta) => {
  if (meta && meta.department && meta.color) {
    DEPARTMENT_COLORS.set(canonicalDepartment(meta.department).toLowerCase(), meta.color);
  }
});

function departmentColor(name) {
  return DEPARTMENT_COLORS.get(name.toLowerCase()) || FALLBACK_COLOR;
}

/* Everything the page needs from one snapshot of the shared complaints. */
function buildDataset(complaints) {
  const records = prepareRecords(complaints);

  const presentStatuses = new Set(records.map((record) => record.status));
  const statusList = [
    ...STATUS_ORDER.filter((status) => presentStatuses.has(status)),
    ...[...presentStatuses].filter((status) => !STATUS_ORDER.includes(status)).sort(),
  ];

  const presentDepartments = new Set(records.map((record) => record.department));
  const orderedDepartments = INITIAL_DEPARTMENTS.map((department) => department.dataKey).filter((name) =>
    presentDepartments.has(name)
  );
  const departmentList = [
    ...orderedDepartments,
    ...[...presentDepartments].filter((name) => !orderedDepartments.includes(name)).sort(),
  ];

  const datedTimes = records.filter((record) => record.time !== null).map((record) => record.time);
  const dataMin = datedTimes.length > 0 ? new Date(datedTimes.reduce((a, b) => Math.min(a, b))) : null;
  const dataMax = datedTimes.length > 0 ? new Date(datedTimes.reduce((a, b) => Math.max(a, b))) : null;

  return { records, presentStatuses, statusList, departmentList, dataMin, dataMax };
}

/* ------------------------------------------------------------------ */
/* Aggregation helpers                                                 */
/* ------------------------------------------------------------------ */

function summarize(records) {
  const statusCounts = new Map();
  records.forEach((record) => {
    statusCounts.set(record.status, (statusCounts.get(record.status) || 0) + 1);
  });
  const get = (status) => statusCounts.get(status) || 0;
  const total = records.length;
  const resolved = get("Resolved");
  return {
    total,
    pending: get("Pending"),
    inProgress: get("In Progress"),
    resolved,
    rejected: get("Rejected"),
    statusCounts,
    rate: total > 0 ? (resolved / total) * 100 : null,
  };
}

function buildDepartmentRows(records) {
  const map = new Map();
  records.forEach((record) => {
    let entry = map.get(record.department);
    if (!entry) {
      entry = { department: record.department, total: 0, pending: 0, inProgress: 0, resolved: 0 };
      map.set(record.department, entry);
    }
    entry.total += 1;
    if (record.status === "Pending") entry.pending += 1;
    else if (record.status === "In Progress") entry.inProgress += 1;
    else if (record.status === "Resolved") entry.resolved += 1;
  });
  return [...map.values()]
    .map((entry) => ({ ...entry, rate: entry.total > 0 ? (entry.resolved / entry.total) * 100 : 0 }))
    .sort((a, b) => b.total - a.total || a.department.localeCompare(b.department));
}

/* One entry per calendar month between the first and last dated complaint.
   Months in between with no complaints appear with a real count of zero. */
function buildMonthlyTrend(records) {
  const dated = records.filter((record) => record.date);
  if (dated.length === 0) return [];

  const byKey = new Map();
  let minKey = Infinity;
  let maxKey = -Infinity;
  dated.forEach((record) => {
    const key = record.date.getFullYear() * 12 + record.date.getMonth();
    minKey = Math.min(minKey, key);
    maxKey = Math.max(maxKey, key);
    let entry = byKey.get(key);
    if (!entry) {
      entry = { key, total: 0, statusCounts: new Map() };
      byKey.set(key, entry);
    }
    entry.total += 1;
    entry.statusCounts.set(record.status, (entry.statusCounts.get(record.status) || 0) + 1);
  });

  const months = [];
  for (let key = minKey; key <= maxKey; key += 1) {
    const year = Math.floor(key / 12);
    const month = key % 12;
    const entry = byKey.get(key) || { key, total: 0, statusCounts: new Map() };
    months.push({ ...entry, label: `${MONTH_LABELS[month]} ${year}` });
  }
  return months;
}

function formatPercent(value) {
  return value === null || value === undefined ? "â€”" : `${value.toFixed(1)}%`;
}

function plural(count, singular, pluralForm) {
  return count === 1 ? singular : pluralForm;
}

function describeReport(summary, rows, totalRecords) {
  if (summary.total === 0) return "No complaints match the current filters.";
  const parts = [
    `${summary.total} of ${totalRecords} complaints are included in this report.`,
    `${summary.resolved} resolved, ${summary.inProgress} in progress and ${summary.pending} pending, a resolution rate of ${formatPercent(summary.rate)}.`,
  ];
  if (rows.length > 0) {
    parts.push(`${rows[0].department} has the most complaints (${rows[0].total}).`);
  }
  if (rows.length > 1) {
    const byRate = [...rows].sort((a, b) => b.rate - a.rate || b.total - a.total);
    const highest = byRate[0];
    const lowest = byRate[byRate.length - 1];
    if (highest.rate === lowest.rate) {
      parts.push(`Every listed department has a resolution rate of ${formatPercent(highest.rate)}.`);
    } else {
      parts.push(
        `Resolution rate ranges from ${formatPercent(lowest.rate)} (${lowest.department}) to ${formatPercent(highest.rate)} (${highest.department}).`
      );
    }
  }
  return parts.join(" ");
}

/* ------------------------------------------------------------------ */
/* CSV export                                                          */
/* ------------------------------------------------------------------ */

function csvCell(value) {
  let text = value === null || value === undefined ? "" : String(value);
  /* Stop spreadsheet apps from running text such as =SUM(...) as a formula. */
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\r\n]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;
  return text;
}

function buildCsv(rows) {
  const lines = [
    CSV_HEADERS,
    ...rows.map((row) => [
      row.department,
      row.total,
      row.pending,
      row.inProgress,
      row.resolved,
      row.rate.toFixed(1),
    ]),
  ].map((cells) => cells.map(csvCell).join(","));
  /* BOM so Excel reads UTF-8 correctly; CRLF line endings per RFC 4180. */
  return `ï»¿${lines.join("\r\n")}\r\n`;
}

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function buildFilename({ department, status, dateFrom, dateTo }) {
  const parts = ["civicconnect-department-performance"];
  if (department !== "All") parts.push(slugify(department));
  if (status !== "All") parts.push(slugify(status));
  if (parseInputDate(dateFrom)) parts.push(`from-${dateFrom}`);
  if (parseInputDate(dateTo)) parts.push(`to-${dateTo}`);
  parts.push(toInputValue(new Date()));
  return `${parts.filter(Boolean).join("_")}.csv`;
}

function downloadCsv(filename, content) {
  const blob = new Blob([content], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ------------------------------------------------------------------ */
/* Small presentational pieces                                         */
/* ------------------------------------------------------------------ */

function StatCard({ label, value, note, icon: Icon, tone, extraClass = "" }) {
  return (
    <div
      className={`ad-stat-card ad-tone-${tone} rs-stat-static ${extraClass}`}
      role="group"
      aria-label={`${label}: ${value}`}
    >
      <span className="ad-stat-icon">
        <Icon size={20} aria-hidden="true" />
      </span>
      <span className="ad-stat-body">
        <span className="ad-stat-label">{label}</span>
        <span className="ad-stat-value">{value}</span>
        <span className="ad-stat-note">{note}</span>
      </span>
    </div>
  );
}

function ChartEmpty({ children }) {
  return <p className="rs-chart-empty">{children}</p>;
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function ReportsAnalytics() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);

  /* Shared in-memory store: the same records every admin page reads. */
  const complaints = useComplaints();
  const urgentComplaints = useUrgentComplaints();
  const { records, presentStatuses, statusList, departmentList, dataMin, dataMax } = useMemo(
    () => buildDataset(complaints),
    [complaints]
  );

  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  /* ---------- Derived data (every section reads the same filtered list) ---------- */

  const range = useMemo(() => {
    const from = parseInputDate(dateFrom);
    const to = parseInputDate(dateTo);
    return {
      from,
      to,
      invalid: from !== null && to !== null && from.getTime() > to.getTime(),
    };
  }, [dateFrom, dateTo]);

  const filtered = useMemo(() => {
    if (range.invalid) return [];
    const fromTime = range.from ? range.from.getTime() : null;
    const toTime = range.to ? range.to.getTime() : null;
    return records.filter((record) => {
      if (departmentFilter !== "All" && record.department !== departmentFilter) return false;
      if (statusFilter !== "All" && record.status !== statusFilter) return false;
      if (fromTime !== null || toTime !== null) {
        if (record.time === null) return false;
        if (fromTime !== null && record.time < fromTime) return false;
        if (toTime !== null && record.time > toTime) return false;
      }
      return true;
    });
  }, [records, departmentFilter, statusFilter, range]);

  const summary = useMemo(() => summarize(filtered), [filtered]);
  const rows = useMemo(() => buildDepartmentRows(filtered), [filtered]);
  const trend = useMemo(() => buildMonthlyTrend(filtered), [filtered]);
  const undatedCount = useMemo(
    () => filtered.filter((record) => record.time === null).length,
    [filtered]
  );

  const filtersActive =
    departmentFilter !== "All" || statusFilter !== "All" || dateFrom !== "" || dateTo !== "";

  const statusSegments = statusList.map((status) => {
    const count = summary.statusCounts.get(status) || 0;
    return {
      status,
      count,
      color: statusColor(status),
      percent: summary.total > 0 ? (count / summary.total) * 100 : 0,
    };
  }).filter((segment) => segment.count > 0);

  let cursor = 0;
  const donutBackground =
    statusSegments.length > 0
      ? `conic-gradient(${statusSegments
          .map((segment) => {
            const start = cursor;
            cursor += segment.percent;
            return `${segment.color} ${start}% ${cursor}%`;
          })
          .join(", ")})`
      : undefined;

  const maxDepartmentTotal = rows.reduce((max, row) => Math.max(max, row.total), 0);
  const maxMonthTotal = trend.reduce((max, month) => Math.max(max, month.total), 0);
  const otherStatusCount = summary.total - summary.pending - summary.inProgress - summary.resolved;

  const chips = [];
  if (departmentFilter !== "All") chips.push(`Department: ${departmentFilter}`);
  if (statusFilter !== "All") chips.push(`Status: ${statusFilter}`);
  if (range.from) chips.push(`From ${formatDate(range.from)}`);
  if (range.to) chips.push(`To ${formatDate(range.to)}`);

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
    setDepartmentFilter("All");
    setStatusFilter("All");
    setDateFrom("");
    setDateTo("");
  }

  function handleExport() {
    if (rows.length === 0) return;
    const filename = buildFilename({
      department: departmentFilter,
      status: statusFilter,
      dateFrom,
      dateTo,
    });
    downloadCsv(filename, buildCsv(rows));
    setNotice(
      `Exported ${rows.length} department ${plural(rows.length, "row", "rows")} to ${filename}.`
    );
  }

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="reports"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />

      <div className="ad-main">
        <AdminHeader
          title="Reports & Analytics"
          subtitle="Complaint statistics, department performance and exportable reports."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content">
          {/* ---------- Filters and report summary ---------- */}
          <section className="ad-card" aria-labelledby="rs-filters-title">
            <div className="ad-card-head rs-head">
              <div className="rs-title">
                <h2 id="rs-filters-title">Report Filters</h2>
                <span className="ad-sim-tag">Demo data</span>
              </div>
            </div>
            <p className="rs-demo-note">
              Figures are calculated in your browser from the shared sample complaints. Nothing is read
              from or saved to a server or database.
            </p>

            <div className="rs-filters">
              <div className="rs-field">
                <label htmlFor="rs-department">Department</label>
                <select
                  id="rs-department"
                  className="rs-input"
                  value={departmentFilter}
                  onChange={(e) => setDepartmentFilter(e.target.value)}
                >
                  <option value="All">All departments</option>
                  {departmentList.map((department) => (
                    <option key={department} value={department}>
                      {department}
                    </option>
                  ))}
                </select>
              </div>

              <div className="rs-field">
                <label htmlFor="rs-status">Status</label>
                <select
                  id="rs-status"
                  className="rs-input"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                >
                  <option value="All">All statuses</option>
                  {statusList.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </div>

              {dataMin && dataMax ? (
                <>
                  <div className="rs-field">
                    <label htmlFor="rs-from">From date</label>
                    <input
                      id="rs-from"
                      className="rs-input"
                      type="date"
                      value={dateFrom}
                      min={toInputValue(dataMin)}
                      max={toInputValue(dataMax)}
                      onChange={(e) => setDateFrom(e.target.value)}
                      aria-invalid={range.invalid ? "true" : undefined}
                    />
                  </div>
                  <div className="rs-field">
                    <label htmlFor="rs-to">To date</label>
                    <input
                      id="rs-to"
                      className="rs-input"
                      type="date"
                      value={dateTo}
                      min={toInputValue(dataMin)}
                      max={toInputValue(dataMax)}
                      onChange={(e) => setDateTo(e.target.value)}
                      aria-invalid={range.invalid ? "true" : undefined}
                    />
                  </div>
                </>
              ) : (
                <p className="rs-hint rs-no-dates">
                  The date filter is unavailable because the complaints have no usable dates.
                </p>
              )}

              <button
                type="button"
                className="ad-link-btn rs-clear-btn"
                onClick={clearFilters}
                disabled={!filtersActive}
              >
                Clear filters
              </button>
            </div>

            {range.invalid && (
              <p className="rs-range-error" role="alert">
                The start date must be on or before the end date.
              </p>
            )}

            <div className="rs-summary" role="status" aria-live="polite">
              <h3>Report summary</h3>
              <p>{describeReport(summary, rows, records.length)}</p>
              <ul className="rs-chips" aria-label="Active filters">
                {chips.length === 0 ? (
                  <li className="rs-chip rs-chip-muted">No filters applied: all complaints</li>
                ) : (
                  chips.map((chip) => (
                    <li className="rs-chip" key={chip}>
                      {chip}
                    </li>
                  ))
                )}
              </ul>
            </div>
          </section>

          {/* ---------- Summary cards ---------- */}
          <section className="ad-stats rs-stats" aria-label="Complaint statistics">
            <StatCard
              label="Total Complaints"
              value={summary.total}
              note={filtersActive ? `of ${records.length} in the sample data` : "All sample complaints"}
              icon={ClipboardList}
              tone="green"
            />
            <StatCard
              label="Open Complaints"
              value={summary.pending}
              note="Pending, not yet started"
              icon={Clock}
              tone="gold"
            />
            <StatCard
              label="In Progress"
              value={summary.inProgress}
              note="Being worked on"
              icon={Activity}
              tone="teal"
            />
            <StatCard
              label="Resolved Complaints"
              value={summary.resolved}
              note="Completed"
              icon={BadgeCheck}
              tone="leaf"
            />
            <StatCard
              label="Rejected Complaints"
              value={summary.rejected}
              note={presentStatuses.has("Rejected") ? "Declined" : "Status not used in the demo data"}
              icon={Ban}
              tone="gold"
              extraClass="rs-tone-red"
            />
            <StatCard
              label="Resolution Rate"
              value={formatPercent(summary.rate)}
              note="Resolved Ã· total complaints"
              icon={Percent}
              tone="green"
            />
          </section>

          {/* ---------- Status distribution + department chart ---------- */}
          <div className="rs-grid-2">
            <section className="ad-card" aria-labelledby="rs-status-title">
              <div className="ad-card-head">
                <h2 id="rs-status-title">Complaint Status Distribution</h2>
              </div>
              {summary.total === 0 ? (
                <ChartEmpty>No complaints match the current filters.</ChartEmpty>
              ) : (
                <div className="rs-donut-layout">
                  <div
                    className="rs-donut"
                    style={{ background: donutBackground }}
                    role="img"
                    aria-label={`Status distribution of ${summary.total} complaints: ${statusSegments
                      .map((s) => `${s.status} ${s.count} (${s.percent.toFixed(1)}%)`)
                      .join(", ")}`}
                  >
                    <div className="rs-donut-hole">
                      <strong>{summary.total}</strong>
                      <span>{plural(summary.total, "complaint", "complaints")}</span>
                    </div>
                  </div>
                  <ul className="rs-legend">
                    {statusSegments.map((segment) => (
                      <li key={segment.status}>
                        <span
                          className="rs-swatch"
                          style={{ background: segment.color }}
                          aria-hidden="true"
                        />
                        <span className="rs-legend-label">{segment.status}</span>
                        <span className="rs-legend-count">{segment.count}</span>
                        <span className="rs-legend-percent">{segment.percent.toFixed(1)}%</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            <section className="ad-card" aria-labelledby="rs-dept-chart-title">
              <div className="ad-card-head">
                <h2 id="rs-dept-chart-title">Complaints by Department</h2>
              </div>
              {rows.length === 0 ? (
                <ChartEmpty>No complaints match the current filters.</ChartEmpty>
              ) : (
                <ul className="rs-bars">
                  {rows.map((row) => (
                    <li key={row.department}>
                      <span className="rs-bar-label">{row.department}</span>
                      <span className="rs-bar-track" aria-hidden="true">
                        <span
                          className="rs-bar-fill"
                          style={{
                            width: `${Math.max((row.total / maxDepartmentTotal) * 100, 2)}%`,
                            background: departmentColor(row.department),
                          }}
                        />
                      </span>
                      <span className="rs-bar-value">{row.total}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          {/* ---------- Monthly trend ---------- */}
          <section className="ad-card" aria-labelledby="rs-trend-title">
            <div className="ad-card-head">
              <h2 id="rs-trend-title">Complaint Trends by Month</h2>
            </div>
            {trend.length === 0 ? (
              <ChartEmpty>
                {summary.total === 0
                  ? "No complaints match the current filters."
                  : "The matching complaints have no usable dates, so no monthly trend can be shown."}
              </ChartEmpty>
            ) : (
              <>
                <ul className="rs-trend">
                  {trend.map((month) => {
                    const segments = statusList.map((status) => ({
                      status,
                      count: month.statusCounts.get(status) || 0,
                    })).filter((segment) => segment.count > 0);
                    const height = month.total > 0 ? Math.max((month.total / maxMonthTotal) * 100, 3) : 0;
                    return (
                      <li
                        className="rs-trend-col"
                        key={month.key}
                        aria-label={`${month.label}: ${month.total} ${plural(month.total, "complaint", "complaints")}`}
                      >
                        <span className="rs-trend-total">{month.total}</span>
                        <div className="rs-trend-track" aria-hidden="true">
                          <div className="rs-trend-bar" style={{ height: `${height}%` }}>
                            {segments.map((segment) => (
                              <span
                                key={segment.status}
                                className="rs-trend-seg"
                                style={{ flex: `${segment.count} 1 0`, background: statusColor(segment.status) }}
                                title={`${segment.status}: ${segment.count}`}
                              />
                            ))}
                          </div>
                        </div>
                        <span className="rs-trend-label">{month.label}</span>
                      </li>
                    );
                  })}
                </ul>
                <ul className="rs-trend-legend" aria-label="Status colours">
                  {statusList.map((status) => (
                    <li key={status}>
                      <span
                        className="rs-swatch"
                        style={{ background: statusColor(status) }}
                        aria-hidden="true"
                      />
                      {status}
                    </li>
                  ))}
                </ul>
                <p className="rs-note">
                  Based only on the sample records, which were reported between {formatDate(dataMin)} and{" "}
                  {formatDate(dataMax)}. Only months present in that data are shown, and no historical
                  records have been added.
                  {trend.length < 3 && " Too few months are available to show a long-term trend."}
                  {undatedCount > 0 &&
                    ` ${undatedCount} ${plural(undatedCount, "complaint has", "complaints have")} no usable date and ${plural(undatedCount, "is", "are")} not in this chart.`}
                </p>
              </>
            )}
          </section>

          {/* ---------- Department performance table ---------- */}
          <section className="ad-card" aria-labelledby="rs-table-title">
            <div className="ad-card-head rs-head">
              <div className="rs-title">
                <h2 id="rs-table-title">Department Performance</h2>
              </div>
              <button
                type="button"
                className="ad-primary-btn rs-export-btn"
                onClick={handleExport}
                disabled={rows.length === 0}
              >
                <Download size={15} aria-hidden="true" /> Export CSV
              </button>
            </div>
            <p className="rs-demo-note">
              The CSV contains exactly the rows shown below, with the current filters applied.
            </p>

            {rows.length === 0 ? (
              <div className="rs-empty">
                <ClipboardList size={28} aria-hidden="true" />
                <h3>No complaints match these filters</h3>
                <p>
                  {range.invalid
                    ? "The selected date range is not valid."
                    : "Try a different department, status or date range, or clear the filters."}
                </p>
                <button type="button" className="ad-secondary-btn" onClick={clearFilters}>
                  Clear filters
                </button>
              </div>
            ) : (
              <>
                <div
                  className="rs-table-wrap"
                  tabIndex={0}
                  role="region"
                  aria-label="Department performance table, scrollable"
                >
                  <table className="rs-table">
                    <thead>
                      <tr>
                        <th scope="col">Department</th>
                        <th scope="col" className="rs-num">Total Complaints</th>
                        <th scope="col" className="rs-num">Pending</th>
                        <th scope="col" className="rs-num">In Progress</th>
                        <th scope="col" className="rs-num">Resolved</th>
                        <th scope="col" className="rs-rate-col">Resolution Rate</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.department}>
                          <th scope="row">{row.department}</th>
                          <td className="rs-num">{row.total}</td>
                          <td className="rs-num">{row.pending}</td>
                          <td className="rs-num">{row.inProgress}</td>
                          <td className="rs-num">{row.resolved}</td>
                          <td className="rs-rate-col">
                            <span className="rs-rate">
                              <span className="rs-rate-track" aria-hidden="true">
                                <span className="rs-rate-fill" style={{ width: `${row.rate}%` }} />
                              </span>
                              <span className="rs-rate-text">{formatPercent(row.rate)}</span>
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr>
                        <th scope="row">All shown departments</th>
                        <td className="rs-num">{summary.total}</td>
                        <td className="rs-num">{summary.pending}</td>
                        <td className="rs-num">{summary.inProgress}</td>
                        <td className="rs-num">{summary.resolved}</td>
                        <td className="rs-rate-col">
                          <span className="rs-rate-text">{formatPercent(summary.rate)}</span>
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                {otherStatusCount > 0 && (
                  <p className="rs-note">
                    The totals also include {otherStatusCount} {plural(otherStatusCount, "complaint", "complaints")} with
                    other statuses (for example Rejected), which have no column in this table.
                  </p>
                )}
              </>
            )}
          </section>
        </main>
      </div>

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

export default ReportsAnalytics;
