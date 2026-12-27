import { useEffect, useState } from "react";
import { getCommunityComplaintImage } from "../services/communityService";
import { getVisibleDescription } from "../utils/complaintDisplay";

function formatDate(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime())
    ? date.toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" })
    : "Date unavailable";
}

function CommunityComplaintCard({ complaint, onSupport, supporting }) {
  const [image, setImage] = useState({ id: "", url: "", failed: false });

  useEffect(() => {
    if (!complaint.image_url || !complaint.mongo_id) {
      return undefined;
    }
    const controller = new AbortController();
    let objectUrl = "";
    getCommunityComplaintImage(complaint.mongo_id, controller.signal)
      .then((blob) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setImage({ id: complaint.mongo_id, url: objectUrl, failed: false });
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setImage({ id: complaint.mongo_id, url: "", failed: true });
        }
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [complaint.image_url, complaint.mongo_id]);

  const imageUrl = image.id === complaint.mongo_id ? image.url : "";
  const imageFailed =
    !complaint.image_url ||
    (image.id === complaint.mongo_id && image.failed);
  const description = getVisibleDescription(complaint);

  return (
    <article className="community-card">
      {imageUrl ? (
        <img
          className="community-card-image"
          src={imageUrl}
          alt={`${complaint.category} civic issue`}
          onError={() => setImage({ id: complaint.mongo_id, url: "", failed: true })}
        />
      ) : (
        <div className="community-card-image community-card-image-empty" role="img" aria-label="Complaint image unavailable">
          {imageFailed ? "Complaint photo unavailable" : "Loading complaint photo..."}
        </div>
      )}
      <div className="community-card-body">
        <div className="community-card-heading">
          <div>
            <span className="community-category">{complaint.category}</span>
            <h2>{complaint.title || complaint.category}</h2>
          </div>
          <div className="community-badges">
            <span className={`community-badge priority-${String(complaint.priority).toLowerCase()}`}>
              {complaint.priority}
            </span>
            <span className={`community-badge status-${String(complaint.status).toLowerCase().replace(/\s+/g, "-")}`}>
              {complaint.status}
            </span>
          </div>
        </div>
        {description && (
          <p className="community-description">{description}</p>
        )}
        <div className="community-meta">
          <span><strong>Locality:</strong> {complaint.locality}</span>
          {complaint.region_name && <span><strong>Region:</strong> {complaint.region_name}</span>}
          <span><strong>Reported:</strong> {formatDate(complaint.reported_at)}</span>
          <span><strong>Supports:</strong> {complaint.support_count}</span>
          <span><strong>Related reports:</strong> {complaint.report_count}</span>
        </div>
        <div className="community-card-footer">
          <span className="anonymous-label">Reported by: Anonymous</span>
          <button
            type="button"
            className={complaint.has_voted ? "supported-button" : "support-button"}
            disabled={supporting}
            onClick={() => onSupport(complaint)}
          >
            {supporting
              ? "Updating..."
              : complaint.has_voted
                ? "Supported"
                : "I Face This Issue Too"}
          </button>
        </div>
      </div>
    </article>
  );
}

export default CommunityComplaintCard;
