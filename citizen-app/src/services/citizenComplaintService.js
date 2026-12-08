const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL || "http://127.0.0.1:8000";

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error("Unable to read the selected image."));
        return;
      }
      resolve(reader.result);
    };
    reader.onerror = () => reject(new Error("Unable to read the selected image."));
    reader.readAsDataURL(file);
  });
}

export async function submitCitizenComplaint({
  category,
  location,
  latitude,
  longitude,
  gpsAccuracy,
  locationSource,
  description,
  photo,
  detectedIssue,
  confidence,
}) {
  const token =
    localStorage.getItem("access_token") ||
    localStorage.getItem("token");
  if (!token) {
    throw new Error("Please sign in again before submitting a complaint.");
  }

  const imageData = photo ? await readFileAsDataUrl(photo) : null;
  const response = await fetch(
    `${API_BASE_URL.replace(/\/+$/, "")}/api/complaints`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        category,
        location,
        latitude,
        longitude,
        gps_accuracy: gpsAccuracy,
        location_source: locationSource,
        description,
        image_data: imageData,
        detected_issue: detectedIssue || null,
        confidence: confidence ?? null,
      }),
    }
  );
  let data;
  try {
    data = await response.json();
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    data = null;
  }
  if (!response.ok) {
    if (typeof data?.detail === "string") throw new Error(data.detail);
    if (Array.isArray(data?.detail)) {
      throw new Error(
        data.detail
          .map((item) => item?.msg || "Invalid complaint details.")
          .join(" ")
      );
    }
    throw new Error("Unable to submit your complaint. Please try again.");
  }
  if (!data || typeof data.complaint_id !== "string") {
    throw new Error("The server returned an invalid complaint response.");
  }
  return data;
}
