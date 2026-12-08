import { useState, useEffect, useRef } from "react";
import { useNavigate } from "react-router-dom";
import LocationPicker from "../components/LocationPicker";
import "./Complaint.css";

const API_URL = "http://127.0.0.1:8000";

function Complaint() {
  const navigate = useNavigate();

  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [selectedLocation, setSelectedLocation] = useState(null);

  const [photo, setPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");
  const photoPreviewRef = useRef("");

  // AI detection states
  const [detecting, setDetecting] = useState(false);
  const [detection, setDetection] = useState(null);
  const [detectionError, setDetectionError] = useState("");

  // Release the active preview URL when the component unmounts.
  useEffect(() => {
    return () => {
      if (photoPreviewRef.current) {
        URL.revokeObjectURL(photoPreviewRef.current);
      }
    };
  }, []);

  // Receive location from GPS, search or map selection.
  function handleLocationSelect(locationData) {
    setSelectedLocation(locationData);
    setLocation(locationData.address || "");
  }

  // Clear old coordinates when the address is manually changed.
  function handleManualLocationChange(event) {
    setLocation(event.target.value);
    setSelectedLocation(null);
  }

  // Send uploaded image to YOLO AI backend.
  async function detectIssue(selectedPhoto) {
    setDetecting(true);
    setDetection(null);
    setDetectionError("");

    try {
      const formData = new FormData();
      formData.append("file", selectedPhoto);

      const response = await fetch(
        `${API_URL}/api/ai/detect`,
        {
          method: "POST",
          body: formData,
        }
      );

      const result = await response.json();

      if (!response.ok) {
        throw new Error(
          result.detail || "AI detection failed."
        );
      }

      if (!result.success) {
        throw new Error(
          result.message || "No civic issue detected."
        );
      }

      setDetection(result);
    } catch (error) {
      console.error("AI detection error:", error);

      setDetectionError(
        error.message ||
        "Unable to connect to the AI detection service."
      );
    } finally {
      setDetecting(false);
    }
  }

  // Handle image upload and camera capture.
  function handlePhotoChange(event) {
    const selectedPhoto = event.target.files?.[0];

    if (!selectedPhoto) return;

    if (!selectedPhoto.type.startsWith("image/")) {
      alert("Please select a valid image.");
      event.target.value = "";
      return;
    }

    if (selectedPhoto.size > 5 * 1024 * 1024) {
      alert("Please select an image smaller than 5 MB.");
      event.target.value = "";
      return;
    }

    const previewUrl = URL.createObjectURL(selectedPhoto);
    if (photoPreviewRef.current) {
      URL.revokeObjectURL(photoPreviewRef.current);
    }
    photoPreviewRef.current = previewUrl;
    setPhotoPreview(previewUrl);
    setPhoto(selectedPhoto);
    detectIssue(selectedPhoto);

    // Allow selecting the same image again.
    event.target.value = "";
  }

  // Remove selected photo and AI result.
  function handleRemovePhoto() {
    if (photoPreviewRef.current) {
      URL.revokeObjectURL(photoPreviewRef.current);
      photoPreviewRef.current = "";
    }
    setPhotoPreview("");
    setPhoto(null);
    setDetection(null);
    setDetectionError("");
  }

  // Save complaint.
  function handleSubmit(event) {
    event.preventDefault();

    if (!photo) {
      alert("Please upload or capture a photo of the issue.");
      return;
    }

    if (detecting) {
      alert("Please wait until AI detection is complete.");
      return;
    }

    if (!detection) {
      alert(
        "Please upload an image with a supported civic issue before submitting."
      );
      return;
    }

    if (!location.trim()) {
      alert("Please select or enter the complaint location.");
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

        category: detection.category,
        detectedIssue: detection.detected_issue,
        confidence: detection.confidence,

        location: location.trim(),
        locationName: location.trim(),

        latitude: selectedLocation?.latitude ?? null,
        longitude: selectedLocation?.longitude ?? null,
        gpsAccuracy: selectedLocation?.accuracy ?? null,
        locationSource: selectedLocation?.source ?? "manual",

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

        {/* Page heading */}
        <div className="complaint-header">
          <button
            type="button"
            className="back-btn"
            onClick={() => navigate("/dashboard")}
          >
            ← Back to Dashboard
          </button>

          <h1>Report a Civic Issue</h1>

          <p className="form-subtitle">
            Upload a photo of the issue. Our AI system will
            automatically identify the civic problem.
          </p>
        </div>

        <div className="complaint-form-content">
        <form id="complaint-submission" onSubmit={handleSubmit}>

          {/* 1. Upload Photo */}
          <section className="form-section">
            <div className="section-heading">
              <h2>Upload Issue Photo</h2>
              <span className="required-label">Required</span>
            </div>

            <p className="section-description">
              Upload an existing image or capture a new photo
              of the civic issue.
            </p>

            <div className="photo-upload-box">
              <h3 className="photo-box-title">
                Add Issue Photo
              </h3>

              <p className="photo-box-subtitle">
                Our AI model will automatically detect the issue.
              </p>

              <div className="photo-options">

                <label
                  htmlFor="uploadPhoto"
                  className="photo-option"
                >
                  <div className="photo-icon">📁</div>

                  <span className="photo-option-title">
                    Upload Image
                  </span>

                  <small>Choose from your device</small>
                </label>

                <input
                  id="uploadPhoto"
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={handlePhotoChange}
                />

                <label
                  htmlFor="capturePhoto"
                  className="photo-option"
                >
                  <div className="photo-icon">📷</div>

                  <span className="photo-option-title">
                    Capture Photo
                  </span>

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

                  {photoPreview && (
                    <img
                      src={photoPreview}
                      alt="Selected complaint"
                    />
                  )}

                  <p>Selected: {photo.name}</p>

                  <button
                    type="button"
                    className="remove-photo-btn"
                    onClick={handleRemovePhoto}
                    disabled={detecting}
                  >
                    Remove Photo
                  </button>

                </div>
              ) : (
                <p className="photo-hint">
                  JPG, PNG or other supported image formats
                  (maximum 5 MB)
                </p>
              )}

              {/* AI Detection Result */}
              {detecting && (
                <div className="ai-detection-status" role="status">
                  <p>
                    AI is analysing your image. Please wait...
                  </p>
                </div>
              )}

              {detection && (
                <div className="ai-detection-result">
                  <h3>AI Detection Successful</h3>

                  <p>
                    <strong>Detected Issue:</strong>{" "}
                    {detection.detected_issue}
                  </p>

                  <p>
                    <strong>Complaint Category:</strong>{" "}
                    {detection.category}
                  </p>

                  <p>
                    <strong>Confidence:</strong>{" "}
                    {(detection.confidence * 100).toFixed(2)}%
                  </p>

                  <p>
                    Please verify the detected issue before
                    submitting your complaint.
                  </p>
                </div>
              )}

              {detectionError && (
                <div className="ai-detection-error" role="alert">
                  <p>{detectionError}</p>
                  <p>
                    Please try another image of the civic issue.
                  </p>
                </div>
              )}

            </div>
          </section>
        </form>

          {/* 2. Location */}
          <section className="form-section">
            <div className="section-heading">
              <h2>Select Issue Location</h2>
              <span className="required-label">Required</span>
            </div>

            <p className="section-description">
              Use GPS, search for an address or select the
              exact location on the map.
            </p>

            <LocationPicker
              onLocationSelect={handleLocationSelect}
            />

            {/* Editable address */}
            <div className="address-field">
              <label htmlFor="locationDetails">
                Location Details
              </label>

              <input
                id="locationDetails"
                form="complaint-submission"
                type="text"
                value={location}
                onChange={handleManualLocationChange}
                placeholder="Enter street, area or landmark"
                autoComplete="street-address"
                required
              />

              <p className="location-input-hint">
                Verify the selected address. Edit it if it does
                not match the actual issue location.
              </p>
            </div>
          </section>

          {/* 3. Description */}
          <section className="form-section">
            <div className="section-heading">
              <h2>Describe the Problem</h2>
              <span className="optional-label">(Optional)</span>
            </div>

            <textarea
              id="description"
              form="complaint-submission"
              value={description}
              onChange={(event) =>
                setDescription(event.target.value)
              }
              placeholder="Describe the issue in detail..."
              rows="5"
            />
          </section>

          {/* 4. Submit */}
          <button
            form="complaint-submission"
            type="submit"
            className="submit-btn"
            disabled={detecting}
          >
            {detecting
              ? "Analysing Image..."
              : "Submit Complaint"}
          </button>

        </div>
      </div>
    </div>
  );
}

export default Complaint;