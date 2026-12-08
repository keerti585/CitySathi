
import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import LocationPicker from "../components/LocationPicker";
import "./Complaint.css";

function Complaint() {
  const navigate = useNavigate();

  const [description, setDescription] = useState("");
  const [location, setLocation] = useState("");
  const [selectedLocation, setSelectedLocation] = useState(null);

  const [photo, setPhoto] = useState(null);
  const [photoPreview, setPhotoPreview] = useState("");

  // Generate and clean up the photo preview.
  useEffect(() => {
    if (!photo) {
      setPhotoPreview("");
      return;
    }

    const previewUrl = URL.createObjectURL(photo);
    setPhotoPreview(previewUrl);

    return () => URL.revokeObjectURL(previewUrl);
  }, [photo]);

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

    setPhoto(selectedPhoto);
    event.target.value = "";
  }

  // Save complaint.
  function handleSubmit(event) {
    event.preventDefault();

    if (!photo) {
      alert("Please upload or capture a photo of the issue.");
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

          <h1>Report an Issue</h1>

          <p className="form-subtitle">
            Help us make your city cleaner, safer and better.
          </p>
        </div>

        <form onSubmit={handleSubmit}>


          {/* 2. Location picker */}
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
              />
            </div>

            
            
          {/* 1. Photo upload */}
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
                  <img
                    src={photoPreview}
                    alt="Selected complaint"
                  />

                  <p>Selected: {photo.name}</p>

                  <button
                    type="button"
                    className="remove-photo-btn"
                    onClick={() => setPhoto(null)}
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
            </div>
          </section>

            {/* Editable address */}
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

          {/* 3. Description */}
          <section className="form-section">
            <div className="section-heading">
              <h2>Describe the Problem</h2>
              <span className="optional-label">(Optional)</span>
            </div>

            <textarea
              id="description"
              value={description}
              onChange={(event) => setDescription(event.target.value)}
              placeholder="Describe the issue in detail..."
              rows="5"
            />
          </section>

          {/* 4. Submit */}
          <button
            type="submit"
            className="submit-btn"
          >
            Submit Complaint
          </button>

        </form>
      </div>
    </div>
  );
}

export default Complaint;
