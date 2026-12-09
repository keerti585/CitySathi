const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
const REQUEST_TIMEOUT_MS = 15000;
const DEPARTMENTS_PATH = "/admin/departments";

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
    return "The department service is temporarily unavailable. Please try again.";
  }

  return "Unable to complete the department request. Please try again.";
}

async function requestDepartments(path, { method = "GET", body } = {}) {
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
        `${API_BASE_URL.replace(/\/+$/, "")}${DEPARTMENTS_PATH}${path}`,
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

export function getDepartments() {
  return requestDepartments("");
}

export function getDepartment(departmentId) {
  return requestDepartments(`/${encodeURIComponent(departmentId)}`);
}

export function createDepartment(department) {
  return requestDepartments("", { method: "POST", body: department });
}

export function updateDepartment(departmentId, department) {
  return requestDepartments(`/${encodeURIComponent(departmentId)}`, {
    method: "PUT",
    body: department,
  });
}

export function updateDepartmentStatus(departmentId, status) {
  return requestDepartments(`/${encodeURIComponent(departmentId)}/status`, {
    method: "PATCH",
    body: { status },
  });
}

export function updateDepartmentAICategories(departmentId, aiCategories) {
  return requestDepartments(`/${encodeURIComponent(departmentId)}/categories`, {
    method: "PUT",
    body: { ai_categories: aiCategories },
  });
}
