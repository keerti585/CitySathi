import { API_BASE_URL } from "./apiConfig";

async function request(path, options = {}) {
  const token = localStorage.getItem("access_token");
  const headers = { ...options.headers };
  if (options.body) headers["Content-Type"] = "application/json";
  if (token) headers.Authorization = `Bearer ${token}`;

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, { ...options, headers });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error(
        "Unable to connect to the backend. Check that FastAPI is running.",
        { cause: error }
      );
    }
    throw error;
  }

  if (response.status === 204) return null;

  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (response.ok) {
      throw new Error("The backend returned an invalid response.", { cause: error });
    }
    throw new Error(`Request failed (HTTP ${response.status}).`, { cause: error });
  }

  if (!response.ok) {
    throw new Error(data.detail || `Request failed (HTTP ${response.status}).`);
  }

  return data;
}

export async function fetchDepartments() {
  const data = await request("/departments");
  return data.departments;
}

export async function createDepartment(department) {
  const data = await request("/departments", {
    method: "POST",
    body: JSON.stringify(department),
  });
  return data.department;
}

export async function updateDepartment(departmentId, updates) {
  const data = await request(`/departments/${encodeURIComponent(departmentId)}`, {
    method: "PUT",
    body: JSON.stringify(updates),
  });
  return data.department;
}

export function deleteDepartment(departmentId) {
  return request(`/departments/${encodeURIComponent(departmentId)}`, {
    method: "DELETE",
  });
}
