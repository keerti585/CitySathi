import "leaflet/dist/leaflet.css";
import "./ProblemHotspotMap.css";
import { useEffect, useMemo } from "react";
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from "react-leaflet";

const BAGALKOT_CENTER = [16.18, 75.69];
const DENSITY_CELL_DEGREES = 0.01;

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
  },
};

function HeatLayer({ complaints }) {
  const map = useMap();

  useEffect(() => {
    const densityCells = new Map();
    const cellFor = (complaint) => ({
      latitude: Math.floor(complaint.latitude / DENSITY_CELL_DEGREES),
      longitude: Math.floor(complaint.longitude / DENSITY_CELL_DEGREES),
    });
    const complaintCells = complaints.map((complaint) => {
      const cell = cellFor(complaint);
      const key = `${cell.latitude}:${cell.longitude}`;
      densityCells.set(key, (densityCells.get(key) || 0) + 1);
      return { complaint, cell };
    });
    const densityPoints = complaintCells.map(({ complaint, cell }) => {
      let nearbyCount = 0;
      for (let latitudeOffset = -1; latitudeOffset <= 1; latitudeOffset += 1) {
        for (let longitudeOffset = -1; longitudeOffset <= 1; longitudeOffset += 1) {
          nearbyCount +=
            densityCells.get(
              `${cell.latitude + latitudeOffset}:${cell.longitude + longitudeOffset}`
            ) || 0;
        }
      }
      return { complaint, nearbyCount };
    });
    const canvas = document.createElement("canvas");
    Object.assign(canvas.style, {
      position: "absolute",
      top: "0",
      left: "0",
      zIndex: "350",
      pointerEvents: "none",
    });
    map.getContainer().appendChild(canvas);

    function drawHeatmap() {
      const size = map.getSize();
      const scale = window.devicePixelRatio || 1;
      canvas.width = size.x * scale;
      canvas.height = size.y * scale;
      canvas.style.width = `${size.x}px`;
      canvas.style.height = `${size.y}px`;
      const context = canvas.getContext("2d");
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, size.x, size.y);

      densityPoints.forEach(({ complaint, nearbyCount }) => {
        const point = map.latLngToContainerPoint([
          complaint.latitude,
          complaint.longitude,
        ]);
        const radius = 34 + Math.min(nearbyCount, 8) * 4;
        const color =
          nearbyCount >= 8
            ? "220, 38, 38"
            : nearbyCount >= 5
              ? "249, 115, 22"
              : nearbyCount >= 2
                ? "234, 179, 8"
                : "34, 197, 94";
        const gradient = context.createRadialGradient(
          point.x,
          point.y,
          0,
          point.x,
          point.y,
          radius
        );
        const opacity = Math.min(0.6, 0.3 + nearbyCount * 0.04);
        gradient.addColorStop(0, `rgba(${color}, ${opacity})`);
        gradient.addColorStop(0.55, `rgba(${color}, ${opacity * 0.4})`);
        gradient.addColorStop(1, `rgba(${color}, 0)`);
        context.fillStyle = gradient;
        context.fillRect(
          point.x - radius,
          point.y - radius,
          radius * 2,
          radius * 2
        );
      });
    }

    map.on("moveend zoomend resize", drawHeatmap);
    drawHeatmap();
    return () => {
      map.off("moveend zoomend resize", drawHeatmap);
      canvas.remove();
    };
  }, [complaints, map]);

  return null;
}

function FitComplaints({ complaints }) {
  const map = useMap();
  const points = useMemo(
    () => complaints.map((item) => [item.latitude, item.longitude]),
    [complaints]
  );

  useEffect(() => {
    if (points.length === 1) {
      map.setView(points[0], Math.max(map.getZoom(), 12));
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
  hotspots = [],
  onOpenComplaints,
  height = 340,
  viewMode = "normal",
  emptyMessage = "No complaints recorded yet",
}) {
  const validHotspots = useMemo(
    () =>
      hotspots.filter(
        (item) =>
          Number.isFinite(item.latitude) &&
          Number.isFinite(item.longitude) &&
          item.latitude >= -90 &&
          item.latitude <= 90 &&
          item.longitude >= -180 &&
          item.longitude <= 180
      ),
    [hotspots]
  );
  const complaintPoints = useMemo(
    () =>
      validHotspots.flatMap((hotspot) =>
        (Array.isArray(hotspot.complaints) ? hotspot.complaints : []).filter(
          (complaint) =>
            Number.isFinite(complaint.latitude) &&
            Number.isFinite(complaint.longitude) &&
            complaint.latitude >= -90 &&
            complaint.latitude <= 90 &&
            complaint.longitude >= -180 &&
            complaint.longitude <= 180
        ).map((complaint) => ({ ...complaint, hotspot }))
      ),
    [validHotspots]
  );
  const tiles = TILE_LAYERS[viewMode] || TILE_LAYERS.normal;

  return (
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
        <InvalidateMapSize />
        <FitComplaints complaints={complaintPoints} />
        {complaintPoints.length > 1 && <HeatLayer complaints={complaintPoints} />}
        {complaintPoints.map((complaint, index) => (
          <CircleMarker
            key={`${complaint.id || "complaint"}-${index}`}
            center={[complaint.latitude, complaint.longitude]}
            radius={7}
            pathOptions={{
              color: "#ffffff",
              weight: 2,
              fillColor: "#174e3d",
              fillOpacity: 0.9,
            }}
          >
            <Popup>
              <div className="hotspot-popup">
                <strong>{complaint.id}</strong>
                <p>Category: {complaint.category}</p>
                <p>Status: {complaint.status}</p>
                <p>Priority: {complaint.priority}</p>
                <p>Location: {complaint.location || "Not recorded"}</p>
                {onOpenComplaints && (
                  <button
                    type="button"
                    onClick={() => onOpenComplaints(complaint.hotspot)}
                  >
                    View nearby complaints
                  </button>
                )}
              </div>
            </Popup>
          </CircleMarker>
        ))}
      </MapContainer>
      {complaintPoints.length === 0 && (
        <div className="problem-hotspot-map-empty" role="status">
          {emptyMessage}
        </div>
      )}
    </div>
  );
}

export default ProblemHotspotMap;
