import { useEffect, useState } from 'react';
import { api } from '../api';
import AreaSparkline from './AreaSparkline';
import ReadingsLogTable from './ReadingsLogTable';
import TelemetryTrendChart from './TelemetryTrendChart';
import { resolveParamStatus } from '../lib/telemetry';
import { useTelemetryRange } from '../lib/useTelemetryRange';
import { Activity, AlertTriangle, ArrowRight, CheckCircle2, LineChart, Wrench } from 'lucide-react';

/**
 * Live sensor gauges, trend chart and reading log for ONE subsystem of one
 * locomotive. Sits under the loco schematic: clicking a subsystem on the
 * schematic swaps everything shown here, without leaving the page.
 */
export default function SubsystemGaugePanel({ loco, subsystem, config, onOpenStream }) {
  const spec = config?.parameterRegister?.[subsystem];
  const subState = loco?.subsystems?.[subsystem] || {};
  const latestValues = subState.latestValues || {};
  const [history, setHistory] = useState([]);

  const { range, setRange, rangeOptions, rangeMeta, loading, error, chartHistory } = useTelemetryRange(
    loco?.nodeId,
    subsystem,
    history
  );

  useEffect(() => {
    let cancelled = false;
    setHistory([]);
    if (!loco?.nodeId || !subsystem) return undefined;

    api
      .getTelemetryHistory(loco.nodeId, subsystem, 25)
      .then((res) => {
        if (!cancelled) setHistory(res.readings || []);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [loco?.nodeId, subsystem]);

  if (!spec) return null;

  const status = subState.status || 'UNKNOWN';

  return (
    <div className="card animate-in">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 10,
          marginBottom: 12,
        }}
      >
        <div>
          <h3 style={{ margin: '0 0 2px', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 8, fontSize: '1.02rem' }}>
            <Wrench size={18} /> {spec.label} Live Sensor Gauges
            <span className={`status-badge status-${status}`}>{status}</span>
          </h3>
          <div style={{ fontSize: '0.8rem', color: 'var(--muted)' }}>
            {loco.nodeId} — {loco.name} · {spec.parameters.length} monitored parameters. Click another subsystem on
            the schematic above to switch.
          </div>
        </div>

        {onOpenStream && (
          <button type="button" className="btn btn-outline btn-sm" onClick={() => onOpenStream(subsystem)}>
            Open full sensor stream <ArrowRight size={14} />
          </button>
        )}
      </div>

      <div className="param-cards-grid">
        {spec.parameters.map((param) => {
          const value = latestValues[param.key];
          const pStatus = resolveParamStatus(param, value, subState);
          const sparkValues = history
            .map((r) => r.metrics?.[param.key])
            .filter((v) => v !== undefined && v !== null)
            .map(Number);

          return (
            <div key={param.key} className={`param-instrument-card ${pStatus}`}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: '0.88rem', color: 'var(--text)' }}>{param.label}</div>
                  <div style={{ fontSize: '0.71rem', color: 'var(--muted)' }}>
                    {param.intervalSec === 0 ? 'Event-triggered' : `Sampled every ${param.intervalSec}s`}
                  </div>
                </div>
                <span className={`status-badge status-${pStatus}`} style={{ fontSize: '0.67rem' }}>
                  {pStatus === 'NORMAL' ? (
                    <>
                      <CheckCircle2 size={11} /> Healthy
                    </>
                  ) : pStatus === 'UNKNOWN' ? (
                    'Unknown'
                  ) : (
                    <>
                      <AlertTriangle size={11} /> {pStatus}
                    </>
                  )}
                </span>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div
                  className="mono"
                  style={{
                    fontSize: '1.3rem',
                    fontWeight: 800,
                    color:
                      pStatus === 'CRITICAL'
                        ? 'var(--red)'
                        : pStatus === 'WARNING'
                        ? 'var(--amber)'
                        : pStatus === 'UNKNOWN'
                        ? 'var(--muted)'
                        : 'var(--navy)',
                  }}
                >
                  {value !== undefined && value !== null ? `${value} ${param.unit}` : 'N/A'}
                </div>
                <AreaSparkline values={sparkValues} status={pStatus} />
              </div>

              <div style={{ fontSize: '0.71rem', color: 'var(--muted)' }}>
                {value === undefined || value === null ? (
                  'No reading in latest window'
                ) : Array.isArray(param.normalRange) && param.normalRange.length === 2 ? (
                  <>
                    Safe: {param.normalRange[0]}–{param.normalRange[1]} {param.unit}
                  </>
                ) : (
                  `State: ${pStatus}`
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Combined trend chart for the subsystem picked on the schematic */}
      <div style={{ marginTop: 18 }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
            flexWrap: 'wrap',
            marginBottom: 10,
          }}
        >
          <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 7 }}>
            <LineChart size={15} /> {spec.label} Combined Sensor Trend
          </div>
          <span style={{ fontSize: '0.76rem', color: 'var(--muted)' }}>
            {range === 'live'
              ? `Last ${history.length} readings`
              : rangeOptions.find((o) => o.key === range)?.label || range}
          </span>
        </div>

        <TelemetryTrendChart
          parameters={spec.parameters}
          history={chartHistory}
          subsystemLabel={spec.label}
          range={range}
          rangeOptions={rangeOptions}
          onRangeChange={setRange}
          rangeMeta={rangeMeta}
          loading={loading}
          error={error}
        />
      </div>

      {/* Reading log for the same subsystem and the same time range */}
      <div style={{ marginTop: 18 }}>
        <div style={{ fontWeight: 700, fontSize: '0.92rem', color: 'var(--navy)', display: 'flex', alignItems: 'center', gap: 7, marginBottom: 10 }}>
          <Activity size={15} /> {range === 'live' ? 'Live' : 'Recorded'} {spec.label} Readings
        </div>

        {chartHistory.length === 0 ? (
          <div style={{ padding: 16, borderRadius: 9, background: '#f8fafc', color: 'var(--muted)', fontSize: '0.83rem' }}>
            {loading ? 'Loading readings…' : 'No readings for this window yet.'}
          </div>
        ) : (
          <ReadingsLogTable
            readings={chartHistory}
            parameters={spec.parameters}
            rows={6}
            showDate={range !== 'live'}
          />
        )}
      </div>
    </div>
  );
}
