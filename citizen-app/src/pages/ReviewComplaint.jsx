import { useRef, useState } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import { useComplaintDraft } from "../components/complaintDraftContext";
import { submitCitizenComplaint } from "../services/citizenComplaintService";
import "./ReviewComplaint.css";

const MAX_IMAGE_SIZE = 5 * 1024 * 1024;
const ALLOWED_IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

function ReviewComplaint() {
  const navigate = useNavigate();
  const { draft } = useComplaintDraft();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState("");
  const submittingRef = useRef(false);

  if (!draft?.photo) {
    return <Navigate to="/complaint" replace />;
  }

  const selectedLocation = draft.selectedLocation;
  const aiDetection = draft.aiDetection;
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

    if (!aiDetection) {
      setError("AI analysis is missing. Return to the form and analyze the image before submitting.");
      return;
    }

    if (!draft.location?.trim()) {
      setError("Please return to the form and enter the complaint address.");
      return;
    }
    if (!draft.category?.trim()) {
      setError("Please return to the form and select a complaint category.");
      return;
    }

    if (
      !ALLOWED_IMAGE_TYPES.includes(draft.photo.type) ||
      draft.photo.size > MAX_IMAGE_SIZE
    ) {
      setError("The selected image is invalid. Please edit the details and choose another image.");
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setError("");

    try {
      const result = await submitCitizenComplaint({
        category: draft.category,
        location: draft.location.trim(),
        latitude: selectedLocation?.latitude ?? null,
        longitude: selectedLocation?.longitude ?? null,
        gpsAccuracy: selectedLocation?.accuracy ?? null,
        locationSource: selectedLocation?.source ?? "manual",
        description: (draft.description || "").trim(),
        photo: draft.photo,
        detectedIssue: aiDetection.detected_issue,
        confidence: aiDetection.confidence,
      });

      alert(
        result.notification_saved === false
          ? "Complaint submitted successfully, but its in-app notification could not be saved."
          : "Complaint submitted successfully!"
      );
      navigate("/my-reports");
    } catch (submitError) {
      setError(
        submitError instanceof Error && submitError.message === "Failed to fetch"
          ? "Unable to connect to the server. Your details are still here; please try again."
          : submitError instanceof Error
            ? submitError.message
            : "Unable to submit complaint. Your details are still here."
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
              <img src={draft.photoPreview} alt="Selected complaint" />
              <p>{draft.photo.name}</p>
            </div>

            <dl className="review-fields">
              <div>
                <dt>Issue category</dt>
                <dd>
                  {draft.category || aiDetection?.category || "Not available"}
                  {aiDetection?.detected_issue && (
                    <small>AI detected: {aiDetection.detected_issue}</small>
                  )}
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
          {aiDetection ? (
            <p>Review the image analysis before confirming your complaint.</p>
          ) : (
            <p>AI analysis is unavailable. Return to the form and analyze an image before submitting.</p>
          )}
          <dl className="review-ai-fields">
            <div>
              <dt>AI-detected category</dt>
              <dd>{aiDetection?.category || "Not available"}</dd>
            </div>
            <div>
              <dt>Detected issue</dt>
              <dd>{aiDetection?.detected_issue || "Not available"}</dd>
            </div>
            <div>
              <dt>Confidence</dt>
              <dd>
                {Number.isFinite(aiDetection?.confidence)
                  ? `${(aiDetection.confidence * 100).toFixed(2)}%`
                  : "Not available"}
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
