import { useSyncExternalStore } from "react";
import { COMPLAINTS } from "./complaintsData";
import { INITIAL_OFFICERS } from "./officersData";
import { UNASSIGNED_DEPARTMENT, getComplaintDepartment } from "./departmentsData";

/* ------------------------------------------------------------------ */
/* Shared in-memory store for complaints, officers and assignments.    */
/*                                                                     */
/* Every admin page reads from here, so an assignment or status change */
/* made on one page shows up on all the others.                        */
/*                                                                     */
/* This is NOT a database. State lives in the browser tab's memory:    */
/* it survives moving between admin pages but is lost when the page is */
/* refreshed or closed. Replace the actions below with API calls when  */
/* the FastAPI backend exists.                                         */
/*                                                                     */
/* The static arrays in complaintsData.js and officersData.js are only */
/* the seed values. They are never modified.                           */
/* ------------------------------------------------------------------ */

/* Allowed status changes. Only the three values already used by the project. */
export const STATUS_WORKFLOW = {
  Pending: ["In Progress"],
  "In Progress": ["Pending", "Resolved"],
  Resolved: ["Pending"], // reopen
};

export function getAllowedNextStatuses(status) {
  return STATUS_WORKFLOW[status] || [];
}

function normalize(value) {
  return String(value || "").trim().toLowerCase();
}

/* Active officers who belong to the complaint's department. */
export function getEligibleOfficers(officers, complaint) {
  const department = getComplaintDepartment(complaint);
  if (department === UNASSIGNED_DEPARTMENT) return [];
  return officers.filter(
    (officer) => officer.status === "Active" && normalize(officer.department) === normalize(department) && normalize(officer.region) === normalize(complaint.region || complaint.location)
  );
}

/* ---------------- State ---------------- */

function createSeedState() {
  /* Officer assignments in the seed data become the initial assignment map. */
  const assignments = {};
  INITIAL_OFFICERS.forEach((officer) => {
    officer.assignedIds.forEach((complaintId) => {
      if (!(complaintId in assignments)) assignments[complaintId] = officer.id;
    });
  });

  return {
    complaints: COMPLAINTS.map((complaint) => ({ ...complaint })),
    /* assignedIds is derived from `assignments`, so it is not stored on officers. */
    officers: INITIAL_OFFICERS.map((officer) => {
      const base = { ...officer };
      delete base.assignedIds;
      return base;
    }),
    assignments,
    /* Session activity feed for the header bell: newest first, capped. */
    activity: [],
  };
}

/* Officers keep the same shape as before: assignedIds lists the officer's OPEN
   (not Resolved) complaints. A resolved complaint keeps its officer in
   `assignments`, so the history is not lost. */
function derive(raw) {
  const openByOfficer = new Map();
  raw.complaints.forEach((complaint) => {
    const officerId = raw.assignments[complaint.id];
    if (!officerId || complaint.status === "Resolved") return;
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

let raw = createSeedState();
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
export function assignOfficer(complaintId, officerId) {
  const complaint = snapshot.complaintsById.get(complaintId);
  if (!complaint) return fail("This complaint could not be found.");
  if (complaint.status === "Resolved") {
    return fail("Resolved complaints cannot be assigned. Reopen the complaint first.");
  }

  const officer = snapshot.officersById.get(officerId);
  if (!officer) return fail("This officer could not be found.");
  if (officer.status !== "Active") return fail(`${officer.name} is inactive and cannot take complaints.`);

  const department = getComplaintDepartment(complaint);
  if (normalize(officer.department) !== normalize(department)) {
    return fail(`${officer.name} belongs to ${officer.department}, not ${department}.`);
  }
  if (normalize(officer.region) !== normalize(complaint.region || complaint.location)) {
    return fail(`${officer.name} is assigned to ${officer.region}, not this complaint's region.`);
  }

  const previousId = raw.assignments[complaintId] || null;
  if (previousId === officerId) return fail(`${officer.name} is already assigned to this complaint.`);

  const previous = previousId ? snapshot.officersById.get(previousId) || null : null;
  const text = previous
    ? `${complaintId} reassigned from ${previous.name} to ${officer.name}`
    : `${complaintId} assigned to ${officer.name}`;
  commit(withActivity({ ...raw, assignments: { ...raw.assignments, [complaintId]: officerId } }, "assignment", text));
  return { ok: true, officer, previous };
}

/* Moves a complaint along the workflow Pending -> In Progress -> Resolved. */
export function changeStatus(complaintId, nextStatus) {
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

  commit(
    withActivity(
      {
        ...raw,
        complaints: raw.complaints.map((item) =>
          item.id === complaintId ? { ...item, status: nextStatus } : item
        ),
      },
      "status",
      `${complaintId} changed from ${previousStatus} to ${nextStatus}`
    )
  );
  return { ok: true, previousStatus, status: nextStatus };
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

/* Back to the seed data (used by tests). */
export function resetStore() {
  commit(createSeedState());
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
