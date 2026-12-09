import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { AlertTriangle } from "lucide-react";
import "./Dashboard.css";

const API_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");

function normalizeStatus(status) {
  return String(status || "pending")
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, " ");
}

function getLocation(complaint) {
  if (complaint.address) return complaint.address;

  if (typeof complaint.location === "string") {
    return complaint.location || "Location not specified";
  }

  return complaint.location?.address || "Location not specified";
}

function formatDate(value) {
  if (!value) return "Date not available";

  const date = new Date(value);

  return Number.isNaN(date.getTime())
    ? "Date not available"
    : date.toLocaleDateString("en-IN", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      });
}

function getPublicComplaintCode(complaint) {
  const code = complaint?.complaint_code;

  return typeof code === "string" && code.trim()
    ? code
    : "Not assigned";
}

function Dashboard() {
  const navigate = useNavigate();

  const [complaints, setComplaints] = useState([]);
  const [complaintImages, setComplaintImages] = useState({});
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  const loadComplaints = useCallback(async (signal) => {
    try {
      setIsLoading(true);
      setError("");

      const token =
        localStorage.getItem("access_token") ||
        localStorage.getItem("token");

      if (!token) {
        throw new Error("Please sign in to view your complaints.");
      }

      const response = await fetch(`${API_URL}/api/complaints/mine`, {
        headers: {
          Authorization: `Bearer ${token}`,
        },
        signal,
      });

      let data;

      try {
        data = await response.json();
      } catch (parseError) {
        if (!(parseError instanceof SyntaxError)) {
          throw parseError;
        }

        data = null;
      }

      if (!response.ok) {
        throw new Error(
          typeof data?.detail === "string"
            ? data.detail
            : `Unable to load complaints (${response.status}).`
        );
      }

      const records = Array.isArray(data)
        ? data
        : data?.complaints;

      if (!Array.isArray(records)) {
        throw new Error("Invalid complaint data received.");
      }

      setComplaints(records);
    } catch (loadError) {
      if (loadError.name !== "AbortError" && !signal?.aborted) {
        setError(
          loadError.message || "Unable to load your complaints."
        );
      }
    } finally {
      if (!signal?.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  // Load complaints initially and refresh when the user returns.
  useEffect(() => {
    let controller = new AbortController();

    function reloadComplaints() {
      controller.abort();
      controller = new AbortController();

      loadComplaints(controller.signal);
    }

    reloadComplaints();

    window.addEventListener("focus", reloadComplaints);

    return () => {
      controller.abort();
      window.removeEventListener("focus", reloadComplaints);
    };
  }, [loadComplaints]);

  const recentComplaints = useMemo(
    () =>
      [...complaints]
        .sort(
          (left, right) =>
            new Date(right.created_at || 0).getTime() -
            new Date(left.created_at || 0).getTime()
        )
        .slice(0, 5),
    [complaints]
  );

  // Load images for recent complaints.
  useEffect(() => {
    const withImages = recentComplaints.filter(
      (complaint) =>
        complaint.image_id &&
        complaint.complaint_id
    );

    if (withImages.length === 0) {
      setComplaintImages({});
      return undefined;
    }

    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");

    const controller = new AbortController();
    const objectUrls = [];

    async function loadImages() {
      const entries = await Promise.all(
        withImages.map(async (complaint) => {
          try {
            if (!token) {
              return [complaint.complaint_id, null];
            }

            const response = await fetch(
              `${API_URL}/api/complaints/${encodeURIComponent(
                complaint.complaint_id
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
                `Unable to load image (${response.status}).`
              );
            }

            const imageBlob = await response.blob();

            if (controller.signal.aborted) {
              return [complaint.complaint_id, null];
            }

            const imageUrl = URL.createObjectURL(imageBlob);
            objectUrls.push(imageUrl);

            return [complaint.complaint_id, imageUrl];
          } catch (imageError) {
            if (!controller.signal.aborted) {
              console.error(
                "Unable to load complaint image:",
                imageError
              );
            }

            return [complaint.complaint_id, null];
          }
        })
      );

      if (!controller.signal.aborted) {
        setComplaintImages(Object.fromEntries(entries));
      }
    }

    loadImages();

    return () => {
      controller.abort();
      objectUrls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [recentComplaints]);

  const pendingCount = complaints.filter((complaint) =>
    ["pending", "submitted"].includes(
      normalizeStatus(complaint.status)
    )
  ).length;

  const inProgressCount = complaints.filter((complaint) =>
    ["in progress", "assigned"].includes(
      normalizeStatus(complaint.status)
    )
  ).length;

  const resolvedCount = complaints.filter(
    (complaint) =>
      normalizeStatus(complaint.status) === "resolved"
  ).length;

  const statsUnavailable = isLoading || Boolean(error);

  return (
    <main className="dashboard-page">

      {/* Dashboard Header */}
      <header className="dashboard-header">
        <div>
          <p className="eyebrow">CITIZEN PORTAL</p>
          <h1>Welcome to CitySathi</h1>

          <p className="header-subtitle">
            Together, let's make our community a better place.
          </p>
        </div>

        {/* Emergency Button */}
        <button
          type="button"
          className="emergency-button"
          onClick={() => navigate("/emergency")}
        >
          <AlertTriangle size={21} strokeWidth={2.5} />
          <span>Emergency</span>
        </button>
      </header>

      {/* Hero Banner */}
      <section className="dashboard-hero">
        <div className="hero-overlay">
          <p className="eyebrow">
            SMART CITY. BETTER TOMORROW.
          </p>

          <h2>
            Smart City.
            <span>Green City.</span>
          </h2>

          <p className="hero-description">
            Report issues, build a cleaner
            <br />
            and brighter tomorrow.
          </p>

          <button
            type="button"
            className="hero-report-button"
            onClick={() => navigate("/complaint")}
          >
            <span>＋</span> Report New Issue <span>→</span>
          </button>
        </div>
      </section>

      {/* Complaint Statistics */}
      <section className="stats-section">
        <div className="section-heading">
          <div>
            <p className="eyebrow">YOUR ACTIVITY</p>
            <h2>Your complaint overview</h2>
          </div>
        </div>

        <div className="stats-grid">
          <div className="stat-card">
            <div className="stat-icon total-icon">▤</div>

            <div>
              <p>Total Complaints</p>
              <h3>
                {statsUnavailable ? "—" : complaints.length}
              </h3>
              <span>Submitted by you</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon pending-icon">◷</div>

            <div>
              <p>Pending</p>
              <h3>
                {statsUnavailable ? "—" : pendingCount}
              </h3>
              <span>Awaiting action</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon progress-icon">◷</div>

            <div>
              <p>In Progress</p>
              <h3>
                {statsUnavailable ? "—" : inProgressCount}
              </h3>
              <span>Being addressed</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon resolved-icon">✓</div>

            <div>
              <p>Resolved</p>
              <h3>
                {statsUnavailable ? "—" : resolvedCount}
              </h3>
              <span>Successfully completed</span>
            </div>
          </div>
        </div>

        <p className="stats-note">
          {isLoading
            ? "Loading your complaint summary..."
            : error
              ? "Your complaint summary is unavailable."
              : "Statistics are based on your submitted complaints."}
        </p>
      </section>

      {/* Recent Complaints */}
      <section className="recent-complaints-section">
        <div className="section-heading recent-heading">
          <div>
            <p className="eyebrow">KEEP TRACK</p>
            <h2>Recent complaints</h2>
            <p>
              Follow the status of issues you have reported.
            </p>
          </div>

          <button
            type="button"
            className="text-button"
            onClick={() => navigate("/my-reports")}
          >
            View all <span>→</span>
          </button>
        </div>

        {isLoading ? (
          <div className="dashboard-message" role="status">
            Loading your complaints...
          </div>
        ) : error ? (
          <div
            className="dashboard-message dashboard-error"
            role="alert"
          >
            <p>{error}</p>

            <button
              type="button"
              onClick={() => {
                const controller = new AbortController();
                loadComplaints(controller.signal);
              }}
            >
              Try again
            </button>
          </div>
        ) : recentComplaints.length === 0 ? (
          <div className="empty-complaints">
            <div className="empty-icon">▤</div>

            <h3>No complaints to display yet</h3>

            <p>
              When you report an issue, you can track it here.
            </p>

            <button
              type="button"
              onClick={() => navigate("/complaint")}
            >
              Report your first issue
            </button>
          </div>
        ) : (
          <div className="recent-complaints-list">
            {recentComplaints.map((complaint, index) => (
              <div
                className="recent-complaint-item"
                key={
                  complaint.complaint_id ||
                  complaint.id ||
                  index
                }
              >
                <div className="recent-complaint-icon">
                  {complaintImages[complaint.complaint_id] ||
                  complaint.image_url ? (
                    <img
                      className="recent-complaint-image"
                      src={
                        complaintImages[complaint.complaint_id] ||
                        complaint.image_url
                      }
                      alt=""
                    />
                  ) : (
                    "▤"
                  )}
                </div>

                <div className="recent-complaint-details">
                  <h3>
                    {complaint.category ||
                      complaint.issueType ||
                      "General Issue"}
                  </h3>

                  <p>
                    {complaint.complaint_id ||
                      complaint.id ||
                      "Complaint"}
                  </p>

                  <p>
                    Complaint ID:{" "}
                    {getPublicComplaintCode(complaint)}
                  </p>

                  <p>
                    {complaint.description ||
                      "No description provided."}
                  </p>

                  <p>{getLocation(complaint)}</p>

                  <p>
                    Submitted: {formatDate(complaint.created_at)}
                  </p>
                </div>

                <span
                  className={
                    "report-status " +
                    String(complaint.status || "Pending")
                      .toLowerCase()
                      .replace(/\s+/g, "-")
                  }
                >
                  {complaint.status || "Pending"}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Footer */}
      <footer className="dashboard-footer">
        <strong>CivicConnect</strong>
        <span>Report · Track · Transform</span>
      </footer>

    </main>
  );
}

export default Dashboard;