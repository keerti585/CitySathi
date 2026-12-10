const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
const REQUEST_TIMEOUT_MS = 15000;
const OFFICERS_PATH = "/admin/officers";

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

function getResponseError(response, data, fallback) {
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
    return "The officer service is temporarily unavailable. Please try again.";
  }

  return fallback;
}

async function requestOfficers({
  method = "GET",
  path = OFFICERS_PATH,
  body,
  fallback,
} = {}) {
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

  try {
    let response;

    try {
      response = await fetch(
        `${API_BASE_URL.replace(/\/+$/, "")}${path}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body === undefined ? {} : { "Content-Type": "application/json" }),
          },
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
      throw new Error(getResponseError(response, data, fallback));
    }

    return data;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function getOfficers() {
  const data = await requestOfficers({
    fallback: "Unable to load officers. Please try again.",
  });
  if (!Array.isArray(data)) {
    throw new Error("The server returned an invalid officer directory response.");
  }
  return data;
}

export async function getOfficer(officerId) {
  const data = await requestOfficers({
    path: `${OFFICERS_PATH}/${encodeURIComponent(officerId)}`,
    fallback: "Unable to load officer details. Please try again.",
  });
  if (!data || data.officer_id !== officerId) {
    throw new Error("The server returned invalid officer details.");
  }
  return data;
}

export async function updateOfficer(
  officerId,
  { name, email, phone_number, department_id, region_id }
) {
  const data = await requestOfficers({
    method: "PUT",
    path: `${OFFICERS_PATH}/${encodeURIComponent(officerId)}`,
    body: { name, email, phone_number, department_id, region_id },
    fallback: "Unable to update the officer. Please review the details and try again.",
  });
  if (!data || data.officer_id !== officerId) {
    throw new Error("The server returned an invalid officer update response.");
  }
  return data;
}

export async function updateOfficerAvailability(officerId, isActive) {
  const data = await requestOfficers({
    method: "PATCH",
    path: `${OFFICERS_PATH}/${encodeURIComponent(officerId)}/status`,
    body: { is_active: isActive },
    fallback: "Unable to change officer availability. Please try again.",
  });
  if (
    !data ||
    data.officer_id !== officerId ||
    data.is_active !== isActive
  ) {
    throw new Error("The server returned an invalid officer status response.");
  }
  return data;
}

export async function createOfficer({
  name,
  email,
  phone_number,
  department_id,
  region_id,
}) {
  const data = await requestOfficers({
    method: "POST",
    body: {
      name,
      email,
      phone_number,
      department_id,
      region_id,
    },
    fallback: "Unable to create the officer. Please review the details and try again.",
  });

  if (
    !data ||
    typeof data.officer_id !== "string" ||
    !data.officer_id ||
    typeof data.setup_code !== "string" ||
    !/^\d{6}$/.test(data.setup_code) ||
    data.phone_number !== phone_number ||
    data.region_id !== region_id
  ) {
    throw new Error("The server returned an invalid officer creation response.");
  }

  return data;
}

export async function updateOfficerStatus(officerId, status) {
  const data = await requestOfficers({
    path: `/${encodeURIComponent(officerId)}/status`,
    method: "PATCH",
    body: { status },
    fallback: "Unable to update Officer status. Please try again.",
  });
  if (!data || data.officer_id !== officerId || data.status !== status) {
    throw new Error("The server returned an invalid Officer status response.");
  }
  return data;
}
