import {
  UNASSIGNED_DEPARTMENT,
  getComplaintDepartment,
  normalizeDepartment,
  normalizeRegion,
} from "../data/departmentsData";
import { getEligibleOfficers } from "../data/complaintStore";

/* ------------------------------------------------------------------ */
/* Rule-based assignment recommendations.                              */
/*                                                                     */
/* This is NOT a trained AI model and uses no external service. It is  */
/* a small set of fixed, readable rules applied to the shared store:   */
/*                                                                     */
/*  1. Only ACTIVE officers of the complaint's department are eligible */
/*     (same rule as getEligibleOfficers in complaintStore.js).        */
/*  2. Resolved complaints are never assigned or reassigned.           */
/*  3. The officer with the fewest OPEN complaints wins.               */
/*  4. Ties: for High-priority complaints, fewer High-priority open    */
/*     complaints wins; otherwise the lower officer ID wins.           */
/*  5. A complaint that already has an eligible officer is only moved  */
/*     if that makes the load more even (candidate load + 1 is still  */
/*     below the current officer's load).                              */
/*                                                                     */
/* Nothing here writes to the store. Approving is done by the page     */
/* calling assignOfficer() from complaintStore.js.                     */
/* ------------------------------------------------------------------ */

export const PRIORITY_RANK = { High: 3, Medium: 2, Low: 1 };

export const ASSIGNMENT_STATE_LABELS = {
  unassigned: "Unassigned",
  "needs-reassignment": "Needs reassignment",
  assigned: "Assigned",
  resolved: "Resolved",
};

const NO_LOAD = { open: 0, pending: 0, inProgress: 0, high: 0 };

function safeDepartment(complaint) {
  let department;
  try {
    department = getComplaintDepartment(complaint);
  } catch {
    department = null;
  }
  return department || UNASSIGNED_DEPARTMENT;
}

function plural(count, one, many) {
  return `${count} ${count === 1 ? one : many}`;
}

/* Open workload per officer, counted from the shared complaint records. */
export function buildWorkloads(snapshot) {
  const workloads = new Map();
  snapshot.officers.forEach((officer) => {
    if (!officer || !officer.id) return;
    const load = { open: 0, pending: 0, inProgress: 0, high: 0 };
    const ids = Array.isArray(officer.assignedIds) ? officer.assignedIds : [];
    ids.forEach((complaintId) => {
      const complaint = snapshot.complaintsById.get(complaintId);
      if (!complaint || complaint.status === "Resolved") return;
      load.open += 1;
      if (complaint.status === "Pending") load.pending += 1;
      if (complaint.status === "In Progress") load.inProgress += 1;
      if (complaint.priority === "High") load.high += 1;
    });
    workloads.set(officer.id, load);
  });
  return workloads;
}

/* Where does this complaint stand right now? */
export function describeAssignment(complaint, snapshot) {
  const department = safeDepartment(complaint);
  const officerId = (snapshot.assignments && snapshot.assignments[complaint.id]) || null;
  const officer = officerId ? snapshot.officersById.get(officerId) || null : null;

  if (complaint.status === "Resolved") {
    return { state: "resolved", department, officerId, officer, problem: "" };
  }
  if (!officerId) {
    return { state: "unassigned", department, officerId: null, officer: null, problem: "" };
  }
  if (!officer) {
    return {
      state: "needs-reassignment",
      department,
      officerId,
      officer: null,
      problem: `The assigned officer record (${officerId}) could not be found.`,
    };
  }
  if (officer.status !== "Active") {
    return {
      state: "needs-reassignment",
      department,
      officerId,
      officer,
      problem: `${officer.name} is inactive and cannot take complaints.`,
    };
  }
  if (normalizeDepartment(officer.department) !== normalizeDepartment(department)) {
    return {
      state: "needs-reassignment",
      department,
      officerId,
      officer,
      problem: `${officer.name} belongs to ${officer.department}, not ${department}.`,
    };
  }
  if (normalizeRegion(officer.region) !== normalizeRegion(complaint.region)) {
    return {
      state: "needs-reassignment",
      department,
      officerId,
      officer,
      problem: `${officer.name} is assigned to ${officer.region}, not this complaint's region.`,
    };
  }
  return { state: "assigned", department, officerId, officer, problem: "" };
}

function rankCandidates(candidates, isHighPriority) {
  return [...candidates].sort(
    (a, b) =>
      a.load.open - b.load.open ||
      (isHighPriority ? a.load.high - b.load.high : 0) ||
      String(a.officer.id).localeCompare(String(b.officer.id))
  );
}

/* Builds the explanation for a "ready" recommendation. */
function explainReady(complaint, assignment, ranked, best) {
  const reasons = [];
  const isHigh = complaint.priority === "High";
  const department = assignment.department;

  reasons.push(`${best.officer.name} is active and belongs to ${department}.`);

  if (assignment.state === "needs-reassignment" && assignment.problem) {
    reasons.push(`${assignment.problem} The complaint needs a new officer.`);
  } else if (assignment.state === "unassigned") {
    reasons.push("This complaint has no assigned officer yet.");
  }

  const pool = ranked.filter((candidate) => !candidate.isCurrent);
  if (pool.length <= 1) {
    reasons.push(
      `${best.officer.name} is the only other eligible officer, with ${plural(
        best.load.open,
        "open complaint",
        "open complaints"
      )}.`
    );
  } else {
    const tied = pool.filter(
      (candidate) => candidate !== best && candidate.load.open === best.load.open
    );
    if (tied.length === 0) {
      reasons.push(
        `${best.officer.name} has the lowest open workload of ${pool.length} eligible officers (${plural(
          best.load.open,
          "open complaint",
          "open complaints"
        )}).`
      );
    } else {
      const tiedNames = tied.map((candidate) => candidate.officer.name).join(", ");
      const decidedByPriority = isHigh && tied.some((candidate) => candidate.load.high > best.load.high);
      reasons.push(
        `${best.officer.name} is tied on open workload (${best.load.open}) with ${tiedNames}. ` +
          (decidedByPriority
            ? `This is a High-priority complaint, so the officer with fewer High-priority open complaints (${best.load.high}) was preferred.`
            : "The lower officer ID was used as the tiebreak.")
      );
    }
  }

  if (isHigh && ranked.length > 0) {
    reasons.push(
      `Priority is High. ${best.officer.name} currently has ${plural(
        best.load.high,
        "High-priority open complaint",
        "High-priority open complaints"
      )}.`
    );
  }

  const current = ranked.find((candidate) => candidate.isCurrent);
  if (assignment.state === "assigned" && current) {
    reasons.push(
      `${current.officer.name} currently has ${plural(
        current.load.open,
        "open complaint",
        "open complaints"
      )}. Moving this complaint would make the split more even (${current.load.open - 1} and ${
        best.load.open + 1
      }).`
    );
  }

  reasons.push(
    `After assignment ${best.officer.name} would have ${plural(
      best.load.open + 1,
      "open complaint",
      "open complaints"
    )}.`
  );
  return reasons;
}

/* Full recommendation for one complaint. Never throws on missing data. */
export function recommend(complaint, snapshot, workloads) {
  const assignment = describeAssignment(complaint, snapshot);
  const base = { ...assignment, eligible: [], recommended: null };

  if (assignment.state === "resolved") {
    return {
      ...base,
      status: "not-assignable",
      headline: "Resolved complaint",
      reasons: [
        "Resolved complaints are not assigned or reassigned. Reopen the complaint first if it needs more work.",
      ],
    };
  }

  const officers = snapshot.officers.filter((officer) => officer && officer.id);
  const eligibleOfficers = getEligibleOfficers(officers, complaint);

  if (eligibleOfficers.length === 0) {
    const department = assignment.department;
    const reasons = [];
    if (complaint.assignmentReason) {
      reasons.push(complaint.assignmentReason);
    } else if (department === UNASSIGNED_DEPARTMENT) {
      reasons.push("The department of this complaint could not be determined, so no officer can be matched.");
    } else {
      const inDepartment = officers.filter(
        (officer) =>
          officer.status === "Active" &&
          normalizeDepartment(officer.department) === normalizeDepartment(department)
      );
      if (inDepartment.length === 0) {
        reasons.push(`No active officers are registered in ${department}.`);
      } else {
        reasons.push(`No active ${department} officer is registered in ${complaint.region || "this region"}.`);
      }
    }
    reasons.push("Register and activate an officer for this department and region, then review the complaint again.");
    if (assignment.officer && assignment.state === "needs-reassignment") {
      reasons.push(`Until then the complaint stays with ${assignment.officer.name}.`);
    }
    return {
      ...base,
      status: "none",
      headline: "No eligible officer available",
      reasons,
    };
  }

  const isHigh = complaint.priority === "High";
  const candidates = eligibleOfficers.map((officer) => ({
    officer,
    load: workloads.get(officer.id) || NO_LOAD,
    isCurrent: officer.id === assignment.officerId,
  }));
  const ranked = rankCandidates(candidates, isHigh);
  const current = ranked.find((candidate) => candidate.isCurrent) || null;
  const others = ranked.filter((candidate) => !candidate.isCurrent);

  if (assignment.state === "assigned" && current) {
    const bestOther = others[0];
    if (bestOther && bestOther.load.open + 1 < current.load.open) {
      return {
        ...base,
        eligible: ranked,
        recommended: bestOther,
        status: "ready",
        headline: `Recommended: ${bestOther.officer.name}`,
        reasons: explainReady(complaint, assignment, ranked, bestOther),
      };
    }
    const reasons = [`${current.officer.name} is active and belongs to ${assignment.department}.`];
    if (!bestOther) {
      reasons.push(`${current.officer.name} is the only eligible officer in ${assignment.department}.`);
    } else {
      reasons.push(
        `${current.officer.name} has ${plural(current.load.open, "open complaint", "open complaints")}; the least-loaded other eligible officer, ${bestOther.officer.name}, has ${bestOther.load.open}. Moving this complaint would not make the split more even.`
      );
    }
    reasons.push("You can still choose another officer manually below.");
    return {
      ...base,
      eligible: ranked,
      status: "keep",
      headline: "Current assignment is balanced",
      reasons,
    };
  }

  const best = ranked[0];
  return {
    ...base,
    eligible: ranked,
    recommended: best,
    status: "ready",
    headline: `Recommended: ${best.officer.name}`,
    reasons: explainReady(complaint, assignment, ranked, best),
  };
}