import "leaflet/dist/leaflet.css";
import "react-leaflet-cluster/dist/assets/MarkerCluster.css";
import "react-leaflet-cluster/dist/assets/MarkerCluster.Default.css";
import "./ProblemHotspotMap.css";
import L from "leaflet";
import { useEffect, useMemo } from "react";
import {
  MapContainer,
  Marker,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import MarkerClusterGroup from "react-leaflet-cluster";
import {
  getComplaintMarkerIcon,
  getComplaintMarkerLegendIcon,
  getComplaintLocation,
  MAP_CATEGORY_LEGEND,
} from "../utils/complaintLocation";

const BAGALKOT_CENTER = [16.18, 75.69];

const TILE_LAYERS = {
  normal: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
  },
  satellite: {
    url: "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
    attribution:
      "Tiles &copy; Esri, Maxar, Earthstar Geographics, and the GIS User Community",
    boundariesAndPlacesUrl:
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
    boundariesAndPlacesAttribution:
      "Esri, HERE, Garmin, &copy; OpenStreetMap contributors, and the GIS user community",
    transportationUrl:
      "https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}",
    transportationAttribution:
      "Esri, HERE, Garmin, &copy; OpenStreetMap contributors",
  },
};

function createClusterIcon(cluster) {
  const count = cluster.getChildCount();
  const colors = [
    ...new Set(
      cluster
        .getAllChildMarkers()
        .map((marker) => {
          const iconHtml = marker.options.icon?.options?.html || "";
          return iconHtml.match(/<path[^>]*fill="(#[0-9a-f]{6})"/i)?.[1];
        })
        .filter(Boolean)
    ),
  ];
  return L.divIcon({
    className: "complaint-marker-cluster",
    html: `<span class="complaint-marker-cluster-count">${count}</span><span class="complaint-marker-cluster-colors">${colors
      .map((color) => `<i style="--cluster-color:${color}"></i>`)
      .join("")}</span>`,
    iconSize: [46, 46],
  });
}

function FitComplaints({ complaints }) {
  const map = useMap();
  const points = useMemo(
    () => complaints.map((item) => [item.latitude, item.longitude]),
    [complaints]
  );

  useEffect(() => {
    if (points.length === 1) {
      map.setView(points[0], Math.min(Math.max(map.getZoom(), 12), 14));
    } else if (points.length > 1) {
      map.fitBounds(points, { padding: [24, 24], maxZoom: 14 });
    } else {
      map.setView(BAGALKOT_CENTER, 10);
    }
  }, [map, points]);

  return null;
}

function InvalidateMapSize() {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    let frame = 0;
    const invalidate = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    };
    const observer = new ResizeObserver(invalidate);
    observer.observe(container);
    invalidate();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [map]);

  return null;
}

function ProblemHotspotMap({
  complaints = [],
  onSelectComplaint,
  searchText = "",
  height = 340,
  viewMode = "normal",
}) {
  const complaintPoints = useMemo(() => {
    const query = searchText.trim().toLowerCase();
    return complaints.flatMap((complaint) => {
      const { coords } = getComplaintLocation(complaint);
      if (!coords) return [];
      const matchesSearch = !query || [
        complaint.id,
        complaint.category,
        complaint.location,
        complaint.status,
        complaint.priority,
      ].some((value) => String(value || "").toLowerCase().includes(query));
      return matchesSearch
        ? [{ ...complaint, latitude: coords.lat, longitude: coords.lng }]
        : [];
    });
  }, [complaints, searchText]);
  const tiles = TILE_LAYERS[viewMode] || TILE_LAYERS.normal;

  return (
    <>
      <div className="problem-hotspot-map" style={{ height }} aria-label="Complaint locations map">
        <MapContainer
          center={BAGALKOT_CENTER}
          zoom={10}
          zoomControl
          scrollWheelZoom
          touchZoom
          style={{ height: "100%", width: "100%" }}
        >
          <TileLayer url={tiles.url} attribution={tiles.attribution} />
          {tiles.boundariesAndPlacesUrl && (
            <TileLayer
              url={tiles.boundariesAndPlacesUrl}
              attribution={tiles.boundariesAndPlacesAttribution}
              maxNativeZoom={23}
              zIndex={2}
            />
          )}
          {tiles.transportationUrl && (
            <TileLayer
              url={tiles.transportationUrl}
              attribution={tiles.transportationAttribution}
              maxNativeZoom={23}
              zIndex={3}
            />
          )}
          <InvalidateMapSize />
          <FitComplaints complaints={complaintPoints} />
          <MarkerClusterGroup
            chunkedLoading
            iconCreateFunction={createClusterIcon}
            maxClusterRadius={42}
            disableClusteringAtZoom={12}
            showCoverageOnHover={false}
            spiderfyOnMaxZoom
            zoomToBoundsOnClick
          >
            {complaintPoints.map((complaint) => (
              <Marker
                key={`${complaint.id || "complaint"}-${complaint.latitude}-${complaint.longitude}`}
                position={[complaint.latitude, complaint.longitude]}
                icon={getComplaintMarkerIcon(complaint.category)}
                title={`${complaint.id || "Complaint"}: ${complaint.category || "Uncategorized"}`}
                riseOnHover
              >
                <Popup>
                  <div className="hotspot-popup">
                    <strong>{complaint.id || "Complaint ID unavailable"}</strong>
                    <p>Category: {complaint.category || "Uncategorized"}</p>
                    <p>Location: {complaint.location || "Not recorded"}</p>
                    <p>Status: {complaint.status || "Unknown"}</p>
                    <p>Priority: {complaint.priority || "Unknown"}</p>
                    <p>Submitted: {complaint.reportedOn || "Date unavailable"}</p>
                    {onSelectComplaint && (
                      <button
                        type="button"
                        onClick={() => onSelectComplaint(complaint)}
                      >
                        View Details
                      </button>
                    )}
                  </div>
                </Popup>
              </Marker>
            ))}
          </MarkerClusterGroup>
        </MapContainer>
      </div>
      <div className="problem-hotspot-legend" aria-label="Complaint category marker legend">
        {MAP_CATEGORY_LEGEND.map((item) => (
          <span key={item.label}>
            <i
              className="problem-hotspot-legend-icon"
              dangerouslySetInnerHTML={{
                __html: getComplaintMarkerLegendIcon(item.key),
              }}
              aria-hidden="true"
            />
            {item.label}
          </span>
        ))}
      </div>
    </>
  );
}

export default ProblemHotspotMap;
