import { ArrowRight, Train } from 'lucide-react';
import LocoArt from './LocoArt';

const SUBSYSTEM_ORDER = [
  ['traction_motor', 'Traction Motor'],
  ['transformer', 'Transformer'],
  ['cooling_system', 'Cooling'],
  ['gearbox', 'Gearbox'],
  ['braking_system', 'Braking'],
];

// Health index weights. UNKNOWN subsystems are left out of the average instead
// of being scored, so a locomotive with no feed is not reported as unhealthy.
const HEALTH_WEIGHT = { NORMAL: 100, WARNING: 60, CRITICAL: 15 };

function shortStatus(status) {
  if (status === 'CRITICAL') return 'CRIT';
  if (status === 'WARNING') return 'WARN';
  if (status === 'UNKNOWN' || !status) return 'N/A';
  return 'OK';
}

function statusClass(status) {
  if (status === 'CRITICAL') return 'crit';
  if (status === 'WARNING') return 'warn';
  if (status === 'UNKNOWN' || !status) return 'unknown';
  return 'ok';
}

function feedLabel(loco) {
  const sources = Object.values(loco.subsystems || {}).map((s) => s?.source);
  const hasAws = sources.includes('AWS_CLOUD');
  if (loco.isPhysicalTractionNode) return hasAws ? 'Physical + Cloud' : 'Physical ESP32';
  if (hasAws) return 'AWS Cloud';
  return 'Simulated';
}

export function summarizeLoco(loco, register = {}) {
  const entries = SUBSYSTEM_ORDER.map(([key, short]) => ({
    key,
    short,
    label: register[key]?.label || short,
    status: loco.subsystems?.[key]?.status || 'UNKNOWN',
  }));

  const scored = entries.filter((e) => HEALTH_WEIGHT[e.status] !== undefined);
  const health = scored.length
    ? Math.round(scored.reduce((sum, e) => sum + HEALTH_WEIGHT[e.status], 0) / scored.length)
    : null;

  const worst = entries.some((e) => e.status === 'CRITICAL')
    ? 'CRITICAL'
    : entries.some((e) => e.status === 'WARNING')
    ? 'WARNING'
    : scored.length === 0
    ? 'UNKNOWN'
    : 'NORMAL';

  const faulty = entries.filter((e) => e.status === 'CRITICAL' || e.status === 'WARNING');
  const noData = entries.filter((e) => e.status === 'UNKNOWN');

  return { entries, health, worst, faulty, noData };
}

function HealthRing({ value, status, size = 46 }) {
  const stroke = 5;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const pct = value === null ? 0 : Math.max(0, Math.min(100, value));
  const color =
    status === 'CRITICAL' ? '#dc3c3d' : status === 'WARNING' ? '#d97706' : value === null ? '#94a3b8' : '#15803d';

  return (
    <svg width={size} height={size} className="fleet-ring" aria-hidden="true">
      <circle cx={size / 2} cy={size / 2} r={radius} fill="none" stroke="#e7e7e7" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke={color}
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={`${(pct / 100) * circumference} ${circumference}`}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text x="50%" y="50%" textAnchor="middle" dominantBaseline="central" fontSize="12" fontWeight="800" fill="#1e293b">
        {value === null ? '—' : `${value}%`}
      </text>
    </svg>
  );
}

/**
 * Combined fleet view: one compact row per locomotive with its health index,
 * worst subsystem state and five status chips. Selecting a row opens that one
 * locomotive's full diagnostics schematic.
 */
export default function FleetOverviewList({ title, locomotives = [], config, onSelect }) {
  const register = config?.parameterRegister || {};
  const rows = locomotives.map((loco) => ({ loco, ...summarizeLoco(loco, register) }));

  const counts = rows.reduce(
    (acc, r) => {
      if (r.worst === 'CRITICAL') acc.crit += 1;
      else if (r.worst === 'WARNING') acc.warn += 1;
      else if (r.worst === 'UNKNOWN') acc.unknown += 1;
      else acc.ok += 1;
      return acc;
    },
    { ok: 0, warn: 0, crit: 0, unknown: 0 }
  );

  return (
    <div className="card animate-in fleet-overview">
      <div className="fleet-overview-head">
        <h3>
          <Train size={19} /> {title} — {locomotives.length}{' '}
          {locomotives.length === 1 ? 'Locomotive' : 'Locomotives'}
        </h3>
      </div>

      <div className="fleet-overview-summary">
        <span className="fleet-sum-item">
          <i className="dot ok" /> {counts.ok} OK
        </span>
        {counts.warn > 0 && (
          <span className="fleet-sum-item">
            <i className="dot warn" /> {counts.warn} WARN
          </span>
        )}
        {counts.crit > 0 && (
          <span className="fleet-sum-item">
            <i className="dot crit" /> {counts.crit} CRITICAL
          </span>
        )}
        {counts.unknown > 0 && (
          <span className="fleet-sum-item">
            <i className="dot unknown" /> {counts.unknown} No data
          </span>
        )}
      </div>

      <div className="fleet-row-list">
        {rows.map(({ loco, entries, health, worst, faulty, noData }) => (
          <div
            key={loco.nodeId}
            className={`fleet-row sev-${statusClass(worst)}`}
            onClick={() => onSelect?.(loco)}
          >
            <div className="fleet-row-main">
              <div className="fleet-row-title">
                <span className="mono">{loco.nodeId}</span>
                <span className="fleet-row-name">{loco.name}</span>
                <span className="fleet-chip-soft">{feedLabel(loco)}</span>
              </div>
              <div className="fleet-row-sub">
                {loco.currentLocation} • {loco.nearestDepot}
              </div>
              <div className="fleet-chips">
                {entries.map((e) => (
                  <span key={e.key} className={`fleet-chip ${statusClass(e.status)}`}>
                    {e.label} <strong>{shortStatus(e.status)}</strong>
                  </span>
                ))}
              </div>
            </div>

            <div className="fleet-row-right">
              <div
                className="fleet-health"
                title="Health index: average of the subsystem states (NORMAL 100, WARNING 60, CRITICAL 15). Subsystems with no data are excluded."
              >
                <HealthRing value={health} status={worst} />
              </div>

              <div className="fleet-row-status">
                <span className={`status-badge status-${worst}`}>{shortStatus(worst)}</span>
                {faulty.length > 0 ? (
                  <span className="fleet-row-fault">{faulty.map((f) => f.label).join(', ')}</span>
                ) : (
                  noData.length > 0 && (
                    <span className="fleet-row-fault">
                      {noData.length} subsystem{noData.length === 1 ? '' : 's'} with no data
                    </span>
                  )
                )}
              </div>

              <LocoArt className="fleet-row-thumb" title={`${loco.name} schematic`} />

              <button
                type="button"
                className="loco-inspect-btn"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelect?.(loco);
                }}
              >
                Inspect <ArrowRight size={14} />
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
