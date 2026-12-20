import "./AdministratorDashboard.css";
import "./ReportsAnalytics.css";
import { useEffect, useMemo, useState } from "react";
import { Activity, BadgeCheck, Ban, ClipboardList, Clock, Download, Percent } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import { getAdminComplaint, getUrgentComplaints } from "../../services/adminComplaintService";
import { getReportAnalytics } from "../../services/adminReportService";

const STATUS_COLORS = {
  Pending: "#d4a62a",
  "In Progress": "#3f8f8a",
  Resolved: "#2f8f5b",
  Rejected: "#b23a30",
  Other: "#8a9a90",
};
const FALLBACK_COLOR = "#8a9a90";

function formatPercent(value) {
  return value === null || value === undefined ? "—" : `${value.toFixed(1)}%`;
}

function formatMonth(value) {
  const [year, month] = value.split("-");
  const date = new Date(Number(year), Number(month) - 1, 1);
  return date.toLocaleDateString("en-IN", { month: "short", year: "numeric" });
}

async function downloadReportPdf(rows, filters) {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const margin = 10;
  const pageWidth = pdf.internal.pageSize.getWidth();
  const pageHeight = pdf.internal.pageSize.getHeight();
  const generatedAt = new Date();
  const columns = [
    { key: "id", title: "Complaint ID", width: 30 },
    { key: "category", title: "Category", width: 28 },
    { key: "location", title: "Location", width: 52 },
    { key: "department", title: "Department", width: 39 },
    { key: "assigned_officer_name", title: "Assigned Officer", width: 39 },
    { key: "priority", title: "Priority", width: 19 },
    { key: "status", title: "Status", width: 24 },
    { key: "submission_date", title: "Submission Date", width: 32 },
  ];
  const filterLabels = [
    filters.department ? `Department: ${filters.department}` : "",
    filters.status ? `Status: ${filters.status}` : "",
    filters.dateFrom ? `From: ${filters.dateFrom}` : "",
    filters.dateTo ? `To: ${filters.dateTo}` : "",
  ].filter(Boolean);
  const filterText = filterLabels.length ? filterLabels.join(" | ") : "All complaints";

  function drawPageHeader() {
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(15);
    pdf.setTextColor(28, 73, 52);
    pdf.text("CitySathi Complaint Report", margin, 12);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8);
    pdf.setTextColor(90, 103, 94);
    pdf.text(`Generated: ${generatedAt.toLocaleString("en-IN")}`, margin, 18);
    pdf.text(`Filters: ${filterText}`, margin, 23);

    let x = margin;
    const headerY = 28;
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(7.5);
    pdf.setTextColor(255, 255, 255);
    pdf.setDrawColor(96, 123, 103);
    columns.forEach((column) => {
      pdf.setFillColor(36, 91, 62);
      pdf.rect(x, headerY, column.width, 9, "FD");
      pdf.text(column.title, x + 2, headerY + 5.8);
      x += column.width;
    });
    return headerY + 9;
  }

  let y = drawPageHeader();
  rows.forEach((row) => {
    const values = columns.map((column) => {
      const value = row[column.key];
      if (column.key === "submission_date" && value) {
        const date = new Date(value);
        return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleDateString("en-IN");
      }
      return value === null || value === undefined || value === "" ? "—" : String(value);
    });
    const cellLines = values.map((value, index) =>
      pdf.splitTextToSize(value, columns[index].width - 4)
    );
    const lineCount = Math.max(...cellLines.map((lines) => lines.length), 1);
    const rowHeight = Math.max(8, lineCount * 3.4 + 3);
    if (y + rowHeight > pageHeight - 14) {
      pdf.addPage();
      y = drawPageHeader();
    }

    let x = margin;
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(7.5);
    pdf.setTextColor(38, 48, 41);
    pdf.setDrawColor(196, 207, 198);
    columns.forEach((column, index) => {
      pdf.setFillColor(255, 255, 255);
      pdf.rect(x, y, column.width, rowHeight, "FD");
      pdf.text(cellLines[index], x + 2, y + 4.5);
      x += column.width;
    });
    y += rowHeight;
  });

  const pageCount = pdf.internal.getNumberOfPages();
  for (let page = 1; page <= pageCount; page += 1) {
    pdf.setPage(page);
    pdf.setFont("helvetica", "normal");
    pdf.setFontSize(8);
    pdf.setTextColor(90, 103, 94);
    pdf.text(`Page ${page} of ${pageCount}`, pageWidth - margin, pageHeight - 6, {
      align: "right",
    });
  }
  pdf.save(`citysathi-complaint-report-${generatedAt.toISOString().slice(0, 10)}.pdf`);
}

function StatCard({ label, value, note, icon: Icon, tone }) {
  return (
    <div className={`ad-stat-card ad-tone-${tone} rs-stat-static`} role="group" aria-label={`${label}: ${value}`}>
      <span className="ad-stat-icon"><Icon size={20} aria-hidden="true" /></span>
      <span className="ad-stat-body">
        <span className="ad-stat-label">{label}</span>
        <span className="ad-stat-value">{value}</span>
        <span className="ad-stat-note">{note}</span>
      </span>
    </div>
  );
}

function ChartEmpty({ children = "No complaint data is available for this selection." }) {
  return <p className="rs-chart-empty">{children}</p>;
}

function Breakdown({ title, items, labelKey, color = FALLBACK_COLOR }) {
  const max = items.reduce((largest, item) => Math.max(largest, item.count), 0);
  const keyOccurrences = new Map();

  return (
    <section className="ad-card" aria-label={title}>
      <div className="ad-card-head"><h2>{title}</h2></div>
      {items.length === 0 ? <ChartEmpty /> : (
        <ul className="rs-bars">
          {items.map((item) => {
            const label = item[labelKey] || "Unspecified";
            const regionId = item.region_id ?? item.regionId;
            const locationId = item.location_id ?? item.locationId;
            const stableId = item.id ?? (
              regionId != null || locationId != null
                ? `${regionId ?? ""}:${locationId ?? ""}`
                : null
            );
            const keyBase = stableId == null
              ? `${label}:${item.count ?? item.total ?? ""}`
              : `${label}:${stableId}`;
            const occurrence = keyOccurrences.get(keyBase) || 0;
            keyOccurrences.set(keyBase, occurrence + 1);

            return (
              <li key={`${keyBase}:${occurrence}`}>
                <span className="rs-bar-label">{label}</span>
                <span className="rs-bar-track" aria-hidden="true">
                  <span
                    className="rs-bar-fill"
                    style={{ width: `${max ? Math.max((item.count / max) * 100, 2) : 0}%`, background: color }}
                  />
                </span>
                <span className="rs-bar-value">{item.count}</span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function ReportsAnalytics() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [data, setData] = useState(null);
  const [baseData, setBaseData] = useState(null);
  const [urgentComplaints, setUrgentComplaints] = useState([]);
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const [department, setDepartment] = useState("All");
  const [status, setStatus] = useState("All");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const filtersInvalid = Boolean(dateFrom && dateTo && dateFrom > dateTo);
  const filtersActive = department !== "All" || status !== "All" || Boolean(dateFrom || dateTo);

  useEffect(() => {
    let active = true;
    getUrgentComplaints()
      .then((items) => { if (active) setUrgentComplaints(items); })
      .catch((requestError) => { if (active) setError(requestError.message || "Unable to load urgent complaints."); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (filtersInvalid) {
      return undefined;
    }
    let active = true;
    getReportAnalytics({
      dateFrom,
      dateTo,
      department: department === "All" ? undefined : department,
      status: status === "All" ? undefined : status,
    })
      .then((result) => {
        if (!active) return;
        setData(result);
        if (!dateFrom && !dateTo && department === "All" && status === "All") setBaseData(result);
      })
      .catch((requestError) => {
        if (active) {
          setData(null);
          setError(requestError.message || "Unable to load complaint analytics.");
        }
      })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [department, status, dateFrom, dateTo, filtersInvalid]);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const departments = useMemo(
    () => (baseData?.departments || []).map((item) => item.department),
    [baseData]
  );
  const statuses = useMemo(
    () => Object.keys(STATUS_COLORS).filter((value) => value !== "Other" && (baseData?.statuses?.[value.toLowerCase().replace(" ", "_")] || baseData?.statuses?.other)),
    [baseData]
  );
  const summary = (!filtersInvalid && data) || {
    total: 0,
    statuses: { pending: 0, in_progress: 0, resolved: 0, rejected: 0, other: 0 },
    categories: [],
    departments: [],
    regions: [],
    priorities: [],
    monthly: [],
  };
  const statusItems = [
    { status: "Pending", count: summary.statuses.pending || 0 },
    { status: "In Progress", count: summary.statuses.in_progress || 0 },
    { status: "Resolved", count: summary.statuses.resolved || 0 },
    { status: "Rejected", count: summary.statuses.rejected || 0 },
    { status: "Other", count: summary.statuses.other || 0 },
  ].filter((item) => item.count > 0);
  let chartCursor = 0;
  const statusChart = statusItems.map((item) => {
    const start = chartCursor;
    chartCursor += summary.total ? (item.count / summary.total) * 100 : 0;
    return `${STATUS_COLORS[item.status]} ${start}% ${chartCursor}%`;
  }).join(", ");
  const resolutionRate = summary.total ? (summary.statuses.resolved / summary.total) * 100 : null;
  const maxMonth = summary.monthly.reduce((maximum, item) => Math.max(maximum, item.total), 0);

  function clearFilters() {
    setError("");
    setLoading(true);
    setDepartment("All");
    setStatus("All");
    setDateFrom("");
    setDateTo("");
  }

  function changeFilter(setter) {
    return (event) => {
      setError("");
      setLoading(true);
      setter(event.target.value);
    };
  }

  async function showComplaint(complaint) {
    try {
      setSelectedComplaint(await getAdminComplaint(complaint.id));
    } catch (requestError) {
      setError(requestError.message || "Unable to load complaint details.");
    }
  }

  async function exportPdf() {
    setExporting(true);
    setError("");
    try {
      const report = await getReportAnalytics({
        dateFrom,
        dateTo,
        department: department === "All" ? undefined : department,
        status: status === "All" ? undefined : status,
        includeComplaints: true,
      });
      if (!Array.isArray(report.complaints)) {
        throw new Error("The server did not return complaint report rows.");
      }
      if (report.complaints.length === 0) {
        setNotice("No complaints match the current filters.");
        return;
      }
      await downloadReportPdf(report.complaints, {
        dateFrom,
        dateTo,
        department: department === "All" ? "" : department,
        status: status === "All" ? "" : status,
      });
    } catch (requestError) {
      setError(requestError.message || "Unable to generate the complaint report.");
    } finally {
      setExporting(false);
    }
  }

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="reports"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={(label) => setNotice(`${label} is not available.`)}
      />
      <div className="ad-main">
        <AdminHeader
          title="Reports & Analytics"
          subtitle="Complaint statistics and department performance from the CitySathi database."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={showComplaint}
        />
        <main className="ad-content">
          <section className="ad-card" aria-labelledby="rs-filters-title">
            <div className="ad-card-head"><h2 id="rs-filters-title">Report Filters</h2></div>
            <div className="rs-filters">
              <div className="rs-field">
                <label htmlFor="rs-department">Department</label>
                <select id="rs-department" className="rs-input" value={department} onChange={changeFilter(setDepartment)}>
                  <option value="All">All departments</option>
                  {departments.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </div>
              <div className="rs-field">
                <label htmlFor="rs-status">Status</label>
                <select id="rs-status" className="rs-input" value={status} onChange={changeFilter(setStatus)}>
                  <option value="All">All statuses</option>
                  {statuses.map((item) => <option key={item} value={item}>{item}</option>)}
                </select>
              </div>
              <div className="rs-field">
                <label htmlFor="rs-from">From date</label>
                <input id="rs-from" className="rs-input" type="date" value={dateFrom} onChange={changeFilter(setDateFrom)} />
              </div>
              <div className="rs-field">
                <label htmlFor="rs-to">To date</label>
                <input id="rs-to" className="rs-input" type="date" value={dateTo} onChange={changeFilter(setDateTo)} />
              </div>
              <button type="button" className="ad-link-btn rs-clear-btn" onClick={clearFilters} disabled={!filtersActive}>Clear filters</button>
            </div>
            {filtersInvalid && <p className="rs-range-error" role="alert">The start date must be on or before the end date.</p>}
            {loading && !filtersInvalid && <p className="rs-hint" role="status">Loading report data...</p>}
            {error && <p className="ad-error" role="alert">{error}</p>}
            <div className="rs-summary" role="status" aria-live="polite">
              <h3>Report summary</h3>
              <p>{summary.total === 0 ? "No complaints match the current filters." : `${summary.total} complaints match the current filters, including ${summary.statuses.resolved || 0} resolved, ${summary.statuses.in_progress || 0} in progress and ${summary.statuses.pending || 0} pending.`}</p>
            </div>
          </section>

          <section className="ad-stats rs-stats" aria-label="Complaint statistics">
            <StatCard label="Total Complaints" value={summary.total} note="Matching database records" icon={ClipboardList} tone="green" />
            <StatCard label="Pending" value={summary.statuses.pending || 0} note="Awaiting action" icon={Clock} tone="gold" />
            <StatCard label="In Progress" value={summary.statuses.in_progress || 0} note="Being worked on" icon={Activity} tone="teal" />
            <StatCard label="Resolved" value={summary.statuses.resolved || 0} note="Completed" icon={BadgeCheck} tone="leaf" />
            <StatCard label="Rejected" value={summary.statuses.rejected || 0} note="Rejected records" icon={Ban} tone="gold" />
            <StatCard label="Resolution Rate" value={formatPercent(resolutionRate)} note="Resolved / total complaints" icon={Percent} tone="green" />
          </section>

          <div className="rs-grid-2">
            <section className="ad-card" aria-labelledby="rs-status-title">
              <div className="ad-card-head"><h2 id="rs-status-title">Complaint Status Distribution</h2></div>
              {statusItems.length === 0 ? <ChartEmpty /> : (
                <div className="rs-donut-layout">
                  <div className="rs-donut" style={{ background: `conic-gradient(${statusChart})` }} role="img" aria-label={`${summary.total} complaints by status`}>
                    <div className="rs-donut-hole"><strong>{summary.total}</strong><span>complaints</span></div>
                  </div>
                  <ul className="rs-legend">
                    {statusItems.map((item) => (
                      <li key={item.status}>
                        <span className="rs-swatch" style={{ background: STATUS_COLORS[item.status] }} aria-hidden="true" />
                        <span className="rs-legend-label">{item.status}</span>
                        <span className="rs-legend-count">{item.count}</span>
                        <span className="rs-legend-percent">{((item.count / summary.total) * 100).toFixed(1)}%</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
            <Breakdown title="Complaints by Category" items={summary.categories} labelKey="category" />
            <Breakdown title="Complaints by Department" items={summary.departments} labelKey="department" />
            <Breakdown title="Complaints by Region" items={summary.regions} labelKey="region" color="#3f8f8a" />
            <Breakdown title="Complaints by Priority" items={summary.priorities} labelKey="priority" color="#d4a62a" />
          </div>

          <section className="ad-card" aria-labelledby="rs-trend-title">
            <div className="ad-card-head"><h2 id="rs-trend-title">Complaint Trends by Month</h2></div>
            {summary.monthly.length === 0 ? <ChartEmpty>There are no dated complaints in this selection.</ChartEmpty> : (
              <ul className="rs-trend">
                {summary.monthly.map((month) => (
                  <li className="rs-trend-col" key={month.month} aria-label={`${formatMonth(month.month)}: ${month.total} complaints`}>
                    <span className="rs-trend-total">{month.total}</span>
                    <div className="rs-trend-track" aria-hidden="true">
                      <div className="rs-trend-bar" style={{ height: `${maxMonth ? Math.max((month.total / maxMonth) * 100, 3) : 0}%` }}>
                        {["pending", "in_progress", "resolved", "other"].map((key) => month[key] > 0 && (
                          <span key={key} className="rs-trend-seg" style={{ flex: `${month[key]} 1 0`, background: STATUS_COLORS[key === "in_progress" ? "In Progress" : key.charAt(0).toUpperCase() + key.slice(1)] || FALLBACK_COLOR }} title={`${key}: ${month[key]}`} />
                        ))}
                      </div>
                    </div>
                    <span className="rs-trend-label">{formatMonth(month.month)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="ad-card" aria-labelledby="rs-table-title">
            <div className="ad-card-head">
              <h2 id="rs-table-title">Department Performance</h2>
              <button type="button" className="ad-primary-btn rs-export-btn" onClick={exportPdf} disabled={!summary.total || exporting || loading || filtersInvalid}>
                <Download size={15} aria-hidden="true" /> {exporting ? "Generating PDF..." : "Export PDF"}
              </button>
            </div>
            {summary.departments.length === 0 ? <ChartEmpty /> : (
              <div className="rs-table-wrap" tabIndex={0} role="region" aria-label="Department performance table, scrollable">
                <table className="rs-table">
                  <thead><tr><th scope="col">Department</th><th scope="col" className="rs-num">Total Complaints</th><th scope="col" className="rs-num">Pending</th><th scope="col" className="rs-num">In Progress</th><th scope="col" className="rs-num">Resolved</th><th scope="col" className="rs-rate-col">Resolution Rate</th></tr></thead>
                  <tbody>{summary.departments.map((row) => (
                    <tr key={row.department}>
                      <th scope="row">{row.department}</th>
                      <td className="rs-num">{row.total}</td>
                      <td className="rs-num">{row.pending}</td>
                      <td className="rs-num">{row.in_progress}</td>
                      <td className="rs-num">{row.resolved}</td>
                      <td className="rs-rate-col"><span className="rs-rate"><span className="rs-rate-track" aria-hidden="true"><span className="rs-rate-fill" style={{ width: `${row.rate}%` }} /></span><span className="rs-rate-text">{formatPercent(row.rate)}</span></span></td>
                    </tr>
                  ))}</tbody>
                  <tfoot><tr><th scope="row">All shown departments</th><td className="rs-num">{summary.total}</td><td className="rs-num">{summary.statuses.pending || 0}</td><td className="rs-num">{summary.statuses.in_progress || 0}</td><td className="rs-num">{summary.statuses.resolved || 0}</td><td className="rs-rate-col"><span className="rs-rate-text">{formatPercent(resolutionRate)}</span></td></tr></tfoot>
                </table>
              </div>
            )}
          </section>
        </main>
      </div>

      {selectedComplaint && <ComplaintDetailsModal complaint={selectedComplaint} onClose={() => setSelectedComplaint(null)} />}
      {notice && <div className="ad-toast" role="status" aria-live="polite">{notice}</div>}
    </div>
  );
}

export default ReportsAnalytics;
