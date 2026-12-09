import { apiRequest } from "./api";

function requireAdminToken() {
  const token =
    window.localStorage.getItem("adminAccessToken") ||
    window.sessionStorage.getItem("adminAccessToken");
  if (!token) {
    throw new Error("Administrator access is missing. Please sign in again.");
  }
  return token;
}

export async function getAdminComplaints() {
  const response = await apiRequest("/admin/complaints", {
    token: requireAdminToken(),
  });
  if (!response || !Array.isArray(response.complaints)) {
    throw new Error("The complaint service returned an invalid response.");
  }
  return response.complaints;
}

export function updateComplaintAssignment(complaintId, officerId) {
  return apiRequest(
    `/admin/complaints/${encodeURIComponent(complaintId)}/assignment`,
    {
      method: "PATCH",
      token: requireAdminToken(),
      body: JSON.stringify({ officer_id: officerId }),
    }
  );
}

export function updateComplaintStatus(complaintId, status) {
  return apiRequest(
    `/admin/complaints/${encodeURIComponent(complaintId)}/status`,
    {
      method: "PATCH",
      token: requireAdminToken(),
      body: JSON.stringify({ status }),
    }
  );
}
