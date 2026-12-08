import { useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useComplaintDraft } from "../components/complaintDraftContext";
import "./ReviewComplaint.css";

const API_BASE_URL = "http://127.0.0.1:8000";
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function ReviewComplaint() {
  const navigate = useNavigate();
  const { draft } = useComplaintDraft();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submittingRef = useRef(false);

  const prediction = draft?.aiPrediction;
  const category =
    prediction?.success === true && typeof prediction.category === "string"
      ? prediction.category.trim()
      : "";
  const detectedIssue =
    prediction?.success === true && typeof prediction.detected_issue === "string"
      ? prediction.detected_issue.trim()
      : "";
  const confidence =
    prediction?.success === true &&
    typeof prediction.confidence === "number" &&
    Number.isFinite(prediction.confidence) &&
    prediction.confidence >= 0 &&
    prediction.confidence <= 1
      ? prediction.confidence
      : null;
  const hasPrediction = Boolean(category && detectedIssue && confidence !== null);
  const analysisMessage =
    typeof prediction?.message === "string" && prediction.message.trim()
      ? prediction.message
      : "Prediction completed successfully.";

  if (!draft?.photo) {
    return <Navigate to="/complaint" replace />;
  }

  const selectedLocation = draft.selectedLocation;
  const hasCoordinates =
    selectedLocation?.latitude !== null &&
    selectedLocation?.latitude !== undefined &&
    selectedLocation?.longitude !== null &&
    selectedLocation?.longitude !== undefined &&
    Number.isFinite(Number(selectedLocation.latitude)) &&
    Number.isFinite(Number(selectedLocation.longitude));

  function editDetails() {
    navigate("/complaint");
  }

  async function confirmAndSubmit() {
    if (submittingRef.current) return;

    if (!draft.location?.trim()) {
      setError("Please return to the form and enter the complaint address.");
      return;
    }

    if (
      !ALLOWED_IMAGE_TYPES.includes(draft.photo.type) ||
      draft.photo.size > MAX_IMAGE_SIZE
    ) {
      setError("The selected image is invalid. Please edit the details and choose another image.");
      return;
    }

    const token =
      localStorage.getItem("access_token") ||
      localStorage.getItem("token");

    if (!token) {
      setError("Your session has expired. Sign in again before submitting.");
      return;
    }

    const formData = new FormData();
    formData.append("description", (draft.description || "").trim());
    formData.append("address", draft.location.trim());
    formData.append("image", draft.photo);
    if (hasPrediction) {
      formData.append("category", category);
      formData.append("detected_issue", detectedIssue);
      formData.append("confidence", String(confidence));
      formData.append("ai_analysis", JSON.stringify(prediction));
    }

    const latitude = selectedLocation?.latitude;
    const longitude = selectedLocation?.longitude;

    if (
      latitude !== null &&
      latitude !== undefined &&
      Number.isFinite(Number(latitude))
    ) {
      formData.append("latitude", String(latitude));
    }

    if (
      longitude !== null &&
      longitude !== undefined &&
      Number.isFinite(Number(longitude))
    ) {
      formData.append("longitude", String(longitude));
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setError("");

    try {
      const response = await fetch(`${API_BASE_URL}/api/complaints/`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
        },
        body: formData,
      });

      const result = await response.json();
      if (!response.ok) {
        throw new Error(result.detail || "Unable to submit complaint.");
      }

      alert(
        result.notification_saved === false
          ? "Complaint submitted successfully, but its in-app notification could not be saved."
          : "Complaint submitted successfully!"
      );
      navigate("/my-reports");
    } catch (submitError) {
      setError(
        submitError.message === "Failed to fetch"
          ? "Unable to connect to the server. Your details are still here; please try again."
          : submitError.message || "Unable to submit complaint. Your details are still here."
      );
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  }

  return (
    <div className="complaint-page">
      <main className="complaint-review-card">
        <header className="complaint-review-header">
          <button
            type="button"
            className="review-back-btn"
            onClick={editDetails}
            disabled={isSubmitting}
          >
            ← Edit details
          </button>
          <h1>Review &amp; Confirm</h1>
          <p>Check your complaint details before submitting.</p>
        </header>

        <section className="review-summary" aria-labelledby="review-details-title">
          <div className="review-section-heading">
            <h2 id="review-details-title">Complaint details</h2>
            <p>Please confirm the information is accurate.</p>
          </div>

          <div className="review-content-grid">
            <div className="review-photo">
              {draft.photoPreview ? (
                <img src={draft.photoPreview} alt="Selected complaint" />
              ) : (
                <p>Photo preview is unavailable.</p>
              )}
              <p>{draft.photo.name}</p>
            </div>

            <dl className="review-fields">
              <div>
                <dt>Issue category</dt>
                <dd>
                  {category || "Not provided"}
                  <small>
                    {hasPrediction
                      ? "Category predicted from the uploaded image."
                      : "No valid AI category is available for this image."}
                  </small>
                </dd>
              </div>
              <div>
                <dt>Description</dt>
                <dd>{draft.description?.trim() || "No description provided."}</dd>
              </div>
              <div>
                <dt>Location / address</dt>
                <dd>{draft.location}</dd>
              </div>
              {hasCoordinates && (
                <div>
                  <dt>
                    {selectedLocation.source === "gps"
                      ? "GPS coordinates"
                      : "Coordinates"}
                  </dt>
                  <dd>
                    Latitude: {Number(selectedLocation.latitude).toFixed(6)}
                    <br />
                    Longitude: {Number(selectedLocation.longitude).toFixed(6)}
                  </dd>
                </div>
              )}
              {selectedLocation?.source && (
                <div>
                  <dt>Location selected by</dt>
                  <dd>{selectedLocation.source}</dd>
                </div>
              )}
              {Number.isFinite(Number(selectedLocation?.accuracy)) &&
                selectedLocation?.accuracy !== null &&
                selectedLocation?.accuracy !== undefined && (
                  <div>
                    <dt>GPS accuracy</dt>
                    <dd>Approximately ±{Math.round(selectedLocation.accuracy)} metres</dd>
                  </div>
                )}
            </dl>
          </div>
        </section>

        <section className="review-ai-section" aria-labelledby="review-ai-title">
          <h2 id="review-ai-title">AI analysis</h2>
          <p>
            {hasPrediction
              ? "The AI prediction for the uploaded image is ready for review."
              : "AI analysis is not available yet. No valid prediction was generated."}
          </p>
          <dl className="review-ai-fields">
            <div>
              <dt>AI-detected category</dt>
              <dd>{category || "Not available"}</dd>
            </div>
            <div>
              <dt>Detected issue</dt>
              <dd>{detectedIssue || "Not available"}</dd>
            </div>
            <div>
              <dt>Confidence</dt>
              <dd>
                {confidence === null
                  ? "Not available"
                  : `${(confidence * 100).toFixed(2)}%`}
              </dd>
            </div>
            <div>
              <dt>AI analysis response</dt>
              <dd>
                {hasPrediction ? analysisMessage : "Not available"}
              </dd>
            </div>
          </dl>
        </section>

        {error && (
          <p className="review-error" role="alert">
            {error}
          </p>
        )}

        <div className="review-actions">
          <button
            type="button"
            className="review-edit-btn"
            onClick={editDetails}
            disabled={isSubmitting}
          >
            Edit Details
          </button>
          <button
            type="button"
            className="review-confirm-btn"
            onClick={confirmAndSubmit}
            disabled={isSubmitting}
          >
            {isSubmitting ? "Submitting Complaint..." : "Confirm & Submit"}
          </button>
        </div>
      </main>
    </div>
  );
}

export default ReviewComplaint;
