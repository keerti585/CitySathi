import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useComplaintDraft } from "../components/complaintDraftContext";
import LocationPicker from "../components/LocationPicker";
import { translateKnownMessage } from "../i18n";
import "./Complaint.css";

const API_URL = (
  import.meta.env.VITE_API_BASE_URL ||
  import.meta.env.VITE_API_URL ||
  "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

function isValidAIDetection(result) {
  return (
    typeof result?.detected_issue === "string" &&
    typeof result?.category === "string" &&
    Number.isFinite(Number(result?.confidence)) &&
    Number(result.confidence) >= 0 &&
    Number(result.confidence) <= 1
  );
}

function Complaint() {
  const navigate = useNavigate();
  const { t } = useTranslation();
  const { draft, updateDraft, setDraftPhoto } = useComplaintDraft();

  const {
    description,
    location,
    selectedLocation,
    photo,
    photoPreview,
    aiDetection: detection,
  } = draft;

  const [detecting, setDetecting] = useState(false);
  const [detectionError, setDetectionError] = useState("");
  const [error, setError] = useState("");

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
          throw new Error("The AI service returned an invalid response.");
        }

        throw error;
      }

      if (!response.ok) {
        throw new Error(result?.detail || "AI detection failed.");
      }

      if (!result?.success) {
        throw new Error(result?.message || "No civic issue detected.");
      }

      if (!isValidAIDetection(result)) {
        throw new Error(
          result?.message ||
            "The AI service returned an invalid prediction."
        );
      }

      // Update the draft only if this is still the latest request.
      if (analysisControllerRef.current === controller) {
        updateDraft({ aiDetection: result });
      }
    } catch (error) {
      if (controller.signal.aborted) return;

      console.error("AI detection error:", error);

      setDetectionError(
        error instanceof Error
          ? error.message
          : t("complaint.aiServiceUnavailable")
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
      alert(t("complaint.selectImage"));
      event.target.value = "";
      return;
    }

    if (selectedPhoto.size > MAX_IMAGE_SIZE) {
      alert(t("complaint.imageUnder5Mb"));
      event.target.value = "";
      return;
    }

    setDraftPhoto(selectedPhoto);

    updateDraft({ aiDetection: null });

    setDetectionError("");
    setError("");

    void detectIssue(selectedPhoto);

    event.target.value = "";
  }

  function handleRemovePhoto() {
    analysisControllerRef.current?.abort();
    analysisControllerRef.current = null;

    setDetecting(false);
    setDetectionError("");
    setError("");

    setDraftPhoto(null);

    updateDraft({ aiDetection: null });
  }

  function handleContinue() {
    setError("");

    if (!photo) {
      setError("Please upload or capture a photo of the issue.");
      return;
    }

    if (detecting) {
      setError("Please wait until AI detection is complete.");
      return;
    }

    if (!detection) {
      setError(
        "Please upload an image with a supported civic issue before continuing."
      );
      return;
    }

    if (!location.trim()) {
      setError("Please select or enter the complaint location.");
      return;
    }

    navigate("/complaint/review");
  }

  return (
    <div className="complaint-page">
      <div className="complaint-card">
        {/* Complaint header */}
        <div className="complaint-header">
          <button
            type="button"
            className="back-btn"
            onClick={() => navigate("/dashboard")}
          >
            ← {t("complaint.backToDashboard")}
          </button>

          <h1>{t("complaint.title")}</h1>

          <p className="form-subtitle">
            {t("complaint.subtitle")}
          </p>
        </div>

        {/* Complaint details */}
        <div>
          {/* Location selection */}
          <section className="form-section">
            <div className="section-heading">
              <h2>{t("complaint.selectLocation")}</h2>
              <span className="required-label">{t("complaint.required")}</span>
            </div>

            <p className="section-description">
              {t("complaint.locationInstructions")}
            </p>

            <div className="location-picker-container">
              <LocationPicker
                onLocationSelect={handleLocationSelect}
                initialLocation={selectedLocation}
              />
            </div>

            <div className="address-field">
              <label htmlFor="locationDetails">{t("complaint.locationDetails")}</label>

              <input
                id="locationDetails"
                type="text"
                value={location || ""}
                onChange={handleManualLocationChange}
                placeholder={t("complaint.enterLocation")}
                autoComplete="street-address"
                required
              />

              <p className="location-input-hint">
                {t("complaint.verifyAddress")}
              </p>
            </div>
          </section>

          {/* Photo upload */}
          <section className="form-section">
            <div className="section-heading">
              <h2>{t("complaint.uploadPhoto")}</h2>
              <span className="required-label">{t("complaint.required")}</span>
            </div>

            <p className="section-description">
              {t("complaint.uploadInstructions")}
            </p>

            <div className="photo-upload-box">
              <h3 className="photo-box-title">{t("complaint.addPhoto")}</h3>

              <p className="photo-box-subtitle">
                {t("complaint.aiDetectDescription")}
              </p>

              <div className="photo-options">
                {/* Upload from device */}
                <label htmlFor="uploadPhoto" className="photo-option">
                  <div className="photo-icon">📁</div>

                  <span className="photo-option-title">
                    {t("complaint.uploadImage")}
                  </span>

                  <small>{t("complaint.chooseDevice")}</small>
                </label>

                <input
                  id="uploadPhoto"
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={handlePhotoChange}
                />

                {/* Capture using camera */}
                <label htmlFor="capturePhoto" className="photo-option">
                  <div className="photo-icon">📷</div>

                  <span className="photo-option-title">
                    {t("complaint.capturePhoto")}
                  </span>

                  <small>{t("complaint.takePicture")}</small>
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

              {/* Selected photo preview */}
              {photo ? (
                <div className="photo-preview">
                  {photoPreview && (
                    <img
                      src={photoPreview}
                      alt={t("complaint.selectedComplaintPhoto")}
                    />
                  )}

                  <p>{t("complaint.selectedPhoto", { name: photo.name })}</p>

                  <button
                    type="button"
                    className="remove-photo-btn"
                    onClick={handleRemovePhoto}
                  >
                    {t("complaint.removePhoto")}
                  </button>
                </div>
              ) : (
                <p className="photo-hint">
                  {t("complaint.imageTypes")}
                </p>
              )}

              {/* AI detection status */}
              {detecting && (
                <div className="ai-detection-status" role="status">
                  <p>
                    {t("complaint.aiAnalyzing")}
                  </p>
                </div>
              )}

              {/* AI detection result */}
              {detection && (
                <div className="ai-detection-result">
                  <h3>{t("complaint.aiDetectionSuccess")}</h3>

                  <p>
                    <strong>{t("complaint.detectedIssue")}</strong>{" "}
                    {detection.detected_issue}
                  </p>

                  <p>
                    <strong>{t("complaint.complaintCategory")}</strong>{" "}
                    {detection.category}
                  </p>

                  <p>
                    <strong>{t("complaint.confidence")}</strong>{" "}
                    {(Number(detection.confidence) * 100).toFixed(2)}%
                  </p>

                  <p>
                    {t("complaint.verifyDetection")}
                  </p>
                </div>
              )}

              {/* AI detection error */}
              {detectionError && (
                <div className="ai-detection-error" role="alert">
                  <p>{translateKnownMessage(detectionError, t)}</p>

                  <p>
                    {t("complaint.aiDetectionTryAnother")}
                  </p>
                </div>
              )}
            </div>
          </section>

          {/* Problem description */}
          <section className="form-section">
            <div className="section-heading">
              <h2>{t("complaint.describeProblem")}</h2>

              <span className="optional-label">{t("complaint.optional")}</span>
            </div>

            <textarea
              id="description"
              value={description || ""}
              onChange={(event) =>
                updateDraft({
                  description: event.target.value,
                })
              }
              placeholder={t("complaint.descriptionPlaceholder")}
              rows="5"
            />
          </section>

          {/* Continue to review */}
          <button
            type="button"
            className="submit-btn"
            disabled={detecting}
            onClick={handleContinue}
          >
            {detecting ? t("complaint.analyzingImage") : t("complaint.continueReview")}
          </button>

          {error && (
            <p className="complaint-feedback" role="alert">
              {translateKnownMessage(error, t)}
            </p>
          )}
        </div>
      </div>
    </div>
  );
}

export default Complaint;