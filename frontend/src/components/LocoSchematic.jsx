import { ArrowRight } from 'lucide-react';
import LocoArt from './LocoArt';
import { locoPostingLabel } from '../lib/fleet';

const SUBSYSTEM_SLOTS = [
  { key: 'traction_motor', short: 'Traction Motor', pos: 'top-left' },
  { key: 'transformer', short: 'Transformer', pos: 'top-mid' },
  { key: 'cooling_system', short: 'Cooling System', pos: 'top-right' },
  { key: 'gearbox', short: 'Gearbox', pos: 'bottom-left' },
  { key: 'braking_system', short: 'Braking System', pos: 'bottom-right' },
];

function statusTag(status) {
  if (status === 'CRITICAL') return { label: 'CRIT', cls: 'crit' };
  if (status === 'WARNING') return { label: 'WARN', cls: 'warn' };
  if (status === 'UNKNOWN' || !status) return { label: 'N/A', cls: 'unknown' };
  return { label: 'OK', cls: 'ok' };
}

/**
 * Clickable locomotive diagnostics card. Shows each of the five subsystems
 * around a schematic of the loco, colour-coded by live status.
 */
export default function LocoSchematic({ loco, config, onInspect, compact = false, activeKey = null }) {
  const register = config?.parameterRegister || {};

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

      <div className="loco-diagram">
        {SUBSYSTEM_SLOTS.map((slot) => {
          const sub = loco.subsystems?.[slot.key];
          const tag = statusTag(sub?.status);
          return (
            <button
              key={slot.key}
              type="button"
              className={`loco-callout pos-${slot.pos} ${tag.cls} ${activeKey === slot.key ? 'active' : ''}`}
              aria-pressed={activeKey === slot.key}
              onClick={() => onInspect?.(loco, slot.key)}
              title={`${register[slot.key]?.label || slot.short}: ${sub?.status || 'No data'}`}
            >
              <span className="loco-callout-name">{slot.short}</span>
              <span className={`loco-callout-tag ${tag.cls}`}>
                <span className="loco-dot" />
                {tag.label}
              </span>
            </button>
          );
        })}

        <LocoArt />
      </div>
    </div>
  );
}
