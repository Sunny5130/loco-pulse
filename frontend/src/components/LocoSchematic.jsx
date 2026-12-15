import { ArrowRight } from 'lucide-react';
import LocoCutaway from './LocoCutaway';
import { rollUpHealth, subsystemHealth } from '../lib/telemetry';
import { locoPostingLabel } from '../lib/fleet';

const SUBSYSTEM_SLOTS = [
  { key: 'traction_motor', short: 'Traction Motor' },
  { key: 'transformer', short: 'Transformer' },
  { key: 'cooling_system', short: 'Cooling System' },
  { key: 'gearbox', short: 'Gearbox' },
  { key: 'braking_system', short: 'Braking System' },
];

function statusTag(status) {
  if (status === 'CRITICAL') return { label: 'CRIT', cls: 'crit' };
  if (status === 'WARNING') return { label: 'WARN', cls: 'warn' };
  if (status === 'UNKNOWN' || !status) return { label: 'N/A', cls: 'unknown' };
  return { label: 'OK', cls: 'ok' };
}

/** Fleet-wide verdict for the whole machine: the worst subsystem wins. */
function overallTag(parts) {
  if (parts.some((p) => p.rawStatus === 'CRITICAL')) return { label: 'CRITICAL', cls: 'crit' };
  if (parts.some((p) => p.rawStatus === 'WARNING')) return { label: 'NEEDS ATTENTION', cls: 'warn' };
  if (parts.every((p) => p.rawStatus === 'UNKNOWN')) return { label: 'NO DATA', cls: 'unknown' };
  return { label: 'HEALTHY', cls: 'ok' };
}

/**
 * Clickable locomotive diagnostics card. The loco is drawn as a cut-away so
 * the monitored hardware is visible, with an arrow from every subsystem
 * callout to the part it actually sits on, plus that part's health score.
 */
export default function LocoSchematic({ loco, config, onInspect, compact = false, activeKey = null }) {
  const register = config?.parameterRegister || {};

  const parts = SUBSYSTEM_SLOTS.map((slot) => {
    const sub = loco.subsystems?.[slot.key];
    const tag = statusTag(sub?.status);
    return {
      key: slot.key,
      label: register[slot.key]?.label || slot.short,
      status: tag.cls,
      statusLabel: tag.label,
      rawStatus: sub?.status || 'UNKNOWN',
      health: subsystemHealth(register[slot.key], sub || {}),
      active: activeKey === slot.key,
    };
  });

  const overallHealth = rollUpHealth(parts.map((p) => p.health));
  const overall = overallTag(parts);

  return (
    <div className={`loco-schematic ${compact ? 'compact' : ''}`}>
      <div className="loco-schematic-head">
        <div>
          <div className="loco-schematic-title">
            Loco Diagnostics — {loco.name || loco.nodeId}
          </div>
          <div className="loco-schematic-sub">
            {loco.nodeId} · {locoPostingLabel(loco) || loco.currentLocation || loco.nearestDepot}
          </div>
        </div>
        {onInspect && (
          <button type="button" className="loco-inspect-btn" onClick={() => onInspect(loco)}>
            Inspect <ArrowRight size={14} />
          </button>
        )}
      </div>

      {/* Whole-machine roll-up: worst subsystem carries the score. */}
      <div className={`loco-health-strip ${overall.cls}`}>
        <div className="loco-health-score">
          <span className="loco-health-num">
            {typeof overallHealth === 'number' ? `${overallHealth}%` : '—'}
          </span>
          <span className="loco-health-label">Overall train health</span>
        </div>

      </div>

      <div className="loco-diagram">
        <div className="loco-diagram-scroll">
          {/* marking is the body-side number: "WAP-7 37119 (Node 5)" → "WAP-7 37119" */}
          <LocoCutaway
            parts={parts}
            onSelect={(key) => onInspect?.(loco, key)}
            marking={(loco.name || loco.nodeId || '').replace(/\s*\(.*$/, '').slice(0, 14)}
            title={`${loco.name || loco.nodeId} cut-away diagnostics`}
          />
        </div>

        {/* Tap targets for narrow screens, where the drawn cards get small. */}
        <div className="loco-callout-list">
          {parts.map((part) => (
            <button
              key={part.key}
              type="button"
              className={`loco-callout ${part.status} ${part.active ? 'active' : ''}`}
              aria-pressed={part.active}
              onClick={() => onInspect?.(loco, part.key)}
              title={`${part.label}: ${part.rawStatus}`}
            >
              <span className="loco-callout-name">{part.label}</span>
              <span className="loco-callout-health">
                {typeof part.health === 'number' ? `${part.health}%` : '—'}
              </span>
              <span className={`loco-callout-tag ${part.status}`}>
                <span className="loco-dot" />
                {part.statusLabel}
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
