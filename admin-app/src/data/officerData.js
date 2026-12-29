function formatOfficerAccountStatus(status) {
  if (status === "pending_setup") return "Pending setup";
  if (status === "active") return "Active";
  if (status === "inactive") return "Inactive";
  return typeof status === "string" && status
    ? status.replaceAll("_", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())
    : "Unknown";
}

export function normalizeOfficerRecord(record) {
  const isActive =
    typeof record?.is_active === "boolean"
      ? record.is_active
      : record?.status !== "inactive";
  const accountStatus = formatOfficerAccountStatus(record?.status);

  return {
    id: record?.officer_id,
    name: record?.name,
    email: record?.email,
    phone_number:
      typeof record?.phone_number === "string" ? record.phone_number : "",
    department_id: record?.department_id,
    department:
      record?.department_name ||
      record?.department_id ||
      "Department unavailable",
    region_id: record?.region_id,
    region_name: record?.region_name,
    region: record?.region_name || record?.region_id || "Region unavailable",
    status:
      accountStatus === "Pending setup"
        ? accountStatus
        : isActive
          ? "Active"
          : "Inactive",
    isActive,
    accountStatus,
  };
}
