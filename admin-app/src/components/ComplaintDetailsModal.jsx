import "../pages/admin/AdministratorDashboard.css";
import "./ComplaintDetailsModal.css";
import { useEffect, useRef, useState } from "react";
import { Building2, MapPin, ShieldCheck, UserRound, X } from "lucide-react";
import {
  getComplaintType,
  statusClass,
  priorityClass,
} from "../data/complaintsData";
import { useComplaintStore } from "../data/complaintStore";
import { getAdminResolutionImage } from "../services/adminComplaintService";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function ComplaintDetailsModal({ complaint, onClose, onOpenFullPage }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);
  const [resolutionImage, setResolutionImage] = useState("");
  const [resolutionImageError, setResolutionImageError] = useState("");

  /* Always show the latest status and officer from the shared store, even if the
     page that opened this modal is still holding an older copy of the complaint. */
  const store = useComplaintStore();
  const live = store.complaintsById.get(complaint.id) || complaint;
  const officerId = live.assigned_officer_id || store.assignments[live.id];
  const officer = officerId ? store.officersById.get(officerId) : undefined;
  const assignedOfficer = live.assigned_officer_name
    ? `${live.assigned_officer_name} (${officerId})`
    : officer
      ? `${officer.name} (${officer.id})`
      : "Not assigned";
  const department =
    live.department ||
    live.department_name ||
    live.assigned_department_name ||
    (live.assigned_department !== "Unassigned" && live.assigned_department) ||
    live.department_id ||
    live.assigned_department_id ||
    "Unassigned";
  const departmentId =
    live.department_id || live.assigned_department_id || null;
  const assignmentEvent = Array.isArray(live.assignment_history)
    ? live.assignment_history[live.assignment_history.length - 1]
    : null;
  const assignedAt = assignmentEvent?.assigned_at
    ? new Date(assignmentEvent.assigned_at)
    : null;
  const region =
    live.regionLabel ||
    (typeof live.region === "string" ? live.region : null) ||
    live.region_id ||
    "Unassigned";

  useEffect(() => {
    if (!live.resolution_image_id) {
      setResolutionImage("");
      setResolutionImageError("");
      return undefined;
    }
    const controller = new AbortController();
    let active = true;
    let objectUrl = "";
    setResolutionImage("");
    setResolutionImageError("");
    getAdminResolutionImage(live.id || live.complaint_id, {
      signal: controller.signal,
    })
      .then((blob) => {
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setResolutionImage(objectUrl);
      })
      .catch((requestError) => {
        if (active && !controller.signal.aborted) {
          setResolutionImageError(
            requestError.message || "Unable to load resolution photograph."
          );
        }
      });
    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [live.id, live.complaint_id, live.resolution_image_id]);

  useEffect(() => {
    onCloseRef.current = onClose;
  });

  useEffect(() => {
    const previouslyFocused = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    if (closeRef.current) closeRef.current.focus();

    function handleKeyDown(event) {
      if (event.key === "Escape") {
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab" || !dialogRef.current) return;
      const focusable = dialogRef.current.querySelectorAll(FOCUSABLE);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
      if (previouslyFocused && typeof previouslyFocused.focus === "function") {
        previouslyFocused.focus();
      }
    };
  }, []);

  return (
    <div className="ad-modal-backdrop" onClick={onClose} role="presentation">
      <div
        className="ad-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ad-modal-title"
        ref={dialogRef}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="ad-modal-head">
          <div>
            <span className="ad-modal-eyebrow">Complaint details</span>
            <h2 id="ad-modal-title">{live.id || live.complaint_id}</h2>
          </div>
          <button
            type="button"
            className="ad-icon-btn"
            onClick={onClose}
            aria-label="Close complaint details"
            ref={closeRef}
          >
            <X size={18} />
          </button>
        </div>

        <div className="ad-detail-summary">
          <div className="ad-detail-summary-main">
            <span className="ad-detail-category">{getComplaintType(live) || "Civic issue"}</span>
            <strong>{live.location || "Location unavailable"}</strong>
          </div>
          <div className="ad-detail-badges">
            <span className={statusClass(live.status)}>{live.status}</span>
            <span className={priorityClass(live.priority)}>{live.priority} priority</span>
          </div>
        </div>

        <div className="ad-detail-quick-grid">
          <div>
            <span className="ad-detail-icon"><Building2 size={15} /></span>
            <span><small>Department</small><strong>{department}</strong></span>
          </div>
          <div>
            <span className="ad-detail-icon"><UserRound size={15} /></span>
            <span><small>Assigned officer</small><strong>{officer?.name || assignedOfficer}</strong></span>
          </div>
          <div>
            <span className="ad-detail-icon"><MapPin size={15} /></span>
            <span><small>Region</small><strong>{region}</strong></span>
          </div>
          <div>
            <span className="ad-detail-icon"><ShieldCheck size={15} /></span>
            <span><small>Reported</small><strong>{live.reportedOn || "Date unavailable"}</strong></span>
          </div>
        </div>

        <dl className="ad-details">
          <div>
            <dt>Type</dt>
            <dd>{getComplaintType(live) || "Not provided"}</dd>
          </div>
          <div>
            <dt>Location</dt>
            <dd>{live.location}</dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <span className={statusClass(live.status)}>{live.status}</span>
            </dd>
          </div>
          <div>
            <dt>Priority</dt>
            <dd>
              <span className={priorityClass(live.priority)}>{live.priority}</span>
            </dd>
          </div>
          <div>
            <dt>Severity</dt>
            <dd>{live.severity || "Not classified"}</dd>
          </div>
          <div>
            <dt>OSM road type</dt>
            <dd>
              {live.road_type
                ? `${live.road_type} (${live.road_importance})`
                : live.road_classification_status === "missing_coordinates"
                  ? "Unavailable — no GPS coordinates"
                  : "Unavailable — OSM road not classified"}
            </dd>
          </div>
          <div>
            <dt>Reported on</dt>
            <dd>{live.reportedOn}</dd>
          </div>
          <div>
            <dt>Assigned region</dt>
            <dd>{region}</dd>
          </div>
          <div>
            <dt>Community support</dt>
            <dd>{live.support_count ?? live.community_support_count ?? 0} citizens</dd>
          </div>
          <div>
            <dt>Related reports</dt>
            <dd>{live.report_count ?? live.related_report_count ?? live.civic_issue_report_count ?? 1}</dd>
          </div>
          <div>
            <dt>Department</dt>
            <dd>{department}</dd>
          </div>
          <div>
            <dt>Department ID</dt>
            <dd>{departmentId || "—"}</dd>
          </div>
          <div>
            <dt>Assignment status</dt>
            <dd>{officerId ? "Assigned" : "Unassigned"}</dd>
          </div>
          <div>
            <dt>Assigned on</dt>
            <dd>
              {assignedAt && !Number.isNaN(assignedAt.getTime())
                ? assignedAt.toLocaleString("en-IN")
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Assigned officer</dt>
            <dd>
              {assignedOfficer}
            </dd>
          </div>
          <div>
            <dt>Assigned officer ID</dt>
            <dd>{officerId || "—"}</dd>
          </div>
          {live.citizen_name && (
            <div>
              <dt>Citizen</dt>
              <dd>{live.citizen_name}{live.citizen_email ? ` · ${live.citizen_email}` : ""}</dd>
            </div>
          )}
          {(live.latitude != null || live.longitude != null) && (
            <div>
              <dt>Coordinates</dt>
              <dd>{live.latitude ?? "—"}, {live.longitude ?? "—"}</dd>
            </div>
          )}
          <div className="ad-details-wide">
            <dt>Description</dt>
            <dd>{live.description}</dd>
          </div>
          {live.imageData && (
            <div className="ad-details-wide">
              <dt>Uploaded image</dt>
              <dd><img className="ad-complaint-image" src={live.imageData} alt={`Evidence for complaint ${live.id}`} /></dd>
            </div>
          )}
          {live.resolution_image_id && (
            <div className="ad-details-wide">
              <dt>Resolution photograph</dt>
              <dd>
                {resolutionImage ? (
                  <img
                    className="ad-complaint-image"
                    src={resolutionImage}
                    alt={`Resolution evidence for complaint ${live.id}`}
                  />
                ) : (
                  <p role={resolutionImageError ? "alert" : "status"}>
                    {resolutionImageError || "Loading resolution photograph..."}
                  </p>
                )}
              </dd>
            </div>
          )}
          {Array.isArray(live.assignment_history) && live.assignment_history.length > 0 && (
            <div className="ad-details-wide">
              <dt>Assignment history</dt>
              <dd>
                <ol className="ad-history-list">
                  {live.assignment_history.map((event, index) => (
                    <li key={`${event.assigned_at || event.assigned_by_admin_id}-${index}`}>
                      {event.previous_assignment?.officer_name
                        ? `Reassigned from ${event.previous_assignment.officer_name} to `
                        : "Assigned to "}
                      {event.officer_name || event.officer_id} · {event.department_name || event.department_id} · {event.assigned_at ? new Date(event.assigned_at).toLocaleString() : "Date unavailable"}
                    </li>
                  ))}
                </ol>
              </dd>
            </div>
          )}
          {Array.isArray(live.status_history) && live.status_history.length > 0 && (
            <div className="ad-details-wide">
              <dt>Status history</dt>
              <dd>
                <ol className="ad-history-list">
                  {live.status_history.map((event, index) => (
                    <li key={`${event.changed_at || event.changed_by_id}-${index}`}>
                      {event.status || "Status updated"} · {event.changed_at ? new Date(event.changed_at).toLocaleString() : "Date unavailable"} · {event.changed_by_role || "system"}
                    </li>
                  ))}
                </ol>
              </dd>
            </div>
          )}
        </dl>

        <div className="ad-modal-actions">
          {onOpenFullPage && (
            <button type="button" className="ad-secondary-btn" onClick={onOpenFullPage}>
              Open full page
            </button>
          )}
          <button type="button" className="ad-primary-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export default ComplaintDetailsModal;