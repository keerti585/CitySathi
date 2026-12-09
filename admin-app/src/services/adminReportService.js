import { requestAdminApi } from "./adminApi";

export async function getReportAnalytics(filters = {}) {
  const data = await requestAdminApi("/admin/reports/analytics", {
    query: {
      date_from: filters.dateFrom,
      date_to: filters.dateTo,
      department: filters.department,
      status: filters.status,
      include_complaints: filters.includeComplaints ? true : undefined,
    },
  });
  if (
    !data ||
    !Number.isInteger(data.total) ||
    !data.statuses ||
    !Array.isArray(data.categories) ||
    !Array.isArray(data.departments) ||
    !Array.isArray(data.regions) ||
    !Array.isArray(data.priorities) ||
    !Array.isArray(data.monthly)
  ) {
    throw new Error("The server returned invalid complaint analytics.");
  }
  return data;
}
