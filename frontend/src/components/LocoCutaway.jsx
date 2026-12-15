import { useId } from 'react';

/**
 * Annotated cut-away of an Indian Railways WAP/WAG electric locomotive.
 *
 * The machine room is drawn open so the monitored hardware is actually
 * visible — transformer, radiator bank and blower, nose-suspended traction
 * motor, gear case and the brake rigging on the trailing bogie. Each part is
 * tinted by its live status and joined by a leader arrow to its callout card,
 * which carries the status badge and the computed health percentage.
 *
 * Everything (cards, arrows and artwork) lives in one viewBox so the arrows
 * always land on the part they describe, at any screen width.
 */

const VB_W = 960;
const VB_H = 600;
const CARD_W = 236;
const CARD_H = 74;

const PALETTE = {
  ok: { line: '#16a34a', soft: '#dcfce7', text: '#15803d', part: '#bbf7d0' },
  warn: { line: '#d97706', soft: '#fef3c7', text: '#b45309', part: '#fde68a' },
  crit: { line: '#dc2626', soft: '#fee2e2', text: '#b91c1c', part: '#fecaca' },
  unknown: { line: '#94a3b8', soft: '#f1f5f9', text: '#64748b', part: '#e2e8f0' },
};

const tone = (status) => PALETTE[status] || PALETTE.unknown;

/** Card anchor + the elbow route from the card to the part it points at. */
const GEO = {
  transformer: {
    card: { x: 182, y: 10 },
    route: [
      [300, 84],
      [300, 98],
      [456, 98],
      [456, 240],
    ],
  },
  cooling_system: {
    card: { x: 662, y: 10 },
    route: [
      [780, 84],
      [780, 98],
      [712, 98],
      [712, 256],
    ],
  },
  traction_motor: {
    card: { x: 32, y: 518 },
    route: [
      [150, 518],
      [150, 506],
      [250, 506],
      [250, 450],
    ],
  },
  gearbox: {
    card: { x: 302, y: 518 },
    route: [
      [420, 518],
      [420, 506],
      [348, 506],
      [348, 470],
    ],
  },
  braking_system: {
    card: { x: 642, y: 518 },
    route: [
      [760, 518],
      [760, 506],
      [647, 506],
      [647, 470],
    ],
  },
};

/** Elbow polyline with softened corners. */
function roundedPath(points, r = 13) {
  if (!points || points.length < 2) return '';
  let d = `M ${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const [px, py] = points[i - 1];
    const [cx, cy] = points[i];
    const [nx, ny] = points[i + 1];
    const d1 = Math.hypot(cx - px, cy - py) || 1;
    const d2 = Math.hypot(nx - cx, ny - cy) || 1;
    const rr = Math.min(r, d1 / 2, d2 / 2);
    const ax = (cx - ((cx - px) / d1) * rr).toFixed(1);
    const ay = (cy - ((cy - py) / d1) * rr).toFixed(1);
    const bx = (cx + ((nx - cx) / d2) * rr).toFixed(1);
    const by = (cy + ((ny - cy) / d2) * rr).toFixed(1);
    d += ` L ${ax} ${ay} Q ${cx} ${cy} ${bx} ${by}`;
  }
  const end = points[points.length - 1];
  return `${d} L ${end[0]} ${end[1]}`;
}

/* ---------------------------------------------------------------------- */
/* Static artwork: body shell, bogies, track and the non-monitored kit     */
/* ---------------------------------------------------------------------- */

function LocoShell({ livery, marking }) {
  const wheels = [200, 300, 400, 600, 700, 800];
  const roofInsulators = [250, 268, 400, 418, 520, 538, 640, 658, 780, 798];

  return (
    <g>
      {/* ---- track ---- */}
      <rect x="56" y="486" width="848" height="8" rx="2" fill="#9aa9bb" />
      <rect x="56" y="486" width="848" height="3" rx="1.5" fill="#cbd5e1" />
      <rect x="56" y="494" width="848" height="7" rx="2" fill="#e5e9ef" />

      {/* ---- wheelsets ---- */}
      {wheels.map((cx) => (
        <g key={cx}>
          <circle cx={cx} cy="458" r="28" fill="#1f2937" stroke="#0f172a" strokeWidth="2" />
          <circle cx={cx} cy="458" r="19" fill="none" stroke="#475569" strokeWidth="1.6" />
          <circle cx={cx} cy="458" r="7" fill="#94a3b8" />
        </g>
      ))}

      {/* ---- bogie frames + axle boxes ---- */}
      <rect x="164" y="398" width="272" height="24" rx="7" fill="#44536b" />
      <rect x="564" y="398" width="272" height="24" rx="7" fill="#44536b" />
      {wheels.map((cx) => (
        <rect key={`ab-${cx}`} x={cx - 15} y="408" width="30" height="20" rx="5" fill="#5b6b82" />
      ))}
      {/* primary suspension springs */}
      {wheels.map((cx) => (
        <g key={`sp-${cx}`} stroke="#8e9bb0" strokeWidth="1.6">
          <line x1={cx - 9} y1="400" x2={cx - 9} y2="410" />
          <line x1={cx + 9} y1="400" x2={cx + 9} y2="410" />
        </g>
      ))}

      {/* ---- underframe ---- */}
      <rect x="124" y="372" width="752" height="26" fill="#64748b" />
      <rect x="124" y="372" width="752" height="4" fill="#7c8ba1" />
      <rect x="236" y="378" width="86" height="16" rx="4" fill="#53627a" />
      <rect x="470" y="378" width="104" height="16" rx="4" fill="#53627a" />

      {/* ---- body shell with raked cab noses ---- */}
      <path
        d="M120 372 L120 246 L176 196 L824 196 L880 246 L880 372 Z"
        fill="#f8fafc"
        stroke="#93a3b6"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <rect x="176" y="186" width="648" height="10" rx="3" fill="#c3cfdb" />

      {/* cab glazing */}
      <path d="M134 252 L176 206 L204 206 L204 252 Z" fill="#3e5a79" />
      <path d="M866 252 L824 206 L796 206 L796 252 Z" fill="#3e5a79" />
      <line x1="208" y1="206" x2="208" y2="348" stroke="#cbd5e1" strokeWidth="1.5" />
      <line x1="792" y1="206" x2="792" y2="348" stroke="#cbd5e1" strokeWidth="1.5" />
      <circle cx="134" cy="332" r="7" fill="#fde68a" stroke="#b7791f" strokeWidth="1.2" />
      <circle cx="866" cy="332" r="7" fill="#fde68a" stroke="#b7791f" strokeWidth="1.2" />

      {/* livery band */}
      <rect x="120" y="348" width="760" height="16" fill={livery} />
      <rect x="120" y="364" width="760" height="3" fill="#dbe3ec" />

      {/* ---- body side lettering, under the roof ---- */}
      <text
        x="320"
        y="223"
        textAnchor="middle"
        fontSize="19"
        fontWeight="800"
        letterSpacing="2.4"
        fill="#334155"
      >
        INDIAN RAILWAYS
      </text>
      {marking && (
        <text
          x="648"
          y="222"
          textAnchor="middle"
          fontSize="13"
          fontWeight="700"
          letterSpacing="1.4"
          fill="#7e8da1"
        >
          {marking}
        </text>
      )}

      {/* ---- cut-away opening into the machine room ---- */}
      <rect
        x="212"
        y="232"
        width="576"
        height="112"
        rx="8"
        fill="#eef4fa"
        stroke="#b9c7d8"
        strokeWidth="1.4"
        strokeDasharray="7 5"
      />

      {/* non-monitored kit, for context */}
      <g>
        <rect x="232" y="258" width="118" height="80" rx="5" fill="#dde5ee" stroke="#b6c4d4" strokeWidth="1.3" />
        {[252, 272, 292, 312, 332].map((x) => (
          <line key={x} x1={x} y1="266" x2={x} y2="330" stroke="#c3cedc" strokeWidth="1.4" />
        ))}
        <text x="291" y="252" textAnchor="middle" fontSize="8.5" fontWeight="700" fill="#8494a8" letterSpacing="0.5">
          CONVERTER
        </text>
      </g>
      <g>
        <rect x="536" y="278" width="44" height="60" rx="4" fill="#dde5ee" stroke="#b6c4d4" strokeWidth="1.3" />
        <text x="558" y="273" textAnchor="middle" fontSize="8" fontWeight="700" fill="#8494a8" letterSpacing="0.5">
          AUX
        </text>
      </g>

      {/* ---- roof: insulators, HV bus, pantographs ---- */}
      {roofInsulators.map((x) => (
        <rect key={x} x={x} y="174" width="6" height="13" rx="2" fill="#9aa9bb" />
      ))}
      <g stroke="#3f4d5f" strokeWidth="2.8" fill="none" strokeLinecap="round" strokeLinejoin="round">
        {/* raised pantograph */}
        <path d="M254 184 L300 126 L346 156" />
        <path d="M346 184 L300 126" />
        <path d="M262 120 H346" strokeWidth="4" />
        <path d="M300 126 V120" />
        {/* lowered pantograph */}
        <path d="M572 184 L600 156 L640 172" />
        <path d="M668 184 L640 172" />
        <path d="M578 150 H636" strokeWidth="4" />
      </g>
      <rect x="246" y="180" width="18" height="7" rx="2" fill="#5b6b82" />
      <rect x="338" y="180" width="18" height="7" rx="2" fill="#5b6b82" />
      <rect x="564" y="180" width="18" height="7" rx="2" fill="#5b6b82" />
      <rect x="660" y="180" width="18" height="7" rx="2" fill="#5b6b82" />
    </g>
  );
}

/* ---------------------------------------------------------------------- */
/* Monitored parts — tinted by live status                                 */
/* ---------------------------------------------------------------------- */

const PART_SHAPES = {
  transformer: (c) => (
    <g>
      <rect x="404" y="236" width="12" height="10" rx="2" fill="#9aa9bb" />
      <rect x="498" y="236" width="12" height="10" rx="2" fill="#9aa9bb" />
      <rect
        className="loco-part-shape"
        x="392"
        y="244"
        width="128"
        height="94"
        rx="6"
        fill={c.part}
        stroke={c.line}
        strokeWidth="2"
      />
      {[258, 272, 286, 300].map((y) => (
        <line key={y} x1="400" y1={y} x2="512" y2={y} stroke={c.line} strokeWidth="1.2" opacity="0.5" />
      ))}
      <rect x="406" y="314" width="100" height="18" rx="3" fill="#ffffff" opacity="0.8" />
      <text x="456" y="327" textAnchor="middle" fontSize="9" fontWeight="800" fill={c.text} letterSpacing="0.6">
        TRANSFORMER
      </text>
    </g>
  ),

  cooling_system: (c) => (
    <g>
      {/* radiator core */}
      <rect
        className="loco-part-shape"
        x="596"
        y="246"
        width="84"
        height="92"
        rx="5"
        fill={c.part}
        stroke={c.line}
        strokeWidth="2"
      />
      {[608, 620, 632, 644, 656, 668].map((x) => (
        <line key={x} x1={x} y1="254" x2={x} y2="330" stroke={c.line} strokeWidth="1.4" opacity="0.55" />
      ))}
      {/* duct to the blower */}
      <rect x="680" y="282" width="8" height="18" rx="2" fill={c.line} opacity="0.6" />
      {/* blower housing + impeller */}
      <rect
        className="loco-part-shape"
        x="686"
        y="262"
        width="52"
        height="52"
        rx="8"
        fill={c.part}
        stroke={c.line}
        strokeWidth="2"
      />
      <circle cx="712" cy="288" r="19" fill="#ffffff" opacity="0.85" stroke={c.line} strokeWidth="1.2" />
      <g fill={c.line} opacity="0.85">
        {[0, 90, 180, 270].map((a) => (
          <path
            key={a}
            d="M712 288 L712 271 Q724 274 724 285 Z"
            transform={`rotate(${a} 712 288)`}
          />
        ))}
      </g>
      <circle cx="712" cy="288" r="4.5" fill="#ffffff" stroke={c.line} strokeWidth="1.6" />
    </g>
  ),

  traction_motor: (c) => (
    <g>
      {/* motor cable from the machine room */}
      <path d="M250 370 L250 396" stroke={c.line} strokeWidth="2.4" opacity="0.6" fill="none" />
      <circle
        className="loco-part-shape"
        cx="250"
        cy="420"
        r="25"
        fill={c.part}
        stroke={c.line}
        strokeWidth="2.2"
      />
      {/* cooling ribs */}
      <g stroke={c.line} strokeWidth="1.5" opacity="0.65">
        <line x1="234" y1="405" x2="234" y2="435" />
        <line x1="242" y1="400" x2="242" y2="440" />
        <line x1="258" y1="400" x2="258" y2="440" />
        <line x1="266" y1="405" x2="266" y2="435" />
      </g>
      <circle cx="250" cy="420" r="8" fill="#ffffff" opacity="0.85" stroke={c.line} strokeWidth="1.4" />
      {/* pinion shaft into the gear case */}
      <rect x="272" y="416" width="16" height="9" rx="2" fill={c.line} opacity="0.75" />
    </g>
  ),

  gearbox: (c) => (
    <g>
      {/* gear case: bolted to the motor at one end, over the axle at the other */}
      <path
        className="loco-part-shape"
        d="M266 402 L310 402 L342 440 L342 450 Q342 460 330 460 L286 460 Q270 460 266 448 Z"
        fill={c.part}
        stroke={c.line}
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      {/* pinion driven by the motor shaft */}
      <circle cx="280" cy="424" r="10" fill="#ffffff" opacity="0.9" stroke={c.line} strokeWidth="1.5" />
      <g stroke={c.line} strokeWidth="1.5">
        {[0, 60, 120, 180, 240, 300].map((a) => {
          const rad = (a * Math.PI) / 180;
          return (
            <line
              key={a}
              x1={280 + Math.cos(rad) * 7}
              y1={424 + Math.sin(rad) * 7}
              x2={280 + Math.cos(rad) * 12}
              y2={424 + Math.sin(rad) * 12}
            />
          );
        })}
      </g>
      {/* bull gear sitting on the driven axle */}
      <circle cx="306" cy="438" r="14" fill="#ffffff" opacity="0.9" stroke={c.line} strokeWidth="1.5" />
      <g stroke={c.line} strokeWidth="1.5">
        {[10, 50, 90, 130, 170, 210, 250, 290, 330].map((a) => {
          const rad = (a * Math.PI) / 180;
          return (
            <line
              key={a}
              x1={306 + Math.cos(rad) * 11}
              y1={438 + Math.sin(rad) * 11}
              x2={306 + Math.cos(rad) * 17}
              y2={438 + Math.sin(rad) * 17}
            />
          );
        })}
      </g>
      <circle cx="306" cy="438" r="4" fill={c.line} />
    </g>
  ),

  braking_system: (c) => (
    <g>
      {/* main air reservoir slung under the frame */}
      <rect
        className="loco-part-shape"
        x="600"
        y="376"
        width="66"
        height="18"
        rx="9"
        fill={c.part}
        stroke={c.line}
        strokeWidth="1.8"
      />
      <line x1="612" y1="378" x2="612" y2="392" stroke={c.line} strokeWidth="1.2" opacity="0.6" />
      <line x1="654" y1="378" x2="654" y2="392" stroke={c.line} strokeWidth="1.2" opacity="0.6" />
      {/* brake pipe down into the bogie */}
      <path d="M640 394 L640 426" stroke={c.line} strokeWidth="2.4" fill="none" />
      {/* brake cylinder between the wheelsets */}
      <rect
        className="loco-part-shape"
        x="630"
        y="424"
        width="36"
        height="38"
        rx="9"
        fill={c.part}
        stroke={c.line}
        strokeWidth="2"
      />
      <line x1="630" y1="434" x2="666" y2="434" stroke={c.line} strokeWidth="1.3" opacity="0.6" />
      {/* piston rod + tread brake shoe against the wheel */}
      <rect x="666" y="439" width="10" height="8" rx="2" fill={c.line} opacity="0.8" />
      <path
        className="loco-part-shape"
        d="M674 438 Q686 458 674 476 L668 474 Q679 458 668 440 Z"
        fill={c.part}
        stroke={c.line}
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
    </g>
  ),
};

/** Where the little status dot sits on each part. */
const PART_DOT = {
  transformer: [520, 244],
  cooling_system: [738, 262],
  traction_motor: [268, 400],
  gearbox: [342, 440],
  braking_system: [666, 376],
};

/* ---------------------------------------------------------------------- */

function CalloutCard({ part, uid, onSelect }) {
  const geo = GEO[part.key];
  if (!geo) return null;
  const c = tone(part.status);
  const { x, y } = geo.card;
  const hasHealth = typeof part.health === 'number';
  const barW = 94;

  return (
    <g
      className={`loco-hit ${part.active ? 'is-active' : ''}`}
      role="button"
      tabIndex={0}
      aria-pressed={part.active}
      aria-label={`${part.label}: ${part.statusLabel}${hasHealth ? `, ${part.health} percent health` : ''}`}
      onClick={() => onSelect?.(part.key)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect?.(part.key);
        }
      }}
    >
      <rect
        className="loco-card-box"
        x={x}
        y={y}
        width={CARD_W}
        height={CARD_H}
        rx="12"
        fill="#ffffff"
        stroke={part.active ? '#0e294b' : '#dbe3ec'}
        strokeWidth={part.active ? 2.4 : 1.4}
        filter={`url(#${uid}-card-shadow)`}
      />
      <rect x={x + 8} y={y + 12} width="5" height={CARD_H - 24} rx="2.5" fill={c.line} />

      <text x={x + 24} y={y + 26} fontSize="15" fontWeight="800" fill="#0f172a">
        {part.label}
      </text>

      <rect x={x + CARD_W - 78} y={y + 11} width="64" height="20" rx="10" fill={c.soft} />
      <circle cx={x + CARD_W - 66} cy={y + 21} r="3.2" fill={c.text} />
      <text
        x={x + CARD_W - 58}
        y={y + 25}
        fontSize="10.5"
        fontWeight="800"
        letterSpacing="0.4"
        fill={c.text}
      >
        {part.statusLabel}
      </text>

      <text x={x + 24} y={y + 59} fontSize="21" fontWeight="800" fill={c.text}>
        {hasHealth ? `${part.health}%` : '—'}
      </text>
      {/* the number is 1-3 digits wide, so the label follows it */}
      <text
        x={x + 32 + (hasHealth ? String(part.health).length * 12.6 + 14 : 20)}
        y={y + 58}
        fontSize="9"
        fontWeight="700"
        letterSpacing="0.7"
        fill="#94a3b8"
      >
        HEALTH
      </text>

      <rect x={x + CARD_W - 110} y={y + 47} width={barW} height="8" rx="4" fill="#e8eef5" />
      {hasHealth && (
        <rect
          x={x + CARD_W - 110}
          y={y + 47}
          width={Math.max(4, (barW * part.health) / 100)}
          height="8"
          rx="4"
          fill={c.line}
        />
      )}
    </g>
  );
}

export default function LocoCutaway({
  parts = [],
  onSelect,
  livery = '#c92a2a',
  marking = '',
  title = 'Locomotive cut-away',
}) {
  const rawId = useId();
  const uid = `loco-${rawId.replace(/[^a-zA-Z0-9]/g, '')}`;

  return (
    <svg
      className="loco-cutaway"
      viewBox={`0 0 ${VB_W} ${VB_H}`}
      role="group"
      aria-label={title}
      fontFamily="Inter, system-ui, sans-serif"
    >
      <defs>
        <filter id={`${uid}-card-shadow`} x="-20%" y="-30%" width="140%" height="180%">
          <feDropShadow dx="0" dy="2" stdDeviation="3" floodColor="#0f172a" floodOpacity="0.1" />
        </filter>
        {Object.entries(PALETTE).map(([key, c]) => (
          <marker
            key={key}
            id={`${uid}-arrow-${key}`}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="6.5"
            markerHeight="6.5"
            orient="auto-start-reverse"
            markerUnits="strokeWidth"
          >
            <path d="M0 0.6 L10 5 L0 9.4 Z" fill={c.line} />
          </marker>
        ))}
      </defs>

      <LocoShell livery={livery} marking={marking} />

      {/* monitored hardware, tinted live */}
      {parts.map((part) => {
        const shape = PART_SHAPES[part.key];
        if (!shape) return null;
        const c = tone(part.status);
        const dot = PART_DOT[part.key];
        return (
          <g
            key={`part-${part.key}`}
            className={`loco-hit loco-part ${part.active ? 'is-active' : ''}`}
            aria-hidden="true"
            onClick={() => onSelect?.(part.key)}
          >
            {shape(c)}
            {dot && (
              <>
                <circle cx={dot[0]} cy={dot[1]} r="6" fill="#ffffff" />
                <circle className={`loco-part-dot ${part.status}`} cx={dot[0]} cy={dot[1]} r="4.2" fill={c.line} />
              </>
            )}
          </g>
        );
      })}

      {/* leader arrows: white halo underneath keeps them readable over the art */}
      {parts.map((part) => {
        const geo = GEO[part.key];
        if (!geo) return null;
        const c = tone(part.status);
        const d = roundedPath(geo.route);
        const [sx, sy] = geo.route[0];
        return (
          <g key={`lead-${part.key}`} className={part.active ? 'loco-lead is-active' : 'loco-lead'}>
            <path d={d} fill="none" stroke="#ffffff" strokeWidth="7" strokeLinecap="round" strokeLinejoin="round" />
            <path
              d={d}
              fill="none"
              stroke={c.line}
              strokeWidth={part.active ? 2.8 : 2}
              strokeLinecap="round"
              strokeLinejoin="round"
              markerEnd={`url(#${uid}-arrow-${PALETTE[part.status] ? part.status : 'unknown'})`}
            />
            <circle cx={sx} cy={sy} r="3.6" fill="#ffffff" stroke={c.line} strokeWidth="2" />
          </g>
        );
      })}

      {parts.map((part) => (
        <CalloutCard key={`card-${part.key}`} part={part} uid={uid} onSelect={onSelect} />
      ))}
    </svg>
  );
}
