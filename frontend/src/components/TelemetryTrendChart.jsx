import { useEffect, useMemo, useRef, useState } from 'react';

/**
 * Combined multi-sensor trend chart.
 * X axis = recording time, Y axis = sensor value.
 *
 * Because one subsystem mixes units (RPM, %, mm/s, °C), the default view scales
 * every line to its own observed range (one shared axis, never two y-scales) and
 * puts the real value + unit on the end label and in the hover tooltip.
 * Clicking a sensor chip focuses that sensor so the axis shows its real units.
 */

const SERIES_COLORS = ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17'];

const INK = '#1e293b';
const INK_SOFT = '#5b6b82';
const GRID = '#e7e7e7';
const AXIS = '#c2c2c2';
const WARN = '#d97706';
const CRIT = '#dc3c3d';

const PAD = { top: 28, right: 112, bottom: 40, left: 58 };
const HEIGHT = 312;

function niceNum(range, round) {
  const base = Math.abs(range) || 1;
  const exp = Math.floor(Math.log10(base));
  const f = base / 10 ** exp;
  let nf;
  if (round) nf = f < 1.5 ? 1 : f < 3 ? 2 : f < 7 ? 5 : 10;
  else nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10;
  return nf * 10 ** exp;
}

function niceScale(minIn, maxIn, count = 5) {
  let min = minIn;
  let max = maxIn;
  if (!Number.isFinite(min) || !Number.isFinite(max)) return { lo: 0, hi: 1, ticks: [0, 1] };
  if (min === max) {
    const pad = Math.abs(min) * 0.08 || 1;
    min -= pad;
    max += pad;
  }
  const step = niceNum((max - min) / (count - 1), true);
  const lo = Math.floor(min / step) * step;
  const hi = Math.ceil(max / step) * step;
  const ticks = [];
  for (let v = lo; v <= hi + step * 0.5; v += step) ticks.push(Number(v.toFixed(10)));
  return { lo, hi, ticks };
}

function fmtTick(v) {
  const abs = Math.abs(v);
  if (abs >= 10000) return v.toLocaleString(undefined, { maximumFractionDigits: 0 });
  if (abs >= 100) return String(Math.round(v * 10) / 10);
  if (abs >= 10) return String(Math.round(v * 10) / 10);
  return String(Math.round(v * 100) / 100);
}

function fmtValue(v) {
  const abs = Math.abs(v);
  if (abs >= 1000) return v.toLocaleString(undefined, { maximumFractionDigits: 1 });
  return String(Math.round(v * 100) / 100);
}

function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

/**
 * Axis/tooltip stamps follow the window being shown: seconds for a live view,
 * clock time within a day, and day + time once the range spans several days.
 */
function makeTimeFormatters(spanMs) {
  const DAY = 24 * 60 * 60 * 1000;
  if (spanMs > 1.5 * DAY) {
    return {
      axis: (ts) => new Date(ts).toLocaleString([], { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
      full: (ts) =>
        new Date(ts).toLocaleString([], {
          day: '2-digit',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
    };
  }
  if (spanMs > 6 * 60 * 60 * 1000) {
    return {
      axis: (ts) => new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      full: (ts) =>
        `${new Date(ts).toLocaleDateString([], { day: '2-digit', month: 'short' })} ${new Date(ts).toLocaleTimeString([], {
          hour: '2-digit',
          minute: '2-digit',
        })}`,
    };
  }
  return { axis: fmtTime, full: fmtTime };
}

function spreadLabels(labels, top, bottom, gap) {
  const sorted = [...labels].sort((a, b) => a.y - b.y);
  let cursor = top;
  for (const item of sorted) {
    item.y = Math.max(item.y, cursor);
    cursor = item.y + gap;
  }
  let limit = bottom;
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    sorted[i].y = Math.min(sorted[i].y, limit);
    limit = sorted[i].y - gap;
  }
  return sorted;
}

export default function TelemetryTrendChart({
  parameters = [],
  history = [],
  subsystemLabel = '',
  defaultFocusKey = null,
  range = 'live',
  rangeOptions = [],
  onRangeChange = null,
  rangeMeta = null,
  loading = false,
  error = null,
}) {
  const wrapRef = useRef(null);
  const [width, setWidth] = useState(880);
  const [focusKey, setFocusKey] = useState(defaultFocusKey);
  const [hover, setHover] = useState(null);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect?.width;
      if (w && w > 240) setWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Reset focus when the subsystem changes underneath us.
  useEffect(() => {
    setFocusKey((key) => (key && parameters.some((p) => p.key === key) ? key : null));
    setHover(null);
  }, [parameters]);

  const rows = useMemo(
    () =>
      history
        .filter((r) => r?.recordedAt)
        .map((r) => ({ t: new Date(r.recordedAt).getTime(), metrics: r.metrics || {} }))
        .filter((r) => Number.isFinite(r.t))
        .sort((a, b) => a.t - b.t),
    [history]
  );

  const series = useMemo(() => {
    return parameters
      .map((param, idx) => {
        const points = rows
          .map((r) => ({ t: r.t, v: Number(r.metrics[param.key]) }))
          .filter((d) => Number.isFinite(d.v));
        const values = points.map((d) => d.v);
        return {
          key: param.key,
          label: param.label,
          unit: param.unit,
          param,
          color: SERIES_COLORS[idx % SERIES_COLORS.length],
          points,
          min: values.length ? Math.min(...values) : 0,
          max: values.length ? Math.max(...values) : 0,
        };
      })
      .filter((s) => s.points.length > 0);
  }, [parameters, rows]);

  const focused = focusKey ? series.find((s) => s.key === focusKey) : null;
  const visible = focused ? [focused] : series;

  const plotW = Math.max(160, width - PAD.left - PAD.right);
  const plotH = HEIGHT - PAD.top - PAD.bottom;
  const plotRight = PAD.left + plotW;
  const plotBottom = PAD.top + plotH;

  const t0 = rows.length ? rows[0].t : 0;
  const t1 = rows.length ? rows[rows.length - 1].t : 1;
  const tSpan = t1 - t0;
  const timeFmt = useMemo(() => makeTimeFormatters(tSpan), [tSpan]);

  const xFor = (t) => (tSpan > 0 ? PAD.left + ((t - t0) / tSpan) * plotW : PAD.left + plotW / 2);

  // Y scale: real units when a single sensor is focused, otherwise each line is
  // scaled into the same 0–100% band of its own observed range.
  const scale = useMemo(() => {
    // Scale to the readings themselves, so real movement stays visible; the safe
    // band and thresholds are drawn on top and clipped to the plot.
    if (!focused) return niceScale(0, 100, 5);
    return niceScale(focused.min, focused.max, 5);
  }, [focused]);

  const yForReal = (v) => plotBottom - ((v - scale.lo) / (scale.hi - scale.lo || 1)) * plotH;
  const yForSeries = (s, v) => {
    if (focused) return yForReal(v);
    const range = s.max - s.min;
    const frac = range === 0 ? 0.5 : (v - s.min) / range;
    return plotBottom - (0.06 + frac * 0.88) * plotH;
  };

  const xTickCount = Math.max(2, Math.min(6, Math.floor(plotW / 130)));
  const xTicks = useMemo(() => {
    if (rows.length < 2) return rows.map((r) => r.t);
    const out = [];
    for (let i = 0; i < xTickCount; i += 1) out.push(t0 + (tSpan * i) / (xTickCount - 1));
    return out;
  }, [rows.length, t0, tSpan, xTickCount]);

  const endLabels = useMemo(() => {
    const items = visible
      .map((s) => {
        const last = s.points[s.points.length - 1];
        return {
          key: s.key,
          color: s.color,
          label: s.label,
          text: `${fmtValue(last.v)} ${s.unit}`,
          y: yForSeries(s, last.v),
        };
      })
      .filter((i) => Number.isFinite(i.y));
    return spreadLabels(items, PAD.top + 10, plotBottom, 26);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, focused, scale, plotH, width]);

  function handleMove(e) {
    if (!rows.length) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    let best = 0;
    let bestDist = Infinity;
    rows.forEach((r, idx) => {
      const d = Math.abs(xFor(r.t) - x);
      if (d < bestDist) {
        bestDist = d;
        best = idx;
      }
    });
    setHover({ idx: best });
  }

  const hoverRow = hover ? rows[hover.idx] : null;
  const hoverX = hoverRow ? xFor(hoverRow.t) : 0;
  const tooltipLeft = hoverX > PAD.left + plotW * 0.6 ? hoverX - 196 : hoverX + 14;

  const isLiveRange = range === 'live';
  const activeRangeLabel =
    rangeOptions.find((o) => o.key === range)?.label || (isLiveRange ? 'Live (latest readings)' : range);

  /* Time-range dropdown — applies to the combined view and to each single-sensor view. */
  const rangeBar = rangeOptions.length > 0 && (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        gap: 8,
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 8,
        paddingBottom: 8,
        borderBottom: '1px solid var(--border)',
      }}
    >
      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 7, fontSize: '0.75rem', color: INK_SOFT, fontWeight: 700 }}>
        Time range
        <select
          value={range}
          disabled={!onRangeChange}
          onChange={(e) => onRangeChange?.(e.target.value)}
          style={{
            border: '1px solid var(--border)',
            borderRadius: 8,
            padding: '5px 9px',
            fontSize: '0.76rem',
            fontWeight: 700,
            color: INK,
            background: '#fff',
            cursor: onRangeChange ? 'pointer' : 'default',
          }}
        >
          {rangeOptions.map((opt) => (
            <option key={opt.key} value={opt.key}>
              {opt.label}
            </option>
          ))}
        </select>
      </label>

      <span style={{ fontSize: '0.72rem', color: INK_SOFT, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
        {loading ? (
          'Loading range…'
        ) : isLiveRange ? (
          <>
            <span style={{ width: 7, height: 7, borderRadius: 999, background: '#16a34a', display: 'inline-block' }} />
            Live feed — updates as readings arrive
          </>
        ) : (
          <>
            {rangeMeta?.pointCount ? `${rangeMeta.pointCount} plotted points` : `${rows.length} plotted points`}
            {rangeMeta?.sampled ? ' · averaged per time bucket' : ''}
            {rangeMeta?.storedRows ? ` · from ${rangeMeta.storedRows} stored readings` : ''}
          </>
        )}
      </span>
    </div>
  );

  if (series.length === 0 || rows.length < 2) {
    return (
      <div style={{ border: '1px solid var(--border)', borderRadius: 11, background: '#ffffff', padding: '12px 14px' }}>
        {rangeBar}
        <div
          style={{
            borderRadius: 9,
            padding: 20,
            background: '#fcfdff',
            color: 'var(--muted)',
            fontSize: '0.83rem',
          }}
        >
          {error
            ? `Could not load this range: ${error}`
            : loading
            ? 'Loading readings for this range…'
            : isLiveRange
            ? 'Collecting sensor samples — the trend chart appears once at least two readings have arrived.'
            : `No stored readings for ${activeRangeLabel.toLowerCase()}. History builds up as readings are archived, so an older window can still be empty — switch back to the live view to see the newest data.`}
        </div>
      </div>
    );
  }

  return (
    <div style={{ border: '1px solid var(--border)', borderRadius: 11, background: '#ffffff', padding: '12px 14px 10px' }}>
      {rangeBar}

      {/* Sensor selector / legend */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginBottom: 6 }}>
        <button
          type="button"
          onClick={() => setFocusKey(null)}
          style={{
            border: `1px solid ${focusKey ? 'var(--border)' : 'var(--navy)'}`,
            background: focusKey ? '#fff' : '#eef3fa',
            color: 'var(--navy)',
            fontWeight: focusKey ? 600 : 800,
            borderRadius: 999,
            padding: '4px 11px',
            fontSize: '0.73rem',
            cursor: 'pointer',
          }}
        >
          All sensors
        </button>
        {series.map((s) => {
          const active = focusKey === s.key;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setFocusKey(active ? null : s.key)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                border: `1px solid ${active ? s.color : 'var(--border)'}`,
                background: active ? `${s.color}14` : '#fff',
                color: INK,
                fontWeight: active ? 800 : 600,
                borderRadius: 999,
                padding: '4px 11px',
                fontSize: '0.73rem',
                cursor: 'pointer',
              }}
            >
              <span style={{ width: 9, height: 9, borderRadius: 999, background: s.color, display: 'inline-block' }} />
              {s.label} <span style={{ color: INK_SOFT, fontWeight: 600 }}>({s.unit})</span>
            </button>
          );
        })}
      </div>

      <div style={{ fontSize: '0.71rem', color: INK_SOFT, marginBottom: 2 }}>
        <strong style={{ color: INK }}>{activeRangeLabel}</strong>
        {rows.length > 1 ? ` · ${timeFmt.full(t0)} → ${timeFmt.full(t1)}` : ''} ·{' '}
        {focused
          ? `${subsystemLabel ? `${subsystemLabel} — ` : ''}${focused.label} over time · vertical axis in ${focused.unit}`
          : 'Time on the horizontal axis. Units differ per sensor, so each line is scaled to its own range — real values with units are on the line ends and in the tooltip. Click a sensor for its real axis.'}
        {!isLiveRange && rangeMeta?.sampled
          ? ` Each point is the average of the readings in a ${Math.max(1, Math.round((rangeMeta.bucketMs || 0) / 60000))}-minute bucket.`
          : ''}
      </div>

      <div ref={wrapRef} style={{ position: 'relative', width: '100%' }}>
        <svg
          width={width}
          height={HEIGHT}
          onMouseMove={handleMove}
          onMouseLeave={() => setHover(null)}
          style={{ display: 'block', touchAction: 'none' }}
        >
          {/* Safe operating band (focused sensor only) */}
          {focused &&
            (() => {
              const band = focused.param.normalRange;
              if (!Array.isArray(band) || band.length !== 2) return null;
              const top = Math.min(Math.max(yForReal(band[1]), PAD.top), plotBottom);
              const bottom = Math.min(Math.max(yForReal(band[0]), PAD.top), plotBottom);
              if (bottom - top < 2) return null;
              const coversAll = top <= PAD.top + 0.5 && bottom >= plotBottom - 0.5;
              return (
                <>
                  <rect x={PAD.left} y={top} width={plotW} height={bottom - top} fill="rgba(10, 172, 35, 0.07)" />
                  <text x={PAD.left + 6} y={top + 12} fontSize="10" fill="#15803d">
                    {coversAll ? 'Whole view inside safe band' : 'Safe band'} {band[0]}–{band[1]} {focused.unit}
                  </text>
                </>
              );
            })()}

          {/* Y gridlines + ticks */}
          {scale.ticks.map((tick) => {
            const y = yForReal(tick);
            if (y < PAD.top - 1 || y > plotBottom + 1) return null;
            return (
              <g key={`y-${tick}`}>
                <line x1={PAD.left} x2={plotRight} y1={y} y2={y} stroke={GRID} strokeWidth="1" />
                <text
                  x={PAD.left - 8}
                  y={y + 3.5}
                  textAnchor="end"
                  fontSize="10.5"
                  fill={INK_SOFT}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {focused ? fmtTick(tick) : `${Math.round(tick)}%`}
                </text>
              </g>
            );
          })}

          {/* Axis unit caption */}
          <text x={PAD.left - 8} y={14} textAnchor="end" fontSize="10" fill={INK_SOFT} fontWeight="700">
            {focused ? focused.unit : '% of range'}
          </text>

          {/* Thresholds (focused sensor only) */}
          {focused &&
            [
              { v: focused.param.criticalThreshold, color: CRIT, text: 'Critical' },
              { v: focused.param.lowCriticalThreshold, color: CRIT, text: 'Critical (low)' },
              { v: focused.param.warningThreshold, color: WARN, text: 'Warning' },
              { v: focused.param.lowWarningThreshold, color: WARN, text: 'Warning (low)' },
            ]
              .filter((t) => Number.isFinite(t.v) && t.v >= scale.lo && t.v <= scale.hi)
              .map((t) => (
                <g key={`${t.text}-${t.v}`}>
                  <line
                    x1={PAD.left}
                    x2={plotRight}
                    y1={yForReal(t.v)}
                    y2={yForReal(t.v)}
                    stroke={t.color}
                    strokeWidth="1.5"
                    strokeDasharray="5 4"
                  />
                  <text
                    x={plotRight - 6}
                    y={yForReal(t.v) - 4}
                    textAnchor="end"
                    fontSize="10"
                    fill={t.color}
                    fontWeight="700"
                  >
                    {t.text} {fmtTick(t.v)} {focused.unit}
                  </text>
                </g>
              ))}

          {/* Axes */}
          <line x1={PAD.left} x2={plotRight} y1={plotBottom} y2={plotBottom} stroke={AXIS} strokeWidth="1" />
          <line x1={PAD.left} x2={PAD.left} y1={PAD.top} y2={plotBottom} stroke={AXIS} strokeWidth="1" />

          {/* X ticks */}
          {xTicks.map((t, i) => {
            const x = xFor(t);
            return (
              <g key={`x-${t}-${i}`}>
                <line x1={x} x2={x} y1={plotBottom} y2={plotBottom + 4} stroke={AXIS} strokeWidth="1" />
                <text
                  x={x}
                  y={plotBottom + 17}
                  textAnchor={i === 0 ? 'start' : i === xTicks.length - 1 ? 'end' : 'middle'}
                  fontSize="10.5"
                  fill={INK_SOFT}
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {timeFmt.axis(t)}
                </text>
              </g>
            );
          })}
          <text x={PAD.left + plotW / 2} y={HEIGHT - 5} textAnchor="middle" fontSize="10" fill={INK_SOFT} fontWeight="700">
            Time
          </text>

          {/* Series lines */}
          {visible.map((s) => {
            const d = s.points
              .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xFor(p.t).toFixed(1)} ${yForSeries(s, p.v).toFixed(1)}`)
              .join(' ');
            return (
              <g key={s.key}>
                <path d={d} fill="none" stroke={s.color} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                {s.points.length < 25 &&
                  s.points.map((p) => (
                    <circle
                      key={`${s.key}-${p.t}`}
                      cx={xFor(p.t)}
                      cy={yForSeries(s, p.v)}
                      r="2.6"
                      fill={s.color}
                      stroke="#ffffff"
                      strokeWidth="1.5"
                    />
                  ))}
              </g>
            );
          })}

          {/* Direct end labels (identity is never colour-alone) */}
          {endLabels.map((item) => (
            <g key={`lbl-${item.key}`}>
              <text x={plotRight + 8} y={item.y - 3} fontSize="10.5" fill={INK} fontWeight="700">
                {item.label.length > 16 ? `${item.label.slice(0, 15)}…` : item.label}
              </text>
              <text
                x={plotRight + 8}
                y={item.y + 9}
                fontSize="10.5"
                fill={INK_SOFT}
                style={{ fontVariantNumeric: 'tabular-nums' }}
              >
                {item.text}
              </text>
              <line
                x1={plotRight + 1}
                x2={plotRight + 5}
                y1={item.y}
                y2={item.y}
                stroke={item.color}
                strokeWidth="2.5"
                strokeLinecap="round"
              />
            </g>
          ))}

          {/* Hover crosshair */}
          {hoverRow && (
            <g>
              <line x1={hoverX} x2={hoverX} y1={PAD.top} y2={plotBottom} stroke="#94a3b8" strokeWidth="1" strokeDasharray="3 3" />
              {visible.map((s) => {
                const pt = s.points.find((p) => p.t === hoverRow.t);
                if (!pt) return null;
                return (
                  <circle
                    key={`hv-${s.key}`}
                    cx={hoverX}
                    cy={yForSeries(s, pt.v)}
                    r="4.5"
                    fill={s.color}
                    stroke="#ffffff"
                    strokeWidth="2"
                  />
                );
              })}
            </g>
          )}
        </svg>

        {hoverRow && (
          <div
            style={{
              position: 'absolute',
              left: Math.max(4, Math.min(tooltipLeft, width - 200)),
              top: PAD.top + 4,
              width: 186,
              background: '#ffffff',
              border: '1px solid var(--border)',
              borderRadius: 9,
              boxShadow: '0 6px 18px rgba(15, 23, 42, 0.14)',
              padding: '8px 10px',
              pointerEvents: 'none',
              fontSize: '0.74rem',
              zIndex: 3,
            }}
          >
            <div style={{ fontWeight: 800, color: INK, marginBottom: 5, fontVariantNumeric: 'tabular-nums' }}>
              {timeFmt.full(hoverRow.t)}
            </div>
            {visible.map((s) => {
              const pt = s.points.find((p) => p.t === hoverRow.t);
              return (
                <div
                  key={`tt-${s.key}`}
                  style={{ display: 'flex', alignItems: 'center', gap: 6, justifyContent: 'space-between', lineHeight: 1.5 }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, color: INK_SOFT }}>
                    <span style={{ width: 8, height: 8, borderRadius: 999, background: s.color }} />
                    {s.label}
                  </span>
                  <span style={{ color: INK, fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                    {pt ? `${fmtValue(pt.v)} ${s.unit}` : '—'}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
