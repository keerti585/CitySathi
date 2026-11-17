import { COMPLAINTS, TYPE_META } from "./complaintsData";

/* ------------------------------------------------------------------ */
/* Mock officer data (replace with API calls in a later step).         */
/* Assigned complaints come from the shared COMPLAINTS dataset, so the */
/* officer pages and the complaint pages never contradict each other.  */
/* ------------------------------------------------------------------ */

/* Same department names the complaint pages already use. */
export const REGIONS = ["Vidyagiri", "Old Bagalkote", "Navanagar", "Gaddankeri"];
export const DEPARTMENTS = ["PWD Department", "Sanitation Department", "Streetlight Department", "Water Supply Department"];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatJoinDate(date = new Date()) {
  return `${String(date.getDate()).padStart(2, "0")} ${MONTHS[date.getMonth()]} ${date.getFullYear()}`;
}

const SEED_OFFICERS = [
  {
    id: "OFF-1001",
    name: "Priya Patil",
    email: "priya.patil@civicconnect.example",
    phone: "+91 90000 10001",
    department: "PWD Department",
    region: "Vidyagiri",
    status: "Active",
    joinedOn: "12 Jan 2024",
  },
  {
    id: "OFF-1002",
    name: "Rohit Sharma",
    email: "rohit.sharma@civicconnect.example",
    phone: "+91 90000 10002",
    department: "Sanitation Department",
    region: "Navanagar",
    status: "Active",
    joinedOn: "03 Feb 2024",
  },
  {
    id: "OFF-1003",
    name: "Amit Kumar",
    email: "amit.kumar@civicconnect.example",
    phone: "+91 90000 10003",
    department: "Streetlight Department",
    region: "Gaddankeri",
    status: "Active",
    joinedOn: "21 Mar 2024",
  },
  {
    id: "OFF-1004",
    name: "Arjun Desai",
    email: "arjun.desai@civicconnect.example",
    phone: "+91 90000 10004",
    department: "PWD Department",
    region: "Old Bagalkote",
    status: "Active",
    joinedOn: "15 Apr 2024",
  },
  {
    id: "OFF-1005",
    name: "Sneha Reddy",
    email: "sneha.reddy@civicconnect.example",
    phone: "+91 90000 10005",
    department: "Water Supply Department",
    region: "Vidyagiri",
    status: "Active",
    joinedOn: "09 May 2024",
  },
  {
    id: "OFF-1006",
    name: "Neha Joshi",
    email: "neha.joshi@civicconnect.example",
    phone: "+91 90000 10006",
    department: "Sanitation Department",
    region: "Old Bagalkote",
    status: "Active",
    joinedOn: "27 Jun 2024",
  },
  {
    id: "OFF-1007",
    name: "Kiran Naik",
    email: "kiran.naik@civicconnect.example",
    phone: "+91 90000 10007",
    department: "PWD Department",
    region: "Navanagar",
    status: "Active",
    joinedOn: "18 Aug 2024",
  },
  {
    id: "OFF-1008",
    name: "Meera Kulkarni",
    email: "meera.kulkarni@civicconnect.example",
    phone: "+91 90000 10008",
    department: "Sanitation Department",
    region: "Gaddankeri",
    status: "Active",
    joinedOn: "02 Sep 2024",
  },
  {
    id: "OFF-1009",
    name: "Vikram Singh",
    email: "vikram.singh@civicconnect.example",
    phone: "+91 90000 10009",
    department: "Streetlight Department",
    region: "Vidyagiri",
    status: "Inactive",
    joinedOn: "11 Oct 2023",
  },
  {
    id: "OFF-1010",
    name: "Anita Hegde",
    email: "anita.hegde@civicconnect.example",
    phone: "+91 90000 10010",
    department: "PWD Department",
    region: "Gaddankeri",
    status: "Active",
    joinedOn: "30 Nov 2024",
  },
  {
    id: "OFF-1011",
    name: "Rahul Mane",
    email: "rahul.mane@civicconnect.example",
    phone: "+91 90000 10011",
    department: "Water Supply Department",
    region: "Navanagar",
    status: "Inactive",
    joinedOn: "05 Dec 2023",
  },
  {
    id: "OFF-1012",
    name: "Divya Shetty",
    email: "divya.shetty@civicconnect.example",
    phone: "+91 90000 10012",
    department: "Sanitation Department",
    region: "Vidyagiri",
    status: "Active",
    joinedOn: "14 Jan 2025",
  },
];

/* Local-only starter records. Complaints route only to matching department and region. */
function assignComplaints(officers) {
  const result = officers.map((officer) => ({ ...officer, assignedIds: [] }));

  DEPARTMENTS.forEach((department) => {
    const activeOfficers = result.filter(
      (officer) => officer.department === department && officer.status === "Active"
    );
    if (activeOfficers.length === 0) return;

    COMPLAINTS.filter(
      (complaint) =>
        TYPE_META[complaint.type].department === department && complaint.status !== "Resolved"
    ).forEach((complaint) => {
      const officer = activeOfficers.find((candidate) => candidate.region === complaint.region);
      if (officer) officer.assignedIds.push(complaint.id);
    });
  });

  return result;
}

export const INITIAL_OFFICERS = assignComplaints(SEED_OFFICERS);

export function getNextOfficerId(officers) {
  const highest = officers.reduce((max, officer) => {
    const number = Number(officer.id.replace("OFF-", ""));
    return Number.isFinite(number) && number > max ? number : max;
  }, 1000);
  return `OFF-${highest + 1}`;
}
