import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Sidebar from "../components/Sidebar";
import "./TrackComplaint.css";

const API_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");

function getLegacyComplaintImage(complaint) {
  const image =
    complaint?.photo_url ??
    complaint?.image_url ??
    complaint?.image ??
    complaint?.photo ??
    complaint?.attachment_url ??
    complaint?.file_url;

  if (typeof image === "string" && image.trim()) {
    if (
      image.startsWith("http://") ||
      image.startsWith("https://") ||
      image.startsWith("data:") ||
      image.startsWith("blob:")
    ) {
      return image;
    }

    return `${API_URL}/${image.replace(/^\/+/, "")}`;
  }

  if (image && typeof image === "object") {
    const imageUrl = image.url ?? image.uri;

    if (typeof imageUrl === "string" && imageUrl.trim()) {
      return imageUrl.startsWith("http") ||
        imageUrl.startsWith("data:")
        ? imageUrl
        : `${API_URL}/${imageUrl.replace(/^\/+/, "")}`;
    }
  }

  return null;
}

function TrackComplaint() {
  const navigate = useNavigate();
  const { complaintId: routeComplaintId } = useParams();

  const [complaintId, setComplaintId] = useState(routeComplaintId || "");
  const [complaint, setComplaint] = useState(null);
  const [complaintImage, setComplaintImage] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const loadComplaint = useCallback(async (id, signal) => {
    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");

    const response = await fetch(
      `${API_URL}/api/complaints/${encodeURIComponent(id)}`,
      {
        headers: token
          ? { Authorization: `Bearer ${token}` }
          : {},
        signal,
      }
    );

    if (response.status === 404) {
      throw new Error(
        "Complaint not found. Please check the complaint ID."
      );
    }

    if (response.status === 401 || response.status === 403) {
      throw new Error(
        "You are not authorized to view this complaint. Please log in again."
      );
    }

    if (!response.ok) {
      throw new Error(
        `Unable to track complaint (${response.status}).`
      );
    }

    const data = await response.json();
    return data.complaint ?? data;
  }, []);

  async function handleTrack(event) {
    event.preventDefault();

    const id = complaintId.trim();

    if (!id) {
      setError("Please enter a complaint ID.");
      return;
    }

    setLoading(true);
    setError("");
    setComplaint(null);

    try {
      const record = await loadComplaint(id);
      setComplaint(record);
    } catch (err) {
      if (err.name !== "AbortError") {
        setError(
          err.message || "Unable to retrieve complaint details."
        );
      }
    } finally {
      setLoading(false);
    }
  }

  // Automatically load a complaint when opened through a notification link.
  useEffect(() => {
    if (!routeComplaintId) return;

    const controller = new AbortController();

    setComplaintId(routeComplaintId);
    setLoading(true);
    setError("");
    setComplaint(null);

    loadComplaint(routeComplaintId, controller.signal)
      .then((record) => {
        if (!controller.signal.aborted) {
          setComplaint(record);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(
            err.message || "Unable to retrieve complaint details."
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [routeComplaintId, loadComplaint]);

  function getStatus() {
    return String(complaint?.status || "Pending")
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, " ");
  }

  function getComplaintId() {
    return (
      complaint?.complaint_code ??
      complaint?.complaint_id ??
      complaint?.id ??
      complaint?._id ??
      complaintId
    );
  }

  function getIssue() {
    return (
      complaint?.category_label ??
      complaint?.category ??
      complaint?.issue_type ??
      complaint?.issueType ??
      "General Issue"
    );
  }

  function getDate() {
    return (
      complaint?.created_at ??
      complaint?.createdAt ??
      complaint?.timestamp
    );
  }

  function getLocation() {
    const location = complaint?.location;

    if (typeof location === "string") {
      return location || "Not provided";
    }

    if (location && typeof location === "object") {
      return (
        location.address ??
        location.name ??
        location.formatted_address ??
        "Location provided"
      );
    }

    return complaint?.address ?? "Not provided";
  }

  function getDepartment() {
    return (
      complaint?.assigned_department ??
      complaint?.department_name ??
      complaint?.department ??
      complaint?.assignedDepartment ??
      "Not assigned yet"
    );
  }

  // Retrieve the complaint image from the backend or use a legacy image URL.
  useEffect(() => {
    let objectUrl;
    const controller = new AbortController();

    async function loadComplaintImage() {
      if (!complaint) {
        setComplaintImage(null);
        return;
      }

      if (!complaint.image_id) {
        setComplaintImage(getLegacyComplaintImage(complaint));
        return;
      }

      const id =
        complaint.complaint_id ??
        complaint.id ??
        complaint._id ??
        complaintId;

      const token =
        localStorage.getItem("access_token") ||
        localStorage.getItem("token");

      if (!id || !token) {
        setComplaintImage(null);
        return;
      }

      try {
        const response = await fetch(
          `${API_URL}/api/complaints/${encodeURIComponent(
            String(id)
          )}/image`,
          {
            headers: {
              Authorization: `Bearer ${token}`,
            },
            signal: controller.signal,
          }
        );

        if (!response.ok) {
          throw new Error(
            `Unable to retrieve complaint image (${response.status}).`
          );
        }

        const imageBlob = await response.blob();

        if (!controller.signal.aborted) {
          objectUrl = URL.createObjectURL(imageBlob);
          setComplaintImage(objectUrl);
        }
      } catch (err) {
        if (err.name !== "AbortError") {
          console.error("Complaint image retrieval error:", err);
          setComplaintImage(null);
        }
      }
    }

    loadComplaintImage();

    return () => {
      controller.abort();

      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [complaint, complaintId]);

  function formatDate(value) {
    if (!value) return "—";

    const date = new Date(value);

    return Number.isNaN(date.getTime())
      ? "—"
      : date.toLocaleString("en-IN", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        });
  }

  const currentStatus = getStatus();
  const isRejected = currentStatus === "rejected";

  const steps = [
    {
      title: "Complaint Submitted",
      description: "Your complaint has been successfully registered.",
      statuses: [
        "submitted",
      ],
    },
    {
      title: "Under Review",
      description: "Your complaint is being reviewed by the administration.",
      statuses: [
        "pending",
        "under review",
      ],
    },
    {
      title: "Assigned",
      description:
        "Your complaint has been assigned to the concerned department.",
      statuses: [
        "assigned",
      ],
    },
    {
      title: "In Progress",
      description: "The assigned officer is working to resolve the issue.",
      statuses: [
        "in progress",
      ],
    },
    {
      title: "Complaint Resolved",
      description: "The complaint has been successfully resolved.",
      statuses: ["resolved"],
    },
  ];

  const currentStepIndex = steps.findIndex((step) =>
    step.statuses.includes(currentStatus)
  );
  const visibleStepIndex =
    currentStatus === "pending" &&
    complaint?.assignment_status === "assigned"
      ? 2
      : currentStepIndex;

  return (
    <div className="dashboard-layout">
      <Sidebar />

      <main className="citizen-reports-main track-main">
        <header className="track-topbar">
          <div>
            <h1>Track Complaint</h1>
            <p>Follow the progress of your reported civic issue.</p>
          </div>

          <div className="track-profile">
            <div className="track-avatar">C</div>
            <div>
              <strong>Citizen Portal</strong>
              <span>My Account</span>
            </div>
          </div>
        </header>

        <div className="track-content">
          <section className="track-search-card">
            <div className="track-search-heading">
              <div>
                <span className="track-eyebrow">
                  COMPLAINT TRACKING
                </span>

                <h2>Find Your Complaint</h2>

                <p>
                  Enter your complaint ID to check the latest status
                  of your submitted report.
                </p>
              </div>
            </div>

            <form onSubmit={handleTrack}>
              <label htmlFor="complaintId">
                Complaint ID
              </label>

              <div className="track-search-row">
                <input
                  id="complaintId"
                  type="text"
                  placeholder="Enter your complaint ID"
                  value={complaintId}
                  onChange={(event) =>
                    setComplaintId(event.target.value)
                  }
                  required
                />

                <button
                  className="track-search-btn"
                  type="submit"
                  disabled={loading}
                >
                  {loading ? "Searching..." : "⌕  Track Complaint"}
                </button>
              </div>
            </form>

            {error && (
              <div className="track-error" role="alert">
                {error}
              </div>
            )}
          </section>

          {complaint && (
            <>
              <div className="track-success">
                <span className="track-success-icon">✓</span>
                <strong>Complaint found!</strong>
                <span>
                  Your complaint details are displayed below.
                </span>
              </div>

              <section className="track-overview-card">
                <div className="track-overview-heading">
                  <div>
                    <span className="track-eyebrow">
                      COMPLAINT DETAILS
                    </span>

                    <h2>{getIssue()}</h2>

                    <p>
                      Complaint ID:{" "}
                      <strong>{String(getComplaintId())}</strong>
                    </p>
                  </div>

                  <span
                    className={`track-status-badge status-${currentStatus.replace(
                      /\s+/g,
                      "-"
                    )}`}
                  >
                    {complaint.status || "Pending"}
                  </span>
                </div>

                <div className="track-details-content">
                  <div className="track-details-left">
                    <div className="track-detail-grid">
                      <div>
                        <span>Issue Type</span>
                        <strong>{getIssue()}</strong>
                      </div>

                      {complaint.detected_issue && (
                        <div>
                          <span>AI-detected issue</span>
                          <strong>{complaint.detected_issue}</strong>
                        </div>
                      )}

                      <div>
                        <span>Priority</span>
                        <strong className="track-priority">
                          {complaint.priority || "Not specified"}
                        </strong>
                      </div>

                      <div>
                        <span>Date Submitted</span>
                        <strong>{formatDate(getDate())}</strong>
                      </div>

                      <div>
                        <span>Location</span>
                        <strong>{getLocation()}</strong>
                      </div>
                    </div>

                    {complaint.description && (
                      <div className="track-description">
                        <h3>Problem Description</h3>
                        <p>{complaint.description}</p>
                      </div>
                    )}
                  </div>

                  <div className="track-photo-section">
                    <h3>Complaint Photo</h3>

                    {complaintImage ? (
                      <img
                        src={complaintImage}
                        alt="Submitted complaint"
                        className="track-complaint-image"
                      />
                    ) : (
                      <div className="track-no-image">
                        <span>▧</span>
                        <p>No complaint photo available</p>
                      </div>
                    )}
                  </div>
                </div>
              </section>

              <section className="track-timeline-card">
                <div className="track-timeline-heading">
                  <div>
                    <span className="track-eyebrow">
                      STATUS UPDATES
                    </span>

                    <h2>Complaint Progress</h2>

                    <p>
                      Follow the different stages of your complaint.
                    </p>
                  </div>
                </div>

                {isRejected ? (
                  <div className="track-rejected">
                    <span className="track-timeline-icon">!</span>

                    <div>
                      <h3>Complaint Rejected</h3>
                      <p>
                        This complaint has been marked as rejected.
                        Please contact the concerned department if
                        you need clarification.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="track-progress-layout">
                    <div className="track-timeline">
                      {steps.map((step, index) => {
                        const completed =
                          visibleStepIndex >= index &&
                          visibleStepIndex !== -1;

                        const active = visibleStepIndex === index;

                        return (
                          <div
                            className={`track-timeline-step ${
                              completed ? "step-complete" : ""
                            } ${active ? "step-active" : ""}`}
                            key={step.title}
                          >
                            <div className="track-timeline-marker">
                              {completed ? "✓" : index + 1}
                            </div>

                            <div className="track-timeline-copy">
                              <h3>{step.title}</h3>
                              <p>{step.description}</p>

                              {index === 0 && getDate() && (
                                <span>
                                  {formatDate(getDate())}
                                </span>
                              )}

                              {active && (
                                <span className="track-current-label">
                                  Current stage
                                </span>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <aside className="track-assignment-card">
                      <div className="track-assignment-icon">▦</div>

                      <div>
                        <span>Assigned Department</span>
                        <strong>{getDepartment()}</strong>
                      </div>

                      <div>
                        <span>Assignment status</span>
                        <strong>{getAssignmentStatus()}</strong>
                        {complaint.assignment_reason && (
                          <p>{complaint.assignment_reason}</p>
                        )}
                      </div>

                      {complaint.assigned_officer_name && (
                        <div>
                          <span>Assigned Officer</span>
                          <strong>{complaint.assigned_officer_name}</strong>
                        </div>
                      )}

                      <div className="track-current-status">
                        <span>Current Status</span>

                        <strong
                          className={`track-status-badge status-${currentStatus.replace(
                            /\s+/g,
                            "-"
                          )}`}
                        >
                          {complaint.status || "Pending"}
                        </strong>
                      </div>
                    </aside>
                  </div>
                )}

                {Array.isArray(complaint.status_history) &&
                  complaint.status_history.length > 0 && (
                    <div className="track-description">
                      <h3>Status updates</h3>
                      <ul>
                        {complaint.status_history.map((update, index) => (
                          <li key={`${update.created_at || update.status}-${index}`}>
                            <strong>{update.status || "Status updated"}</strong>
                            {update.created_at && (
                              <span> · {formatDate(update.created_at)}</span>
                            )}
                            {update.remarks && <p>{update.remarks}</p>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
              </section>

              <div className="track-actions">
                <button
                  className="track-secondary-btn"
                  onClick={() => navigate("/my-reports")}
                >
                  ← Back to My Reports
                </button>

                <button
                  className="track-primary-btn"
                  onClick={() => navigate("/complaint")}
                >
                  + Report Another Issue
                </button>
              </div>
            </>
          )}
        </div>
      </main>
    </div>
  );
}

export default TrackComplaint;