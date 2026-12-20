import { useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useComplaintDraft } from "../components/complaintDraftContext";
import { translateKnownMessage } from "../i18n";
import { API_BASE_URL as API_URL } from "../config/api";
import "./ReviewComplaint.css";

const CATEGORY_TRANSLATION_KEYS = {
  pothole: "review.categories.pothole",
  garbage: "review.categories.garbage",
  water_issue: "review.categories.waterIssue",
  water_leakage: "review.categories.waterIssue",
  streetlight: "review.categories.streetlight",
  streetlight_fault: "review.categories.streetlight",
};
const SUPPORTED_CATEGORIES = new Set(Object.keys(CATEGORY_TRANSLATION_KEYS));
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function ReviewComplaint() {
  const navigate = useNavigate();
  const { t } = useTranslation();

  const { draft, clearDraft } = useComplaintDraft();

  const {
    description,
    location,
    selectedLocation,
    photo,
    photoPreview,
  } = draft;

  const aiDetection = draft.aiDetection;

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const submissionInProgress = useRef(false);

  const category =
    typeof aiDetection?.category === "string"
      ? aiDetection.category.trim()
      : "";

  const detectedIssue =
    typeof aiDetection?.detected_issue === "string"
      ? aiDetection.detected_issue.trim()
      : "";

  const confidence =
    typeof aiDetection?.confidence === "number"
      ? aiDetection.confidence
      : null;

  const hasPrediction =
    aiDetection?.success === true &&
    SUPPORTED_CATEGORIES.has(category.toLowerCase()) &&
    category.length > 0 &&
    detectedIssue.length > 0 &&
    confidence !== null &&
    Number.isFinite(confidence) &&
    confidence >= 0 &&
    confidence <= 1;

  const displayCategoryKey =
    CATEGORY_TRANSLATION_KEYS[category.toLowerCase()];
  const displayCategory = displayCategoryKey
    ? t(displayCategoryKey)
    : category;

  // Extract coordinates from the selected location.
  const latitude =
    selectedLocation?.latitude ?? selectedLocation?.lat ?? null;

  const longitude =
    selectedLocation?.longitude ?? selectedLocation?.lng ?? null;
  const gpsAccuracy =
    selectedLocation?.accuracy ?? null;
  const locationSource =
    selectedLocation?.source ?? "manual";

  // Return to the complaint form for editing.
  function handleEdit() {
    navigate("/complaint");
  }

  // Submit the complaint to the backend.
  async function handleConfirmComplaint() {
    setErrorMessage("");

    if (submissionInProgress.current || submitted) return;

    if (!photo) {
      setErrorMessage("Please upload a complaint photo.");
      return;
    }

    if (
      !ALLOWED_IMAGE_TYPES.includes(photo.type) ||
      photo.size > MAX_IMAGE_SIZE
    ) {
      setErrorMessage(
        "The selected image is invalid. Please return to the form and choose a JPG, PNG or WEBP image under 5 MB."
      );
      return;
    }

    if (!hasPrediction) {
      setErrorMessage(
        "AI detection is missing or invalid. Please upload the photo again."
      );
      return;
    }

    if (!location || !location.trim()) {
      setErrorMessage("Please select or enter the complaint location.");
      return;
    }

    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");

    if (!token) {
      setErrorMessage("Your session has expired. Please log in again.");
      return;
    }

    submissionInProgress.current = true;
    setSubmitting(true);

    try {
      const formData = new FormData();

      // Complaint information
      formData.append("description", description || "");
      formData.append("address", location.trim());

      // AI detection information
      formData.append("category", category);
      formData.append("detected_issue", detectedIssue);
      formData.append("confidence", String(confidence));
      formData.append("ai_analysis", JSON.stringify(aiDetection));

      // Actual uploaded image
      formData.append("image", photo);

      // GPS coordinates, when available
      if (latitude !== null && latitude !== undefined) {
        formData.append("latitude", String(latitude));
      }

      if (longitude !== null && longitude !== undefined) {
        formData.append("longitude", String(longitude));
      }

      if (gpsAccuracy !== null && gpsAccuracy !== undefined) {
        formData.append("gps_accuracy", String(gpsAccuracy));
      }
      formData.append("location_source", locationSource);

      const response = await fetch(`${API_URL}/api/complaints/`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      let result;

      try {
        result = await response.json();
      } catch {
        throw new Error("The server returned an invalid response.");
      }

      if (!response.ok) {
        throw new Error(
          result?.detail ||
            result?.message ||
            "Unable to submit your complaint."
        );
      }

      setSubmitted(true);
      window.setTimeout(() => {
        if (typeof clearDraft === "function") {
          clearDraft();
        }
        navigate("/dashboard", { replace: true });
      }, 2000);
    } catch (error) {
      console.error("Complaint submission error:", error);

      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Something went wrong while submitting your complaint."
      );
    } finally {
      submissionInProgress.current = false;
      setSubmitting(false);
    }
  }

  // Prevent accessing the review page without a photo or AI result.
  if (!photo || !hasPrediction) {
    return (
      <div className="review-page">
        <div className="review-card">
          <h2>{t("review.detailsUnavailable")}</h2>

          <p>
            {t("review.uploadAndDetect")}
          </p>

          <button
            type="button"
            className="edit-btn"
            onClick={() => navigate("/complaint")}
          >
            {t("review.goBackToComplaint")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="review-page">
      <div className="review-card">

        {/* Page Header */}
        <div className="review-header">
          <button
            type="button"
            className="back-btn"
            onClick={handleEdit}
            disabled={submitting}
          >
            ← {t("review.back")}
          </button>

          <h1>{t("review.title")}</h1>

          <p>
            {t("review.verifyDetails")}
          </p>
        </div>

        <div className="review-content-grid">
          <section className="review-photo-panel">
            <h2>{t("review.uploadedPhoto")}</h2>
            {photoPreview && (
              <div className="review-photo">
                <img
                  src={photoPreview}
                  alt={t("review.uploadedIssueAlt")}
                />
              </div>
            )}
          </section>

          <div className="review-details">
            <p className="review-file-name">
              <strong>{t("review.fileName")}</strong> {photo.name}
            </p>

            {/* AI Detection Details */}
            <section className="review-section">
              <h2>{t("review.aiResults")}</h2>

              <div className="review-detail">
                <p>
                  <strong>{t("review.detectedIssue")}</strong> {detectedIssue}
                </p>

                <p>
                  <strong>{t("review.complaintCategory")}</strong> {displayCategory}
                </p>

                <p>
                  <strong>{t("review.aiConfidence")}</strong>{" "}
                  {(confidence * 100).toFixed(2)}%
                </p>
              </div>

              <p className="review-info">
                {t("review.aiIdentifiedCategory")}
              </p>
            </section>

            {/* Location Details */}
            <section className="review-section">
              <h2>{t("review.location")}</h2>

              <p>
                <strong>{t("review.address")}</strong>{" "}
                {location || t("review.notProvided")}
              </p>

              {latitude !== null && latitude !== undefined && (
                <p>
                  <strong>{t("review.latitude")}</strong> {latitude}
                </p>
              )}

              {longitude !== null && longitude !== undefined && (
                <p>
                  <strong>{t("review.longitude")}</strong> {longitude}
                </p>
              )}

              {selectedLocation?.source && (
                <p>
                  <strong>{t("review.locationSource")}</strong>{" "}
                  {["gps", "map", "search"].includes(selectedLocation.source)
                    ? t(`review.sources.${selectedLocation.source}`)
                    : selectedLocation.source}
                </p>
              )}

              {selectedLocation?.accuracy !== undefined && (
                <p>
                  <strong>{t("review.locationAccuracy")}</strong>{" "}
                  {selectedLocation.accuracy} {t("review.metres")}
                </p>
              )}
            </section>

            {/* Description */}
            <section className="review-section">
              <h2>{t("review.description")}</h2>

              <p>
                {description?.trim()
                  ? description
                  : t("review.noDescription")}
              </p>
            </section>

            {/* Submission Error */}
            {errorMessage && (
              <div className="review-error" role="alert">
                {translateKnownMessage(errorMessage, t)}
              </div>
            )}

            {/* Action Buttons */}
            <div className="review-actions">
              <button
                type="button"
                className="edit-btn"
                onClick={handleEdit}
                disabled={submitting || submitted}
              >
                {t("review.editComplaint")}
              </button>

              <button
                type="button"
                className="confirm-btn"
                onClick={handleConfirmComplaint}
                disabled={submitting || submitted}
              >
                {submitting
                  ? t("review.submitting")
                  : t("review.confirmSubmit")}
              </button>
            </div>

            {submitted && (
              <div className="review-success" role="status" aria-live="polite">
                <span aria-hidden="true">✓</span>
                {t("review.submitted")}
              </div>
            )}
          </div>
        </div>

      </div>
    </div>
  );
}

export default ReviewComplaint;