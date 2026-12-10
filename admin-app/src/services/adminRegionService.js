const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
const REQUEST_TIMEOUT_MS = 15000;
const REGIONS_PATH = "/admin/regions";

async function readResponseBody(response) {
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }

    throw error;
  }
}

function getResponseError(response, data) {
  if (typeof data?.detail === "string") {
    return data.detail;
  }

  if (Array.isArray(data?.detail)) {
    return data.detail
      .map((item) => (typeof item?.msg === "string" ? item.msg : "Invalid request."))
      .join(" ");
  }

  if (response.status === 401 || response.status === 403) {
    return "Administrator access is no longer valid. Please sign in again.";
  }

  if (response.status >= 500) {
    return "The region service is temporarily unavailable. Please try again.";
  }

  return "Unable to complete the region request. Please try again.";
}

async function requestRegions(path, { method = "GET", body } = {}) {
  if (!API_BASE_URL) {
    throw new Error("The administrator API URL is not configured.");
  }

  const token = window.localStorage.getItem("adminAccessToken");
  if (!token) {
    throw new Error("Administrator access is missing. Please sign in again.");
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS
  );
  const headers = {
    Authorization: `Bearer ${token}`,
  };

  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
  }

  try {
    let response;

    try {
      response = await fetch(
        `${API_BASE_URL.replace(/\/+$/, "")}${REGIONS_PATH}${path}`,
        {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
        }
      );
    } catch {
      if (controller.signal.aborted) {
        throw new Error("The server took too long to respond. Please try again.");
      }

      throw new Error(
        "Unable to connect to the server. Check your connection and try again."
      );
    }

    const data = await readResponseBody(response);
    if (!response.ok) {
      throw new Error(getResponseError(response, data));
    }

    return data;
  } finally {
    clearTimeout(timeoutId);
  }
}

export function getRegions() {
  return requestRegions("");
}

export function getRegion(regionId) {
  return requestRegions(`/${encodeURIComponent(regionId)}`);
}

export function createRegion(region) {
  return requestRegions("", { method: "POST", body: region });
}

export function updateRegion(regionId, region) {
  return requestRegions(`/${encodeURIComponent(regionId)}`, {
    method: "PUT",
    body: region,
  });
}

export function updateRegionStatus(regionId, status) {
  return requestRegions(`/${encodeURIComponent(regionId)}/status`, {
    method: "PATCH",
    body: { status },
  });
}

export function verifyRegionBoundary(regionId, sourceReference) {
  return requestRegions(`/${encodeURIComponent(regionId)}/boundary/verify`, {
    method: "POST",
    body: { source_reference: sourceReference },
  });
}

export function clearRegionBoundary(regionId) {
  return requestRegions(`/${encodeURIComponent(regionId)}/boundary`, {
    method: "DELETE",
  });
}

export function importQgisBoundaries() {
  return requestRegions("/import/qgis", { method: "POST" });
}
