/** Tiny trend line for one parameter's recent samples, coloured by status. */
export default function AreaSparkline({ values = [], status = 'NORMAL' }) {
  if (!values || values.length < 2) {
    return <span style={{ fontSize: '0.72rem', color: '#94a3b8' }}>Awaiting samples…</span>;
  }
  const color =
    status === 'CRITICAL'
      ? '#c92a2a'
      : status === 'WARNING'
      ? '#d97706'
      : status === 'UNKNOWN'
      ? '#64748b'
      : '#15803d';
  const fill =
    status === 'CRITICAL'
      ? 'rgba(201, 42, 42, 0.12)'
      : status === 'WARNING'
      ? 'rgba(217, 119, 6, 0.12)'
      : status === 'UNKNOWN'
      ? 'rgba(100, 116, 139, 0.12)'
      : 'rgba(21, 128, 61, 0.12)';

  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min || 1;
  const w = 112;
  const h = 28;
  const coords = values.map((v, idx) => {
    const x = (idx / (values.length - 1)) * w;
    const y = h - ((v - min) / range) * (h - 6) - 3;
    return [Number(x.toFixed(1)), Number(y.toFixed(1))];
  });
  const linePoints = coords.map(([x, y]) => `${x},${y}`).join(' ');
  const areaPoints = `0,${h} ${linePoints} ${w},${h}`;

  return (
    <svg width={w} height={h} style={{ display: 'block', overflow: 'visible' }}>
      <polygon fill={fill} points={areaPoints} />
      <polyline
        fill="none"
        stroke={color}
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={linePoints}
      />
    </svg>
  );
}
