
import { useNavigate } from "react-router-dom";
import { useComplaintDraft } from "../components/complaintDraftContext";
import LocationPicker from "../components/LocationPicker";
import "./Complaint.css";

const COMPLAINT_CATEGORIES = [
  "Garbage",
  "Waste Collection",
  "Garbage Overflow",
  "Pothole",
  "Road Damage",
  "Broken Streetlight",
  "Damaged Streetlight",
  "Streetlight",
  "Electrical Issues",
  "Water Leakage",
  "Water Supply Issues",
];
const COMPLAINT_REGIONS = [
  "Vidyagiri",
  "Old Bagalkote",
  "Navanagar",
  "Gaddankeri",
];

function Complaint() {
  const navigate = useNavigate();
  const { draft, updateDraft, setDraftPhoto } = useComplaintDraft();
  const {
    category,
    region,
    description,
    location,
    selectedLocation,
    photo,
    photoPreview,
  } = draft;

  // Receive location from GPS, search or map.
  function handleLocationSelect(locationData) {
    updateDraft({
      selectedLocation: locationData,
      location: locationData.address || "",
    });
  }

  // Clear coordinates when address is manually changed.
  function handleManualLocationChange(event) {
    updateDraft({
      location: event.target.value,
      selectedLocation: null,
    });
  }

  // Handle image upload and camera capture.
  function handlePhotoChange(event) {
    const selectedPhoto = event.target.files?.[0];

    if (!selectedPhoto) return;

    const allowedTypes = [
      "image/jpeg",
      "image/png",
      "image/webp",
    ];

    if (!allowedTypes.includes(selectedPhoto.type)) {
      alert("Please select a JPG, PNG or WEBP image.");
      event.target.value = "";
      return;
    }

    if (selectedPhoto.size > 5 * 1024 * 1024) {
      alert("Please select an image smaller than 5 MB.");
      event.target.value = "";
      return;
    }

    setDraftPhoto(selectedPhoto);
    event.target.value = "";
  }

  // Continue to review without sending data to the backend.
  function handleContinue(event) {
    event.preventDefault();

    if (!photo) {
      alert("Please upload or capture a photo of the issue.");
      return;
    }

    if (!category || !region) {
      alert("Please select the complaint category and region.");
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

        {/* Page heading */}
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
            Help us make your city cleaner, safer and better.
          </p>
        </div>

        <form onSubmit={handleContinue}>

          <section className="form-section">
            <div className="section-heading">
              <h2>Classify the Issue</h2>
              <span className="required-label">Required</span>
            </div>
            <label htmlFor="complaintCategory">Complaint Category</label>
            <select
              id="complaintCategory"
              value={category}
              onChange={(event) => updateDraft({ category: event.target.value })}
              required
            >
              <option value="">Select a category</option>
              {COMPLAINT_CATEGORIES.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>

            <label htmlFor="complaintRegion">Region</label>
            <select
              id="complaintRegion"
              value={region}
              onChange={(event) => updateDraft({ region: event.target.value })}
              required
            >
              <option value="">Select the issue region</option>
              {COMPLAINT_REGIONS.map((item) => (
                <option key={item} value={item}>{item}</option>
              ))}
            </select>
            <p className="location-input-hint">
              Choose the region where the issue is physically located.
            </p>
          </section>

          {/* Location picker */}
          <section className="form-section">
            <div className="section-heading">
              <h2>Select Complaint Location</h2>
              <span className="required-label">Required</span>
            </div>

            <p className="section-description">
              Search for an area, use your current location
              or select the exact issue location on the map.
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
                Verify the selected address. Edit it if it does
                not match the actual issue location.
              </p>
            </div>
          </section>

          {/* 2. Photo upload */}
          <section className="form-section">
            <div className="section-heading">
              <h2>Upload or Capture Photo</h2>
              <span className="required-label">Required</span>
            </div>

            <div className="photo-upload-box">
              <p className="photo-box-title">
                Add a photo of the issue
              </p>

              <p className="photo-box-subtitle">
                Upload an existing image or capture a new one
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
                  <img
                    src={photoPreview}
                    alt="Selected complaint"
                  />

                  <p>Selected: {photo.name}</p>

                  <button
                    type="button"
                    className="remove-photo-btn"
                    onClick={() => setDraftPhoto(null)}
                  >
                    Remove Photo
                  </button>
                </div>
              ) : (
                <p className="photo-hint">
                  JPG, PNG or WEBP (maximum 5 MB)
                </p>
              )}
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
              value={description}
              onChange={(event) =>
                updateDraft({ description: event.target.value })
              }
              placeholder="Describe the issue in detail..."
              rows="5"
            />
          </section>

          {/* 4. Review */}
          <button
            type="submit"
            className="submit-btn"
          >
            Continue to Review
          </button>

        </form>
      </div>
    </div>
  );
}

export default Complaint;
