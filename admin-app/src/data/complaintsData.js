import { Construction, Trash2, Lightbulb, Waves, Droplets, Wind } from "lucide-react";

/* ------------------------------------------------------------------ */
/* Shared mock data for the administrator pages.                       */
/* Replace buildComplaints() with API calls in a later step.           */
/* ------------------------------------------------------------------ */

export const CATEGORY_COUNTS = [
  { type: "Pothole", count: 62 },
  { type: "Garbage", count: 55 },
  { type: "Street Light", count: 46 },
  { type: "Drainage", count: 40 },
  { type: "Water Leakage", count: 28 },
  { type: "Pollution", count: 17 },
];

export const STATUS_COUNTS = [
  { status: "Pending", count: 64 },
  { status: "In Progress", count: 71 },
  { status: "Resolved", count: 113 },
];

export const STATUS_OPTIONS = STATUS_COUNTS.map((item) => item.status);
export const PRIORITY_OPTIONS = ["High", "Medium", "Low"];

export const TYPE_META = {
  Pothole: {
    color: "#c9962b",
    department: "Roads & Infrastructure",
    shortDepartment: "Roads",
    officer: "Priya Patil",
    icon: Construction,
  },
  Garbage: {
    color: "#2f8f5b",
    department: "Waste Management",
    shortDepartment: "Garbage",
    officer: "Rohit Sharma",
    icon: Trash2,
  },
  "Street Light": {
    color: "#e0b83c",
    department: "Electrical",
    shortDepartment: "Street Light",
    officer: "Amit Kumar",
    icon: Lightbulb,
  },
  Drainage: {
    color: "#3f8f8a",
    department: "Drainage",
    shortDepartment: "Drainage",
    officer: "Arjun Desai",
    icon: Waves,
  },
  "Water Leakage": {
    color: "#4a90a4",
    department: "Water Supply",
    shortDepartment: "Water Supply",
    officer: "Sneha Reddy",
    icon: Droplets,
  },
  Pollution: {
    color: "#7a6a9a",
    department: "Pollution Control",
    shortDepartment: "Pollution",
    officer: "Neha Joshi",
    icon: Wind,
  },
};

export const LOCATIONS = [
  "Main Road",
  "College Road",
  "Central Area",
  "West Zone",
  "Park Road",
  "Station Road",
  "Market Area",
];

/* Fixed positions for the simulated hotspot preview (percent of box) */
export const HOTSPOT_POSITIONS = {
  "Main Road": { x: 46, y: 42 },
  "College Road": { x: 24, y: 28 },
  "Central Area": { x: 62, y: 60 },
  "West Zone": { x: 14, y: 62 },
  "Park Road": { x: 78, y: 30 },
  "Station Road": { x: 38, y: 78 },
  "Market Area": { x: 84, y: 72 },
};

const DESCRIPTIONS = {
  Pothole: "Large pothole on the carriageway causing traffic risk.",
  Garbage: "Uncollected garbage near the roadside.",
  "Street Light": "Street light not working after dark.",
  Drainage: "Blocked drain causing water overflow.",
  "Water Leakage": "Water pipe leaking continuously.",
  Pollution: "Smoke and dust pollution reported in the area.",
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/* ------------------------------------------------------------------ */
/* Deterministic mock data generation (one dataset for every page)     */
/* ------------------------------------------------------------------ */

function createRandom(seed) {
  let state = seed;
  return function next() {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
}

function shuffle(list, random) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function formatDate(daysAgo) {
  const date = new Date(2026, 9, 17);
  date.setDate(date.getDate() - daysAgo);
  return `${String(date.getDate()).padStart(2, "0")} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

export function buildComplaints() {
  const random = createRandom(2026);

  const types = [];
  CATEGORY_COUNTS.forEach((item) => {
    for (let i = 0; i < item.count; i += 1) types.push(item.type);
  });

  const statuses = [];
  STATUS_COUNTS.forEach((item) => {
    for (let i = 0; i < item.count; i += 1) statuses.push(item.status);
  });

  const shuffledTypes = shuffle(types, random);
  const shuffledStatuses = shuffle(statuses, random);

  return shuffledTypes.map((type, index) => {
    const roll = random();
    const priority = roll < 0.25 ? "High" : roll < 0.65 ? "Medium" : "Low";
    const location = LOCATIONS[Math.floor(random() * LOCATIONS.length)];
    return {
      id: `CC-${10248 - index}`,
      type,
      location,
      status: shuffledStatuses[index],
      priority,
      reportedOn: formatDate(Math.floor(index / 6)),
      description: DESCRIPTIONS[type],
    };
  });
}

/* Built once so every page reads exactly the same records. */
export const COMPLAINTS = buildComplaints();

export const URGENT_COMPLAINTS = COMPLAINTS.filter(
  (c) => c.status === "Pending" && c.priority === "High"
);

export function statusClass(status) {
  if (status === "Pending") return "ad-badge ad-badge-pending";
  if (status === "In Progress") return "ad-badge ad-badge-progress";
  return "ad-badge ad-badge-resolved";
}

export function priorityClass(priority) {
  if (priority === "High") return "ad-badge ad-badge-high";
  if (priority === "Medium") return "ad-badge ad-badge-medium";
  return "ad-badge ad-badge-low";
}