
import { useState, useEffect } from "react";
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
  const [photoPreview, setPhotoPreview] = useState("");
  const [locationStatus, setLocationStatus] = useState("");
  const [isLocating, setIsLocating] = useState(false);

  useEffect(() => {
    if (!photo) {
      setPhotoPreview("");
      return;
    }

    const previewUrl = URL.createObjectURL(photo);
    setPhotoPreview(previewUrl);

    return () => URL.revokeObjectURL(previewUrl);
  }, [photo]);

  // Share current GPS location.
  function handleShareLocation() {
    if (!navigator.geolocation) {
      setLocationStatus(
        "Your browser does not support location sharing."
      );
      return;
    }

    setIsLocating(true);
    setLocationStatus("Fetching your current location...");

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const latitude = position.coords.latitude;
        const longitude = position.coords.longitude;

        setLocation(
          `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
        );

        setLocationStatus("Location fetched successfully!");
        setIsLocating(false);
      },
      (error) => {
        let message = "Unable to fetch your location.";

        if (error.code === error.PERMISSION_DENIED) {
          message =
            "Location permission denied. Enter your location manually.";
        } else if (error.code === error.POSITION_UNAVAILABLE) {
          message = "Your location is unavailable. Please try again.";
        } else if (error.code === error.TIMEOUT) {
          message = "Location request timed out. Please try again.";
        }

        setLocationStatus(message);
        setIsLocating(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 15000,
        maximumAge: 0,
      }
    );
  }

  // Select an image.
  function handlePhotoChange(event) {
    const selectedPhoto = event.target.files?.[0];

    if (selectedPhoto) {
      if (!selectedPhoto.type.startsWith("image/")) {
        alert("Please select a valid image.");
        event.target.value = "";
        return;
      }

      // Limit image size for this prototype.
      if (selectedPhoto.size > 5 * 1024 * 1024) {
        alert("Please select an image smaller than 5 MB.");
        event.target.value = "";
        return;
      }

      setPhoto(selectedPhoto);
    }

    event.target.value = "";
  }

  // Save complaint to localStorage.
  function handleSubmit(event) {
    event.preventDefault();

    if (!photo) {
      alert("Please upload or capture a photo of the issue.");
      return;
    }

    if (!location.trim()) {
      alert("Please share your current location or enter it manually.");
      return;
    }

    try {
      const savedData = JSON.parse(
        localStorage.getItem("complaints") || "[]"
      );

      if (!Array.isArray(savedData)) {
        throw new Error("Invalid complaint storage.");
      }

      const newComplaint = {
        id: `CMP-${Date.now()}`,
        issueType: issueType || "Not specified",
        location: location.trim(),
        description: description.trim(),
        photoName: photo.name,
        status: "Pending",
        createdAt: new Date().toISOString(),
      };

      savedData.unshift(newComplaint);

      localStorage.setItem(
        "complaints",
        JSON.stringify(savedData)
      );

      alert("Complaint submitted successfully!");

      navigate("/my-reports");
    } catch (error) {
      console.error("Error saving complaint:", error);
      alert("Unable to save the complaint. Please try again.");
    }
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
          {/* Optional issue type */}
          <label htmlFor="issueType">
            Issue Type <span className="optional-label">(Optional)</span>
          </label>

          <select
            id="issueType"
            value={issueType}
            onChange={(event) => setIssueType(event.target.value)}
          >
            <option value="">Select an issue (Optional)</option>
            <option value="Pothole">Pothole</option>
            <option value="Garbage">Garbage</option>
            <option value="Streetlight">Streetlight</option>
          </select>

          {/* Location sharing */}
          <label>Location</label>

          <div className="location-box">
            <div className="location-heading">
              <span className="location-pin">📍</span>

              <div>
                <p className="location-title">
                  Share your current location
                </p>
                <p className="location-subtitle">
                  Help us identify where the issue is
                </p>
              </div>
            </div>

            <button
              type="button"
              className="share-location-btn"
              onClick={handleShareLocation}
              disabled={isLocating}
            >
              {isLocating
                ? "Fetching Location..."
                : "⌖ Share Current Location"}
            </button>

            {locationStatus && (
              <p
                className={`location-status ${
                  locationStatus === "Location fetched successfully!"
                    ? "location-success"
                    : locationStatus.startsWith("Fetching")
                    ? "location-loading"
                    : "location-error"
                }`}
                role="status"
              >
                {locationStatus}
              </p>
            )}
          </div>

          <label htmlFor="locationDetails">
            Location Details
          </label>

          <input
            id="locationDetails"
            type="text"
            value={location}
            onChange={(event) => {
              setLocation(event.target.value);
              setLocationStatus("");
            }}
            placeholder="Enter street / area"
            required
          />

          {/* Photo upload */}
          <label className="photo-section-label">
            Upload or Capture Photo <span>(Required)</span>
          </label>

          <div className="photo-upload-box">
            <p className="photo-box-title">
              Add a photo of the issue
            </p>

            <p className="photo-box-subtitle">
              Upload an existing image or capture a new one
            </p>

            <div className="photo-options">
              <label htmlFor="uploadPhoto" className="photo-option">
                <div className="photo-icon">📁</div>
                <span className="photo-option-title">Upload Image</span>
                <small>Choose from your device</small>
              </label>

              <input
                id="uploadPhoto"
                type="file"
                accept="image/*"
                hidden
                onChange={handlePhotoChange}
              />

              <label htmlFor="capturePhoto" className="photo-option">
                <div className="photo-icon">📷</div>
                <span className="photo-option-title">Capture Photo</span>
                <small>Take a new picture</small>
              </label>

              <input
                id="capturePhoto"
                type="file"
                accept="image/*"
                capture="environment"
                hidden
                onChange={handlePhotoChange}
              />
            </div>

            {photo ? (
              <div className="photo-preview">
                <img src={photoPreview} alt="Selected complaint" />

                <p>Selected: {photo.name}</p>

                <button
                  type="button"
                  className="remove-photo-btn"
                  onClick={() => setPhoto(null)}
                >
                  Remove Photo
                </button>
              </div>
            ) : (
              <p className="photo-hint">
                JPG, PNG or other supported image formats (max 5 MB)
              </p>
            )}
          </div>

          {/* Optional description */}
          <label htmlFor="description">
            Describe the Problem
            <span className="optional-label"> (Optional)</span>
          </label>

          <textarea
            id="description"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Describe the issue (optional)..."
            rows="4"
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
