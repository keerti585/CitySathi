import { requestAdminApi } from "./adminApi";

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
  return validateNotificationList(
    await requestAdminApi("/admin/notifications", { query: { limit } })
  );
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
