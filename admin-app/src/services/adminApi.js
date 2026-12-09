const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
const REQUEST_TIMEOUT_MS = 15000;

export async function requestAdminApi(path, { method = "GET", body, query } = {}) {
  if (!API_BASE_URL) {
    throw new Error("The administrator API URL is not configured.");
  }
  const token =
    window.localStorage.getItem("adminAccessToken") ||
    window.sessionStorage.getItem("adminAccessToken");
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

    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
    if (!response.ok) {
      const detail = data?.detail;
      const message = typeof detail === "string"
        ? detail
        : Array.isArray(detail)
          ? detail.map((item) => item?.msg || "Invalid request.").join(" ")
          : response.status >= 500
            ? "The administrator service is temporarily unavailable."
            : "Unable to complete the administrator request.";
      throw new Error(message);
    }
    return data;
  } finally {
    clearTimeout(timeoutId);
  }
}
