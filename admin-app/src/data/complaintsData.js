import {
  Construction,
  Trash2,
  Lightbulb,
  MoreHorizontal,
} from "lucide-react";

export const STATUS_OPTIONS = ["Pending", "Assigned", "In Progress", "Resolved"];
export const PRIORITY_OPTIONS = ["High", "Medium", "Low"];
export const ADMIN_CATEGORY_OPTIONS = [
  "Pothole",
  "Garbage",
  "Streetlight",
  "Uncategorized",
];

export const COMPLAINT_CATEGORY_COLORS = {
  Pothole: "#a8752b",
  Garbage: "#397553",
  Streetlight: "#31819a",
  Uncategorized: "#76558a",
};

export function normalizeComplaintCategory(category) {
  const normalized = String(category || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (!normalized) return "Uncategorized";

  const words = new Set(normalized.split(" "));
  if (
    ["streetlight", "streetlights", "electricity", "electrical", "electric", "power"].some(
      (word) => words.has(word)
    ) ||
    (words.has("street") && words.has("light"))
  ) {
    return "Streetlight";
  }
  if (
    ["pothole", "potholes", "pwd", "road", "roads"].some(
      (word) => words.has(word)
    ) ||
    (words.has("public") && words.has("works"))
  ) {
    return "Pothole";
  }
  if (
    [
      "garbage",
      "waste",
      "trash",
      "litter",
      "rubbish",
      "sanitation",
      "sewage",
      "sewer",
      "cleanliness",
      "drain",
      "drainage",
      "bin",
      "bins",
      "dumping",
    ].some((word) => words.has(word))
  ) {
    return "Garbage";
  }
  return "Uncategorized";
}

export function getComplaintCategoryColor(category) {
  return COMPLAINT_CATEGORY_COLORS[normalizeComplaintCategory(category)];
}

export const TYPE_META = {
  Pothole: { color: getComplaintCategoryColor("Pothole"), icon: Construction },
  Garbage: { color: getComplaintCategoryColor("Garbage"), icon: Trash2 },
  Streetlight: { color: getComplaintCategoryColor("Streetlight"), icon: Lightbulb },
  Uncategorized: {
    color: getComplaintCategoryColor("Uncategorized"),
    icon: MoreHorizontal,
  },
};

export function getComplaintType(complaint) {
  if (!complaint) return "";

  const category =
    complaint.type ||
    complaint.category ||
    complaint.issue_type ||
    complaint.complaint_type;
  return normalizeComplaintCategory(category);
}

export function getAdministratorCategoryOptions() {
  return [...ADMIN_CATEGORY_OPTIONS];
}

export function statusClass(status) {
  if (status === "Pending") return "ad-badge ad-badge-pending";
  if (status === "Assigned") return "ad-badge ad-badge-progress";
  if (status === "In Progress") return "ad-badge ad-badge-progress";
  return "ad-badge ad-badge-resolved";
}

export function priorityClass(priority) {
  if (priority === "High") return "ad-badge ad-badge-high";
  if (priority === "Medium") return "ad-badge ad-badge-medium";
  return "ad-badge ad-badge-low";
}
