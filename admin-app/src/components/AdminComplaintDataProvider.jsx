import { useCallback, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { getAllAdminComplaints } from "../services/adminComplaintService";
import { getOfficers } from "../services/adminOfficerService";
import { replaceComplaintData } from "../data/complaintStore";
import AdminComplaintDataContext from "./adminComplaintDataContext";

function mapComplaint(record) {
  const type =
    record.category_label ||
    record.category ||
    record.issue_type ||
    "Uncategorized";
  const assignmentStatus = record.assignment_status || "pending_assignment";
  const location =
    record.address ||
    record.location ||
    record.region_name ||
    (assignmentStatus === "pending_region_verification"
      ? "Region lookup pending"
      : "Location not provided");

  return {
    ...record,
    id: record.complaint_code || record.complaint_id,
    mongoId: record.complaint_id,
    type,
    category: record.category || type,
    location,
    region:
      record.region_name ||
      (assignmentStatus === "pending_region_verification"
        ? "Region lookup pending"
        : ""),
    department: record.department_name || "Unassigned",
    priority: record.priority || "Not set",
    assignedOfficerId: record.assigned_officer_id || "",
    assignedOfficerName: record.assigned_officer_name || "",
    assignmentStatus,
    assignmentReason: record.assignment_reason || "",
    reportedOn: record.created_at,
    lat: record.latitude,
    lng: record.longitude,
  };
}

function mapOfficer(record) {
  const status =
    record.status === "active"
      ? "Active"
      : record.status === "inactive"
        ? "Inactive"
        : record.status === "pending_setup"
          ? "Pending setup"
          : record.status || "Unknown";
  return {
    id: record.officer_id,
    name: record.name,
    email: record.email,
    phone: record.phone_number || "—",
    phone_number: record.phone_number || "",
    department_id: record.department_id,
    department: record.department_name || record.department_id || "Department unavailable",
    region_id: record.region_id,
    region: record.region_name || record.region_id || "Region unavailable",
    status,
    joinedOn: record.created_at,
  };
}

export function AdminComplaintDataProvider() {
  const location = useLocation();
  const [loadState, setLoadState] = useState("loading");
  const [errorMessage, setErrorMessage] = useState("");

  const refresh = useCallback(async () => {
    setLoadState((current) => (current === "ready" ? "ready" : "loading"));
    setErrorMessage("");
    try {
      const [complaintRecords, officerRecords] = await Promise.all([
        getAllAdminComplaints(),
        getOfficers(),
      ]);
      replaceComplaintData({
        complaints: complaintRecords.map(mapComplaint),
        officers: officerRecords.map(mapOfficer),
      });
      setLoadState("ready");
    } catch (error) {
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Unable to load Administrator complaint data."
      );
      setLoadState("error");
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void refresh();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [refresh, location.pathname]);

  if (loadState === "loading") {
    return <p role="status">Loading complaints and officer assignments...</p>;
  }
  if (loadState === "error") {
    return (
      <div role="alert">
        <p>{errorMessage}</p>
        <button type="button" onClick={() => void refresh()}>
          Retry
        </button>
      </div>
    );
  }

  return (
    <AdminComplaintDataContext.Provider value={{ refresh }}>
      <Outlet />
    </AdminComplaintDataContext.Provider>
  );
}
