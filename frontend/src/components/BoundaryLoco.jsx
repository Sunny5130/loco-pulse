/**
 * Decorative electric rake that runs a continuous lap around the edge of the
 * auth page, on a thin rail drawn just inside the viewport.
 *
 * The loco and each coach are separate elements riding the same rounded-corner
 * motion path a fixed interval apart, so they round the curves one after the
 * other the way a real train does. Every vehicle is drawn flush to the bottom
 * of its viewBox and nose-right: that bottom edge is the rail contact and +x is
 * the direction of travel, which is what the path's offset-anchor and
 * offset-rotate in index.css expect.
 */

function Wheel({ cx }) {
  return (
    <g className="loco-orbit__wheel">
      <circle cx={cx} cy="69" r="9" fill="#111c2e" stroke="#0a1220" strokeWidth="1.8" />
      <circle cx={cx} cy="69" r="3.4" fill="#73839a" />
      <path
        d={`M${cx - 6} 69 H${cx + 6} M${cx} 63 V75`}
        stroke="#8da0ba"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </g>
  );
}

function Coach({ className }) {
  return (
    <div className={className}>
      <svg className="loco-orbit__svg" viewBox="0 0 108 78">
        <rect
          x="4"
          y="26"
          width="100"
          height="34"
          rx="6"
          fill="url(#locoOrbitCoach)"
          stroke="#8fa6c2"
          strokeWidth="1.4"
        />
        <rect x="10" y="31" width="88" height="13" rx="3" fill="#16324f" opacity="0.85" />
        <rect x="4" y="50" width="100" height="5" fill="#c92a2a" opacity="0.9" />
        <rect x="8" y="60" width="92" height="5" rx="2" fill="#44536b" />
        <rect x="14" y="65" width="26" height="5" rx="2" fill="#35425a" />
        <rect x="70" y="65" width="26" height="5" rx="2" fill="#35425a" />
        {/* couplers at both ends */}
        <rect x="0" y="54" width="5" height="4" rx="1" fill="#64748b" />
        <rect x="103" y="54" width="5" height="4" rx="1" fill="#64748b" />
        <Wheel cx={24} />
        <Wheel cx={84} />
      </svg>
    </div>
  );
}

export default function BoundaryLoco() {
  return (
    <div className="loco-orbit" aria-hidden="true">
      <div className="loco-orbit__track" />

      {/* Gradients live in one hidden svg so every vehicle can reference them. */}
      <svg width="0" height="0" style={{ position: 'absolute' }} aria-hidden="true">
        <defs>
          {/* Light livery: the train runs behind the sign-in card, so it is only
              ever seen against the dark photo background. */}
          <linearGradient id="locoOrbitShell" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f5f9ff" />
            <stop offset="55%" stopColor="#dbe6f5" />
            <stop offset="100%" stopColor="#b2c6e0" />
          </linearGradient>
          <linearGradient id="locoOrbitCoach" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#e6eef9" />
            <stop offset="100%" stopColor="#a9bed8" />
          </linearGradient>
          <linearGradient id="locoOrbitBeam" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor="#fff7d6" stopOpacity="0.92" />
            <stop offset="45%" stopColor="#fde68a" stopOpacity="0.4" />
            <stop offset="100%" stopColor="#fde68a" stopOpacity="0" />
          </linearGradient>
          <radialGradient id="locoOrbitLampGlow">
            <stop offset="0%" stopColor="#fffbeb" stopOpacity="0.95" />
            <stop offset="45%" stopColor="#fde68a" stopOpacity="0.5" />
            <stop offset="100%" stopColor="#fde68a" stopOpacity="0" />
          </radialGradient>
        </defs>
      </svg>

      <div className="loco-orbit__path">
        {/* ---- Locomotive ---- */}
        <div className="loco-orbit__car loco-orbit__car--loco">
          <svg className="loco-orbit__svg" viewBox="0 0 250 78">
            {/* pantograph */}
            <g stroke="#9fb3cb" strokeWidth="2.4" fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d="M56 17 L76 3 L96 13" />
              <path d="M96 17 L76 3" />
              <path d="M62 1 H92" strokeWidth="3" />
            </g>
            <circle className="loco-orbit__spark" cx="77" cy="2" r="3" fill="#bae6fd" />

            {/* shell */}
            <path
              d="M4 60 L4 23 L16 16 L156 16 L180 35 L180 60 Z"
              fill="url(#locoOrbitShell)"
              stroke="#8fa6c2"
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            <path d="M16 16 H156 L163 22 H8 Z" fill="#9fb3cb" />

            {/* machine-room window band + cab glass */}
            <rect x="14" y="28" width="118" height="14" rx="3" fill="#16324f" opacity="0.9" />
            <path d="M146 42 L146 26 L158 26 L172 42 Z" fill="#1d4ed8" opacity="0.72" />

            {/* roof vents + livery band */}
            {[22, 36, 50, 108, 122, 136].map((x) => (
              <rect key={x} x={x} y="22" width="8" height="5" rx="1.5" fill="#c3d0e0" />
            ))}
            <rect x="4" y="47" width="176" height="7" fill="#c92a2a" />
            <rect x="4" y="54" width="176" height="2" fill="#e2e8f0" opacity="0.6" />

            {/* underframe + bogies */}
            <rect x="6" y="60" width="172" height="6" rx="2" fill="#44536b" />
            <rect x="18" y="66" width="62" height="5" rx="2" fill="#35425a" />
            <rect x="106" y="66" width="60" height="5" rx="2" fill="#35425a" />
            <rect x="0" y="54" width="5" height="4" rx="1" fill="#64748b" />
            {[33, 64, 120, 151].map((cx) => (
              <Wheel key={cx} cx={cx} />
            ))}

            {/* headlight, lit */}
            <g className="loco-orbit__beam">
              <polygon points="177,41 248,18 248,64" fill="url(#locoOrbitBeam)" />
              <polygon points="177,41 242,32 242,50" fill="#fff7d6" opacity="0.5" />
            </g>
            <circle cx="175" cy="41" r="13" fill="url(#locoOrbitLampGlow)" className="loco-orbit__lamp-glow" />
            <circle cx="175" cy="41" r="4.2" fill="#fde68a" />
            <circle cx="175" cy="41" r="2.2" fill="#fffdf3" />
            <circle cx="169" cy="56" r="1.9" fill="#fecaca" opacity="0.9" />
          </svg>
        </div>

        <Coach className="loco-orbit__car loco-orbit__car--coach loco-orbit__car--coach-1" />
        <Coach className="loco-orbit__car loco-orbit__car--coach loco-orbit__car--coach-2" />
      </div>
    </div>
  );
}
