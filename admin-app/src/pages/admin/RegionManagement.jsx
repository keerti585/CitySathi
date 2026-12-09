import "./AdministratorDashboard.css";
import "./RegionManagement.css";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MapPin, Pencil, Plus, Search, X } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import ComplaintDetailsModal from "../../components/ComplaintDetailsModal";
import ModalShell from "../../components/ModalShell";
import { useUrgentComplaints } from "../../data/complaintStore";
import {
  createRegion,
  getRegion,
  getRegions,
  updateRegion,
  updateRegionStatus,
  verifyRegionBoundary,
  clearRegionBoundary,
} from "../../services/adminRegionService";

function getErrorMessage(error) {
  return error instanceof Error
    ? error.message
    : "Unable to complete the region request. Please try again.";
}

function normalizeText(value) {
  return value.trim().replace(/\s+/g, " ");
}

function stableStringify(value) {
  if (Array.isArray(value)) {
    return `[${value.map(stableStringify).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value);
}

function getBoundaryStatus(region) {
  return (
    region.boundary_verification_status ||
    (region.boundary_geojson ? "unverified" : "missing")
  );
}

function validateBoundaryGeoJSON(value) {
  let boundary;
  try {
    boundary = JSON.parse(value);
  } catch {
    return "Enter valid GeoJSON boundary JSON.";
  }

  if (
    !boundary ||
    typeof boundary !== "object" ||
    !["Polygon", "MultiPolygon"].includes(boundary.type)
  ) {
    return "Boundary must be a GeoJSON Polygon or MultiPolygon geometry.";
  }

  const polygons =
    boundary.type === "Polygon" ? [boundary.coordinates] : boundary.coordinates;
  if (!Array.isArray(polygons) || polygons.length === 0) {
    return boundary.type === "Polygon"
      ? "A Polygon must contain at least one ring."
      : "A MultiPolygon must contain at least one polygon.";
  }

  let positionCount = 0;
  for (const polygon of polygons) {
    if (!Array.isArray(polygon) || polygon.length === 0) {
      return "Each polygon must contain at least one ring.";
    }
    for (const ring of polygon) {
      if (!Array.isArray(ring) || ring.length < 4) {
        return "Each polygon ring must contain at least four positions.";
      }
      positionCount += ring.length;
      if (positionCount > 5000) {
        return "The boundary cannot contain more than 5,000 positions.";
      }
      const positions = [];
      for (const position of ring) {
        if (
          !Array.isArray(position) ||
          position.length < 2 ||
          position.some(
            (coordinate) =>
              typeof coordinate !== "number" || !Number.isFinite(coordinate)
          )
        ) {
          return "Each position must contain finite longitude/latitude coordinates.";
        }
        const [longitude, latitude] = position;
        if (
          longitude < -180 ||
          longitude > 180 ||
          latitude < -90 ||
          latitude > 90
        ) {
          return "Coordinates must use longitude, latitude order and valid geographic ranges.";
        }
        positions.push(position);
      }
      const first = positions[0];
      const last = positions[positions.length - 1];
      if (
        first.length !== last.length ||
        first.some((coordinate, index) => coordinate !== last[index])
      ) {
        return "Each polygon ring must be closed (the first and last positions must match).";
      }
    }
  }

  return "";
}

function validateRegion(values) {
  const errors = {};
  const name = normalizeText(values.name);

  if (!name) errors.name = "Enter the region name.";
  else if (name.length > 100) errors.name = "Name must be 100 characters or fewer.";

  const description = normalizeText(values.description);
  if (description.length > 500) {
    errors.description = "Description must be 500 characters or fewer.";
  }

  if (values.boundaryGeoJSON.trim()) {
    const boundaryError = validateBoundaryGeoJSON(values.boundaryGeoJSON);
    if (boundaryError) errors.boundaryGeoJSON = boundaryError;
  }

  return errors;
}

function RegionFormModal({
  mode,
  region,
  onSubmit,
  onClose,
  isSaving,
  errorMessage,
  onClearBoundary,
}) {
  const isEdit = mode === "edit";
  const [values, setValues] = useState(() =>
    isEdit
      ? {
          name: region.region_name,
          description: region.description || "",
          cityName: region.city_name || "",
          districtName: region.district_name || "",
          boundaryGeoJSON: region.boundary_geojson
            ? JSON.stringify(region.boundary_geojson, null, 2)
            : "",
        }
      : {
          name: "",
          description: "",
          cityName: "",
          districtName: "",
          boundaryGeoJSON: "",
        }
  );
  const [touched, setTouched] = useState({});
  const [submitted, setSubmitted] = useState(false);
  const errors = validateRegion(values);
  const hasErrors = Object.keys(errors).length > 0;

  function showError(field) {
    return touched[field] || submitted ? errors[field] : undefined;
  }

  function handleChange(field) {
    return (event) => {
      const { value } = event.target;
      setValues((current) => ({ ...current, [field]: value }));
    };
  }

  function handleBlur(field) {
    return () => setTouched((current) => ({ ...current, [field]: true }));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);

    if (hasErrors) {
      const firstInvalid = [
        "name",
        "description",
        "cityName",
        "districtName",
        "boundaryGeoJSON",
      ].find((field) => errors[field]);
      document.getElementById(`rm-field-${firstInvalid}`)?.focus();
      return;
    }

    const regionPayload = {
      region_name: normalizeText(values.name),
      description: normalizeText(values.description) || null,
      city_name: normalizeText(values.cityName) || null,
      district_name: normalizeText(values.districtName) || null,
    };
    if (values.boundaryGeoJSON.trim()) {
      const suppliedBoundary = JSON.parse(values.boundaryGeoJSON);
      const unchangedBoundary =
        isEdit &&
        region.boundary_geojson &&
        stableStringify(suppliedBoundary) ===
          stableStringify(region.boundary_geojson);
      if (!unchangedBoundary) {
        regionPayload.boundary_geojson = suppliedBoundary;
      }
    }
    await onSubmit(regionPayload);
  }

  return (
    <ModalShell
      labelledBy="rm-form-title"
      onClose={onClose}
      className="rm-modal"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <div>
          <h2 id="rm-form-title">
            {isEdit ? `Edit region ${region.region_id}` : "Add Region"}
          </h2>
          {isEdit && <p className="rm-form-subtitle">{region.region_id}</p>}
        </div>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          disabled={isSaving}
          aria-label="Close region form"
        >
          <X size={18} />
        </button>
      </div>

      <form onSubmit={handleSubmit} noValidate>
        {submitted && hasErrors && (
          <p className="rm-form-alert" role="alert">
            Please fix the highlighted fields before saving.
          </p>
        )}
        {errorMessage && (
          <p className="rm-form-alert" role="alert">
            {errorMessage}
          </p>
        )}

        <div className="rm-form-grid">
          <div className="rm-field rm-field-wide">
            <label htmlFor="rm-field-name">
              Region name <span className="rm-required" aria-hidden="true">*</span>
            </label>
            <input
              id="rm-field-name"
              className="rm-input"
              type="text"
              value={values.name}
              onChange={handleChange("name")}
              onBlur={handleBlur("name")}
              autoComplete="off"
              maxLength={100}
              aria-required="true"
              aria-invalid={showError("name") ? "true" : undefined}
              aria-describedby={showError("name") ? "rm-field-name-error" : undefined}
              data-autofocus
            />
            {showError("name") && (
              <p className="rm-error" id="rm-field-name-error">
                {showError("name")}
              </p>
            )}
          </div>

          <div className="rm-field">
            <label htmlFor="rm-field-cityName">City (optional)</label>
            <input
              id="rm-field-cityName"
              className="rm-input"
              type="text"
              value={values.cityName}
              onChange={handleChange("cityName")}
              onBlur={handleBlur("cityName")}
              maxLength={100}
            />
          </div>

          <div className="rm-field">
            <label htmlFor="rm-field-districtName">District (optional)</label>
            <input
              id="rm-field-districtName"
              className="rm-input"
              type="text"
              value={values.districtName}
              onChange={handleChange("districtName")}
              onBlur={handleBlur("districtName")}
              maxLength={100}
            />
          </div>

          <div className="rm-field rm-field-wide">
            <label htmlFor="rm-field-description">Description</label>
            <textarea
              id="rm-field-description"
              className="rm-input rm-textarea"
              rows={3}
              value={values.description}
              onChange={handleChange("description")}
              onBlur={handleBlur("description")}
              maxLength={500}
              aria-invalid={showError("description") ? "true" : undefined}
              aria-describedby={
                showError("description") ? "rm-field-description-error" : undefined
              }
            />
            {showError("description") && (
              <p className="rm-error" id="rm-field-description-error">
                {showError("description")}
              </p>
            )}
            <p className="rm-hint">Optional, up to 500 characters</p>
          </div>

          <div className="rm-field rm-field-wide">
            <label htmlFor="rm-field-boundaryGeoJSON">
              GeoJSON boundary (optional)
            </label>
            <textarea
              id="rm-field-boundaryGeoJSON"
              className="rm-input rm-textarea"
              rows={7}
              value={values.boundaryGeoJSON}
              onChange={handleChange("boundaryGeoJSON")}
              onBlur={handleBlur("boundaryGeoJSON")}
              spellCheck="false"
              aria-invalid={
                showError("boundaryGeoJSON") ? "true" : undefined
              }
              aria-describedby={
                showError("boundaryGeoJSON")
                  ? "rm-field-boundaryGeoJSON-error"
                  : undefined
              }
            />
            {showError("boundaryGeoJSON") && (
              <p className="rm-error" id="rm-field-boundaryGeoJSON-error">
                {showError("boundaryGeoJSON")}
              </p>
            )}
            <p className="rm-hint">
              Paste an authoritative Polygon or MultiPolygon using longitude,
              latitude order. Saving does not verify it; an administrator must
              separately record the authoritative source after review.
            </p>
            {isEdit && (
              <p className={`rm-boundary-state rm-boundary-${getBoundaryStatus(region)}`}>
                Saved boundary state:{" "}
                {getBoundaryStatus(region) === "verified"
                  ? "verified by an administrator"
                  : getBoundaryStatus(region) === "invalid"
                    ? "invalid"
                    : getBoundaryStatus(region) === "unverified"
                      ? "present, not verified"
                      : "missing"}
              </p>
            )}
          </div>
        </div>

        <div className="ad-modal-actions rm-form-actions">
          {isEdit && region.boundary_geojson && (
            <div className="rm-clear-boundary">
              <button
                type="button"
                className="rm-danger-btn"
                onClick={onClearBoundary}
                disabled={isSaving || region.status === "active"}
              >
                Clear saved boundary
              </button>
              {region.status === "active" && (
                <p className="rm-hint">
                  Deactivate this region before explicitly clearing its boundary.
                </p>
              )}
            </div>
          )}
          <button
            type="button"
            className="ad-secondary-btn"
            onClick={onClose}
            disabled={isSaving}
          >
            Cancel
          </button>
          <button type="submit" className="ad-primary-btn" disabled={isSaving}>
            {isSaving ? "Saving..." : isEdit ? "Save changes" : "Add region"}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}

function BoundaryVerificationModal({
  region,
  onConfirm,
  onClose,
  isSaving,
  errorMessage,
}) {
  const [sourceReference, setSourceReference] = useState("");

  return (
    <ModalShell
      labelledBy="rm-verify-title"
      onClose={onClose}
      className="rm-modal"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <h2 id="rm-verify-title">Verify boundary source?</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          disabled={isSaving}
          aria-label="Close boundary verification"
        >
          <X size={18} />
        </button>
      </div>
      {errorMessage && (
        <p className="rm-form-alert" role="alert">
          {errorMessage}
        </p>
      )}
      <p className="rm-confirm-text">
        Confirm that <strong>{region.region_name}</strong> ({region.region_id})
        has been checked against an authoritative boundary source. Verification
        records your administrator account and the source reference; it does not
        change or repair the GeoJSON.
      </p>
      <label className="rm-field" htmlFor="rm-verification-source">
        Authoritative source reference
        <input
          id="rm-verification-source"
          className="rm-input"
          value={sourceReference}
          onChange={(event) => setSourceReference(event.target.value)}
          maxLength={300}
          placeholder="Official map, record number, or source URL"
        />
      </label>
      <div className="ad-modal-actions rm-form-actions">
        <button
          type="button"
          className="ad-secondary-btn"
          onClick={onClose}
          disabled={isSaving}
        >
          Cancel
        </button>
        <button
          type="button"
          className="ad-primary-btn"
          onClick={() => onConfirm(sourceReference)}
          disabled={isSaving || sourceReference.trim().length < 5}
        >
          {isSaving ? "Verifying..." : "Confirm verification"}
        </button>
      </div>
    </ModalShell>
  );
}

function BoundaryClearModal({
  region,
  onConfirm,
  onClose,
  isSaving,
  errorMessage,
}) {
  return (
    <ModalShell
      labelledBy="rm-clear-title"
      onClose={onClose}
      className="rm-modal"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <h2 id="rm-clear-title">Clear saved boundary?</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          disabled={isSaving}
          aria-label="Close boundary clear confirmation"
        >
          <X size={18} />
        </button>
      </div>
      {errorMessage && (
        <p className="rm-form-alert" role="alert">
          {errorMessage}
        </p>
      )}
      <p className="rm-confirm-text">
        This explicitly removes the saved boundary and its verification record
        for <strong>{region.region_name}</strong> ({region.region_id}). The
        region must be inactive first. This cannot be undone.
      </p>
      <div className="ad-modal-actions rm-form-actions">
        <button
          type="button"
          className="ad-secondary-btn"
          onClick={onClose}
          disabled={isSaving}
        >
          Cancel
        </button>
        <button
          type="button"
          className="rm-danger-btn"
          onClick={onConfirm}
          disabled={isSaving || region.status === "active"}
        >
          {isSaving ? "Clearing..." : "Clear boundary"}
        </button>
      </div>
    </ModalShell>
  );
}

function RegionStatusModal({ region, onConfirm, onClose, isSaving, errorMessage }) {
  const nextStatus = region.status === "active" ? "inactive" : "active";
  const action = nextStatus === "inactive" ? "Deactivate" : "Activate";

  return (
    <ModalShell
      labelledBy="rm-status-title"
      onClose={onClose}
      className="rm-modal"
      closeOnBackdrop={false}
    >
      <div className="ad-modal-head">
        <h2 id="rm-status-title">{action} region?</h2>
        <button
          type="button"
          className="ad-icon-btn"
          onClick={onClose}
          disabled={isSaving}
          aria-label="Close status confirmation"
        >
          <X size={18} />
        </button>
      </div>
      {errorMessage && (
        <p className="rm-form-alert" role="alert">
          {errorMessage}
        </p>
      )}
      <p className="rm-confirm-text">
        <strong>{region.region_name}</strong> ({region.region_id}) will be marked{" "}
        <strong>{nextStatus}</strong>.
        {nextStatus === "inactive" &&
          " Existing officers assigned to this region will keep their assignment; no officer records will be changed."}
      </p>
      <div className="ad-modal-actions rm-form-actions">
        <button
          type="button"
          className="ad-secondary-btn"
          onClick={onClose}
          disabled={isSaving}
        >
          Cancel
        </button>
        <button
          type="button"
          className={nextStatus === "inactive" ? "rm-danger-btn" : "ad-primary-btn"}
          onClick={onConfirm}
          disabled={isSaving}
        >
          {isSaving ? "Updating..." : action}
        </button>
      </div>
    </ModalShell>
  );
}

function RegionManagement() {
  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [notice, setNotice] = useState("");
  const [selectedComplaint, setSelectedComplaint] = useState(null);
  const urgentComplaints = useUrgentComplaints();

  const [regions, setRegions] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [updatingRegionId, setUpdatingRegionId] = useState(null);
  const [loadingRegionId, setLoadingRegionId] = useState(null);
  const [apiError, setApiError] = useState("");
  const [searchText, setSearchText] = useState("");
  const [modal, setModal] = useState(null);

  const loadRegions = useCallback(async () => {
    setIsLoading(true);
    setApiError("");
    try {
      const records = await getRegions();
      if (!Array.isArray(records)) {
        throw new Error("The region service returned an invalid response.");
      }
      setRegions(records);
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    let isCurrent = true;

    async function loadInitialRegions() {
      try {
        const records = await getRegions();
        if (!Array.isArray(records)) {
          throw new Error("The region service returned an invalid response.");
        }
        if (isCurrent) setRegions(records);
      } catch (error) {
        if (isCurrent) setApiError(getErrorMessage(error));
      } finally {
        if (isCurrent) setIsLoading(false);
      }
    }

    void loadInitialRegions();
    return () => {
      isCurrent = false;
    };
  }, []);

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 4000);
    return () => clearTimeout(timer);
  }, [notice]);

  const query = searchText.trim().toLowerCase();
  const filteredRegions = useMemo(
    () =>
      regions.filter(
        (region) =>
          region.region_id.toLowerCase().includes(query) ||
          region.region_name.toLowerCase().includes(query)
      ),
    [regions, query]
  );

  const activeCount = regions.filter((region) => region.status === "active").length;
  const inactiveCount = regions.length - activeCount;
  const activeBoundaryIssues = regions.filter(
    (region) =>
      region.status === "active" && getBoundaryStatus(region) !== "verified"
  ).length;
  const activeRegion = modal?.regionId
    ? regions.find((region) => region.region_id === modal.regionId)
    : undefined;

  async function handleSaveRegion(values) {
    setApiError("");
    setIsSaving(true);
    try {
      const saved =
        modal.type === "edit"
          ? await updateRegion(modal.regionId, values)
          : await createRegion(values);
      setRegions((current) =>
        modal.type === "edit"
          ? current.map((region) =>
              region.region_id === saved.region_id ? saved : region
            )
          : [saved, ...current]
      );
      setModal(null);
      setNotice(
        modal.type === "edit"
          ? `Region updated: ${saved.region_name} (${saved.region_id}).`
          : `Region added: ${saved.region_name} (${saved.region_id}).`
      );
      void loadRegions();
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setIsSaving(false);
    }
  }

  async function openEditRegion(region) {
    setApiError("");
    setLoadingRegionId(region.region_id);
    try {
      const record = await getRegion(region.region_id);
      setRegions((current) =>
        current.map((item) =>
          item.region_id === record.region_id ? record : item
        )
      );
      setModal({ type: "edit", regionId: record.region_id });
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setLoadingRegionId(null);
    }
  }

  async function confirmRegionStatus() {
    if (!activeRegion) return;
    const nextStatus = activeRegion.status === "active" ? "inactive" : "active";
    setApiError("");
    setUpdatingRegionId(activeRegion.region_id);
    try {
      const updated = await updateRegionStatus(activeRegion.region_id, nextStatus);
      setRegions((current) =>
        current.map((region) =>
          region.region_id === updated.region_id ? updated : region
        )
      );
      setModal(null);
      setNotice(
        updated.assignment_reconciliation_warning
          ? `${updated.region_name} is now ${updated.status}. ${updated.assignment_reconciliation_warning}`
          : `${updated.region_name} is now ${updated.status}.`
      );
      void loadRegions();
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setUpdatingRegionId(null);
    }
  }

  async function confirmBoundaryVerification(sourceReference) {
    if (!activeRegion) return;
    setApiError("");
    setUpdatingRegionId(activeRegion.region_id);
    try {
      const updated = await verifyRegionBoundary(
        activeRegion.region_id,
        sourceReference
      );
      setRegions((current) =>
        current.map((region) =>
          region.region_id === updated.region_id ? updated : region
        )
      );
      setModal(null);
      setNotice(
        updated.assignment_reconciliation_warning
          ? `Boundary verified for ${updated.region_name}. ${updated.assignment_reconciliation_warning}`
          : updated.status === "active"
            ? `Boundary verified for ${updated.region_name}; its active status is unchanged.`
            : `Boundary verified for ${updated.region_name}; activate it separately when ready.`
      );
      void loadRegions();
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setUpdatingRegionId(null);
    }
  }

  async function confirmBoundaryClear() {
    if (!activeRegion) return;
    setApiError("");
    setUpdatingRegionId(activeRegion.region_id);
    try {
      const updated = await clearRegionBoundary(activeRegion.region_id);
      setRegions((current) =>
        current.map((region) =>
          region.region_id === updated.region_id ? updated : region
        )
      );
      setModal(null);
      setNotice(`Saved boundary cleared for ${updated.region_name}.`);
      void loadRegions();
    } catch (error) {
      setApiError(getErrorMessage(error));
    } finally {
      setUpdatingRegionId(null);
    }
  }

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="regions"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={(label) =>
          setNotice(`${label} has not been implemented yet.`)
        }
      />

      <div className="ad-main">
        <AdminHeader
          title="Region Management"
          subtitle="Manage the regions used when assigning officers."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={urgentComplaints}
          onSelectComplaint={setSelectedComplaint}
          onUnavailable={(label) =>
            setNotice(`${label} has not been implemented yet.`)
          }
        />

        <main className="ad-content">
          {apiError && !modal && (
            <p className="rm-form-alert" role="alert">
              {apiError}{" "}
              {regions.length === 0 && (
                <button
                  type="button"
                  className="ad-link-btn"
                  onClick={() => void loadRegions()}
                >
                  Retry
                </button>
              )}
            </p>
          )}

          {activeBoundaryIssues > 0 && (
            <p className="rm-form-alert rm-boundary-warning" role="alert">
              {activeBoundaryIssues} active{" "}
              {activeBoundaryIssues === 1 ? "region has" : "regions have"} a
              missing, invalid, or unverified boundary. Automatic complaint
              assignment is affected until every active region has a valid
              boundary verified by an administrator.
            </p>
          )}

          <section className="ad-stats" aria-label="Region statistics">
            <div className="ad-stat-card ad-tone-green">
              <span className="ad-stat-icon">
                <MapPin size={20} aria-hidden="true" />
              </span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Total Regions</span>
                <span className="ad-stat-value">{regions.length}</span>
                <span className="ad-stat-note">Configured regions</span>
              </span>
            </div>
            <div className="ad-stat-card ad-tone-teal rm-stat-static">
              <span className="ad-stat-icon">
                <MapPin size={20} aria-hidden="true" />
              </span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Active</span>
                <span className="ad-stat-value">{activeCount}</span>
                <span className="ad-stat-note">Requires verified boundaries</span>
              </span>
            </div>
            <div className="ad-stat-card ad-tone-gold rm-stat-static">
              <span className="ad-stat-icon">
                <MapPin size={20} aria-hidden="true" />
              </span>
              <span className="ad-stat-body">
                <span className="ad-stat-label">Inactive</span>
                <span className="ad-stat-value">{inactiveCount}</span>
                <span className="ad-stat-note">Unavailable for new officers</span>
              </span>
            </div>
          </section>

          <section className="ad-card" aria-labelledby="rm-directory-title">
            <div className="ad-card-head rm-directory-head">
              <h2 id="rm-directory-title">Region Directory</h2>
              <button
                type="button"
                className="ad-primary-btn rm-add-btn"
                onClick={() => {
                  setApiError("");
                  setModal({ type: "add" });
                }}
              >
                <Plus size={15} aria-hidden="true" /> Add Region
              </button>
            </div>

            <div className="rm-filters">
              <label className="rm-field rm-search-field" htmlFor="rm-search">
                Search regions
                <span className="rm-search-box">
                  <Search size={14} aria-hidden="true" />
                  <input
                    id="rm-search"
                    type="search"
                    value={searchText}
                    onChange={(event) => setSearchText(event.target.value)}
                    placeholder="Region ID or name"
                    autoComplete="off"
                  />
                </span>
              </label>
              <button
                type="button"
                className="ad-link-btn"
                onClick={() => setSearchText("")}
                disabled={!searchText}
              >
                Clear search
              </button>
            </div>

            <p className="rm-summary" role="status" aria-live="polite">
              {isLoading && regions.length === 0
                ? "Loading regions..."
                : apiError && regions.length === 0
                  ? "Unable to load regions"
                  : filteredRegions.length === 0
                    ? "No regions found"
                    : `Showing ${filteredRegions.length} of ${regions.length} regions`}
            </p>

            {isLoading && regions.length === 0 ? (
              <p className="rm-loading" role="status">
                Loading regions...
              </p>
            ) : apiError && regions.length === 0 ? null : filteredRegions.length === 0 ? (
              <div className="rm-empty">
                <MapPin size={28} aria-hidden="true" />
                <h3>No regions found</h3>
                <p>
                  {regions.length === 0
                    ? "No region records are available yet. Add a region to get started."
                    : "No regions match your search. Try another name or ID."}
                </p>
                {regions.length > 0 && (
                  <button
                    type="button"
                    className="ad-secondary-btn"
                    onClick={() => setSearchText("")}
                  >
                    Clear search
                  </button>
                )}
              </div>
            ) : (
              <div className="rm-table-wrap" role="region" aria-label="Regions table" tabIndex={0}>
                <table className="rm-table">
                  <thead>
                    <tr>
                      <th scope="col">Region ID</th>
                      <th scope="col">Region name</th>
                      <th scope="col">Description</th>
                      <th scope="col">Boundary verification</th>
                      <th scope="col">Status</th>
                      <th scope="col">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRegions.map((region) => (
                      <tr key={region.region_id}>
                        <td className="rm-id">{region.region_id}</td>
                        <td className="rm-name">{region.region_name}</td>
                        <td className="rm-description">
                          {region.description || "—"}
                        </td>
                        <td>
                          <span
                            className={`rm-boundary-state rm-boundary-${getBoundaryStatus(region)}`}
                          >
                            {getBoundaryStatus(region) === "verified"
                              ? "Verified by admin"
                              : getBoundaryStatus(region) === "invalid"
                                ? "Invalid"
                                : getBoundaryStatus(region) === "unverified"
                                  ? "Present — not verified"
                                  : "Missing"}
                          </span>
                        </td>
                        <td>
                          <span
                            className={
                              region.status === "active"
                                ? "ad-badge ad-badge-resolved"
                                : "ad-badge rm-badge-inactive"
                            }
                          >
                            {region.status === "active" ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td>
                          <div className="rm-row-actions">
                            {region.boundary_geojson &&
                              getBoundaryStatus(region) !== "verified" && (
                                <button
                                  type="button"
                                  className="ad-view-btn"
                                  onClick={() =>
                                    setModal({
                                      type: "verify-boundary",
                                      regionId: region.region_id,
                                    })
                                  }
                                  disabled={
                                    updatingRegionId === region.region_id ||
                                    loadingRegionId === region.region_id
                                  }
                                >
                                  Verify boundary
                                </button>
                              )}
                            <button
                              type="button"
                              className="ad-view-btn"
                              onClick={() => void openEditRegion(region)}
                              disabled={
                                loadingRegionId === region.region_id ||
                                updatingRegionId === region.region_id
                              }
                              aria-label={`Edit ${region.region_name}`}
                            >
                              <Pencil size={13} aria-hidden="true" />
                              {loadingRegionId === region.region_id
                                ? "Loading..."
                                : "Edit"}
                            </button>
                            <button
                              type="button"
                              className={`ad-view-btn ${
                                region.status === "active" ? "rm-btn-warn" : ""
                              }`}
                              onClick={() =>
                                setModal({
                                  type: "status",
                                  regionId: region.region_id,
                                })
                              }
                              disabled={
                                updatingRegionId === region.region_id ||
                                loadingRegionId === region.region_id ||
                                (region.status !== "active" &&
                                  getBoundaryStatus(region) !== "verified")
                              }
                              aria-label={`${
                                region.status === "active" ? "Deactivate" : "Activate"
                              } ${region.region_name}`}
                            >
                              {updatingRegionId === region.region_id
                                ? "Updating..."
                                : region.status === "active"
                                  ? "Deactivate"
                                  : "Activate"}
                            </button>
                            {region.status !== "active" &&
                              getBoundaryStatus(region) !== "verified" && (
                                <span className="rm-hint">
                                  Verify boundary before activation
                                </span>
                              )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </main>
      </div>

      {modal?.type === "add" && (
        <RegionFormModal
          key="add-region"
          mode="add"
          onSubmit={handleSaveRegion}
          onClose={() => !isSaving && setModal(null)}
          isSaving={isSaving}
          errorMessage={apiError}
        />
      )}
      {modal?.type === "edit" && activeRegion && (
        <RegionFormModal
          key={`edit-region-${activeRegion.region_id}`}
          mode="edit"
          region={activeRegion}
          onSubmit={handleSaveRegion}
          onClose={() => !isSaving && setModal(null)}
          isSaving={isSaving}
          errorMessage={apiError}
          onClearBoundary={() =>
            setModal({
              type: "clear-boundary",
              regionId: activeRegion.region_id,
            })
          }
        />
      )}
      {modal?.type === "verify-boundary" && activeRegion && (
        <BoundaryVerificationModal
          region={activeRegion}
          onConfirm={(sourceReference) =>
            void confirmBoundaryVerification(sourceReference)
          }
          onClose={() => !updatingRegionId && setModal(null)}
          isSaving={updatingRegionId === activeRegion.region_id}
          errorMessage={apiError}
        />
      )}
      {modal?.type === "clear-boundary" && activeRegion && (
        <BoundaryClearModal
          region={activeRegion}
          onConfirm={() => void confirmBoundaryClear()}
          onClose={() => !updatingRegionId && setModal(null)}
          isSaving={updatingRegionId === activeRegion.region_id}
          errorMessage={apiError}
        />
      )}
      {modal?.type === "status" && activeRegion && (
        <RegionStatusModal
          region={activeRegion}
          onConfirm={() => void confirmRegionStatus()}
          onClose={() => !updatingRegionId && setModal(null)}
          isSaving={updatingRegionId === activeRegion.region_id}
          errorMessage={apiError}
        />
      )}

      {selectedComplaint && (
        <ComplaintDetailsModal
          complaint={selectedComplaint}
          onClose={() => setSelectedComplaint(null)}
          onOpenFullPage={() =>
            setNotice("The full complaint details page has not been implemented yet.")
          }
        />
      )}

      {notice && (
        <div className="ad-toast" role="status" aria-live="polite">
          {notice}
        </div>
      )}
    </div>
  );
}

export default RegionManagement;
