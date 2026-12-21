import { useMemo, useRef, useState } from 'react';
import { ZoomIn, ZoomOut, Maximize2, Train } from 'lucide-react';
import { TRAIN_ROUTES, routeStops } from '../lib/trainRoutes';

/**
 * A schematic map of India carrying the fleet's standing workings. It is drawn
 * from coordinates rather than a tile service, so it works on a closed depot
 * network with no key and no outbound request, and the same projection places
 * both the national outline and every station on a route.
 *
 * The outline is a simplified border — close enough to read the country at a
 * glance, not a survey document.
 */

// Equirectangular projection, which is honest enough over a span this small.
const LON0 = 67;
const LAT0 = 37.6;
const SCALE = 20;
const VIEW_W = 640;
const VIEW_H = 640;

function project([lon, lat]) {
  return [(lon - LON0) * SCALE, (LAT0 - lat) * SCALE];
}

/** Simplified national border, traced clockwise from the Rann of Kutch. */
const INDIA_BORDER = [
  [68.2, 23.9], [68.8, 24.3], [70.5, 25.7], [70.1, 26.5], [71.0, 27.8],
  [72.3, 28.8], [73.4, 29.9], [74.5, 31.0], [75.0, 32.5], [74.0, 34.3],
  [75.5, 35.5], [77.8, 35.5], [78.9, 34.3], [79.2, 32.5], [81.0, 30.3],
  [83.5, 29.2], [85.5, 28.2], [88.0, 27.9], [88.9, 27.3], [89.0, 26.8],
  [90.5, 26.8], [92.0, 27.5], [94.0, 27.5], [96.0, 28.3], [97.4, 28.2],
  [97.0, 27.0], [96.5, 25.5], [95.2, 24.0], [94.1, 23.8], [93.3, 22.5],
  [92.6, 22.0], [92.3, 21.5], [92.0, 23.7], [91.2, 23.0], [89.7, 25.3],
  [88.1, 26.4], [88.0, 24.5], [88.9, 22.0], [87.0, 21.5], [85.0, 19.5],
  [82.3, 17.0], [80.3, 15.8], [80.2, 13.1], [79.8, 10.3], [79.3, 9.2],
  [78.1, 8.4], [77.5, 8.1], [76.5, 9.5], [75.2, 12.0], [74.0, 14.5],
  [73.0, 17.0], [72.8, 19.1], [72.6, 21.0], [72.0, 21.5], [70.0, 20.8],
  [69.0, 22.3], [70.5, 22.8], [68.9, 23.5],
];

const INDIA_PATH = `${INDIA_BORDER.map((p, i) => `${i ? 'L' : 'M'}${project(p).map((n) => n.toFixed(1)).join(' ')}`).join(' ')} Z`;

/** Status colours match the fleet cards, so one legend reads across both. */
const STATUS_COLOR = {
  NORMAL: '#15803d',
  WARNING: '#b45309',
  CRITICAL: '#b91c1c',
  UNKNOWN: '#475569',
};

function worstStatus(loco) {
  const subs = Object.values(loco?.subsystems || {});
  if (subs.some((s) => s?.status === 'CRITICAL')) return 'CRITICAL';
  if (subs.some((s) => s?.status === 'WARNING')) return 'WARNING';
  if (subs.some((s) => s?.status === 'UNKNOWN')) return 'UNKNOWN';
  return 'NORMAL';
}

const MIN_K = 0.7;
const MAX_K = 7;

export default function IndiaRouteMap({ locomotives = [] }) {
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [activeNode, setActiveNode] = useState(null);
  const svgRef = useRef(null);
  const dragRef = useRef(null);

  const locoByNode = useMemo(() => {
    const map = new Map();
    for (const l of locomotives) map.set(l.nodeId, l);
    return map;
  }, [locomotives]);

  const routes = useMemo(
    () =>
      Object.entries(TRAIN_ROUTES).map(([nodeId, route]) => {
        const stops = routeStops(route);
        const loco = locoByNode.get(nodeId);
        const status = loco ? worstStatus(loco) : 'UNKNOWN';
        return {
          nodeId,
          route,
          stops,
          status,
          color: STATUS_COLOR[status],
          points: stops.map((s) => project(s.coords)),
          locoName: loco?.name || '',
        };
      }),
    [locoByNode]
  );

  /** Every station on any route, de-duplicated, so a junction is drawn once. */
  const stations = useMemo(() => {
    const map = new Map();
    for (const r of routes) {
      for (const stop of r.stops) {
        if (!map.has(stop.name)) map.set(stop.name, { name: stop.name, point: project(stop.coords) });
      }
    }
    return [...map.values()];
  }, [routes]);

  function clampK(k) {
    return Math.min(MAX_K, Math.max(MIN_K, k));
  }

  /** Zoom about a fixed point so what is under the cursor stays under it. */
  function zoomAbout(factor, cx = VIEW_W / 2, cy = VIEW_H / 2) {
    setView((v) => {
      const k = clampK(v.k * factor);
      if (k === v.k) return v;
      const ratio = k / v.k;
      return { k, x: cx - (cx - v.x) * ratio, y: cy - (cy - v.y) * ratio };
    });
  }

  /** Client pixels → viewBox units, so wheel and drag track the pointer. */
  function toSvgPoint(evt) {
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return { x: VIEW_W / 2, y: VIEW_H / 2 };
    return {
      x: ((evt.clientX - rect.left) / rect.width) * VIEW_W,
      y: ((evt.clientY - rect.top) / rect.height) * VIEW_H,
    };
  }

  function handleWheel(e) {
    e.preventDefault();
    const p = toSvgPoint(e);
    zoomAbout(e.deltaY < 0 ? 1.18 : 1 / 1.18, p.x, p.y);
  }

  function handlePointerDown(e) {
    const p = toSvgPoint(e);
    dragRef.current = { px: p.x, py: p.y, x: view.x, y: view.y };
    svgRef.current?.setPointerCapture?.(e.pointerId);
  }

  function handlePointerMove(e) {
    const drag = dragRef.current;
    if (!drag) return;
    const p = toSvgPoint(e);
    setView((v) => ({ ...v, x: drag.x + (p.x - drag.px), y: drag.y + (p.y - drag.py) }));
  }

  function handlePointerUp(e) {
    dragRef.current = null;
    svgRef.current?.releasePointerCapture?.(e.pointerId);
  }

  const active = routes.find((r) => r.nodeId === activeNode) || null;

  return (
    <div className="card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <h3 style={{ margin: 0, color: 'var(--navy)', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: 7 }}>
            <Train size={17} /> All-India Route Map
          </h3>
          <div style={{ fontSize: '0.78rem', color: 'var(--muted)', marginTop: 2 }}>
            Arrows show the direction of running. Scroll or drag the map; a route turns bold when picked.
          </div>
        </div>

        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <span className="mono" style={{ fontSize: '0.74rem', color: 'var(--muted)', minWidth: 46, textAlign: 'right' }}>
            {Math.round(view.k * 100)}%
          </span>
          <button type="button" className="btn btn-outline btn-sm" title="Zoom out" onClick={() => zoomAbout(1 / 1.3)}>
            <ZoomOut size={15} />
          </button>
          <button type="button" className="btn btn-outline btn-sm" title="Zoom in" onClick={() => zoomAbout(1.3)}>
            <ZoomIn size={15} />
          </button>
          <button
            type="button"
            className="btn btn-outline btn-sm"
            title="Reset view"
            onClick={() => {
              setView({ x: 0, y: 0, k: 1 });
              setActiveNode(null);
            }}
          >
            <Maximize2 size={15} />
          </button>
        </div>
      </div>

      <div
        style={{
          position: 'relative',
          borderRadius: 12,
          border: '1px solid var(--border)',
          background: 'linear-gradient(180deg, #f8fbff 0%, #eef4fb 100%)',
          overflow: 'hidden',
        }}
      >
        <svg
          ref={svgRef}
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          style={{ width: '100%', height: 'auto', display: 'block', cursor: dragRef.current ? 'grabbing' : 'grab', touchAction: 'none' }}
          onWheel={handleWheel}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerLeave={handlePointerUp}
        >
          <defs>
            {Object.entries(STATUS_COLOR).map(([status, color]) => (
              <marker
                key={status}
                id={`arrow-${status}`}
                viewBox="0 0 10 10"
                refX="8"
                refY="5"
                markerWidth="5"
                markerHeight="5"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill={color} />
              </marker>
            ))}
          </defs>

          <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
            <path d={INDIA_PATH} fill="#dbeafe" stroke="#64748b" strokeWidth={1.4} strokeLinejoin="round" />

            {/* Routes */}
            {routes.map((r) => {
              const isActive = activeNode === r.nodeId;
              const d = r.points.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
              return (
                <g key={r.nodeId} onClick={() => setActiveNode(isActive ? null : r.nodeId)} style={{ cursor: 'pointer' }}>
                  {/* A wide invisible hit area, so a 2px line is still clickable. */}
                  <path d={d} fill="none" stroke="transparent" strokeWidth={10 / view.k} />
                  <path
                    d={d}
                    fill="none"
                    stroke={r.color}
                    strokeWidth={(isActive ? 3.4 : 2) / view.k}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={activeNode && !isActive ? 0.28 : 1}
                    markerMid={`url(#arrow-${r.status})`}
                    markerEnd={`url(#arrow-${r.status})`}
                  />
                </g>
              );
            })}

            {/* Stations */}
            {stations.map((s) => (
              <g key={s.name} transform={`translate(${s.point[0].toFixed(1)} ${s.point[1].toFixed(1)})`}>
                <circle r={3.2 / view.k} fill="#0e294b" stroke="#fff" strokeWidth={1.1 / view.k} />
                <text
                  x={5 / view.k}
                  y={-4 / view.k}
                  fontSize={9 / view.k}
                  fill="#0f172a"
                  style={{ paintOrder: 'stroke', stroke: '#ffffff', strokeWidth: 2.4 / view.k, fontWeight: 600 }}
                >
                  {s.name}
                </text>
              </g>
            ))}
          </g>
        </svg>
      </div>

      {/* Working timetable under the map, clickable to highlight */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        {routes.map((r) => {
          const isActive = activeNode === r.nodeId;
          return (
            <button
              key={r.nodeId}
              type="button"
              onClick={() => setActiveNode(isActive ? null : r.nodeId)}
              style={{
                textAlign: 'left',
                flex: '1 1 230px',
                background: isActive ? '#eff6ff' : '#fff',
                border: `1px solid ${isActive ? 'var(--navy)' : 'var(--border)'}`,
                borderLeft: `4px solid ${r.color}`,
                borderRadius: 10,
                padding: '8px 10px',
                cursor: 'pointer',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <span className="mono" style={{ fontWeight: 800, fontSize: '0.78rem', color: 'var(--navy)' }}>
                  {r.nodeId} · {r.route.trainNumber}
                </span>
                <span className={`status-badge status-${r.status}`}>{r.status}</span>
              </div>
              <div style={{ fontWeight: 700, fontSize: '0.82rem', marginTop: 3 }}>{r.route.trainName}</div>
              <div style={{ fontSize: '0.74rem', color: 'var(--muted)', marginTop: 2 }}>
                {r.route.originStation} → {r.route.destinationStation}
                {r.route.viaStations ? ` (via ${r.route.viaStations})` : ''}
              </div>
            </button>
          );
        })}
      </div>

      {active && (
        <div style={{ fontSize: '0.78rem', color: 'var(--muted)' }}>
          Showing <strong style={{ color: 'var(--navy)' }}>{active.route.trainNumber} {active.route.trainName}</strong>
          {active.locoName ? ` — hauled by ${active.locoName}` : ''}. Click it again to show the whole network.
        </div>
      )}
    </div>
  );
}
