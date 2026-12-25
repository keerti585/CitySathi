import { API_BASE_URL } from "../config/api";

async function readResponse(response) {
  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (!response.ok) {
    throw new Error(
      typeof data?.detail === "string"
        ? data.detail
        : "Unable to complete the community request."
    );
  }
  return data;
}

function authHeaders() {
  const token =
    localStorage.getItem("access_token") ||
    localStorage.getItem("token");
  if (!token) throw new Error("Please sign in to continue.");
  return {
    Authorization: `Bearer ${token}`,
  };
}

export async function getCommunityRegions() {
  const response = await fetch(`${API_BASE_URL}/api/community/regions`, {
    headers: authHeaders(),
  });
  const data = await readResponse(response);
  return Array.isArray(data?.regions) ? data.regions : [];
}

export async function getCommunityComplaints(filters = {}, signal) {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== "") {
      params.set(key, String(value));
    }
  });
  const query = params.toString();
  const response = await fetch(
    `${API_BASE_URL}/api/community/complaints${query ? `?${query}` : ""}`,
    { headers: authHeaders(), signal }
  );
  return readResponse(response);
}

export async function getCommunityComplaintImage(complaintId, signal) {
  const response = await fetch(
    `${API_BASE_URL}/api/community/complaints/${encodeURIComponent(complaintId)}/image`,
    {
      headers: authHeaders(),
      signal,
    }
  );
  if (!response.ok) {
    throw new Error(`Unable to load complaint image (${response.status}).`);
  }
  const image = await response.blob();
  if (!image.type.startsWith("image/")) {
    throw new Error("The complaint image response is invalid.");
  }
  return image;
}

export async function supportCommunityComplaint(complaintId) {
  const response = await fetch(
    `${API_BASE_URL}/api/community/complaints/${encodeURIComponent(complaintId)}/vote`,
    {
      method: "POST",
      headers: authHeaders(),
    }
  );
  return readResponse(response);
}

export async function withdrawCommunitySupport(complaintId) {
  const response = await fetch(
    `${API_BASE_URL}/api/community/complaints/${encodeURIComponent(complaintId)}/vote`,
    {
      method: "DELETE",
      headers: authHeaders(),
    }
  );
  return readResponse(response);
}
