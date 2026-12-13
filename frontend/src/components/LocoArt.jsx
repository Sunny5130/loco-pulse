/**
 * Side view of an Indian Railways WAP-class electric locomotive.
 * Used full size inside the diagnostics schematic and as a small thumbnail in
 * the fleet overview list, so everything is drawn in one viewBox and scaled.
 */
export default function LocoArt({ className = 'loco-art', livery = '#c92a2a', title = 'Electric locomotive' }) {
  const louvres = [118, 142, 166, 314, 338, 362];

  return (
    <svg className={className} viewBox="0 0 480 190" role="img" aria-label={title}>
      {/* ---- Pantographs ---- */}
      {/* raised scissor pantograph */}
      <g stroke="#3f4d5f" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M146 52 L176 20 L206 40" />
        <path d="M206 52 L176 20" />
        <path d="M150 14 H206" strokeWidth="3.4" />
        <path d="M176 20 L176 14" />
      </g>
      <rect x="140" y="48" width="14" height="6" rx="2" fill="#5b6b82" />
      <rect x="200" y="48" width="14" height="6" rx="2" fill="#5b6b82" />

      {/* lowered pantograph */}
      <g stroke="#3f4d5f" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <path d="M288 52 L312 34 L336 46" />
        <path d="M336 52 L312 34" />
        <path d="M292 30 H334" strokeWidth="3.4" />
      </g>
      <rect x="282" y="48" width="14" height="6" rx="2" fill="#5b6b82" />
      <rect x="330" y="48" width="14" height="6" rx="2" fill="#5b6b82" />

      {/* roof insulators + equipment blocks */}
      {[112, 124, 252, 264, 386, 398].map((x) => (
        <rect key={x} x={x} y="44" width="5" height="11" rx="1.5" fill="#9aa9bb" />
      ))}
      <rect x="218" y="40" width="54" height="15" rx="3" fill="#c0cbd8" stroke="#9aa9bb" strokeWidth="1.5" />

      {/* ---- Body shell with raked cab fronts ---- */}
      <path
        d="M30 130 L30 80 L62 54 L418 54 L450 80 L450 130 Z"
        fill="#f7fafc"
        stroke="#93a3b6"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {/* roof cap */}
      <path d="M60 54 L420 54 L420 62 L60 62 Z" fill="#ccd6e0" />

      {/* window band across the machine room */}
      <rect x="84" y="72" width="312" height="24" rx="3" fill="#eef3f8" />

      {/* raked cab windshields */}
      <path d="M48 92 L68 70 L84 70 L84 92 Z" fill="#3e5a79" />
      <path d="M432 92 L412 70 L396 70 L396 92 Z" fill="#3e5a79" />
      {/* driver side windows */}
      <rect x="92" y="74" width="30" height="18" rx="3" fill="#3e5a79" />
      <rect x="358" y="74" width="30" height="18" rx="3" fill="#3e5a79" />

      {/* louvre grills */}
      {louvres.map((x) => (
        <g key={x}>
          <rect x={x} y="74" width="20" height="20" rx="2" fill="#e3eaf2" stroke="#c2cedc" strokeWidth="1" />
          {[79, 84, 89].map((y) => (
            <line key={y} x1={x + 3} x2={x + 17} y1={y} y2={y} stroke="#aebdcd" strokeWidth="1.3" />
          ))}
        </g>
      ))}

      <text
        x="240"
        y="90"
        textAnchor="middle"
        fontSize="12"
        fontWeight="800"
        fill="#334155"
        fontFamily="Inter, system-ui, sans-serif"
        letterSpacing="0.8"
      >
        INDIAN RAILWAYS
      </text>

      {/* livery bands */}
      <rect x="30" y="104" width="420" height="12" fill={livery} />
      <rect x="30" y="116" width="420" height="3" fill="#dbe3ec" />

      {/* headlights + horn grille */}
      <circle cx="42" cy="99" r="4" fill="#fde68a" stroke="#b7791f" strokeWidth="1" />
      <circle cx="438" cy="99" r="4" fill="#fde68a" stroke="#b7791f" strokeWidth="1" />

      {/* ---- Underframe & bogies ---- */}
      <rect x="34" y="130" width="412" height="12" rx="3" fill="#64748b" />
      <rect x="74" y="142" width="124" height="14" rx="5" fill="#44536b" />
      <rect x="282" y="142" width="124" height="14" rx="5" fill="#44536b" />
      {[98, 136, 174, 306, 344, 382].map((x) => (
        <g key={x}>
          <circle cx={x} cy="160" r="13" fill="#1f2937" stroke="#0f172a" strokeWidth="2" />
          <circle cx={x} cy="160" r="5" fill="#73839a" />
        </g>
      ))}

      {/* rail */}
      <rect x="16" y="174" width="448" height="4" rx="2" fill="#9aa9bb" />
      <rect x="16" y="178" width="448" height="2" rx="1" fill="#e2e8f0" />
    </svg>
  );
}
