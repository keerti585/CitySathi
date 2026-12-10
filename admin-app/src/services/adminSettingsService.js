import { requestAdminApi } from "./adminApi";

function isSettingsResponse(data) {
  return Boolean(
    data &&
      data.profile &&
      data.notifications &&
      data.dashboard &&
      typeof data.profile.name === "string" &&
      typeof data.profile.email === "string"
  );
}

export async function getAdminSettings() {
  const data = await requestAdminApi("/admin/settings");
  if (!isSettingsResponse(data)) {
    throw new Error("The server returned invalid administrator settings.");
  }
  return data;
}

export async function saveAdminSettings(settings) {
  const data = await requestAdminApi("/admin/settings", {
    method: "PUT",
    body: settings,
  });
  if (!isSettingsResponse(data)) {
    throw new Error("The server returned invalid administrator settings.");
  }
  return data;
}
