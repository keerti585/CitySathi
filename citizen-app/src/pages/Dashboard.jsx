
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
  return (
    complaint.complaint_code ||
    complaint.complaint_id ||
    complaint.id ||
    "Not assigned"
  );
}

function getComplaintId(complaint) {
  return complaint.complaint_id || complaint.id || "";
}

function getCreatedAt(complaint) {
  return complaint.created_at || complaint.createdAt || complaint.timestamp;
}

function getComplaintImage(complaint) {
  const image = complaint.image_data_uri || complaint.image_url;
  return typeof image === "string" && image.trim() ? image : null;
}

function Dashboard() {
  const navigate = useNavigate();
  const [complaints, setComplaints] = useState([]);
  const [loadedImages, setComplaintImages] = useState({
    complaintKey: "",
    images: {},
  });
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  const loadComplaints = useCallback(async (signal) => {
    try {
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
        if (!(parseError instanceof SyntaxError)) throw parseError;
        data = null;
      }

      if (!response.ok) {
        throw new Error(
          typeof data?.detail === "string"
            ? data.detail
            : `Unable to load complaints (${response.status}).`
        );
      }

      const records = Array.isArray(data) ? data : data?.complaints;
      if (!Array.isArray(records)) {
        throw new Error("The server returned invalid complaint data.");
      }

      if (!signal.aborted) {
        setComplaints(records);
      }
    } catch (loadError) {
      if (!signal.aborted) {
        setComplaints([]);
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Unable to load your complaints."
        );
      }
    } finally {
      if (!signal.aborted) {
        setIsLoading(false);
      }
    }
  }, []);

  const refreshComplaints = useCallback(() => {
    setError("");
    setIsLoading(true);
    setRefreshKey((key) => key + 1);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void Promise.resolve().then(() => {
      if (!controller.signal.aborted) {
        return loadComplaints(controller.signal);
      }
    });
    return () => controller.abort();
  }, [loadComplaints, refreshKey]);

  useEffect(() => {
    window.addEventListener("focus", refreshComplaints);
    return () => {
      window.removeEventListener("focus", refreshComplaints);
    };
  }, [refreshComplaints]);

  const recentComplaints = useMemo(
    () =>
      [...complaints]
        .sort((left, right) => {
          const leftDate = new Date(getCreatedAt(left) || 0).getTime();
          const rightDate = new Date(getCreatedAt(right) || 0).getTime();
          return (
            (Number.isFinite(rightDate) ? rightDate : 0) -
            (Number.isFinite(leftDate) ? leftDate : 0)
          );
        })
        .slice(0, 3),
    [complaints]
  );

  const recentComplaintKey = JSON.stringify(
    recentComplaints.map(getComplaintId)
  );
  const complaintImages = useMemo(() => {
    const images = {};
    for (const complaint of recentComplaints) {
      const image = getComplaintImage(complaint);
      const id = getComplaintId(complaint);
      if (id && image) images[id] = image;
    }

    if (loadedImages.complaintKey === recentComplaintKey) {
      Object.assign(images, loadedImages.images);
    }
    return images;
  }, [loadedImages, recentComplaintKey, recentComplaints]);

  useEffect(() => {
    const controller = new AbortController();
    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");

    const complaintsWithoutImages = recentComplaints.filter(
      (complaint) =>
        getComplaintId(complaint) &&
        !getComplaintImage(complaint)
    );

    if (!token || complaintsWithoutImages.length === 0) {
      return () => controller.abort();
    }

    async function loadImages() {
      const images = {};
      await Promise.all(
        complaintsWithoutImages.map(async (complaint) => {
          const id = getComplaintId(complaint);
          try {
            const response = await fetch(
              `${API_URL}/api/complaints/${encodeURIComponent(id)}`,
              {
                headers: {
                  Authorization: `Bearer ${token}`,
                },
                signal: controller.signal,
              }
            );
            if (!response.ok) return;

            const details = await response.json();
            const image = getComplaintImage(details);
            if (image) images[id] = image;
          } catch (imageError) {
            if (!controller.signal.aborted) {
              console.warn(`Unable to load image for complaint ${id}.`, imageError);
            }
          }
        })
      );

      if (!controller.signal.aborted) {
        setComplaintImages({
          complaintKey: recentComplaintKey,
          images,
        });
      }
    }

    void loadImages();
    return () => controller.abort();
  }, [recentComplaintKey, recentComplaints]);

  const pendingCount = complaints.filter((complaint) =>
    ["pending", "submitted"].includes(normalizeStatus(complaint.status))
  ).length;

  const inProgressCount = complaints.filter((complaint) =>
    ["in progress", "assigned"].includes(normalizeStatus(complaint.status))
  ).length;

  const resolvedCount = complaints.filter(
    (complaint) => normalizeStatus(complaint.status) === "resolved"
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

      {/* Single Large Banner */}
      <section className="dashboard-hero">
        <div className="hero-overlay">
          <p className="eyebrow">SMART CITY. BETTER TOMORROW.</p>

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
              <h3>{statsUnavailable ? "—" : complaints.length}</h3>
              <span>Submitted by you</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon pending-icon">◷</div>
            <div>
              <p>Pending</p>
              <h3>{statsUnavailable ? "—" : pendingCount}</h3>
              <span>Awaiting action</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon progress-icon">◷</div>
            <div>
              <p>In Progress</p>
              <h3>{statsUnavailable ? "—" : inProgressCount}</h3>
              <span>Being addressed</span>
            </div>
          </div>

          <div className="stat-card">
            <div className="stat-icon resolved-icon">✓</div>
            <div>
              <p>Resolved</p>
              <h3>{statsUnavailable ? "—" : resolvedCount}</h3>
              <span>Successfully completed</span>
            </div>
          </div>
        </div>

        <p className="stats-note">
          Statistics are based on complaints linked to your account.
        </p>
      </section>

      {/* Recent Complaints */}
      <section className="recent-complaints-section">
        <div className="section-heading recent-heading">
          <div>
            <p className="eyebrow">KEEP TRACK</p>
            <h2>Recent complaints</h2>
            <p>Follow the status of issues you have reported.</p>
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
          <div className="empty-complaints" role="status">
            <p>Loading your complaints...</p>
          </div>
        ) : error ? (
          <div className="empty-complaints dashboard-error" role="alert">
            <p>{error}</p>
            <button
              type="button"
              onClick={refreshComplaints}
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
                key={getComplaintId(complaint) || index}
              >
                <div className="recent-complaint-icon">
                  {complaintImages[getComplaintId(complaint)] ? (
                    <img
                      className="recent-complaint-image"
                      src={complaintImages[getComplaintId(complaint)]}
                      alt=""
                    />
                  ) : (
                    "▤"
                  )}
                </div>

                <div className="recent-complaint-details">
                  <h3>
                    {complaint.category ||
                      complaint.issue_type ||
                      complaint.issueType ||
                      "General Issue"}
                  </h3>
                  <p>{getComplaintId(complaint) || "Complaint"}</p>
                  <p>
                    Complaint ID:{" "}
                    {getPublicComplaintCode(complaint)}
                  </p>
                  <p>{complaint.description || "No description provided."}</p>
                  <p>{getLocation(complaint)}</p>
                  <p>Submitted: {formatDate(getCreatedAt(complaint))}</p>
                </div>

                <span
                  className={
                    "report-status " +
                    normalizeStatus(complaint.status).replace(/\s+/g, "-")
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
