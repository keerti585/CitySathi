import { API_BASE_URL } from "./apiConfig";

async function postSetup(path, body) {
  let response;
  try {
    response = await fetch(`${API_BASE_URL}/officer/setup/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("Unable to connect to the backend. Please try again.", {
        cause: error,
      });
    }
    throw error;
  }

  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error("The backend returned an invalid setup response.", {
        cause: error,
      });
    }
    throw error;
  }

  if (!response.ok) {
    throw new Error(
      typeof data?.detail === "string"
        ? data.detail
        : `Officer setup failed (HTTP ${response.status}).`
    );
  }
  return data;
}

export async function verifyOfficerSetup(officerId, setupCode) {
  const data = await postSetup("verify", {
    officer_id: officerId,
    setup_code: setupCode,
  });
  if (typeof data?.setup_token !== "string" || !data.setup_token) {
    throw new Error("The backend returned an invalid Officer setup session.");
  }
  return data.setup_token;
}

export async function completeOfficerSetup(setupToken, password) {
  const data = await postSetup("complete", {
    setup_token: setupToken,
    password,
  });
  if (data?.status !== "active" || typeof data.email !== "string") {
    throw new Error("The backend returned an incomplete Officer account.");
  }
  return data;
}
