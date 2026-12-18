import { getOfficerToken } from "./api";

const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");
const REQUEST_TIMEOUT_MS = 15000;

function getToken(role) {
  if (role === "admin") {
    return (
      window.localStorage.getItem("adminAccessToken") ||
      window.sessionStorage.getItem("adminAccessToken")
    );
  }
  if (role === "officer") {
    return getOfficerToken();
  }
  return (
    window.localStorage.getItem("access_token") ||
    window.sessionStorage.getItem("access_token")
  );
}

async function readResponse(response) {
  if (response.status === 204) return null;
  const contentType = response.headers.get("content-type") || "";
  if (!contentType.includes("application/json")) return null;
  return response.json();
}

async function request(path, role, { method = "GET", body, isForm = false } = {}) {
  const token = getToken(role);
  if (!token) {
    throw new Error(
      role === "admin"
        ? "Administrator access is missing. Please sign in again."
        : "Officer access is missing. Please sign in again."
    );
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetch(`${API_BASE_URL}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined && !isForm
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body:
          body === undefined
            ? undefined
            : isForm
              ? body
              : JSON.stringify(body),
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error("The server took too long to respond. Please try again.", {
          cause: error,
        });
      }
      if (error instanceof TypeError) {
        throw new Error("Unable to connect to the backend. Please try again.", {
          cause: error,
        });
      }
      throw error;
    }

    const data = await readResponse(response);
    if (!response.ok) {
      if (typeof data?.detail === "string") {
        const error = new Error(data.detail);
        error.status = response.status;
        throw error;
      }
      if (response.status === 401 || response.status === 403) {
        const error = new Error("Your access is no longer valid. Please sign in again.");
        error.status = response.status;
        throw error;
      }
      const error = new Error(`Complaint request failed (HTTP ${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return data;
  } finally {
    clearTimeout(timeoutId);
  }
}

function requireComplaintList(data, label) {
  if (!Array.isArray(data)) {
    throw new Error(`The backend returned an invalid ${label} complaint list.`);
  }
  return data;
}

export async function getAdminComplaints() {
  return requireComplaintList(
    await request("/api/complaints/admin", "admin"),
    "Administrator"
  );
}

export async function getOfficerComplaints() {
  return requireComplaintList(
    await request("/api/complaints/officer", "officer"),
    "Officer"
  );
}

export async function getOfficerCivicIssue(issueCode) {
  const data = await request(
    `/officers/civic-issues/${encodeURIComponent(issueCode)}`,
    "officer"
  );
  if (!data || !data.civic_issue || !Array.isArray(data.reports)) {
    throw new Error("The backend returned invalid civic issue details.");
  }
  return data;
}

export function updateOfficerComplaint(complaintId, { status, remarks, resolutionPhoto }) {
  const body = new FormData();
  body.append("status", status);
  body.append("remarks", remarks || "");
  if (resolutionPhoto) body.append("resolution_photo", resolutionPhoto);

  return request(
    `/api/complaints/officer/${encodeURIComponent(complaintId)}/status`,
    "officer",
    { method: "PATCH", body, isForm: true }
  );
}

export async function getComplaintImage(role, complaintId, imagePath) {
  const token = getToken(role);
  if (!token) {
    throw new Error("Your access is no longer valid. Please sign in again.");
  }
  const fallbackPath =
    role === "officer"
      ? `/api/complaints/officer/${encodeURIComponent(complaintId)}/image`
      : `/api/complaints/${encodeURIComponent(complaintId)}/image`;
  const imagePathValue =
    typeof imagePath === "string" ? imagePath.trim() : "";
  const safePath = imagePathValue
    ? imagePathValue.startsWith("/api/complaints/")
      ? imagePathValue
      : imagePathValue.startsWith("api/complaints/")
        ? `/${imagePathValue}`
        : `/api/complaints/${imagePathValue.replace(/^\/+/, "")}`
    : fallbackPath;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    let response;
    try {
      response = await fetch(`${API_BASE_URL}${safePath}`, {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
    } catch (error) {
      if (controller.signal.aborted) {
        throw new Error("The image request timed out. Please try again.", {
          cause: error,
        });
      }
      if (error instanceof TypeError) {
        throw new Error("Unable to load the complaint image.", { cause: error });
      }
      throw error;
    }
    if (!response.ok) {
      const data = await readResponse(response);
      throw new Error(
        typeof data?.detail === "string"
          ? data.detail
          : `Image request failed (HTTP ${response.status}).`
      );
    }
    return response.blob();
  } finally {
    clearTimeout(timeoutId);
  }
}
