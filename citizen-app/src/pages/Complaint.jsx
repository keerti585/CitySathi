import { useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import "./Complaint.css";

function Complaint() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const issueFromUrl = searchParams.get("type") || "";

  const [issueType, setIssueType] = useState(issueFromUrl);
  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [photo, setPhoto] = useState(null);

  function handleSubmit(event) {
    event.preventDefault();

    alert("Complaint form tested successfully! Backend integration comes later.");
  }

  return (
    <div className="complaint-page">
      <div className="complaint-card">
        <button
          type="button"
          className="back-btn"
          onClick={() => navigate("/dashboard")}
        >
          ← Back to Dashboard
        </button>

        <h1>Report an Issue</h1>
        <p className="form-subtitle">
          Help us make your city cleaner, safer and better.
        </p>

        <form onSubmit={handleSubmit}>
          <label htmlFor="issueType">Issue Type</label>

          <select
            id="issueType"
            value={issueType}
            onChange={(event) => setIssueType(event.target.value)}
            required
          >
            <option value="">Select an issue</option>
            <option value="Pothole">Pothole</option>
            <option value="Garbage">Garbage</option>
            <option value="Streetlight">Streetlight</option>
          </select>

          <label htmlFor="photo">Upload Photo</label>

          <input
            id="photo"
            type="file"
            accept="image/*"
            onChange={(event) => setPhoto(event.target.files[0] || null)}
            required
          />

          {photo && <p className="selected-photo">Selected: {photo.name}</p>}

          <label htmlFor="description">Describe the Problem</label>

          <textarea
            id="description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Explain the issue..."
            rows="4"
            required
          />

          <label htmlFor="location">Location</label>

          <input
            id="location"
            type="text"
            value={location}
            onChange={(event) => setLocation(event.target.value)}
            placeholder="Enter the street or area"
            required
          />

          <button type="submit" className="submit-btn">
            Submit Complaint
          </button>
        </form>
      </div>
    </div>
  );
}

export default Complaint;