import { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useComplaintDraft } from "../components/complaintDraftContext";
import "./ReviewComplaint.css";

const API_URL = (
  import.meta.env.VITE_API_URL || "http://127.0.0.1:8000"
).replace(/\/+$/, "");

const CATEGORY_LABELS = {
  pothole: "Pothole",
  garbage: "Garbage",
  water_issue: "Water Issue",
  water_leakage: "Water Issue",
  streetlight: "Broken / Damaged Streetlight",
  streetlight_fault: "Broken / Damaged Streetlight",
};
const SUPPORTED_CATEGORIES = new Set(Object.keys(CATEGORY_LABELS));
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function ReviewComplaint() {
  const navigate = useNavigate();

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

  const displayCategory =
    CATEGORY_LABELS[category.toLowerCase()] || category;

  // Extract coordinates from the selected location.
  const latitude =
    selectedLocation?.latitude ?? selectedLocation?.lat ?? null;

  const longitude =
    selectedLocation?.longitude ?? selectedLocation?.lng ?? null;

  // Return to the complaint form for editing.
  function handleEdit() {
    navigate("/complaint");
  }

  // Submit the complaint to the backend.
  async function handleConfirmComplaint() {
    setErrorMessage("");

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

    if (submitting) return;

    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");

    if (!token) {
      setErrorMessage("Your session has expired. Please log in again.");
      return;
    }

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

      // Clear the complaint draft after successful submission.
      if (typeof clearDraft === "function") {
        clearDraft();
      }

      // Navigate to the citizen's submitted complaints.
      navigate("/my-reports", {
        replace: true,
        state: {
          successMessage:
            result?.message || "Your complaint was submitted successfully.",
          complaint: result,
        },
      });
    } catch (error) {
      console.error("Complaint submission error:", error);

      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Something went wrong while submitting your complaint."
      );
    } finally {
      setSubmitting(false);
    }
  }

  // Prevent accessing the review page without a photo or AI result.
  if (!photo || !hasPrediction) {
    return (
      <div className="review-page">
        <div className="review-card">
          <h2>Complaint Details Unavailable</h2>

          <p>
            Please upload a complaint photo and complete AI detection
            before reviewing your complaint.
          </p>

          <button
            type="button"
            className="edit-btn"
            onClick={() => navigate("/complaint")}
          >
            Go Back to Complaint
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
            ← Back
          </button>

          <h1>Review Your Complaint</h1>

          <p>
            Please verify the complaint details before submitting.
          </p>
        </div>

        {/* Uploaded Photo */}
        <section className="review-section">
          <h2>Uploaded Photo</h2>

          {photoPreview && (
            <div className="review-photo">
              <img
                src={photoPreview}
                alt="Uploaded civic issue"
              />
            </div>
          )}

          <p>
            <strong>File Name:</strong> {photo.name}
          </p>
        </section>

        {/* AI Detection Details */}
        <section className="review-section">
          <h2>AI Detection Results</h2>

          <div className="review-detail">
            <p>
              <strong>Detected Issue:</strong> {detectedIssue}
            </p>

            <p>
              <strong>Complaint Category:</strong> {displayCategory}
            </p>

            <p>
              <strong>AI Confidence:</strong>{" "}
              {(confidence * 100).toFixed(2)}%
            </p>
          </div>

          <p className="review-info">
            The issue category was identified automatically using
            the AI model. Please verify the detected result.
          </p>
        </section>

        {/* Location Details */}
        <section className="review-section">
          <h2>Complaint Location</h2>

          <p>
            <strong>Address:</strong> {location || "Not provided"}
          </p>

          {latitude !== null && latitude !== undefined && (
            <p>
              <strong>Latitude:</strong> {latitude}
            </p>
          )}

          {longitude !== null && longitude !== undefined && (
            <p>
              <strong>Longitude:</strong> {longitude}
            </p>
          )}

          {selectedLocation?.source && (
            <p>
              <strong>Location Source:</strong>{" "}
              {selectedLocation.source}
            </p>
          )}

          {selectedLocation?.accuracy !== undefined && (
            <p>
              <strong>Location Accuracy:</strong>{" "}
              {selectedLocation.accuracy} metres
            </p>
          )}
        </section>

        {/* Description */}
        <section className="review-section">
          <h2>Problem Description</h2>

          <p>
            {description?.trim()
              ? description
              : "No additional description provided."}
          </p>
        </section>

        {/* Submission Error */}
        {errorMessage && (
          <div className="review-error" role="alert">
            {errorMessage}
          </div>
        )}

        {/* Action Buttons */}
        <div className="review-actions">
          <button
            type="button"
            className="edit-btn"
            onClick={handleEdit}
            disabled={submitting}
          >
            Edit Complaint
          </button>

          <button
            type="button"
            className="confirm-btn"
            onClick={handleConfirmComplaint}
            disabled={submitting}
          >
            {submitting
              ? "Submitting Complaint..."
              : "Confirm & Submit Complaint"}
          </button>
        </div>

      </div>
    </div>
  );
}

export default ReviewComplaint;