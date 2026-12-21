import { useEffect, useMemo, useRef, useState } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { ZoomIn, ZoomOut, Train, Maximize2, Minimize2 } from 'lucide-react';
import { TRAIN_ROUTES, routePath, routeStops } from '../lib/trainRoutes';
import { INDIA_RINGS } from '../lib/indiaBorder';

/**
 * The fleet's standing workings drawn on real imagery rather than a sketch of
 * the country: satellite tiles with a place-name overlay, so a route can be
 * followed down to the yard it starts in. Tiles are fetched from Esri's public
 * basemap service — no key, and nothing about the fleet leaves the browser,
 * since only tile coordinates are requested.
 */

const BASEMAP = {
  url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
  attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
  maxZoom: 18,
  /** Imagery alone has no names on it, so roads and places go on top. */
  overlay:
    'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
};

/** Leaflet wants [lat, lon]; the boundary is stored [lon, lat]. */
const INDIA_LATLNGS = INDIA_RINGS.map((ring) => ring.map(([lon, lat]) => [lat, lon]));

/**
 * The map is a map of India, so everything beyond the border is covered: one
 * polygon over the world with the country punched out of it as holes. Leaflet
 * fills with the even-odd rule, so each ring left inside stays clear.
 */
const WORLD_RING = [
  [-89, -179.9],
  [-89, 179.9],
  [89, 179.9],
  [89, -179.9],
];

/** India's extent, which the view is kept inside. */
const INDIA_BOUNDS = [
  [6.5, 67.5],
  [37.5, 98],
];

/** Status colours match the fleet cards, so one legend reads across both. */
const STATUS_COLOR = {
  NORMAL: '#22c55e',
  WARNING: '#f59e0b',
  CRITICAL: '#ef4444',
  UNKNOWN: '#94a3b8',
};

function worstStatus(loco) {
  const subs = Object.values(loco?.subsystems || {});
  if (subs.some((s) => s?.status === 'CRITICAL')) return 'CRITICAL';
  if (subs.some((s) => s?.status === 'WARNING')) return 'WARNING';
  if (subs.some((s) => s?.status === 'UNKNOWN')) return 'UNKNOWN';
  return 'NORMAL';
}

/**
 * A locomotive in side view, nose to the right. It is never rotated — a train
 * tipped on its side reads as a mistake — so when the working runs westwards
 * the whole badge is mirrored and the nose points the other way instead.
 */
function trainBadge(color, headingWest) {
  return `
    <div class="route-train" style="--route-color:${color}; transform: scaleX(${headingWest ? -1 : 1})">
      <svg viewBox="0 0 26 20" aria-hidden="true">
        <rect x="2" y="3" width="15" height="11" rx="2.5" />
        <path d="M17 3 h2.4 L23.5 8.6 V14 H17 Z" />
        <rect class="win" x="4.3" y="5.4" width="4.2" height="3.6" rx="1" />
        <rect class="win" x="10" y="5.4" width="4.2" height="3.6" rx="1" />
        <rect class="win" x="18.6" y="6.2" width="3.2" height="3.2" rx="0.8" />
        <circle class="wheel" cx="7" cy="16.2" r="1.9" />
        <circle class="wheel" cx="14.5" cy="16.2" r="1.9" />
        <circle class="wheel" cx="20.5" cy="16.2" r="1.9" />
      </svg>
    </div>`;
}

/** Point on a path at a given fraction of its length, and the way it is going. */
function pointAlong(latlngs, fraction) {
  const legs = [];
  let total = 0;
  for (let i = 0; i < latlngs.length - 1; i += 1) {
    const d = Math.hypot(latlngs[i + 1][0] - latlngs[i][0], latlngs[i + 1][1] - latlngs[i][1]);
    legs.push(d);
    total += d;
  }
  if (total === 0) return { point: latlngs[0], headingWest: false };

  let walked = 0;
  const target = total * fraction;
  for (let i = 0; i < legs.length; i += 1) {
    if (walked + legs[i] >= target) {
      const t = legs[i] === 0 ? 0 : (target - walked) / legs[i];
      const a = latlngs[i];
      const b = latlngs[i + 1];
      return {
        point: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
        headingWest: b[1] < a[1],
      };
    }
    walked += legs[i];
  }
  const last = latlngs[latlngs.length - 1];
  const prev = latlngs[latlngs.length - 2];
  return { point: last, headingWest: last[1] < prev[1] };
}

export default function IndiaRouteMap({ locomotives = [], height = 300 }) {
  const containerRef = useRef(null);
  const cardRef = useRef(null);
  const mapRef = useRef(null);
  const routeLayerRef = useRef(null);
  const [activeNode, setActiveNode] = useState(null);
  const [expanded, setExpanded] = useState(false);
  /**
   * The dashboard animates its cards in, and that animation leaves a transform
   * on an ancestor — which makes `position: fixed` resolve against the card's
   * own column instead of the viewport, so an overlay would only ever fill part
   * of the page. The Fullscreen API has no such problem, so it is the way the
   * map opens out; the fixed overlay is kept only for browsers that refuse it.
   */
  const [nativeFullscreen, setNativeFullscreen] = useState(false);

  function toggleExpanded() {
    const el = cardRef.current;
    if (document.fullscreenElement) {
      document.exitFullscreen?.();
      return;
    }
    if (expanded) {
      setExpanded(false);
      return;
    }
    const request = el?.requestFullscreen?.();
    if (request?.catch) request.catch(() => setExpanded(true));
    else if (!request) setExpanded(true);
  }

  useEffect(() => {
    const onChange = () => {
      const isFull = Boolean(document.fullscreenElement);
      setNativeFullscreen(isFull);
      setExpanded(isFull);
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  const locoByNode = useMemo(() => {
    const map = new Map();
    for (const l of locomotives) map.set(l.nodeId, l);
    return map;
  }, [locomotives]);

  const routes = useMemo(
    () =>
      Object.entries(TRAIN_ROUTES)
        .map(([nodeId, route]) => {
          const stops = routeStops(route);
          const loco = locoByNode.get(nodeId);
          const status = loco ? worstStatus(loco) : 'UNKNOWN';
          return {
            nodeId,
            route,
            stops,
            status,
            color: STATUS_COLOR[status],
            locoName: loco?.name || '',
            // Leaflet wants [lat, lon]; the table stores [lon, lat].
            latlngs: routePath(route).map(([lon, lat]) => [lat, lon]),
          };
        })
        .filter((r) => r.latlngs.length >= 2),
    [locoByNode]
  );

  // Create the map once; tearing it down and rebuilding on every telemetry
  // poll would throw the Board's pan and zoom away every few seconds.
  useEffect(() => {
    if (mapRef.current || !containerRef.current) return;
    const map = L.map(containerRef.current, {
      center: [22.8, 80],
      zoom: 5,
      maxZoom: 18,
      zoomControl: false,
      attributionControl: true,
      scrollWheelZoom: true,
      // The Board cannot wander off to another country: the view is pinned to
      // India, and zooming out stops where the country fills the frame.
      maxBounds: L.latLngBounds(INDIA_BOUNDS).pad(0.08),
      maxBoundsViscosity: 1,
    });
    L.control.zoom({ position: 'topright' }).addTo(map);
    L.control.scale({ imperial: false, position: 'bottomleft' }).addTo(map);
    map.fitBounds(INDIA_BOUNDS);
    map.setMinZoom(map.getZoom());
    mapRef.current = map;

    L.tileLayer(BASEMAP.url, { attribution: BASEMAP.attribution, maxZoom: BASEMAP.maxZoom }).addTo(map);
    L.tileLayer(BASEMAP.overlay, { maxZoom: BASEMAP.maxZoom }).addTo(map);

    // Everything outside the border is masked off, with the border itself
    // drawn over the seam so the coastline stays crisp.
    L.polygon([WORLD_RING, ...INDIA_LATLNGS], {
      color: 'transparent',
      weight: 0,
      fillColor: '#0b1220',
      fillOpacity: 0.97,
      interactive: false,
    }).addTo(map);

    L.polygon(INDIA_LATLNGS, {
      color: '#e2e8f0',
      weight: 1.4,
      opacity: 0.9,
      fill: false,
      interactive: false,
    }).addTo(map);
    // Added last, so the workings are never painted over by the tiles.
    routeLayerRef.current = L.featureGroup().addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      routeLayerRef.current = null;
    };
  }, []);

  // The card changes size when it is opened out, and Leaflet only knows that
  // if it is told; without this the tiles come back cropped to the old box.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return undefined;
    const timer = setTimeout(() => {
      map.invalidateSize();
      map.fitBounds(activeNode ? map.getBounds() : INDIA_BOUNDS);
      if (!activeNode) map.setMinZoom(map.getZoom());
    }, 260);
    return () => clearTimeout(timer);
  }, [expanded]); // eslint-disable-line react-hooks/exhaustive-deps

  // The card stretches to whatever height the band settles on, so the map box
  // can change size without the window ever resizing. Leaflet has to be told.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => mapRef.current?.invalidateSize());
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Escape closes the fallback overlay; in native full screen the browser
  // already handles it.
  useEffect(() => {
    if (!expanded || nativeFullscreen) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setExpanded(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [expanded, nativeFullscreen]);

  // Redraw the workings whenever a route's health changes or one is picked.
  useEffect(() => {
    const map = mapRef.current;
    const layer = routeLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();

    for (const r of routes) {
      const dimmed = activeNode && activeNode !== r.nodeId;
      const isActive = activeNode === r.nodeId;
      const weight = isActive ? 6 : 4;

      // A dark casing under the line keeps it readable over bright imagery.
      L.polyline(r.latlngs, {
        color: '#0f172a',
        weight: weight + 3,
        opacity: dimmed ? 0.15 : 0.55,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(layer);

      const line = L.polyline(r.latlngs, {
        color: r.color,
        weight,
        opacity: dimmed ? 0.3 : 1,
        lineCap: 'round',
        lineJoin: 'round',
      }).addTo(layer);

      line.bindTooltip(
        `<strong>${r.route.trainNumber} ${r.route.trainName}</strong><br/>${r.route.originStation} → ${r.route.destinationStation}${
          r.route.viaStations ? `<br/>via ${r.route.viaStations}` : ''
        }`,
        { sticky: true }
      );
      line.on('click', () => setActiveNode((prev) => (prev === r.nodeId ? null : r.nodeId)));

      // One train per working, halfway along its run and facing the way it
      // goes, so direction is read off the map rather than a legend.
      if (!dimmed) {
        const { point, headingWest } = pointAlong(r.latlngs, 0.5);
        L.marker(point, {
          interactive: false,
          zIndexOffset: 500,
          icon: L.divIcon({
            className: 'route-train-icon',
            html: trainBadge(r.color, headingWest),
            iconSize: [30, 24],
            iconAnchor: [15, 12],
          }),
        }).addTo(layer);
      }

      // Stations
      r.stops.forEach((stop, idx) => {
        const isEnd = idx === 0 || idx === r.stops.length - 1;
        const latlng = [stop.coords[1], stop.coords[0]];
        L.circleMarker(latlng, {
          radius: isEnd ? 6 : 4.5,
          color: '#ffffff',
          weight: 2,
          fillColor: isEnd ? r.color : '#0f172a',
          fillOpacity: dimmed ? 0.35 : 1,
        })
          .addTo(layer)
          .bindTooltip(stop.name, {
            permanent: true,
            direction: 'right',
            offset: [7, 0],
            className: 'station-label',
          });
      });
    }
  }, [routes, activeNode]);

  // Frame the picked working, or the whole network when nothing is picked.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || routes.length === 0) return;
    const picked = routes.find((r) => r.nodeId === activeNode);
    // With nothing picked the whole country is shown, not just the corner the
    // workings happen to run through.
    const bounds = picked ? L.latLngBounds(picked.latlngs).pad(0.3) : L.latLngBounds(INDIA_BOUNDS);
    map.flyToBounds(bounds, { duration: 0.6, maxZoom: picked ? 9 : 18 });
  }, [routes.length, activeNode]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = routes.find((r) => r.nodeId === activeNode) || null;

  return (
    <>
      {expanded && !nativeFullscreen && (
        <div className="route-map-backdrop" onClick={() => setExpanded(false)} />
      )}
      <div
        ref={cardRef}
        className={`card route-map-card ${expanded && !nativeFullscreen ? 'is-expanded' : ''}`}
      >
        <div className="route-map-head">
          <div>
            <h3 style={{ margin: 0, color: 'var(--navy)', fontSize: '1rem', display: 'flex', alignItems: 'center', gap: 7 }}>
              <Train size={16} /> All-India Route Map
            </h3>
          </div>

          <div style={{ display: 'flex', gap: 5, alignItems: 'center' }}>
            <button type="button" className="btn btn-outline btn-sm" title="Zoom out" onClick={() => mapRef.current?.zoomOut()}>
              <ZoomOut size={14} />
            </button>
            <button type="button" className="btn btn-outline btn-sm" title="Zoom in" onClick={() => mapRef.current?.zoomIn()}>
              <ZoomIn size={14} />
            </button>
            <button
              type="button"
              className={`btn btn-sm ${expanded ? 'btn-primary' : 'btn-outline'}`}
              title={expanded ? 'Close the full-screen map (Esc)' : 'Open the map full screen'}
              onClick={toggleExpanded}
            >
              {expanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
            </button>
          </div>
        </div>

        <div
          ref={containerRef}
          className="route-map-canvas"
          style={expanded ? { height: '100%' } : { minHeight: height }}
        />

        {active && (
          <div style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
            Following <strong style={{ color: 'var(--navy)' }}>{active.route.trainNumber} {active.route.trainName}</strong>
            {active.locoName ? ` — hauled by ${active.locoName}` : ''}.
          </div>
        )}
      </div>
    </>
  );
}
