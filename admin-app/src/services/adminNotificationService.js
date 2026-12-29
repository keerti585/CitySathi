import { requestAdminApi } from "./adminApi";
import {
  getAdminComplaints,
  getAllAdminComplaints,
} from "./adminComplaintService";

function validateNotificationList(data) {
  if (
    !data ||
    !Array.isArray(data.items) ||
    !Number.isInteger(data.unread_count)
  ) {
    throw new Error("The server returned invalid administrator notifications.");
  }
  return data;
}

export async function getAdminNotifications(limit = 50) {
  const result = validateNotificationList(
    await requestAdminApi("/admin/notifications", { query: { limit: 100 } })
  );
  const candidates = result.items.filter(
    (item) =>
      item.complaint_id &&
      (item.type === "complaint_submitted" ||
        item.type === "complaint_status_update" ||
        item.type === "complaint_overdue")
  );
  const latestByCondition = new Map();
  candidates.forEach((item) => {
    const condition =
      item.type === "complaint_overdue" ? "overdue" : "high_priority";
    const key = `${item.complaint_id}:${condition}`;
    if (!latestByCondition.has(key)) latestByCondition.set(key, item);
  });

  const latestItems = [...latestByCondition.values()];
  const highPrioritySources = latestItems.filter(
    (item) => item.type !== "complaint_overdue"
  );
  const overdueSources = latestItems.filter(
    (item) => item.type === "complaint_overdue"
  );
  const highPriorityComplaints = highPrioritySources.length
    ? await getAllAdminComplaints({ priority: "High" })
    : [];
  const highPriorityById = new Map(
    highPriorityComplaints.map((complaint) => [complaint.id, complaint])
  );

  const overdueComplaintIds = [
    ...new Set(
      overdueSources
        .map((item) => item.complaint_id)
        .filter((id) => !highPriorityById.has(id))
    ),
  ];
  const overdueComplaintResults = await Promise.all(
    overdueComplaintIds.map(async (complaintId) => {
      const result = await getAdminComplaints({
        search: complaintId,
        page: 1,
        pageSize: 100,
      });
      return [
        complaintId,
        result.items.find((complaint) => complaint.id === complaintId) || null,
      ];
    })
  );
  const currentComplaintsById = new Map([
    ...highPriorityById,
    ...overdueComplaintResults,
  ]);

  const isTerminal = (status) =>
    ["resolved", "closed", "completed", "cancelled", "canceled"].includes(
      String(status || "").trim().toLowerCase()
    );
  const isOverdue = (complaint) => {
    if (!complaint.resolution_deadline) return false;
    const deadline = new Date(complaint.resolution_deadline).getTime();
    return (
      !isTerminal(complaint.status) &&
      Number.isFinite(deadline) &&
      deadline < Date.now()
    );
  };
  const formatComplaintMessage = (complaint, details) =>
    `Complaint ${complaint.id} (${complaint.type}) at ${complaint.location}. ${details}`;

  const visibleItems = latestItems.flatMap((item) => {
    const complaint = currentComplaintsById.get(item.complaint_id);
    if (!complaint) return [];
    if (item.type === "complaint_overdue") {
      if (!isOverdue(complaint)) return [];
      const deadline = new Date(complaint.resolution_deadline);
      const overdueDays = Math.max(
        1,
        Math.floor((Date.now() - deadline.getTime()) / 86400000)
      );
      return [{
        ...item,
        title: "Complaint resolution overdue",
        message: formatComplaintMessage(
          complaint,
          "The resolution deadline has passed."
        ),
        location: complaint.location,
        priority: complaint.priority,
        department: complaint.department,
        officer_name: complaint.assigned_officer_name,
        issue_category: complaint.type,
        submission_date: complaint.created_at,
        resolution_deadline: complaint.resolution_deadline,
        current_status: complaint.status,
        overdue_duration: overdueDays,
      }];
    }
    if (
      String(complaint.priority || "").trim().toLowerCase() !== "high" ||
      isTerminal(complaint.status)
    ) {
      return [];
    }
    return [{
      ...item,
      type: "complaint_high_priority",
      title: "High-priority complaint",
      message: formatComplaintMessage(
        complaint,
        "This complaint is marked High priority."
      ),
      location: complaint.location,
      priority: complaint.priority,
      issue_category: complaint.type,
      current_status: complaint.status,
    }];
  });

  visibleItems.sort(
    (left, right) =>
      new Date(right.created_at || 0).getTime() -
      new Date(left.created_at || 0).getTime()
  );
  const visibleLimit = Number.isFinite(limit)
    ? Math.max(1, Math.min(100, Math.floor(limit)))
    : 50;
  return {
    items: visibleItems.slice(0, visibleLimit),
    unread_count: visibleItems.filter((item) => !item.read_at).length,
  };
}

export async function markAdminNotificationRead(notificationId) {
  return requestAdminApi(
    `/admin/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: "PATCH" }
  );
}

export async function markAllAdminNotificationsRead() {
  return requestAdminApi("/admin/notifications/read-all", { method: "POST" });
}

export async function markAdminNotificationUnread(notificationId) {
  return requestAdminApi(
    `/admin/notifications/${encodeURIComponent(notificationId)}/unread`,
    { method: "PATCH" }
  );
}
