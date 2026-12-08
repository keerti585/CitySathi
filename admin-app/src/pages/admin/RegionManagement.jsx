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
} from "../../services/adminRegionService";

function getErrorMessage(error) {
  return error instanceof Error
    ? error.message
    : "Unable to complete the region request. Please try again.";
}

function normalizeText(value) {
  return value.trim().replace(/\s+/g, " ");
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
    try {
      const boundary = JSON.parse(values.boundaryGeoJSON);
      if (
        !boundary ||
        typeof boundary !== "object" ||
        !["Polygon", "MultiPolygon"].includes(boundary.type)
      ) {
        errors.boundaryGeoJSON =
          "Boundary must be a GeoJSON Polygon or MultiPolygon geometry.";
      }
    } catch {
      errors.boundaryGeoJSON = "Enter valid GeoJSON boundary JSON.";
    }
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

    let boundaryGeoJSON = null;
    if (values.boundaryGeoJSON.trim()) {
      boundaryGeoJSON = JSON.parse(values.boundaryGeoJSON);
    }
    await onSubmit({
      region_name: normalizeText(values.name),
      description: normalizeText(values.description) || null,
      city_name: normalizeText(values.cityName) || null,
      district_name: normalizeText(values.districtName) || null,
      boundary_geojson: boundaryGeoJSON,
    });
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
              Verified GeoJSON boundary (optional)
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
              Paste a verified GeoJSON Polygon or MultiPolygon geometry using
              longitude, latitude coordinate order. No boundary is inferred
              automatically.
            </p>
          </div>
        </div>

        <div className="ad-modal-actions rm-form-actions">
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
      setNotice(`${updated.region_name} is now ${updated.status}.`);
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
                <span className="ad-stat-note">Available for assignment</span>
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
                      <th scope="col">Boundary</th>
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
                          {region.boundary_geojson
                            ? "Verified GeoJSON"
                            : "Pending verification"}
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
                                loadingRegionId === region.region_id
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
