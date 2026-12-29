import { API_BASE_URL } from "./apiConfig";
import { normalizeComplaintCategory } from "../data/complaintsData";
const REQUEST_TIMEOUT_MS = 15000;
const COMPLAINTS_PATH = "/admin/complaints";

async function readResponseBody(response) {
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function getResponseError(response, data) {
  if (typeof data?.detail === "string") return data.detail;
  if (Array.isArray(data?.detail)) {
    return data.detail
      .map((item) => (typeof item?.msg === "string" ? item.msg : "Invalid request."))
      .join(" ");
  }
  if (response.status === 401 || response.status === 403) {
    return "Administrator access is no longer valid. Please sign in again.";
  }
  if (response.status >= 500) {
    return "The complaint service is temporarily unavailable. Please try again.";
  }
  return "Unable to complete the complaint request. Please try again.";
}

async function request(path, { method = "GET", body, query } = {}) {
  if (!API_BASE_URL) {
    throw new Error("The administrator API URL is not configured.");
  }
  const token = window.localStorage.getItem("adminAccessToken");
  if (!token) {
    throw new Error("Administrator access is missing. Please sign in again.");
  }

  const url = new URL(
    `${API_BASE_URL.replace(/\/+$/, "")}${path}`,
    window.location.origin
  );
  Object.entries(query || {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      url.searchParams.set(key, String(value));
    }
  });
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) {
        throw new Error("The server took too long to respond. Please try again.");
      }
      throw new Error("Unable to connect to the server. Check your connection and try again.");
    }

    const data = await readResponseBody(response);
    if (!response.ok) throw new Error(getResponseError(response, data));
    return data;
  } finally {
    clearTimeout(timeoutId);
  }
}

function normalizeComplaint(complaint) {
  if (!complaint || typeof complaint !== "object") {
    throw new Error("The server returned an invalid complaint record.");
  }
  const createdAt = complaint.created_at || complaint.createdAt || complaint.timestamp;
  const parsedDate = createdAt ? new Date(createdAt) : null;
  const departmentId =
    complaint.department_id || complaint.assigned_department_id || null;
  const departmentName = [
    complaint.assigned_department,
    complaint.department_name,
    complaint.assigned_department_name,
    complaint.department,
  ].find(
    (value) =>
      typeof value === "string" &&
      value.trim() &&
      value.trim().toLowerCase() !== "unassigned"
  );
  return {
    ...complaint,
    id: complaint.complaint_code || complaint.complaint_id || complaint.id || "",
    type: normalizeComplaintCategory(
      complaint.category_label ||
        complaint.category ||
        complaint.type ||
        complaint.issue_type ||
        complaint.complaint_type
    ),
    location:
      typeof complaint.location === "string"
        ? complaint.location
        : complaint.location?.address || complaint.location?.name || "Not recorded",
    reportedOn:
      parsedDate && !Number.isNaN(parsedDate.getTime())
        ? parsedDate.toLocaleDateString("en-IN")
        : "—",
    status: complaint.status || "Pending",
    priority: complaint.priority || "Medium",
    department_id: departmentId,
    department: departmentName || departmentId || "Unassigned",
    regionLabel:
      complaint.region_name ||
      complaint.region ||
      complaint.region_id ||
      "Unassigned",
    imageData: complaint.image_data_uri || null,
  };
}

export async function getDashboardSummary() {
  const data = await request("/admin/dashboard/summary");
  if (!data || !data.statuses || !Array.isArray(data.recent)) {
    throw new Error("The server returned invalid dashboard statistics.");
  }
  return {
    ...data,
    recent: data.recent.map(normalizeComplaint),
  };
}

export async function getAdminComplaints(filters = {}) {
  const {
    page = 1,
    pageSize = 10,
    search,
    category,
    status,
    priority,
    departmentId,
    regionId,
    dateFrom,
    dateTo,
    sort,
    assignment,
    hotspotLatitude,
    hotspotLongitude,
  } = filters;
  const data = await request(COMPLAINTS_PATH, {
    query: {
      page,
      page_size: pageSize,
      search,
      category,
      status,
      priority,
      department_id: departmentId,
      region_id: regionId,
      date_from: dateFrom,
      date_to: dateTo,
      sort,
      assignment,
      hotspot_latitude: hotspotLatitude,
      hotspot_longitude: hotspotLongitude,
    },
  });
  if (!data || !Array.isArray(data.items) || !Number.isInteger(data.total)) {
    throw new Error("The server returned an invalid complaint directory response.");
  }
  return { ...data, items: data.items.map(normalizeComplaint) };
}

export async function getAllAdminComplaints(filters = {}) {
  const firstPage = await getAdminComplaints({
    ...filters,
    page: 1,
    pageSize: 100,
  });
  const items = [...firstPage.items];
  for (let page = 2; page <= firstPage.total_pages; page += 1) {
    const result = await getAdminComplaints({
      ...filters,
      page,
      pageSize: 100,
    });
    items.push(...result.items);
  }
  return items;
}

export async function getUrgentComplaints() {
  const response = await getAdminComplaints({
    page: 1,
    pageSize: 8,
    status: "Pending",
    priority: "High",
  });
  return response.items;
}

export async function getAdminComplaint(complaintId) {
  const data = await request(
    `${COMPLAINTS_PATH}/${encodeURIComponent(complaintId)}`
  );
  if (!data || (data.complaint_code || data.complaint_id || data.id) !== complaintId) {
    throw new Error("The server returned invalid complaint details.");
  }
  return normalizeComplaint(data);
}

export async function getAdminResolutionImage(complaintId, { signal } = {}) {
  if (!API_BASE_URL) {
    throw new Error("The administrator API URL is not configured.");
  }
  const token = window.localStorage.getItem("adminAccessToken");
  if (!token) {
    throw new Error("Administrator access is missing. Please sign in again.");
  }
  const response = await fetch(
    `${API_BASE_URL.replace(/\/+$/, "")}/api/complaints/admin/${encodeURIComponent(complaintId)}/resolution-image`,
    {
      headers: { Authorization: `Bearer ${token}` },
      signal,
    }
  );
  if (!response.ok) {
    const data = await readResponseBody(response);
    throw new Error(getResponseError(response, data));
  }
  return response.blob();
}

export async function assignAdminComplaint(
  complaintId,
  { departmentId, officerId }
) {
  const data = await request(
    `${COMPLAINTS_PATH}/${encodeURIComponent(complaintId)}/assignment`,
    {
      method: "POST",
      body: { department_id: departmentId, officer_id: officerId },
    }
  );
  if (
    !data ||
    data.department_id !== departmentId ||
    data.assigned_officer_id !== officerId
  ) {
    throw new Error("The server returned an invalid complaint assignment.");
  }
  return normalizeComplaint(data);
}

export function getComplaintHistory(complaintId) {
  return request(
    `${COMPLAINTS_PATH}/${encodeURIComponent(complaintId)}/history`
  );
}

export async function getProblemHotspots({
  category,
  status,
  priority,
  departmentId,
  dateFrom,
  dateTo,
} = {}) {
  const data = await request(`${COMPLAINTS_PATH}/hotspots`, {
    query: {
      category,
      status,
      priority,
      department_id: departmentId,
      date_from: dateFrom,
      date_to: dateTo,
    },
  });
  if (!Array.isArray(data)) {
    throw new Error("The server returned invalid hotspot data.");
  }
  return data;
}

export async function updateComplaintStatus(complaintId, nextStatus) {
  const data = await request(
    `${COMPLAINTS_PATH}/${encodeURIComponent(complaintId)}/status`,
    { method: "PATCH", body: { status: nextStatus } }
  );
  return normalizeComplaint(data);
}

export { normalizeComplaint };
