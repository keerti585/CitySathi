import { DEPARTMENTS } from "./officersData";
import { TYPE_META } from "./complaintsData";

/* Departments are built from the existing DEPARTMENTS list in officersData.js,
   so department names stay identical across Officer Management, Complaints and
   this page. Nothing here is persisted: it is demo data. */

/* Complaints with these statuses count as "open" on the Department page. */
export const OPEN_COMPLAINT_STATUSES = ["Pending", "In Progress"];

export const UNASSIGNED_DEPARTMENT = "Unassigned";

/* Optional descriptions, keyed by the exact department name used in
   officersData.js. Missing keys fall back to a generic sentence, e.g.
     "Water Supply": "Handles supply interruptions, leakages and quality complaints.",
*/
export const DEPARTMENT_DESCRIPTIONS = {};

function defaultDescription(name) {
  return `Handles civic complaints routed to the ${name} department.`;
}

export function formatDepartmentId(number) {
  return `DEP-${String(number).padStart(3, "0")}`;
}

export function buildInitialDepartments() {
  return DEPARTMENTS.map((name, index) => ({
    id: formatDepartmentId(index + 1),
    name,
    /* dataKey is the department name used by officers and complaints.
       It stays fixed if the display name is edited, so counts stay linked. */
    dataKey: name,
    description: DEPARTMENT_DESCRIPTIONS[name] || defaultDescription(name),
    status: "Active",
  }));
}

export const INITIAL_DEPARTMENTS = buildInitialDepartments();

export function getNextDepartmentId(departments) {
  const highest = departments.reduce((max, department) => {
    const match = /^DEP-(\d+)$/i.exec(department.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return formatDepartmentId(highest + 1);
}

function normalizeKey(value) {
  return String(value || "").trim().toLowerCase();
}

/* The department a complaint belongs to. Complaint records carry a category
   (type), and each category is routed to one department in TYPE_META. A
   complaint may also carry its own department field, which takes priority.
   Returns UNASSIGNED_DEPARTMENT when neither is available. */
export function getComplaintDepartment(complaint) {
  if (complaint && typeof complaint.department === "string" && complaint.department.trim() !== "") {
    return complaint.department.trim();
  }
  const meta = complaint ? TYPE_META[complaint.type] : undefined;
  if (meta && typeof meta.department === "string" && meta.department.trim() !== "") {
    return meta.department.trim();
  }
  return UNASSIGNED_DEPARTMENT;
}

/* Maps complaint id -> department name. Uses the complaint's own department or
   its category routing first, then the department of the officer the complaint
   is assigned to. */
function mapComplaintsToDepartments(officers, complaints) {
  const byAssignedOfficer = new Map();
  officers.forEach((officer) => {
    officer.assignedIds.forEach((complaintId) => {
      if (!byAssignedOfficer.has(complaintId)) {
        byAssignedOfficer.set(complaintId, officer.department);
      }
    });
  });

  const result = new Map();
  complaints.forEach((complaint) => {
    let department = getComplaintDepartment(complaint);
    if (department === UNASSIGNED_DEPARTMENT) department = byAssignedOfficer.get(complaint.id);
    if (department) result.set(complaint.id, department);
  });
  return result;
}

/* Returns Map(departmentId -> { officers, activeOfficers, openComplaints, pending, inProgress }). */
export function buildDepartmentMetrics(departments, officers, complaints) {
  const complaintDepartments = mapComplaintsToDepartments(officers, complaints);
  const metrics = new Map();
  const idByKey = new Map();

  departments.forEach((department) => {
    metrics.set(department.id, {
      officers: [],
      activeOfficers: 0,
      openComplaints: [],
      pending: 0,
      inProgress: 0,
    });
    idByKey.set(normalizeKey(department.dataKey), department.id);
  });

  officers.forEach((officer) => {
    const departmentId = idByKey.get(normalizeKey(officer.department));
    if (!departmentId) return;
    const entry = metrics.get(departmentId);
    entry.officers.push(officer);
    if (officer.status === "Active") entry.activeOfficers += 1;
  });

  complaints.forEach((complaint) => {
    if (!OPEN_COMPLAINT_STATUSES.includes(complaint.status)) return;
    const departmentName = complaintDepartments.get(complaint.id);
    if (!departmentName) return;
    const departmentId = idByKey.get(normalizeKey(departmentName));
    if (!departmentId) return;
    const entry = metrics.get(departmentId);
    entry.openComplaints.push(complaint);
    if (complaint.status === "Pending") entry.pending += 1;
    if (complaint.status === "In Progress") entry.inProgress += 1;
  });

  return metrics;
}