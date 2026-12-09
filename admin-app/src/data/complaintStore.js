import { useEffect, useSyncExternalStore, useState } from "react";
import {
  UNASSIGNED_DEPARTMENT,
  getComplaintDepartment,
  normalizeDepartment,
  normalizeRegion,
} from "./departmentsData";
import {
  getAdminComplaints,
  updateComplaintAssignment,
  updateComplaintStatus,
} from "../services/adminComplaintService";
import { getOfficers } from "../services/adminOfficerService";

/* Shared UI cache. The database-backed API remains the source of truth. */

/* Allowed status changes. Only the three values already used by the project. */
export const STATUS_WORKFLOW = {
  Pending: ["In Progress"],
  "In Progress": ["Pending", "Resolved"],
  Resolved: ["Pending"], // reopen
};

export function getAllowedNextStatuses(status) {
  return STATUS_WORKFLOW[status] || [];
}

/* Active officers who belong to the complaint's department. */
export function getEligibleOfficers(officers, complaint) {
  const department = getComplaintDepartment(complaint);
  if (department === UNASSIGNED_DEPARTMENT) return [];
  return officers.filter(
    (officer) =>
      officer.status === "Active" &&
      normalizeDepartment(officer.department) === normalizeDepartment(department) &&
      normalizeRegion(officer.region) === normalizeRegion(complaint.region)
  );
}

/* ---------------- State ---------------- */

function createInitialState() {
  return {
    complaints: [],
    officers: [],
    assignments: {},
    activity: [],
  };
}

/* Officers keep the same shape as before: assignedIds lists the officer's OPEN
   (not Resolved) complaints. A resolved complaint keeps its officer in
   `assignments`, so the history is not lost. */
function derive(raw) {
  const openByOfficer = new Map();
  const rawOfficersById = new Map(raw.officers.map((officer) => [officer.id, officer]));
  raw.complaints.forEach((complaint) => {
    const officerId = raw.assignments[complaint.id];
    if (!officerId || complaint.status === "Resolved") return;
    const officer = rawOfficersById.get(officerId);
    if (!officer || getEligibleOfficers([officer], complaint).length === 0) return;
    if (!openByOfficer.has(officerId)) openByOfficer.set(officerId, []);
    openByOfficer.get(officerId).push(complaint.id);
  });

  const officers = raw.officers.map((officer) => ({
    ...officer,
    assignedIds: openByOfficer.get(officer.id) || [],
  }));

  return {
    complaints: raw.complaints,
    officers,
    assignments: raw.assignments,
    activity: raw.activity,
    complaintsById: new Map(raw.complaints.map((complaint) => [complaint.id, complaint])),
    officersById: new Map(officers.map((officer) => [officer.id, officer])),
    urgent: raw.complaints.filter(
      (complaint) => complaint.status === "Pending" && complaint.priority === "High"
    ),
  };
}

let raw = createInitialState();
let snapshot = derive(raw);
const listeners = new Set();

function commit(nextRaw) {
  raw = nextRaw;
  snapshot = derive(raw);
  listeners.forEach((listener) => listener());
}

function subscribe(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot() {
  return snapshot;
}

function normalizeComplaint(record) {
  const rawLocation = record.address || record.location;
  const location =
    rawLocation && typeof rawLocation === "object"
      ? rawLocation.address || ""
      : rawLocation || "";
  const createdAt = record.created_at || record.reportedOn || record.date;
  const date = createdAt ? new Date(createdAt) : null;
  const reportedOn =
    date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString() : "";
  return {
    ...record,
    id: record.id || record.complaint_code || record.complaint_id,
    type: record.category || record.type || record.issue_type || record.issueType || "",
    location,
    department: record.department || UNASSIGNED_DEPARTMENT,
    region: record.region || "",
    priority: record.priority || "Medium",
    status: record.status || "Pending",
    reportedOn,
    assignmentReason: record.assignment_reason || "",
    assignmentStatus:
      record.assignment_status ||
      (record.assigned_officer_id || record.assignedOfficerId ? "assigned" : "unassigned"),
    assignedOfficerId:
      record.assigned_officer_id || record.assignedOfficerId || null,
  };
}

function normalizeOfficer(record) {
  const rawStatus = String(record.status || "").toLowerCase();
  return {
    ...record,
    id: record.id || record.officer_id,
    department: record.department || record.department_name || record.department_id || "",
    region: record.region || record.region_name || record.region_id || "",
    status: rawStatus === "active" ? "Active" : rawStatus === "inactive" ? "Inactive" : "Inactive",
  };
}

function replaceComplaintRecord(record, kind, message) {
  const complaint = normalizeComplaint(record);
  const assignments = { ...raw.assignments };
  if (complaint.assignedOfficerId) {
    assignments[complaint.id] = complaint.assignedOfficerId;
  } else {
    delete assignments[complaint.id];
  }
  const complaints = raw.complaints.some((item) => item.id === complaint.id)
    ? raw.complaints.map((item) => item.id === complaint.id ? complaint : item)
    : [complaint, ...raw.complaints];
  commit(
    withActivity(
      { ...raw, complaints, assignments },
      kind,
      message
    )
  );
  return complaint;
}

let dataLoadPromise = null;

export async function refreshAdminStore() {
  if (dataLoadPromise) return dataLoadPromise;
  dataLoadPromise = Promise.all([getAdminComplaints(), getOfficers()])
    .then(([complaints, officers]) => {
      const normalizedComplaints = complaints.map(normalizeComplaint);
      const assignments = {};
      normalizedComplaints.forEach((complaint) => {
        if (complaint.assignedOfficerId) {
          assignments[complaint.id] = complaint.assignedOfficerId;
        }
      });
      commit({
        complaints: normalizedComplaints,
        officers: officers.map(normalizeOfficer),
        assignments,
        activity: raw.activity,
      });
    })
    .finally(() => {
      dataLoadPromise = null;
    });
  return dataLoadPromise;
}

export function useAdminData() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    const load = () => {
      refreshAdminStore()
        .then(() => {
          if (active) {
            setError("");
            setLoading(false);
          }
        })
        .catch((loadError) => {
          if (active) {
            setError(
              loadError instanceof Error
                ? loadError.message
                : "Unable to load administrator complaint data."
            );
            setLoading(false);
          }
        });
    };
    Promise.resolve().then(load);
    const timer = window.setInterval(load, 30000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  return { loading, error };
}

/* ---------------- Actions ---------------- */

let activitySeq = 0;

function withActivity(base, kind, text) {
  activitySeq += 1;
  const entry = { id: `act-${activitySeq}`, kind, text, at: Date.now() };
  return { ...base, activity: [entry, ...base.activity].slice(0, 20) };
}

function fail(error) {
  return { ok: false, error };
}

/* Assigns or reassigns a complaint. Never changes the complaint's status. */
export async function assignOfficer(complaintId, officerId) {
  const complaint = snapshot.complaintsById.get(complaintId);
  if (!complaint) return fail("This complaint could not be found.");
  if (complaint.status === "Resolved") {
    return fail("Resolved complaints cannot be assigned. Reopen the complaint first.");
  }

  const officer = snapshot.officersById.get(officerId);
  if (!officer) return fail("This officer could not be found.");
  if (officer.status !== "Active") return fail(`${officer.name} is inactive and cannot take complaints.`);

  const department = getComplaintDepartment(complaint);
  if (normalizeDepartment(officer.department) !== normalizeDepartment(department)) {
    return fail(`${officer.name} belongs to ${officer.department}, not ${department}.`);
  }
  if (normalizeRegion(officer.region) !== normalizeRegion(complaint.region)) {
    return fail(`${officer.name} is assigned to ${officer.region}, not this complaint's region.`);
  }

  const previousId = raw.assignments[complaintId] || null;
  if (previousId === officerId) return fail(`${officer.name} is already assigned to this complaint.`);

  const previous = previousId ? snapshot.officersById.get(previousId) || null : null;
  const text = previous
    ? `${complaintId} reassigned from ${previous.name} to ${officer.name}`
    : `${complaintId} assigned to ${officer.name}`;
  try {
    const response = await updateComplaintAssignment(complaintId, officerId);
    replaceComplaintRecord(response.complaint, "assignment", text);
    return { ok: true, officer, previous };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Unable to save the assignment.");
  }
}

/* Moves a complaint along the workflow Pending -> In Progress -> Resolved. */
export async function changeStatus(complaintId, nextStatus) {
  const complaint = snapshot.complaintsById.get(complaintId);
  if (!complaint) return fail("This complaint could not be found.");

  const previousStatus = complaint.status;
  if (!getAllowedNextStatuses(previousStatus).includes(nextStatus)) {
    return fail(`A ${previousStatus} complaint cannot be changed to ${nextStatus}.`);
  }

  const officerId = raw.assignments[complaintId];
  if (nextStatus === "In Progress" && !(officerId && snapshot.officersById.has(officerId))) {
    return fail("Assign an officer before moving this complaint to In Progress.");
  }

  try {
    const response = await updateComplaintStatus(complaintId, nextStatus);
    replaceComplaintRecord(
      response.complaint,
      "status",
      `${complaintId} changed from ${previousStatus} to ${nextStatus}`
    );
    return { ok: true, previousStatus, status: nextStatus };
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Unable to update complaint status.");
  }
}

/* Same signature as a React useState setter, so Officer Management can keep its
   existing add / edit / activate / deactivate code. */
export function setOfficers(updater) {
  const next = typeof updater === "function" ? updater(snapshot.officers) : updater;
  const base = next.map((officer) => {
    const copy = { ...officer };
    delete copy.assignedIds;
    return copy;
  });
  commit({ ...raw, officers: base });
}

/* Current state outside React (used by tests and non-component code). */
export function getStoreSnapshot() {
  return snapshot;
}

/* Reset all in-memory records (used by tests). */
export function resetStore() {
  commit(createInitialState());
}

/* ---------------- React hooks ---------------- */

export function useComplaintStore() {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useActivity() {
  return useComplaintStore().activity;
}

export function useComplaints() {
  return useComplaintStore().complaints;
}

export function useOfficers() {
  return useComplaintStore().officers;
}

export function useUrgentComplaints() {
  return useComplaintStore().urgent;
}
