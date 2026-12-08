import "leaflet/dist/leaflet.css";
import "./AdministratorDashboard.css"; /* shared shell: sidebar, header, cards, badges */
import "./ComplaintMap.css";
import { useEffect, useMemo, useRef, useState } from "react";
import L from "leaflet";
import { ClipboardList, Flag, Maximize2, MapPin, Search, X } from "lucide-react";
import AdminSidebar from "../../components/AdminSidebar";
import { useAdminSidebar } from "../../components/useAdminSidebar";
import AdminHeader from "../../components/AdminHeader";
import { useComplaintStore } from "../../data/complaintStore";
import { PRIORITY_OPTIONS, STATUS_OPTIONS, priorityClass, statusClass } from "../../data/complaintsData";
import { UNASSIGNED_DEPARTMENT, getComplaintDepartment } from "../../data/departmentsData";
import { getComplaintLocation } from "../../utils/complaintLocation";

/* ------------------------------------------------------------------ */
/* Map configuration                                                   */
/* ------------------------------------------------------------------ */

/* Neutral whole-world view shown before any complaint is plotted.
   It is NOT a complaint location. */
const WORLD_CENTER = [20, 0];
const WORLD_ZOOM = 2;

const TILE_LAYERS = {
  normal: {
    label: "Normal",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    options: {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors',
    },
  },
  satellite: {
    label: "Satellite",
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    options: {
      maxZoom: 19,
      attribution:
        'Tiles &copy; Esri &mdash; Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
    },
  },
};

const STATUS_CLASS = {
  Pending: "cm-status-pending",
  "In Progress": "cm-status-progress",
  Resolved: "cm-status-resolved",
};
const PRIORITY_CLASS = {
  High: "cm-priority-high",
  Medium: "cm-priority-medium",
  Low: "cm-priority-low",
};
const PRIORITY_SIZE = { High: 30, Medium: 26, Low: 22 };

const PAGE_STEP = 25;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function departmentOf(complaint) {
  let department;
  try {
    department = getComplaintDepartment(complaint);
  } catch {
    department = null;
  }
  return department || UNASSIGNED_DEPARTMENT;
}

function hasValidPriority(complaint) {
  return PRIORITY_OPTIONS.includes(complaint.priority);
}

function officerLabelFor(complaint, snapshot) {
  const officerId = snapshot.assignments ? snapshot.assignments[complaint.id] : null;
  if (!officerId) return "Unassigned";
  const officer = snapshot.officersById.get(officerId);
  return officer ? `${officer.name} (${officer.id})` : `Unknown officer (${officerId})`;
}

/* Marker built from constants only, so no complaint text ever reaches innerHTML. */
function buildIcon(complaint, selected) {
  const size = (PRIORITY_SIZE[complaint.priority] || 24) + (selected ? 8 : 0);
  const status = STATUS_CLASS[complaint.status] || "cm-status-unknown";
  const priority = PRIORITY_CLASS[complaint.priority] || "cm-priority-unknown";
  return L.divIcon({
    className: "cm-marker-wrap",
    html: `<span class="cm-marker ${status} ${priority}${selected ? " cm-marker-selected" : ""}"></span>`,
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
  });
}

/* Popup built with textContent so complaint text is never parsed as HTML. */
function buildPopup(record) {
  const { complaint, department, officerLabel } = record;
  const root = document.createElement("div");
  root.className = "cm-popup";

  const title = document.createElement("strong");
  title.className = "cm-popup-title";
  title.textContent = complaint.id;
  root.appendChild(title);

  const lines = [
    ["Description", complaint.description],
    ["Department", department],
    ["Status", complaint.status],
    hasValidPriority(complaint) ? ["Priority", complaint.priority] : null,
    ["Assigned officer", officerLabel],
    complaint.location ? ["Location", complaint.location] : null,
  ].filter(Boolean);

  lines.forEach(([label, value]) => {
    const line = document.createElement("p");
    const key = document.createElement("span");
    key.className = "cm-popup-label";
    key.textContent = `${label}: `;
    line.appendChild(key);
    line.appendChild(document.createTextNode(String(value || "Not recorded")));
    root.appendChild(line);
  });
  return root;
}

function locationProblemText(problem) {
  return problem === "invalid"
    ? "Coordinates are invalid or out of range"
    : "No coordinates recorded";
}

/* ------------------------------------------------------------------ */
/* Page                                                                */
/* ------------------------------------------------------------------ */

function ComplaintMap() {
  const snapshot = useComplaintStore();

  const [sidebarOpen, setSidebarOpen] = useAdminSidebar();
  const [notice, setNotice] = useState("");
  const [viewMode, setViewMode] = useState("normal");
  const [selectedId, setSelectedId] = useState(null);
  const [focusRequest, setFocusRequest] = useState(null);

  const [searchText, setSearchText] = useState("");
  const [departmentFilter, setDepartmentFilter] = useState("All");
  const [statusFilter, setStatusFilter] = useState("All");
  const [priorityFilter, setPriorityFilter] = useState("All");
  const [mappedLimit, setMappedLimit] = useState(PAGE_STEP);
  const [unmappedLimit, setUnmappedLimit] = useState(PAGE_STEP);

  const mapElRef = useRef(null);
  const mapCardRef = useRef(null);
  const mapRef = useRef(null);
  const markerLayerRef = useRef(null);
  const markersRef = useRef(new Map());
  const hasFittedRef = useRef(false);
  const handledFocusRef = useRef(null);

  /* ---------- Records: every complaint with its real location (or lack of one) ---------- */

  const records = useMemo(
    () =>
      snapshot.complaints.map((complaint) => {
        const location = getComplaintLocation(complaint);
        return {
          complaint,
          department: departmentOf(complaint),
          officerLabel: officerLabelFor(complaint, snapshot),
          coords: location.coords,
          locationProblem: location.problem,
        };
      }),
    [snapshot]
  );

  const departments = useMemo(
    () => Array.from(new Set(records.map((record) => record.department))).sort(),
    [records]
  );

  const priorityAvailable = useMemo(
    () => snapshot.complaints.some(hasValidPriority),
    [snapshot.complaints]
  );

  /* ---------- Filtering (drives both the markers and the lists) ---------- */

  const filtered = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return records.filter(({ complaint, department }) => {
      const matchesSearch =
        query === "" ||
        String(complaint.id).toLowerCase().includes(query) ||
        String(complaint.description || "").toLowerCase().includes(query);
      return (
        matchesSearch &&
        (departmentFilter === "All" || department === departmentFilter) &&
        (statusFilter === "All" || complaint.status === statusFilter) &&
        (priorityFilter === "All" || complaint.priority === priorityFilter)
      );
    });
  }, [records, searchText, departmentFilter, statusFilter, priorityFilter]);

  const mapped = useMemo(() => filtered.filter((record) => record.coords), [filtered]);
  const unmapped = useMemo(() => filtered.filter((record) => !record.coords), [filtered]);

  const totals = useMemo(() => {
    const withCoords = records.filter((record) => record.coords).length;
    return { all: records.length, withCoords, withoutCoords: records.length - withCoords };
  }, [records]);

  const filtersActive =
    searchText.trim() !== "" ||
    departmentFilter !== "All" ||
    statusFilter !== "All" ||
    priorityFilter !== "All";

  /* Details show only a complaint that is in the current filtered lists. */
  const selectedRecord = useMemo(
    () => filtered.find((record) => record.complaint.id === selectedId) || null,
    [filtered, selectedId]
  );

  /* ---------- Map set-up (once) ---------- */

  useEffect(() => {
    const element = mapElRef.current;
    if (!element) return undefined;

    const map = L.map(element, {
      center: WORLD_CENTER,
      zoom: WORLD_ZOOM,
      minZoom: 2,
      worldCopyJump: true,
      scrollWheelZoom: false,
    });
    mapRef.current = map;
    markerLayerRef.current = L.layerGroup().addTo(map);

    /* Wheel-zoom only while the map has focus, so scrolling the page never gets trapped. */
    map.on("focus", () => map.scrollWheelZoom.enable());
    map.on("blur", () => map.scrollWheelZoom.disable());

    const observer =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => map.invalidateSize()) : null;
    if (observer) observer.observe(element);
    const settle = setTimeout(() => map.invalidateSize(), 0);

    return () => {
      clearTimeout(settle);
      if (observer) observer.disconnect();
      map.remove();
      mapRef.current = null;
      markerLayerRef.current = null;
      markersRef.current = new Map();
      hasFittedRef.current = false;
    };
  }, []);

  /* ---------- Normal / Satellite: swaps the real tile layer ---------- */

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const config = TILE_LAYERS[viewMode];
    const layer = L.tileLayer(config.url, config.options).addTo(map);
    return () => {
      map.removeLayer(layer);
    };
  }, [viewMode]);

  /* ---------- Markers: always exactly the filtered complaints that have valid coordinates ---------- */

  useEffect(() => {
    const map = mapRef.current;
    const group = markerLayerRef.current;
    if (!map || !group) return;

    group.clearLayers();
    markersRef.current = new Map();

    mapped.forEach((record) => {
      const { complaint, coords } = record;
      const marker = L.marker([coords.lat, coords.lng], {
        icon: buildIcon(complaint, false),
        title: `${complaint.id}: ${complaint.type || complaint.description || "Complaint"}`,
        alt: `Complaint ${complaint.id}`,
        keyboard: true,
        riseOnHover: true,
      });
      marker.bindPopup(buildPopup(record), { maxWidth: 280 });
      marker.on("click", () => setSelectedId(complaint.id));
      group.addLayer(marker);
      markersRef.current.set(complaint.id, { marker, complaint, selected: false });
    });

    if (!hasFittedRef.current && mapped.length > 0) {
      fitToPoints(map, mapped);
      hasFittedRef.current = true;
    }
  }, [mapped]);

  /* ---------- Highlight the selected marker ---------- */

  useEffect(() => {
    markersRef.current.forEach((entry, id) => {
      const shouldSelect = id === selectedId;
      if (entry.selected !== shouldSelect) {
        entry.marker.setIcon(buildIcon(entry.complaint, shouldSelect));
        entry.marker.setZIndexOffset(shouldSelect ? 1000 : 0);
        entry.selected = shouldSelect;
      }
    });
  }, [selectedId, mapped]);

  /* ---------- Pan to a complaint chosen from a list or the bell ---------- */

  useEffect(() => {
    if (!focusRequest || handledFocusRef.current === focusRequest) return;
    const map = mapRef.current;
    const entry = markersRef.current.get(focusRequest.id);
    if (!map || !entry) return;
    handledFocusRef.current = focusRequest;
    map.setView(entry.marker.getLatLng(), Math.max(map.getZoom(), 15));
    entry.marker.openPopup();
    const card = mapCardRef.current;
    if (card && typeof card.scrollIntoView === "function") {
      card.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [focusRequest, mapped]);

  /* ---------- Notice toast ---------- */

  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(""), 3500);
    return () => clearTimeout(timer);
  }, [notice]);

  /* ---------- Handlers ---------- */

  function fitToPoints(map, records) {
    const points = records.map((record) => [record.coords.lat, record.coords.lng]);
    if (points.length === 0) return;
    if (points.length === 1) {
      map.setView(points[0], 15);
    } else {
      map.fitBounds(L.latLngBounds(points), { padding: [40, 40], maxZoom: 17 });
    }
  }

  function handleFit() {
    const map = mapRef.current;
    if (!map || mapped.length === 0) return;
    fitToPoints(map, mapped);
  }

  function showUnavailable(label) {
    setNotice(`${label} has not been implemented yet. It will be added in a later step.`);
  }

  function changeFilter(setter) {
    return (event) => {
      setter(event.target.value);
      setMappedLimit(PAGE_STEP);
      setUnmappedLimit(PAGE_STEP);
    };
  }

  function clearFilters() {
    setSearchText("");
    setDepartmentFilter("All");
    setStatusFilter("All");
    setPriorityFilter("All");
    setMappedLimit(PAGE_STEP);
    setUnmappedLimit(PAGE_STEP);
  }

  function selectComplaint(record) {
    setSelectedId(record.complaint.id);
    if (record.coords) setFocusRequest({ id: record.complaint.id });
  }

  function handleBellSelect(complaint) {
    clearFilters();
    setSelectedId(complaint.id);
    setFocusRequest({ id: complaint.id });
  }

  /* ---------- Empty-map message ---------- */

  let emptyMessage = null;
  if (mapped.length === 0) {
    if (totals.all === 0) {
      emptyMessage = {
        title: "No complaint records available",
        text: "Complaint markers will appear here when complaint data is available.",
      };
    } else if (totals.withCoords === 0) {
      emptyMessage = {
        title: "No complaint locations to show yet",
        text: `None of the ${totals.all} complaint records contain a valid latitude and longitude, so nothing is plotted. They are listed below the map. Complaints appear here as soon as their records include coordinates.`,
      };
    } else {
      emptyMessage = {
        title: "No mapped complaints match these filters",
        text: "Clear or change the filters to see markers again.",
      };
    }
  }

  const visibleMapped = mapped.slice(0, mappedLimit);
  const visibleUnmapped = unmapped.slice(0, unmappedLimit);

  const summaryCards = [
    { key: "all", label: "Total Complaints", value: totals.all, icon: ClipboardList, tone: "green", note: "All records" },
    {
      key: "with",
      label: "With Coordinates",
      value: totals.withCoords,
      icon: MapPin,
      tone: "leaf",
      note: "Plotted on the map",
    },
    {
      key: "without",
      label: "Without Coordinates",
      value: totals.withoutCoords,
      icon: Flag,
      tone: "gold",
      note: "Listed separately",
    },
    {
      key: "match",
      label: "Matching Filters",
      value: filtered.length,
      icon: Search,
      tone: "teal",
      note: `${mapped.length} on map, ${unmapped.length} not mapped`,
    },
  ];

  /* ---------------------------------------------------------------- */
  /* Render                                                            */
  /* ---------------------------------------------------------------- */

  return (
    <div className={`ad-root ${sidebarOpen ? "ad-root-sidebar-open" : ""}`}>
      <AdminSidebar
        activeKey="map"
        isOpen={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onUnavailable={showUnavailable}
      />

      <div className="ad-main">
        <AdminHeader
          title="Map View"
          subtitle="See where complaints were reported. Only complaints with real coordinates are plotted."
          sidebarOpen={sidebarOpen}
          onMenuClick={() => setSidebarOpen(true)}
          urgentAlerts={snapshot.urgent}
          onSelectComplaint={handleBellSelect}
          onUnavailable={showUnavailable}
        />

        <main className="ad-content cm-content">
          {/* ---------- Summary ---------- */}
          <section className="ad-stats" aria-label="Map summary">
            {summaryCards.map((card) => {
              const Icon = card.icon;
              return (
                <div key={card.key} className={`ad-stat-card ad-tone-${card.tone} cm-stat-static`}>
                  <span className="ad-stat-icon">
                    <Icon size={20} />
                  </span>
                  <span className="ad-stat-body">
                    <span className="ad-stat-label">{card.label}</span>
                    <span className="ad-stat-value">{card.value}</span>
                    <span className="ad-stat-note">{card.note}</span>
                  </span>
                </div>
              );
            })}
          </section>

          {/* ---------- Search + filters ---------- */}
          <section className="ad-card" aria-labelledby="cm-filter-title">
            <div className="ad-card-head cm-head">
              <h2 id="cm-filter-title">Search &amp; Filters</h2>
              <button
                type="button"
                className="ad-link-btn"
                onClick={clearFilters}
                disabled={!filtersActive}
              >
                Clear Filters
              </button>
            </div>

            <div className={`cm-filters ${priorityAvailable ? "" : "cm-filters-3"}`}>
              <div className="cm-field cm-field-search">
                <label htmlFor="cm-search">Search</label>
                <div className="cm-search-box">
                  <Search size={14} aria-hidden="true" />
                  <input
                    id="cm-search"
                    type="search"
                    value={searchText}
                    onChange={changeFilter(setSearchText)}
                    placeholder="Complaint ID or description"
                    autoComplete="off"
                  />
                </div>
              </div>

              <div className="cm-field">
                <label htmlFor="cm-department">Department</label>
                <select
                  id="cm-department"
                  className="cm-input"
                  value={departmentFilter}
                  onChange={changeFilter(setDepartmentFilter)}
                >
                  <option value="All">All departments</option>
                  {departments.map((department) => (
                    <option key={department} value={department}>
                      {department}
                    </option>
                  ))}
                </select>
              </div>

              <div className="cm-field">
                <label htmlFor="cm-status">Status</label>
                <select
                  id="cm-status"
                  className="cm-input"
                  value={statusFilter}
                  onChange={changeFilter(setStatusFilter)}
                >
                  <option value="All">All statuses</option>
                  {STATUS_OPTIONS.map((status) => (
                    <option key={status} value={status}>
                      {status}
                    </option>
                  ))}
                </select>
              </div>

              {priorityAvailable && (
                <div className="cm-field">
                  <label htmlFor="cm-priority">Priority</label>
                  <select
                    id="cm-priority"
                    className="cm-input"
                    value={priorityFilter}
                    onChange={changeFilter(setPriorityFilter)}
                  >
                    <option value="All">All priorities</option>
                    {PRIORITY_OPTIONS.map((priority) => (
                      <option key={priority} value={priority}>
                        {priority}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <p className="cm-summary" role="status" aria-live="polite">
              {filtered.length === 0
                ? records.length === 0
                  ? "No complaint records are available yet."
                  : "No complaints match the current filters."
                : `${filtered.length} complaints match: ${mapped.length} on the map, ${unmapped.length} without a map location.`}
            </p>
          </section>

          {/* ---------- Map workspace ---------- */}
          <div className="cm-workspace">
            <section className="ad-card cm-map-card" ref={mapCardRef} aria-labelledby="cm-map-title">
              <div className="ad-card-head cm-head">
                <h2 id="cm-map-title">Complaint Map</h2>
                <div className="cm-map-controls">
                  <div className="cm-toggle" role="group" aria-label="Map view">
                    {Object.entries(TILE_LAYERS).map(([key, config]) => (
                      <button
                        key={key}
                        type="button"
                        className={`cm-toggle-btn ${viewMode === key ? "cm-toggle-active" : ""}`}
                        aria-pressed={viewMode === key}
                        onClick={() => setViewMode(key)}
                      >
                        {config.label}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="ad-secondary-btn cm-fit-btn"
                    onClick={handleFit}
                    disabled={mapped.length === 0}
                    title={
                      mapped.length === 0
                        ? "There are no complaint markers to fit"
                        : "Zoom the map to show every marker"
                    }
                  >
                    <Maximize2 size={14} aria-hidden="true" /> Fit to markers
                  </button>
                </div>
              </div>

              <div className="cm-map-shell">
                <div
                  ref={mapElRef}
                  className="cm-map"
                  role="region"
                  aria-label={`Complaint map, ${viewMode === "satellite" ? "satellite" : "street"} view. ${mapped.length} complaints plotted. The lists beside and below the map contain the same complaints.`}
                />
                {emptyMessage && (
                  <div className="cm-map-empty" role="status">
                    <strong>{emptyMessage.title}</strong>
                    <p>{emptyMessage.text}</p>
                  </div>
                )}
              </div>

              <div className="cm-legend" aria-label="Map legend">
                <ul>
                  <li>
                    <span className="cm-key cm-status-pending" aria-hidden="true" /> Pending
                  </li>
                  <li>
                    <span className="cm-key cm-status-progress" aria-hidden="true" /> In Progress
                  </li>
                  <li>
                    <span className="cm-key cm-status-resolved" aria-hidden="true" /> Resolved
                  </li>
                </ul>
                {priorityAvailable && (
                  <ul>
                    <li>
                      <span className="cm-key cm-key-lg cm-priority-high" aria-hidden="true" /> High priority
                      (large, red ring)
                    </li>
                    <li>
                      <span className="cm-key cm-priority-medium" aria-hidden="true" /> Medium
                    </li>
                    <li>
                      <span className="cm-key cm-key-sm cm-priority-low" aria-hidden="true" /> Low
                    </li>
                  </ul>
                )}
              </div>
            </section>

            <aside className="cm-side" aria-label="Complaint details and list">
              <section className="ad-card" aria-labelledby="cm-details-title">
                <div className="ad-card-head">
                  <h2 id="cm-details-title">Selected Complaint</h2>
                  {selectedRecord && (
                    <button
                      type="button"
                      className="ad-icon-btn"
                      onClick={() => setSelectedId(null)}
                      aria-label="Clear selection"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
                {selectedRecord ? (
                  <>
                    <dl className="cm-details">
                      <div>
                        <dt>Complaint ID</dt>
                        <dd>{selectedRecord.complaint.id}</dd>
                      </div>
                      <div>
                        <dt>Status</dt>
                        <dd>
                          <span className={statusClass(selectedRecord.complaint.status)}>
                            {selectedRecord.complaint.status}
                          </span>
                        </dd>
                      </div>
                      {hasValidPriority(selectedRecord.complaint) && (
                        <div>
                          <dt>Priority</dt>
                          <dd>
                            <span className={priorityClass(selectedRecord.complaint.priority)}>
                              {selectedRecord.complaint.priority}
                            </span>
                          </dd>
                        </div>
                      )}
                      <div>
                        <dt>Department</dt>
                        <dd>{selectedRecord.department}</dd>
                      </div>
                      <div>
                        <dt>Assigned officer</dt>
                        <dd>{selectedRecord.officerLabel}</dd>
                      </div>
                      <div>
                        <dt>Location</dt>
                        <dd>{selectedRecord.complaint.location || "Not recorded"}</dd>
                      </div>
                      <div className="cm-details-wide">
                        <dt>Description</dt>
                        <dd>{selectedRecord.complaint.description || "Not recorded"}</dd>
                      </div>
                      <div className="cm-details-wide">
                        <dt>Coordinates</dt>
                        <dd>
                          {selectedRecord.coords
                            ? `${selectedRecord.coords.lat.toFixed(5)}, ${selectedRecord.coords.lng.toFixed(5)}`
                            : `${locationProblemText(selectedRecord.locationProblem)}, so this complaint is not on the map.`}
                        </dd>
                      </div>
                    </dl>
                  </>
                ) : (
                  <p className="cm-hint">
                    Click a marker or a complaint in the list to see its details here.
                  </p>
                )}
              </section>

              <section className="ad-card" aria-labelledby="cm-list-title">
                <div className="ad-card-head">
                  <h2 id="cm-list-title">On the map ({mapped.length})</h2>
                </div>
                {mapped.length === 0 ? (
                  <p className="cm-hint">
                    {totals.all === 0
                      ? "No complaint records are available yet."
                      : totals.withCoords === 0
                      ? "No complaint has valid coordinates yet, so none can be shown on the map."
                      : "No complaints with map locations match the current filters."}
                  </p>
                ) : (
                  <>
                    <ul className="cm-list">
                      {visibleMapped.map((record) => (
                        <li key={record.complaint.id}>
                          <button
                            type="button"
                            className={`cm-list-item ${
                              selectedId === record.complaint.id ? "cm-list-item-active" : ""
                            }`}
                            onClick={() => selectComplaint(record)}
                            aria-pressed={selectedId === record.complaint.id}
                          >
                            <span className="cm-list-top">
                              <strong>{record.complaint.id}</strong>
                              <span className={statusClass(record.complaint.status)}>
                                {record.complaint.status}
                              </span>
                            </span>
                            <span className="cm-list-desc">{record.complaint.description}</span>
                            <span className="cm-list-meta">{record.department}</span>
                          </button>
                        </li>
                      ))}
                    </ul>
                    {mapped.length > visibleMapped.length && (
                      <button
                        type="button"
                        className="ad-link-btn cm-more"
                        onClick={() => setMappedLimit((limit) => limit + PAGE_STEP)}
                      >
                        Show {Math.min(PAGE_STEP, mapped.length - visibleMapped.length)} more
                      </button>
                    )}
                  </>
                )}
              </section>
            </aside>
          </div>

          {/* ---------- Complaints without map locations ---------- */}
          <section className="ad-card" aria-labelledby="cm-unmapped-title">
            <div className="ad-card-head cm-head">
              <h2 id="cm-unmapped-title">Complaints without map locations ({unmapped.length})</h2>
            </div>
            <p className="cm-hint">
              These records have no valid latitude and longitude, so they are not plotted. No location
              is guessed for them.
            </p>

            {unmapped.length === 0 ? (
              <p className="cm-hint">
                {filtered.length === 0
                  ? records.length === 0
                    ? "No complaint records are available yet."
                    : "No complaints match the current filters."
                  : "Every complaint matching the filters has a map location."}
              </p>
            ) : (
              <>
                <ul className="cm-unmapped-grid">
                  {visibleUnmapped.map((record) => (
                    <li key={record.complaint.id}>
                      <button
                        type="button"
                        className={`cm-list-item ${
                          selectedId === record.complaint.id ? "cm-list-item-active" : ""
                        }`}
                        onClick={() => selectComplaint(record)}
                        aria-pressed={selectedId === record.complaint.id}
                      >
                        <span className="cm-list-top">
                          <strong>{record.complaint.id}</strong>
                          <span className={statusClass(record.complaint.status)}>
                            {record.complaint.status}
                          </span>
                        </span>
                        <span className="cm-list-desc">{record.complaint.description}</span>
                        <span className="cm-list-meta">
                          {record.department}
                          {record.complaint.location ? ` Â· ${record.complaint.location}` : ""}
                        </span>
                        <span className="cm-list-problem">{locationProblemText(record.locationProblem)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {unmapped.length > visibleUnmapped.length && (
                  <button
                    type="button"
                    className="ad-link-btn cm-more"
                    onClick={() => setUnmappedLimit((limit) => limit + PAGE_STEP)}
                  >
                    Show {Math.min(PAGE_STEP, unmapped.length - visibleUnmapped.length)} more (
                    {unmapped.length - visibleUnmapped.length} remaining)
                  </button>
                )}
              </>
            )}
          </section>
        </main>
      </div>

      {notice && (
        <div className="ad-toast" role="status" aria-live="polite">
          {notice}
        </div>
      )}
    </div>
  );
}

export default ComplaintMap;
