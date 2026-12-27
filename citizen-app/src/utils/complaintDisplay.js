export function getVisibleDescription(complaint) {
  return typeof complaint?.description === "string"
    ? complaint.description.trim()
    : "";
}

export function isMongoObjectId(value) {
  return typeof value === "string" && /^[a-f\d]{24}$/i.test(value.trim());
}

export function getPublicComplaintId(complaint) {
  const candidates = [
    complaint?.complaint_code,
    complaint?.complaint_id,
    complaint?.id,
  ];
  return candidates.find(
    (value) =>
      typeof value === "string" &&
      value.trim() &&
      !isMongoObjectId(value)
  )?.trim() || "";
}
