import { useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import imageCompression from "browser-image-compression";
import { useComplaintDraft } from "../components/complaintDraftContext";
import LocationPicker from "../components/LocationPicker";
import { translateKnownMessage } from "../i18n";
import { API_BASE_URL as API_URL } from "../config/api";
import "./Complaint.css";

const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_COMPRESSED_IMAGE_SIZE = 1.8 * 1024 * 1024;
const IMAGE_TYPE_BY_EXTENSION = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};
const SUPPORTED_AI_CATEGORIES = new Set([
  "pothole",
  "garbage",
  "streetlight",
]);

function isValidAIDetection(result) {
  return (
    typeof result?.detected_issue === "string" &&
    typeof result?.category === "string" &&
    SUPPORTED_AI_CATEGORIES.has(result.category.trim().toLowerCase()) &&
    Number.isFinite(Number(result?.confidence)) &&
    Number(result.confidence) >= 0 &&
    Number(result.confidence) <= 1
  );
}

function getAIDetectionErrorMessage(error, responseStatus, responseDetail, t) {
  if (error?.name === "AbortError") {
    return "Image verification timed out. Please try again.";
  }
  if (responseStatus === 400) {
    return responseDetail || "Unsupported or invalid image format.";
  }
  if (responseStatus === 429) {
    return "AI verification quota or rate limit reached. Please try again later.";
  }
  if (responseStatus === 504) {
    return "AI verification timed out. Please try again.";
  }
  if (responseStatus === 503) {
    if (typeof responseDetail === "string" && /api key|authentication/i.test(responseDetail)) {
      return "AI verification authentication failed. Please contact support.";
    }
    if (typeof responseDetail === "string" && /model/i.test(responseDetail)) {
      return "AI verification is temporarily unavailable because the AI model is unavailable.";
    }
    return responseDetail || t("complaint.aiServiceUnavailable");
  }
  if (error instanceof TypeError) {
    return "Unable to reach the AI verification service. Check your connection and try again.";
  }
  return responseDetail || t("complaint.aiServiceUnavailable");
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
  const [compressing, setCompressing] = useState(false);
  const [detectionError, setDetectionError] = useState("");
  const [error, setError] = useState("");

  const analysisControllerRef = useRef(null);
  const compressionControllerRef = useRef(null);
  const photoSelectionRef = useRef(0);

  useEffect(() => {
    return () => {
      analysisControllerRef.current?.abort();
      compressionControllerRef.current?.abort();
      analysisControllerRef.current = null;
      compressionControllerRef.current = null;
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

  async function detectIssue(selectedPhoto, forceRefresh = false) {
    // Cancel any previous detection request.
    analysisControllerRef.current?.abort();

    const controller = new AbortController();
    analysisControllerRef.current = controller;

    setDetecting(true);
    setDetectionError("");
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 35000);

    updateDraft({ aiDetection: null });

    try {
      const formData = new FormData();
      formData.append("file", selectedPhoto);

      const retryQuery = forceRefresh ? "?retry=true" : "";
      const response = await fetch(
        `${API_URL}/api/ai/detect${retryQuery}`,
        {
          method: "POST",
          body: formData,
          signal: controller.signal,
        }
      );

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
        const serviceError = new Error(result?.detail || "AI detection failed.");
        serviceError.status = response.status;
        throw serviceError;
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
      if (controller.signal.aborted && !timedOut) return;

      console.error("AI detection error:", error);

      setDetectionError(
        timedOut
          ? "Image verification timed out. Please try again."
          : getAIDetectionErrorMessage(
              error,
              error?.status,
              error?.message,
              t
            )
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (analysisControllerRef.current === controller) {
        analysisControllerRef.current = null;
        setDetecting(false);
      }
    }
  }

  async function handlePhotoChange(event) {
    const selectedPhoto = event.target.files?.[0];

    if (!selectedPhoto) return;

    const extension = selectedPhoto.name.split(".").pop()?.toLowerCase();
    const reportedType = selectedPhoto.type.toLowerCase();
    const mimeType = ALLOWED_IMAGE_TYPES.includes(reportedType)
      ? reportedType
      : IMAGE_TYPE_BY_EXTENSION[extension] || "";

    if (!ALLOWED_IMAGE_TYPES.includes(mimeType)) {
      setError(t("complaint.selectImage"));
      event.target.value = "";
      return;
    }
    const outputMimeType =
      mimeType === "image/png" &&
      selectedPhoto.size > MAX_COMPRESSED_IMAGE_SIZE
        ? "image/webp"
        : mimeType;

    const selectionId = ++photoSelectionRef.current;
    compressionControllerRef.current?.abort();
    analysisControllerRef.current?.abort();
    const controller = new AbortController();
    compressionControllerRef.current = controller;

    setDraftPhoto(null);
    updateDraft({ aiDetection: null });
    setDetectionError("");
    setError("");
    setCompressing(true);
    setDetecting(false);
    event.target.value = "";

    try {
      const sourcePhoto =
        selectedPhoto.type === mimeType
          ? selectedPhoto
          : new File([selectedPhoto], selectedPhoto.name, {
              type: mimeType,
              lastModified: selectedPhoto.lastModified,
            });
      const compressedPhoto = await imageCompression(sourcePhoto, {
        maxSizeMB: 1.8,
        maxWidthOrHeight: 1920,
        useWebWorker: true,
        preserveExif: false,
        initialQuality: 0.85,
        maxIteration: 6,
        fileType: outputMimeType,
        signal: controller.signal,
      });

      if (
        controller.signal.aborted ||
        selectionId !== photoSelectionRef.current
      ) {
        return;
      }

      const outputExtension = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
      }[compressedPhoto.type];
      if (!outputExtension) {
        throw new Error(t("complaint.imageProcessingFailed"));
      }
      const outputName = `${selectedPhoto.name.replace(/\.[^.]+$/, "")}.${outputExtension}`;
      const uploadPhoto =
        compressedPhoto.name === outputName
          ? compressedPhoto
          : new File([compressedPhoto], outputName, {
              type: compressedPhoto.type,
              lastModified: compressedPhoto.lastModified,
            });

      setDraftPhoto(uploadPhoto);
      void detectIssue(uploadPhoto);
    } catch (compressionError) {
      if (
        controller.signal.aborted ||
        selectionId !== photoSelectionRef.current
      ) {
        return;
      }
      console.error("Image compression error:", compressionError);
      setError(t("complaint.imageProcessingFailed"));
    } finally {
      if (selectionId === photoSelectionRef.current) {
        compressionControllerRef.current = null;
        setCompressing(false);
      }
    }
  }

  function handleRemovePhoto() {
    photoSelectionRef.current += 1;
    compressionControllerRef.current?.abort();
    compressionControllerRef.current = null;
    analysisControllerRef.current?.abort();
    analysisControllerRef.current = null;

    setCompressing(false);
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

    if (compressing) {
      setError(t("complaint.imageCompressing"));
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
                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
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
                  accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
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
                  <p>
                    {t("complaint.compressedPhotoSize", {
                      size: (photo.size / (1024 * 1024)).toFixed(2),
                    })}
                  </p>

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
              {compressing && (
                <div className="ai-detection-status" role="status">
                  <p>{t("complaint.imageCompressing")}</p>
                </div>
              )}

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

                  {detection.ai_image_verification_status ===
                    "unavailable" && (
                    <div className="ai-detection-warning" role="status">
                      <p>
                        The AI-generated image check is unavailable. Your
                        complaint can still be submitted and will require
                        manual review.
                      </p>
                      <button
                        type="button"
                        onClick={() => void detectIssue(photo, true)}
                        disabled={detecting}
                      >
                        Retry verification
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* AI detection error */}
              {detectionError && (
                <div className="ai-detection-error" role="alert">
                  <p>{translateKnownMessage(detectionError, t)}</p>

                  <p>Retry verification or choose another image.</p>
                  {photo && (
                    <button
                      type="button"
                      onClick={() => void detectIssue(photo, true)}
                      disabled={detecting}
                    >
                      Retry verification
                    </button>
                  )}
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
            disabled={compressing || detecting}
            onClick={handleContinue}
          >
            {compressing
              ? t("complaint.imageCompressing")
              : detecting
                ? t("complaint.analyzingImage")
                : t("complaint.continueReview")}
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