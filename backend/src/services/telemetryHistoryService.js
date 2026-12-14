import { PARAMETER_REGISTER } from '../config/constants.js';
import { TelemetryReading } from '../models/TelemetryReading.js';

/**
 * Time ranges offered by the trend-chart dropdown.
 *
 * `live` is the rolling latest-readings view the dashboard has always shown
 * (newest windows straight off the feed). Every other range is read back from
 * the stored archive, so it keeps working while the live feed is quiet.
 */
export const HISTORY_RANGES = {
  live: { key: 'live', label: 'Live (latest readings)', days: 0, live: true },
  today: { key: 'today', label: 'Today (since midnight)', days: 1, sinceMidnight: true },
  '24h': { key: '24h', label: 'Last 24 hours', days: 1 },
  '3d': { key: '3d', label: 'Last 3 days', days: 3 },
  '7d': { key: '7d', label: 'Last 7 days', days: 7 },
};

export const DEFAULT_HISTORY_RANGE = 'live';

// A week of 10-second windows is tens of thousands of rows; the chart only has
// ~900 pixels of width, so readings are averaged into this many time buckets.
const MAX_CHART_POINTS = 240;
const MAX_SCAN_ROWS = 20000;

export function resolveRange(rangeKey) {
  const key = String(rangeKey || DEFAULT_HISTORY_RANGE).toLowerCase();
  return HISTORY_RANGES[key] || HISTORY_RANGES[DEFAULT_HISTORY_RANGE];
}

export function listHistoryRanges() {
  return Object.values(HISTORY_RANGES).map((r) => ({ key: r.key, label: r.label, days: r.days }));
}

function rangeBounds(range, now = new Date()) {
  const to = now;
  if (range.sinceMidnight) {
    const from = new Date(now);
    from.setHours(0, 0, 0, 0);
    return { from, to };
  }
  return { from: new Date(to.getTime() - range.days * 24 * 60 * 60 * 1000), to };
}

function binaryKeys(subsystem) {
  const spec = PARAMETER_REGISTER[subsystem];
  if (!spec) return new Set();
  return new Set(spec.parameters.filter((p) => p.isBinary).map((p) => p.key));
}

const SEVERITY_RANK = { NORMAL: 0, WARNING: 1, CRITICAL: 2 };

/**
 * Average readings into evenly spaced time buckets so a multi-day range stays
 * readable. Binary sensors (e.g. vibration trip) keep their worst value in the
 * bucket rather than an average, and each bucket keeps the worst severity.
 */
export function downsampleReadings(readings, { from, to, subsystem, maxPoints = MAX_CHART_POINTS }) {
  if (readings.length <= maxPoints) {
    return { readings, sampled: false, bucketMs: 0 };
  }

  const start = from.getTime();
  const end = to.getTime();
  const span = Math.max(end - start, 1);
  const bucketMs = span / maxPoints;
  const binary = binaryKeys(subsystem);
  const buckets = new Map();

  for (const reading of readings) {
    const t = new Date(reading.recordedAt).getTime();
    if (!Number.isFinite(t)) continue;
    const idx = Math.min(maxPoints - 1, Math.max(0, Math.floor((t - start) / bucketMs)));

    let bucket = buckets.get(idx);
    if (!bucket) {
      bucket = {
        idx,
        sums: {},
        counts: {},
        maxima: {},
        severity: 'NORMAL',
        anomalies: new Set(),
        source: reading.source,
        protocol: reading.protocol,
        lastAt: t,
        rows: 0,
      };
      buckets.set(idx, bucket);
    }

    bucket.rows += 1;
    if (t >= bucket.lastAt) {
      bucket.lastAt = t;
      bucket.source = reading.source;
      bucket.protocol = reading.protocol;
    }
    if ((SEVERITY_RANK[reading.severity] ?? 0) > (SEVERITY_RANK[bucket.severity] ?? 0)) {
      bucket.severity = reading.severity;
    }
    for (const a of reading.anomalies || []) bucket.anomalies.add(a);

    for (const [key, raw] of Object.entries(reading.metrics || {})) {
      const value = Number(raw);
      if (!Number.isFinite(value)) continue;
      if (binary.has(key)) {
        bucket.maxima[key] = Math.max(bucket.maxima[key] ?? 0, value);
      } else {
        bucket.sums[key] = (bucket.sums[key] || 0) + value;
        bucket.counts[key] = (bucket.counts[key] || 0) + 1;
      }
    }
  }

  const out = [...buckets.values()]
    .sort((a, b) => a.idx - b.idx)
    .map((bucket) => {
      const metrics = { ...bucket.maxima };
      for (const [key, sum] of Object.entries(bucket.sums)) {
        metrics[key] = Number((sum / bucket.counts[key]).toFixed(2));
      }
      return {
        _id: `bucket-${bucket.idx}`,
        subsystem,
        source: bucket.source,
        protocol: bucket.protocol,
        metrics,
        severity: bucket.severity,
        anomalies: [...bucket.anomalies],
        recordedAt: new Date(Math.round(start + (bucket.idx + 0.5) * bucketMs)).toISOString(),
        sampleCount: bucket.rows,
        aggregated: true,
      };
    });

  return { readings: out, sampled: true, bucketMs: Math.round(bucketMs) };
}

/**
 * Read stored readings for one locomotive + subsystem over a named range and
 * reduce them to a chart-sized series (oldest → newest).
 */
export async function queryHistoryRange({ nodeId, subsystem, range: rangeKey, maxPoints = MAX_CHART_POINTS }) {
  const range = resolveRange(rangeKey);
  const { from, to } = rangeBounds(range);

  const filter = {
    nodeId: String(nodeId).toUpperCase(),
    recordedAt: { $gte: from, $lte: to },
  };
  if (subsystem) filter.subsystem = subsystem;

  const rows = await TelemetryReading.find(filter)
    .sort({ recordedAt: -1 })
    .limit(MAX_SCAN_ROWS)
    .lean();
  rows.reverse();

  const { readings, sampled, bucketMs } = downsampleReadings(rows, {
    from,
    to,
    subsystem,
    maxPoints,
  });

  return {
    readings,
    meta: {
      range: range.key,
      rangeLabel: range.label,
      days: range.days,
      from: from.toISOString(),
      to: to.toISOString(),
      storedRows: rows.length,
      pointCount: readings.length,
      sampled,
      bucketMs,
      oldestReadingAt: rows.length ? new Date(rows[0].recordedAt).toISOString() : null,
      newestReadingAt: rows.length ? new Date(rows[rows.length - 1].recordedAt).toISOString() : null,
    },
  };
}
