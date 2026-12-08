import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useComplaintDraft } from "../components/complaintDraftContext";
import LocationPicker from "../components/LocationPicker";
import "./Complaint.css";

const API_URL = (
  import.meta.env.VITE_API_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const COMPLAINT_CATEGORIES = [
  "Pothole",
  "Garbage",
  "Street Light",
  "Drainage",
  "Water Leakage",
  "Pollution",
];
const AI_CATEGORY_LABELS = {
  pothole: "Pothole",
  garbage: "Garbage",
  streetlight: "Street Light",
  water_issue: "Water Leakage",
};

function Complaint() {
  const navigate = useNavigate();
  const { draft, updateDraft, setDraftPhoto } = useComplaintDraft();
  const { description, location, selectedLocation, photo, photoPreview } = draft;
  const [category, setCategory] = useState(draft.category || "");
  const [detecting, setDetecting] = useState(false);
  const [detectionError, setDetectionError] = useState("");
  const analysisControllerRef = useRef(null);
  const categoryRef = useRef(draft.category || "");
  const detection = draft.aiDetection;

  useEffect(() => {
    return () => {
      analysisControllerRef.current?.abort();
      analysisControllerRef.current = null;
    };
  }, []);

  function handleCategoryChange(event) {
    const nextCategory = event.target.value;
    categoryRef.current = nextCategory;
    setCategory(nextCategory);
    updateDraft({ category: nextCategory });
  }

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
          throw new Error("The AI service returned an invalid response.", {
            cause: error,
          });
        }
        throw error;
      }

      if (!response.ok) {
        throw new Error(result.detail || "AI detection failed.");
      }
      if (!result.success) {
        throw new Error(result.message || "No civic issue detected.");
      }

      const suggestedCategory = AI_CATEGORY_LABELS[result.category];
      const selectedCategory = categoryRef.current || suggestedCategory || "";
      if (selectedCategory && !categoryRef.current) {
        categoryRef.current = selectedCategory;
        setCategory(selectedCategory);
      }
      updateDraft({
        aiDetection: result,
        category: selectedCategory,
      });
    } catch (error) {
      if (controller.signal.aborted) return;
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
      setDetectionError("Please select a JPG, PNG or WEBP image.");
      event.target.value = "";
      return;
    }
    if (selectedPhoto.size > MAX_IMAGE_SIZE) {
      setDetectionError("Please select an image smaller than 5 MB.");
      event.target.value = "";
      return;
    }

    setDetectionError("");
    setDraftPhoto(selectedPhoto);
    updateDraft({ aiDetection: null });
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
      setDetectionError("Please upload or capture a photo of the issue.");
      return;
    }
    if (detecting) {
      setDetectionError("Please wait until AI detection is complete.");
      return;
    }
    if (!detection) {
      setDetectionError("Please analyze a supported civic issue image before continuing.");
      return;
    }
    if (!category) {
      setDetectionError("Please select a complaint category.");
      return;
    }
    if (!location.trim()) {
      setDetectionError("Please select or enter the complaint location.");
      return;
    }

    updateDraft({ category });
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
          <h1>Report an Issue</h1>
          <p className="form-subtitle">
            Upload a photo for AI analysis, select the issue category and verify
            its location before submitting.
          </p>
        </div>

        <form onSubmit={handleContinue}>
          <section className="form-section">
            <div className="section-heading">
              <h2>Issue Category</h2>
              <span className="required-label">Required</span>
            </div>
            <select
              value={category}
              onChange={handleCategoryChange}
              required
              aria-label="Complaint category"
            >
              <option value="">Select a category</option>
              {COMPLAINT_CATEGORIES.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
            <p className="location-input-hint">
              New reports are submitted with Medium priority for administrator review.
            </p>
          </section>

          <section className="form-section">
            <div className="section-heading">
              <h2>Select Complaint Location</h2>
              <span className="required-label">Required</span>
            </div>
            <p className="section-description">
              Search for an area, use your current location or select the exact
              issue location on the map.
            </p>
            <div className="location-picker-container">
              <LocationPicker
                onLocationSelect={handleLocationSelect}
                initialLocation={selectedLocation}
              />
            </div>
            <div className="address-field">
              <label htmlFor="locationDetails">Location Details</label>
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
                Verify the selected address. Edit it if it does not match the
                actual issue location.
              </p>
            </div>
          </section>

          <section className="form-section">
            <div className="section-heading">
              <h2>Upload or Capture Photo</h2>
              <span className="required-label">Required</span>
            </div>
            <div className="photo-upload-box">
              <p className="photo-box-title">Add a photo of the issue</p>
              <p className="photo-box-subtitle">
                Upload an existing image or capture a new one for AI analysis.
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
                  accept="image/jpeg,image/png,image/webp"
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
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  hidden
                  onChange={handlePhotoChange}
                />
              </div>

              {photo ? (
                <div className="photo-preview">
                  {photoPreview && <img src={photoPreview} alt="Selected complaint" />}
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
                <p className="photo-hint">JPG, PNG or WEBP (maximum 5 MB)</p>
              )}

              {detecting && (
                <div className="ai-detection-status" role="status">
                  <p>AI is analysing your image. Please wait...</p>
                </div>
              )}
              {detection && (
                <div className="ai-detection-result">
                  <h3>AI Detection Successful</h3>
                  <p><strong>Detected Issue:</strong> {detection.detected_issue}</p>
                  <p><strong>AI Category:</strong> {detection.category}</p>
                  <p>
                    <strong>Confidence:</strong>{" "}
                    {(detection.confidence * 100).toFixed(2)}%
                  </p>
                  <p><strong>Complaint priority:</strong> Medium</p>
                  <p>Please verify the detected issue before continuing.</p>
                </div>
              )}
              {detectionError && (
                <div className="ai-detection-error" role="alert">
                  <p>{detectionError}</p>
                  {photo && <p>Please try another image of the civic issue.</p>}
                </div>
              )}
            </div>
          </section>

          <section className="form-section">
            <div className="section-heading">
              <h2>Describe the Problem</h2>
              <span className="optional-label">(Optional)</span>
            </div>
            <textarea
              id="description"
              value={description}
              onChange={(event) => updateDraft({ description: event.target.value })}
              placeholder="Describe the issue in detail..."
              rows="5"
              maxLength={5000}
            />
          </section>

          <button type="submit" className="submit-btn" disabled={detecting}>
            {detecting ? "Analysing Image..." : "Continue to Review"}
          </button>
        </form>
      </div>
    </div>
  );
}

export default Complaint;
