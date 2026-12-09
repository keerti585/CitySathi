
import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useComplaintDraft } from "../components/complaintDraftContext";
import LocationPicker from "../components/LocationPicker";
import "./Complaint.css";

const API_URL = (
  import.meta.env.VITE_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const SUPPORTED_CATEGORIES = new Set([
  "pothole",
  "garbage",
  "water_issue",
  "water_leakage",
  "streetlight",
  "streetlight_fault",
]);
const CATEGORY_LABELS = {
  pothole: "Pothole",
  garbage: "Garbage",
  water_issue: "Water Issue",
  water_leakage: "Water Issue",
  streetlight: "Broken/Damaged Streetlight",
  streetlight_fault: "Broken/Damaged Streetlight",
};

function isValidAIDetection(result) {
  if (!result || typeof result !== "object" || Array.isArray(result)) {
    return false;
  }

  const category =
    typeof result.category === "string" ? result.category.trim().toLowerCase() : "";

  return (
    result.success === true &&
    SUPPORTED_CATEGORIES.has(category) &&
    typeof result.detected_issue === "string" &&
    result.detected_issue.trim().length > 0 &&
    typeof result.confidence === "number" &&
    Number.isFinite(result.confidence) &&
    result.confidence >= 0 &&
    result.confidence <= 1
  );
}

function Complaint() {
  const navigate = useNavigate();
  const { draft, updateDraft, setDraftPhoto } = useComplaintDraft();

  const {
    description,
    location,
    selectedLocation,
    photo,
    photoPreview,
  } = draft;

  const detection = draft.aiDetection;

  const [detecting, setDetecting] = useState(false);
  const [detectionError, setDetectionError] = useState("");

  const analysisControllerRef = useRef(null);

  useEffect(() => {
    return () => {
      analysisControllerRef.current?.abort();
      analysisControllerRef.current = null;
    };
  }, []);

  function handleLocationSelect(locationData) {
    updateDraft({
      selectedLocation: locationData,
      location: locationData.address || "",
    });
  }

  function handleManualLocationChange(event) {
    updateDraft({
      location: event.target.value,
      selectedLocation: null,
    });
  }

  async function detectIssue(selectedPhoto) {
    // Cancel any previous detection request.
    analysisControllerRef.current?.abort();

    const controller = new AbortController();
    analysisControllerRef.current = controller;

    setDetecting(true);
    setDetectionError("");

    updateDraft({ aiDetection: null });

    try {
      const formData = new FormData();
      formData.append("file", selectedPhoto);

      const response = await fetch(`${API_URL}/api/ai/detect`, {
        method: "POST",
        body: formData,
        signal: controller.signal,
      });

      let result;

      try {
        result = await response.json();
      } catch (error) {
        if (error instanceof SyntaxError) {
          throw new Error(
            "The AI service returned an invalid response."
          );
        }

        throw error;
      }

      if (!response.ok) {
        throw new Error(
          result?.detail || "AI detection failed."
        );
      }

      // Validate the AI response before saving it.
      if (!isValidAIDetection(result)) {
        throw new Error(
          result?.message ||
          "The AI service returned an invalid prediction."
        );
      }

      // Only update the draft if this is still the latest request.
      if (analysisControllerRef.current === controller) {
        updateDraft({ aiDetection: result });
      }
    } catch (error) {
      // Ignore errors caused by cancelling an old request.
      if (controller.signal.aborted) {
        return;
      }

      console.error("AI detection error:", error);

      setDetectionError(
        error instanceof Error
          ? error.message
          : "Unable to connect to the AI detection service."
      );
    } finally {
      if (analysisControllerRef.current === controller) {
        analysisControllerRef.current = null;
        setDetecting(false);
      }
    }
  }

  function handlePhotoChange(event) {
    const selectedPhoto = event.target.files?.[0];

    if (!selectedPhoto) return;

    if (!ALLOWED_IMAGE_TYPES.includes(selectedPhoto.type)) {
      alert("Please select a JPG, PNG or WEBP image.");
      event.target.value = "";
      return;
    }

    if (selectedPhoto.size > MAX_IMAGE_SIZE) {
      alert("Please select an image smaller than 5 MB.");
      event.target.value = "";
      return;
    }

    setDraftPhoto(selectedPhoto);

    updateDraft({ aiDetection: null });

    // Automatically detect the issue from the uploaded image.
    void detectIssue(selectedPhoto);

    event.target.value = "";
  }

  function handleRemovePhoto() {
    analysisControllerRef.current?.abort();
    analysisControllerRef.current = null;

    setDetecting(false);
    setDetectionError("");

    setDraftPhoto(null);

    updateDraft({ aiDetection: null });
  }

  function handleContinue(event) {
    event.preventDefault();

    if (!photo) {
      alert("Please upload or capture a photo of the issue.");
      return;
    }

    if (detecting) {
      alert("Please wait until AI detection is complete.");
      return;
    }

    if (!isValidAIDetection(detection)) {
      alert(
        "Please upload an image with a supported civic issue before continuing."
      );
      return;
    }

    if (!location.trim()) {
      alert("Please select or enter the complaint location.");
      return;
    }

    navigate("/complaint/review");
  }

  return (
    <div className="complaint-page">
      <div className="complaint-card">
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
            Upload a photo of the issue. Our AI system will automatically
            identify the civic problem.
          </p>
        </div>

        <div className="complaint-form-content">
          <form
            id="complaint-submission"
            onSubmit={handleContinue}
          >
            {/* 1. Issue Location */}

            <section className="form-section">
              <div className="section-heading">
                <h2>Select Issue Location</h2>
                <span className="required-label">Required</span>
              </div>

              <p className="section-description">
                Use GPS, search for an address or select the exact
                location on the map.
              </p>

              <div className="location-picker-container">
                <LocationPicker
                  onLocationSelect={handleLocationSelect}
                  initialLocation={selectedLocation}
                />
              </div>

              <div className="address-field">
                <label htmlFor="locationDetails">
                  Location Details
                </label>

                <input
                  id="locationDetails"
                  type="text"
                  value={location}
                  onChange={handleManualLocationChange}
                  placeholder="Enter street, area or landmark"
                  autoComplete="street-address"
                  required
                />

                <p className="location-input-hint">
                  Verify the selected address. Edit it if it does not
                  match the actual issue location.
                </p>
              </div>
            </section>

            {/* 2. Upload or Capture Photo */}

            <section className="form-section">
              <div className="section-heading">
                <h2>Upload or Capture Photo</h2>
                <span className="required-label">Required</span>
              </div>

              <p className="section-description">
                Upload an existing image or capture a new photo of the
                civic issue.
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
                    accept="image/jpeg,image/png,image/webp"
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
                    accept="image/jpeg,image/png,image/webp"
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
                    >
                      Remove Photo
                    </button>
                  </div>
                ) : (
                  <p className="photo-hint">
                    JPG, PNG or WEBP (maximum 5 MB)
                  </p>
                )}

                {detecting && (
                  <div
                    className="ai-detection-status"
                    role="status"
                  >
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
                      {CATEGORY_LABELS[detection.category.trim().toLowerCase()] ||
                        detection.category}
                    </p>

                    <p>
                      <strong>Confidence:</strong>{" "}
                      {(detection.confidence * 100).toFixed(2)}%
                    </p>

                    <p>
                      Please verify the detected issue before continuing.
                    </p>
                  </div>
                )}

                {detectionError && (
                  <div
                    className="ai-detection-error"
                    role="alert"
                  >
                    <p>{detectionError}</p>
                    <p>
                      Please try another image of the civic issue.
                    </p>
                  </div>
                )}
              </div>
            </section>

            {/* 3. Optional Description */}

            <section className="form-section">
              <div className="section-heading">
                <h2>Describe the Problem</h2>
                <span className="optional-label">
                  (Optional)
                </span>
              </div>

              <textarea
                id="description"
                value={description}
                onChange={(event) =>
                  updateDraft({
                    description: event.target.value,
                  })
                }
                placeholder="Describe the issue in detail..."
                rows="5"
              />
            </section>

            <button
              type="submit"
              className="submit-btn"
              disabled={detecting}
            >
              {detecting
                ? "Analysing Image..."
                : "Continue to Review"}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

export default Complaint;
