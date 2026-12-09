
const API_BASE_URL = import.meta.env.VITE_API_BASE_URL;
const REQUEST_TIMEOUT_MS = 15000;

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

function buildRateLimitMessage(response) {
  const seconds = Number(response.headers.get("Retry-After"));

  if (Number.isFinite(seconds) && seconds > 0) {
    const minutes = Math.ceil(seconds / 60);

    return `Too many login attempts. Try again in ${minutes} minute${minutes > 1 ? "s" : ""
      }.`;
  }

  return "Too many login attempts. Please wait and try again.";
}

// Administrator login
export async function loginAdministrator({ email, password }) {
  if (!API_BASE_URL) {
    throw new Error("The administrator API URL is not configured.");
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
        `${API_BASE_URL.replace(/\/+$/, "")}/admin/auth/login`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            email: String(email).trim(),
            password,
          }),
          signal: controller.signal,
        }
      );
    } catch {
      if (controller.signal.aborted) {
        throw new Error(
          "The server took too long to respond. Please try again."
        );
      }

      throw new Error(
        "Unable to connect to the server. Check your connection and try again."
      );
    }

    if (response.status === 401) {
      throw new Error("The email or password is incorrect.");
    }

    if (response.status === 422) {
      throw new Error(
        "Please enter a valid email address and password."
      );
    }

    if (response.status === 429) {
      throw new Error(buildRateLimitMessage(response));
    }

    if (response.status >= 500) {
      throw new Error(
        "The server could not process your login. Please try again later."
      );
    }

    if (!response.ok) {
      throw new Error("Unable to log in. Please try again.");
    }

    const data = await readResponseBody(response);

    if (
      !data ||
      typeof data.access_token !== "string" ||
      !data.access_token ||
      typeof data.token_type !== "string" ||
      data.token_type.toLowerCase() !== "bearer"
    ) {
      throw new Error(
        "The server returned an invalid login response."
      );
    }

    return {
      access_token: data.access_token,
      token_type: data.token_type,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}

// Get the currently authenticated administrator
export async function getCurrentAdministrator() {
  const token =
    window.localStorage.getItem("adminAccessToken") ||
    window.sessionStorage.getItem("adminAccessToken");

  if (!token) {
    return { authenticated: false };
  }

  if (!API_BASE_URL) {
    throw new Error("The administrator API URL is not configured.");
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
        `${API_BASE_URL.replace(/\/+$/, "")}/admin/auth/me`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${token}`,
          },
          signal: controller.signal,
        }
      );
    } catch {
      if (controller.signal.aborted) {
        throw new Error(
          "The server took too long to verify your session. Please try again."
        );
      }

      throw new Error(
        "Unable to connect to the server. Check your connection and try again."
      );
    }

    if (response.status === 401 || response.status === 403) {
      return { authenticated: false };
    }

    if (!response.ok) {
      throw new Error(
        "Unable to verify administrator access. Please try again."
      );
    }

    const data = await readResponseBody(response);

    if (
      !data ||
      typeof data.email !== "string" ||
      !data.email.trim() ||
      data.role !== "admin" ||
      typeof data.name !== "string"
    ) {
      throw new Error(
        "The server returned an invalid administrator response."
      );
    }

    return {
      authenticated: true,
      administrator: data,
    };
  } finally {
    clearTimeout(timeoutId);
  }
}
