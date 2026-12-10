import {
  Construction,
  Trash2,
  Lightbulb,
  Waves,
  Droplets,
  MoreHorizontal,
} from "lucide-react";

export const STATUS_OPTIONS = ["Pending", "Assigned", "In Progress", "Resolved"];
export const PRIORITY_OPTIONS = ["High", "Medium", "Low"];

export const TYPE_META = {
  Pothole: { color: "#c9962b", icon: Construction },
  Garbage: { color: "#2f8f5b", icon: Trash2 },
  "Street Light": { color: "#e0b83c", icon: Lightbulb },
  Drainage: { color: "#3f8f8a", icon: Waves },
  "Water Leakage": { color: "#4a90a4", icon: Droplets },
  "Garbage Collection": { color: "#2f8f5b", icon: Trash2 },
  "Road Maintenance": { color: "#c93735", icon: Construction },
  "Road Damage": { color: "#c93735", icon: Construction },
  "Other Issues": { color: "#7851a9", icon: MoreHorizontal },
};

export function getComplaintType(complaint) {
  if (!complaint) return "";

  return (
    complaint.type ||
    complaint.category ||
    complaint.issue_type ||
    complaint.complaint_type ||
    ""
  );
}

export function getAdministratorCategoryOptions(categories = []) {
  const values = [
    ...Object.keys(TYPE_META),
    "Uncategorized",
    ...categories.map((category) =>
      typeof category === "string" ? category : category?.category
    ),
  ];
  return [...new Set(values.filter(
    (category) =>
      typeof category === "string" &&
      category.trim() &&
      category.trim().toLowerCase() !== "pollution"
  ))];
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
