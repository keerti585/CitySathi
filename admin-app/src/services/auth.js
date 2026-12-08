export const API_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const SESSION_KEYS = [
  "access_token",
  "user",
  "user_role",
  "officerData",
  "officerId",
  "officerEmail",
  "officerToken",
  "isOfficerLoggedIn",
];

export function clearAuthoritySession() {
  SESSION_KEYS.forEach((key) => {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
  });
}

export function getAuthorityUser(expectedRole) {
  const token =
    localStorage.getItem("access_token") ||
    sessionStorage.getItem("access_token");
  const storedRole =
    localStorage.getItem("user_role") ||
    sessionStorage.getItem("user_role");
  const storedUser =
    localStorage.getItem("user") ||
    sessionStorage.getItem("user");

  if (!token || storedRole !== expectedRole || !storedUser) {
    return null;
  }

  try {
    const user = JSON.parse(storedUser);
    return user.role === expectedRole ? user : null;
  } catch {
    return null;
  }
}

export async function loginAuthority(portal, email, password) {
  clearAuthoritySession();

  let response;

  try {
    response = await fetch(`${API_URL}/auth/${portal}/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(
        "Unable to connect to the backend. Please try again.",
        { cause: error }
      );
    }
    throw error;
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    if (response.ok) {
      throw new Error("The backend returned an invalid login response.");
    }
  }

  if (!response.ok) {
    if (response.status === 401) {
      throw new Error("Invalid email or password.");
    }
    if (response.status === 403) {
      throw new Error(data.detail || "This account is not authorized for this portal.");
    }
    if (response.status === 404) {
      throw new Error("The login endpoint was not found. Check the backend URL.");
    }
    throw new Error(
      data.detail || `Login failed (HTTP ${response.status}). Please try again.`
    );
  }

  const expectedRole = portal === "admin" ? "admin" : "officer";
  if (!data.access_token || !data.user || data.user.role !== expectedRole) {
    throw new Error("The backend returned incomplete or unexpected login details.");
  }

  localStorage.setItem("access_token", data.access_token);
  localStorage.setItem("user_role", data.user.role);
  localStorage.setItem("user", JSON.stringify(data.user));

  if (expectedRole === "officer") {
    const officerData = {
      ...data.user,
      officerId: data.user.officer_id || data.user.id,
    };
    localStorage.setItem("officerData", JSON.stringify(officerData));
  }

  return data.user;
}
