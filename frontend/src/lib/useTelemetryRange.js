import { useEffect, useState } from 'react';
import { api } from '../api';

/** Fallback if the backend range list cannot be read; kept in step with telemetryHistoryService. */
export const FALLBACK_RANGES = [
  { key: 'live', label: 'Live (latest readings)' },
  { key: 'today', label: 'Today (since midnight)' },
  { key: '24h', label: 'Last 24 hours' },
  { key: '3d', label: 'Last 3 days' },
  { key: '7d', label: 'Last 7 days' },
];

/**
 * Time-range selection for a trend chart.
 *
 * `live` keeps using the rolling latest-readings list the caller already has,
 * so the chart still streams. Any other range is read back from the stored
 * archive, where the backend averages it into chart-sized time buckets.
 */
export function useTelemetryRange(nodeId, subsystem, liveHistory = []) {
  const [range, setRange] = useState('live');
  const [rangeOptions, setRangeOptions] = useState(FALLBACK_RANGES);
  const [readings, setReadings] = useState([]);
  const [rangeMeta, setRangeMeta] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api
      .getHistoryRanges()
      .then((res) => {
        if (!cancelled && Array.isArray(res.ranges) && res.ranges.length > 0) setRangeOptions(res.ranges);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!nodeId || !subsystem || range === 'live') {
      setReadings([]);
      setRangeMeta(null);
      setError(null);
      setLoading(false);
      return undefined;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getTelemetryHistory(nodeId, subsystem, 25, range)
      .then((res) => {
        if (cancelled) return;
        setReadings(res.readings || []);
        setRangeMeta(res.meta || null);
      })
      .catch((err) => {
        if (cancelled) return;
        setReadings([]);
        setRangeMeta(null);
        setError(err.message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [nodeId, subsystem, range]);

  return {
    range,
    setRange,
    rangeOptions,
    rangeMeta,
    loading,
    error,
    chartHistory: range === 'live' ? liveHistory : readings,
  };
}
