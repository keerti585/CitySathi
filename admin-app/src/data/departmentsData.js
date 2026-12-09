/* Complaints with these statuses count as "open" on the Department page. */
export const OPEN_COMPLAINT_STATUSES = ["Pending", "In Progress"];

export const UNASSIGNED_DEPARTMENT = "Unassigned";

export function formatDepartmentId(number) {
  return `DEP-${String(number).padStart(3, "0")}`;
}

export function getNextDepartmentId(departments) {
  const highest = departments.reduce((max, department) => {
    const match = /^DEP-(\d+)$/i.exec(department.id);
    return match ? Math.max(max, Number(match[1])) : max;
  }, 0);
  return formatDepartmentId(highest + 1);
}

export function normalizeKey(value) {
  return String(value || "").trim().toLowerCase().replace(/[\s_-]+/g, " ");
}

function compactKey(value) {
  return String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
}

const CATEGORY_DEPARTMENTS = {
  garbage: "Sanitation",
  wastecollection: "Sanitation",
  garbageoverflow: "Sanitation",
  pothole: "PWD",
  roaddamage: "PWD",
  brokenstreetlight: "Streetlight",
  brokendamagedstreetlight: "Streetlight",
  damagedstreetlight: "Streetlight",
  streetlight: "Streetlight",
  electricalissues: "Streetlight",
  waterleakage: "Water Supply",
  watersupplyissues: "Water Supply",
};

const DEPARTMENT_ALIASES = {
  sanitation: ["sanitation", "waste management", "garbage management", "garbage"],
  pwd: ["pwd", "public works", "public works department", "roads", "roads infrastructure"],
  streetlight: ["streetlight", "streetlights", "electrical", "electrical department"],
  "water supply": ["water supply", "water", "water department"],
};

export function getCategoryDepartment(category) {
  return CATEGORY_DEPARTMENTS[compactKey(category)] || UNASSIGNED_DEPARTMENT;
}

export function normalizeDepartment(value) {
  const key = normalizeKey(value);
  const compact = compactKey(value);
  for (const [canonical, aliases] of Object.entries(DEPARTMENT_ALIASES)) {
    if (aliases.some((alias) => compactKey(alias) === compact)) return canonical;
  }
  return key;
}

export function normalizeRegion(value) {
  return compactKey(value);
}

/* Returns the department recorded on the complaint, if any. */
export function getComplaintDepartment(complaint) {
  if (complaint && typeof complaint.department === "string" && complaint.department.trim() !== "") {
    const categoryDepartment = getCategoryDepartment(complaint.type || complaint.category);
    if (categoryDepartment !== UNASSIGNED_DEPARTMENT) return categoryDepartment;
    return complaint.department.trim();
  }
  return getCategoryDepartment(complaint && (complaint.type || complaint.category));
}

/* Maps complaint id -> department name from the complaint or its assignment. */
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
