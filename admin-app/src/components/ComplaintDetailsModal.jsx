import "../pages/admin/AdministratorDashboard.css";
import { useEffect, useRef } from "react";
import { X } from "lucide-react";
import { TYPE_META, statusClass, priorityClass } from "../data/complaintsData";
import { useComplaintStore } from "../data/complaintStore";

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function ComplaintDetailsModal({ complaint, onClose, onOpenFullPage }) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const onCloseRef = useRef(onClose);

  /* Always show the latest status and officer from the shared store, even if the
     page that opened this modal is still holding an older copy of the complaint. */
  const store = useComplaintStore();
  const live = store.complaintsById.get(complaint.id) || complaint;
  const officerId = store.assignments[live.id];
  const officer = officerId ? store.officersById.get(officerId) : undefined;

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

  const meta = TYPE_META[live.type];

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
          <h2 id="ad-modal-title">Complaint {live.id}</h2>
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

        <dl className="ad-details">
          <div>
            <dt>Type</dt>
            <dd>{live.type}</dd>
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
            <dt>Reported on</dt>
            <dd>{live.reportedOn}</dd>
          </div>
          <div>
            <dt>Department</dt>
            <dd>{meta ? meta.department : "—"}</dd>
          </div>
          <div>
            <dt>Assigned officer</dt>
            <dd>
              {officer
                ? `${officer.name} (${officer.id})${officer.status === "Active" ? "" : ", inactive"}`
                : "Not assigned"}
            </dd>
          </div>
          <div className="ad-details-wide">
            <dt>Description</dt>
            <dd>{live.description}</dd>
          </div>
        </dl>

        {meta && (
          <div className="ad-sim-box">
            <strong>Simulated assignment suggestion</strong>
            <p>
              {meta.department} → {meta.officer}
            </p>
            <small>
              This is a fixed sample rule for the frontend demo. No AI model, backend or database was used.
              The assigned officer above is the one set on the Complaint Tracking page.
            </small>
          </div>
        )}

        <div className="ad-modal-actions">
          <button type="button" className="ad-secondary-btn" onClick={onOpenFullPage}>
            Open full page
          </button>
          <button type="button" className="ad-primary-btn" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}

export default ComplaintDetailsModal;