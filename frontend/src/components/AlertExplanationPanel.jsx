import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import {
  Activity,
  AlertTriangle,
  BrainCircuit,
  Clock,
  Gauge,
  History,
  Loader2,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';

/**
 * "Detailed Explanation" for one maintenance alert.
 *
 * Everything on this panel is read from the Unified Health assessment the
 * cloud produced for the faulted subsystem: the readings that broke their
 * limits, the limits they broke, the rule engine's findings and whatever the
 * ML side reported. Nothing is invented — a figure the cloud did not send is
 * shown as unavailable, and the ML sections appear only once the cloud has
 * actually scored a prediction or an anomaly.
 *
 * It prefers the evidence frozen onto the ticket when the fault was raised, so
 * reopening a three-day-old alert explains that alert rather than the
 * locomotive's mood today. Tickets filed before snapshots existed fall back to
 * the live assessment, which is labelled as such.
 *
 * The two are deliberately kept apart. The readings and limits that tripped
 * the alarm are history and are shown as such; the locomotive's current
 * condition belongs to the health card and the live telemetry. A machine that
 * has recovered since the alert fired still has an open work order, and this
 * panel says so rather than quietly showing a healthy locomotive.
 */

const UNIT_TEXT = { C: '°C', degC: '°C' };

function unitOf(raw) {
  const u = String(raw || '').trim();
  return UNIT_TEXT[u] || u;
}

function fmt(value, unit, digits = 2) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) {
    return 'N/A';
  }
  const text = String(Number(Number(value).toFixed(digits)));
  const u = unitOf(unit);
  return u ? `${text}${u === '°C' ? '' : ' '}${u}` : text;
}

function titleCase(text) {
  return String(text || '')
    .replace(/_/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function sentence(text) {
  const t = String(text || '').replace(/_/g, ' ').trim().toLowerCase();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

function formatIst(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })} IST`;
}

const sev = (status) => {
  const s = String(status || '').toUpperCase();
  if (s === 'CRITICAL') return 'crit';
  if (s === 'WARNING') return 'warn';
  if (s === 'PREDICTIVE') return 'pred';
  if (s === 'HEALTHY' || s === 'NORMAL') return 'ok';
  return 'unknown';
};

/** "18 seconds", "4 min 20 sec". */
function etaText(seconds) {
  const secs = Number(seconds);
  if (!Number.isFinite(secs) || secs <= 0) return null;
  const whole = Math.round(secs);
  if (whole < 90) return `${whole} ${whole === 1 ? 'second' : 'seconds'}`;
  const mins = Math.floor(whole / 60);
  const rest = whole % 60;
  return rest ? `${mins} min ${rest} sec` : `${mins} min`;
}

/** How far past its limit a reading sits, as a percentage of that limit. */
function overshootPercent(observed, threshold) {
  const o = Number(observed);
  const t = Number(threshold);
  if (!Number.isFinite(o) || !Number.isFinite(t) || t === 0) return null;
  return Math.abs((o - t) / t) * 100;
}

/**
 * Which way a reading broke its limit: 'low' or 'high'.
 *
 * The cloud states it when it bothers to; when it does not, the two numbers
 * say it plainly. Defaulting to "above" told the depot that an oil level of
 * 45.98 against a 60 limit was running high — the opposite of the truth.
 */
function breachDirection(row) {
  const stated = String(row?.direction || '').toLowerCase();
  if (stated === 'low' || stated === 'below' || stated === 'under') return 'low';
  if (stated === 'high' || stated === 'above' || stated === 'over') return 'high';

  const observed = Number(row?.observed ?? row?.observedValue ?? row?.observed_value);
  const threshold = Number(row?.threshold);
  if (Number.isFinite(observed) && Number.isFinite(threshold)) {
    return observed < threshold ? 'low' : 'high';
  }
  return 'high';
}

/** "Critical limit" / "Warning limit" / "Threshold", by which one was sent. */
function limitLabel(row) {
  const kind = String(row?.thresholdKind || row?.status || '').toUpperCase();
  if (kind === 'CRITICAL') return 'Critical limit';
  if (kind === 'WARNING') return 'Warning limit';
  return 'Threshold';
}

/**
 * The first predictive insight the cloud published for this subsystem, in
 * whichever of the documented shapes it arrived in. Returns null when there is
 * no usable forecast — the panel then says so rather than drawing one.
 */
function readInsight(subsystemDetail, locoInsights, subsystemKey) {
  const candidates = [
    ...(subsystemDetail?.predictive_insights || []),
    ...(locoInsights || []).filter(
      (i) => !i?.subsystem || String(i.subsystem).toLowerCase() === String(subsystemKey).toLowerCase()
    ),
  ];
  const raw = candidates[0];
  if (!raw) return null;

  const horizon =
    raw.horizon_seconds ?? raw.prediction_horizon_seconds ?? raw.forecast_horizon_seconds ?? null;
  const predicted =
    raw.predicted_value ?? raw.forecast_value ?? raw.predicted_peak_value ?? null;
  const current = raw.current_value ?? raw.observed_value ?? null;
  const threshold = raw.critical_threshold ?? raw.threshold ?? null;
  const timeToThreshold =
    raw.time_to_threshold_seconds ?? raw.seconds_to_threshold ?? raw.eta_seconds ?? null;
  const score = raw.anomaly_score ?? raw.ml_anomaly_score ?? raw.score ?? null;

  const hasForecast = predicted !== null || timeToThreshold !== null;
  const hasAnomaly = score !== null;
  if (!hasForecast && !hasAnomaly) return null;

  return {
    raw,
    parameter: raw.parameter || raw.primary_parameter || null,
    unit: raw.unit || null,
    kind: String(raw.insight_type || raw.type || (hasForecast ? 'PREDICTIVE_WARNING' : 'ANOMALY')),
    current: current === null ? null : Number(current),
    predicted: predicted === null ? null : Number(predicted),
    threshold: threshold === null ? null : Number(threshold),
    horizon: horizon === null ? null : Number(horizon),
    timeToThreshold: timeToThreshold === null ? null : Number(timeToThreshold),
    score: score === null ? null : Number(score),
    probableFault: raw.probable_fault || raw.fault_code || null,
    recommendation: raw.recommended_action || raw.maintenance_recommendation || null,
    summary: raw.summary || raw.description || null,
  };
}

/* ------------------------------------------------------------------ *
 * Forecast chart: Now → +horizon, with the critical line across it.
 * Drawn only from the two values the cloud actually sent.
 * ------------------------------------------------------------------ */
function ForecastChart({ current, predicted, threshold, horizon, unit }) {
  const W = 520;
  const H = 210;
  const padL = 54;
  const padR = 26;
  const padT = 18;
  const padB = 36;

  const values = [current, predicted, threshold].filter((v) => Number.isFinite(v));
  if (values.length < 2) return null;

  const span = Math.max(...values) - Math.min(...values) || 1;
  const lo = Math.min(...values) - span * 0.5;
  const hi = Math.max(...values) + span * 0.5;
  const y = (v) => padT + (1 - (v - lo) / (hi - lo)) * (H - padT - padB);
  const x0 = padL;
  const x1 = W - padR;

  // Where the dashed line crosses the critical level, when it does.
  let crossX = null;
  if (
    Number.isFinite(threshold) &&
    Number.isFinite(current) &&
    Number.isFinite(predicted) &&
    (current - threshold) * (predicted - threshold) < 0
  ) {
    crossX = x0 + ((threshold - current) / (predicted - current)) * (x1 - x0);
  }

  const ticks = [hi, (hi + lo) / 2, lo];

  return (
    <svg className="axp-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Forecast chart">
      {Number.isFinite(threshold) && (
        <rect x={padL} y={padT} width={x1 - padL} height={Math.max(0, y(threshold) - padT)} className="axp-chart-band" />
      )}

      {ticks.map((t) => (
        <g key={t}>
          <line x1={padL} y1={y(t)} x2={x1} y2={y(t)} className="axp-chart-grid" />
          <text x={padL - 10} y={y(t) + 4} className="axp-chart-tick" textAnchor="end">
            {Math.round(t)}
          </text>
        </g>
      ))}

      {Number.isFinite(threshold) && (
        <>
          <line x1={padL} y1={y(threshold)} x2={x1} y2={y(threshold)} className="axp-chart-limit" />
          <text x={padL + 6} y={y(threshold) - 8} className="axp-chart-limit-text">
            Critical threshold {fmt(threshold, unit)}
          </text>
        </>
      )}

      <line x1={x0} y1={y(current)} x2={x1} y2={y(predicted)} className="axp-chart-trend" />
      <circle cx={x0} cy={y(current)} r="6" className="axp-chart-dot now" />
      <circle cx={x1} cy={y(predicted)} r="6" className="axp-chart-dot next" />

      {crossX !== null && (
        <line x1={crossX} y1={padT} x2={crossX} y2={H - padB} className="axp-chart-cross" />
      )}

      <text x={x0} y={y(current) + 24} className="axp-chart-value" textAnchor="start">
        {fmt(current, unit)}
      </text>
      <text x={x1} y={y(predicted) - 14} className="axp-chart-value crit" textAnchor="end">
        {fmt(predicted, unit)}
      </text>

      <line x1={padL} y1={H - padB} x2={x1} y2={H - padB} className="axp-chart-axis" />
      <text x={x0} y={H - padB + 20} className="axp-chart-tick" textAnchor="start">
        Now
      </text>
      <text x={x1} y={H - padB + 20} className="axp-chart-tick" textAnchor="end">
        {Number.isFinite(horizon) ? `+${Math.round(horizon)} sec` : 'Forecast'}
      </text>
    </svg>
  );
}

function Stat({ label, value, tone = '' }) {
  return (
    <div className="axp-stat">
      <div className="axp-stat-label">{label}</div>
      <div className={`axp-stat-value ${tone}`}>{value}</div>
    </div>
  );
}

export default function AlertExplanationPanel({ ticket, config, locomotive = null, onClose }) {
  const [live, setLive] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const frozen = ticket?.healthSnapshot || null;
  const frozenSub = frozen?.subsystem_detail || null;

  // Only reach for the live assessment when the ticket carries no frozen
  // evidence of its own (tickets raised before snapshots were kept).
  useEffect(() => {
    if (frozenSub || !ticket?.nodeId) return undefined;
    let alive = true;
    setLoading(true);
    api
      .getLocoHealth(ticket.nodeId)
      .then((res) => alive && setLive(res))
      .catch((err) => alive && setError(err.message || 'Assessment unavailable.'))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [frozenSub, ticket?.nodeId]);

  const register = config?.parameterRegister || {};
  const subKey = ticket?.subsystem || '';
  const subLabel = register[subKey]?.label || titleCase(subKey);

  const model = useMemo(() => {
    const subsystem =
      frozenSub ||
      (live?.subsystems || []).find(
        (s) => String(s.subsystem || '').toLowerCase() === String(subKey).toLowerCase()
      ) ||
      null;

    const assessment = frozen?.assessment || {
      assessed_at: live?.assessed_at,
      assessment_version: live?.assessment_version,
      scoring_policy_version: live?.scoring_policy_version,
      ml_run_id: live?.ml_run_id,
      ml_processing: live?.ml_processing,
      predictive_warning_count: live?.predictive_warning_count,
      anomaly_count: live?.anomaly_count,
    };

    const params = subsystem?.parameters || [];
    const breached = params
      .filter((p) => ['CRITICAL', 'WARNING'].includes(String(p.status).toUpperCase()))
      .map((p) => ({
        name: p.name,
        label: register[subKey]?.parameters?.find((r) => r.key === p.name)?.label || titleCase(p.name),
        status: String(p.status).toUpperCase(),
        observed: Number(p.observed_value),
        threshold: Number(p.threshold),
        unit: p.unit,
        direction: String(p.direction || '').toLowerCase(),
        health: p.health_score,
        reference: p.scoring_reference || null,
        carried: Boolean(p.carried_forward),
        observedAt: p.observed_at,
      }));

    const insight = readInsight(subsystem, live?.predictive_insights || [], subKey);
    const guidance = subsystem?.maintenance_guidance || null;
    const findings = subsystem?.condition_findings || [];
    const predictive = subsystem?.predictive_assessment || null;

    const causes = [
      ...new Set([
        ...(ticket?.possibleCauses || []),
        ...(guidance?.possible_causes || []),
        ...findings.flatMap((f) => f.possible_causes || []),
      ]),
    ];

    const actions = [
      ...new Set(
        [
          insight?.recommendation,
          guidance?.urgency,
          ticket?.maintenanceRecommendation,
          ...findings.map((f) => f.maintenance_recommendation),
          ...(subsystem?.recommended_actions || []),
        ].filter(Boolean)
      ),
    ];

    return { subsystem, assessment, breached, insight, guidance, findings, predictive, causes, actions };
  }, [frozen, frozenSub, live, subKey, register, ticket]);

  const { subsystem, assessment, breached, insight, guidance, findings, predictive, causes, actions } = model;

  /**
   * The figures the alert itself carried, frozen onto the ticket the moment it
   * was raised. This is the incident's own evidence and is never refreshed:
   * by the time anybody opens the ticket the locomotive may well be reading
   * perfectly normally, and that — the current condition — is shown on the
   * health card outside this panel, not mixed in here.
   */
  const evidence = useMemo(() => {
    const rows = Array.isArray(ticket?.triggerEvidence) ? ticket.triggerEvidence : [];
    if (rows.length > 0) return rows;

    // Tickets filed before the evidence was stored kept only the raw readings.
    const specs = register[subKey]?.parameters || [];
    return Object.entries(ticket?.triggerReadings || {}).map(([key, value]) => {
      const spec = specs.find((p) => p.key === key);
      return {
        parameter: key,
        label: spec?.label || titleCase(key),
        unit: spec?.unit || '',
        observedValue: Number(value),
        threshold: null,
        predictedValue: null,
        etaSeconds: null,
        direction: null,
        status: '',
      };
    });
  }, [ticket, register, subKey]);

  const triggeredAt = ticket?.alertTriggeredAt || ticket?.createdAt;
  const recovered = ticket?.alertLifecycleStatus === 'RECOVERED';

  /**
   * What the subsystem is reading right now, straight off the live feed.
   *
   * Kept strictly apart from the evidence above. Both are true and they often
   * disagree — the readings that tripped the alarm, and the readings the
   * machine is producing today — and collapsing them into one list is how a
   * supervisor ends up believing a fault never happened.
   */
  const liveReadings = useMemo(() => {
    const sub = locomotive?.subsystems?.[subKey];
    const values = sub?.latestValues || {};
    const specs = register[subKey]?.parameters || [];
    const statuses = sub?.parameterStatuses || {};

    return Object.entries(values)
      .map(([key, value]) => {
        const spec = specs.find((p) => p.key === key);
        const was = (Array.isArray(ticket?.triggerEvidence) ? ticket.triggerEvidence : []).find(
          (r) => r.parameter === key
        );
        return {
          parameter: key,
          label: spec?.label || titleCase(key),
          unit: spec?.unit || was?.unit || '',
          value: Number(value),
          status: String(statuses[key] || sub?.status || 'UNKNOWN').toUpperCase(),
          thenValue: was?.observedValue ?? null,
        };
      })
      .filter((r) => Number.isFinite(r.value));
  }, [locomotive, subKey, register, ticket]);

  const liveStatus = String(
    locomotive?.subsystems?.[subKey]?.status || 'UNKNOWN'
  ).toUpperCase();
  const liveUpdatedAt = locomotive?.subsystems?.[subKey]?.lastUpdatedAt || null;

  const severity = String(ticket?.severity || subsystem?.current_status || '').toUpperCase();
  const tone = sev(severity);
  const hasBreach = breached.length > 0;
  const forecast = insight && (insight.predicted !== null || insight.timeToThreshold !== null);
  const anomalyOnly = insight && !forecast && insight.score !== null;

  const faultTitle =
    ticket?.faultCode
      ? sentence(ticket.faultCode)
      : findings[0]?.code
      ? sentence(findings[0].code)
      : `${subLabel} fault`;

  return (
    <div className="axp-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="axp-panel" onClick={(e) => e.stopPropagation()}>
        <div className={`axp-head ${tone}`}>
          <div>
            <h3 className="axp-title">
              {subLabel} — {faultTitle}
            </h3>
            <div className="axp-sub">
              {ticket?.nodeId} · {ticket?.locomotiveName} · {ticket?.state} · {ticket?.workshopDepot}
            </div>
          </div>
          <div className="axp-head-right">
            <span className={`axp-chip ${tone}`}>{severity || 'UNKNOWN'}</span>
            <button type="button" className="axp-close" onClick={onClose} aria-label="Close">
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="axp-body">
          {loading && (
            <div className="axp-note">
              <Loader2 size={15} className="axp-spin" /> Fetching the cloud assessment…
            </div>
          )}

          {!loading && !subsystem && (
            <div className="axp-note warn">
              <AlertTriangle size={15} />
              {error
                ? `Cloud assessment unavailable: ${error}`
                : 'No cloud assessment is stored for this alert. The readings recorded when the fault was raised are shown below.'}
            </div>
          )}

          {/* ---- 0. The incident's own figures, as reported when it fired ---- */}
          {evidence.length > 0 && (
            <section className="axp-section">
              <div className="axp-section-head">
                <History size={16} /> Readings that triggered this alert
              </div>
              <p className="axp-para">
                Recorded by the cloud at <strong>{formatIst(triggeredAt)}</strong>, when the alert
                fired. These are the incident's own figures and do not change. How the locomotive is
                reading <em>now</em> is a separate question, answered by its health card and the live
                telemetry — not by this panel.
              </p>

              <div className="axp-param-grid">
                {evidence.map((row, i) => {
                  const tone = sev(row.status);
                  const predicted =
                    row.predictedValue !== null && row.predictedValue !== undefined;
                  // The server works this out from the two numbers; older
                  // tickets have it computed here instead.
                  const pct = predicted
                    ? null
                    : row.overshootPercent ?? overshootPercent(row.observedValue, row.threshold);
                  const direction = breachDirection(row);
                  const limitWord = limitLabel(row);
                  const eta = etaText(row.etaSeconds);

                  return (
                    <div key={`${row.parameter}-${i}`} className={`axp-param ${tone}`}>
                      <div className="axp-param-label">
                        {row.label || titleCase(row.parameter)}
                        {row.status ? (
                          <span className={`axp-chip sm ${tone}`} style={{ marginLeft: 6 }}>
                            {String(row.status).toUpperCase()}
                          </span>
                        ) : null}
                      </div>
                      <div className={`axp-param-value ${tone}`}>
                        {fmt(row.observedValue, row.unit)}
                      </div>
                      <div className="axp-param-foot">
                        {row.threshold !== null && row.threshold !== undefined && (
                          <span>
                            {limitWord}: {fmt(row.threshold, row.unit)}
                          </span>
                        )}
                        {predicted && (
                          <span className="axp-param-delta pred">
                            → {fmt(row.predictedValue, row.unit)}
                            {eta ? ` in ~${eta}` : ''}
                          </span>
                        )}
                        {pct !== null && (
                          <span className={`axp-param-delta ${tone}`}>
                            {direction === 'low' ? '↓' : '↑'} {Number(pct).toFixed(2)}%{' '}
                            {direction === 'low' ? 'below' : 'above'} limit
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {recovered && (
                <div className="axp-note">
                  <Activity size={15} />
                  <span>
                    The readings have since returned inside their limits. The request stays open:
                    equipment that misbehaved and then settled is still due an inspection, and
                    nothing here closes a work order — only the engineer's repair and the approval
                    chain do.
                  </span>
                </div>
              )}
            </section>
          )}

          {/* ---- 0b. The same subsystem as it reads right now ---- */}
          {liveReadings.length > 0 && (
            <section className="axp-section">
              <div className="axp-section-head">
                <Activity size={16} /> {subLabel} readings now
                <span className={`axp-chip sm ${sev(liveStatus)}`} style={{ marginLeft: 8 }}>
                  {liveStatus}
                </span>
              </div>
              <p className="axp-para">
                Live telemetry{liveUpdatedAt ? `, last updated ${formatIst(liveUpdatedAt)}` : ''}.
                This is the equipment's condition today and is <strong>not</strong> the evidence
                this request was raised on — the figures above are, and they do not change.
              </p>

              <div className="axp-live-grid">
                {liveReadings.map((r) => {
                  const moved =
                    r.thenValue !== null && Number.isFinite(Number(r.thenValue))
                      ? Number(r.value) - Number(r.thenValue)
                      : null;
                  return (
                    <div key={r.parameter} className={`axp-live ${sev(r.status)}`}>
                      <div className="axp-param-label">{r.label}</div>
                      <div className={`axp-live-value ${sev(r.status)}`}>
                        {fmt(r.value, r.unit)}
                      </div>
                      {moved !== null && (
                        <div className="axp-live-then">
                          At detection {fmt(r.thenValue, r.unit)} ({moved >= 0 ? '+' : '−'}
                          {fmt(Math.abs(moved), r.unit)})
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* ---- 1. Predictive warning: a limit that has not been crossed yet ---- */}
          {forecast && (
            <section className="axp-section">
              <div className="axp-section-head">
                <BrainCircuit size={16} /> AI predictive insight
              </div>

              {insight.timeToThreshold !== null && (
                <>
                  <div className="axp-hero crit">~{Math.round(insight.timeToThreshold)} seconds</div>
                  <div className="axp-hero-sub">
                    Estimated time until the critical threshold is exceeded.
                  </div>
                </>
              )}

              <div className="axp-stat-row">
                <Stat label="Current" value={fmt(insight.current, insight.unit)} />
                <Stat
                  label={insight.horizon ? `Predicted · +${Math.round(insight.horizon)}s` : 'Predicted'}
                  value={fmt(insight.predicted, insight.unit)}
                  tone="crit"
                />
                <Stat label="Critical limit" value={fmt(insight.threshold, insight.unit)} />
                {insight.score !== null && (
                  <Stat label="ML anomaly score" value={insight.score.toFixed(2)} tone="crit" />
                )}
              </div>

              <ForecastChart
                current={insight.current}
                predicted={insight.predicted}
                threshold={insight.threshold}
                horizon={insight.horizon}
                unit={insight.unit}
              />

              {insight.summary && <p className="axp-para">{insight.summary}</p>}
            </section>
          )}

          {/* ---- 2. Early anomaly: a pattern, with no limit crossed ---- */}
          {anomalyOnly && (
            <section className="axp-section">
              <div className="axp-section-head">
                <Activity size={16} /> AI early fault detection
              </div>
              <div className="axp-hero info">Abnormal operating pattern detected</div>
              <p className="axp-para">
                The model reports a deviation from normal equipment behaviour before any critical
                threshold has been breached.
              </p>

              <div className="axp-score">
                <div className="axp-score-value">{insight.score.toFixed(2)}</div>
                <div className="axp-score-max">/ 1.00</div>
              </div>
              <div className="axp-score-track">
                <div
                  className="axp-score-fill"
                  style={{ width: `${Math.max(0, Math.min(1, insight.score)) * 100}%` }}
                />
              </div>
              <div className="axp-score-ends">
                <span>Normal pattern</span>
                <span>High abnormality</span>
              </div>

              <div className="axp-stat-row">
                <Stat label="Probable fault" value={sentence(insight.probableFault) || '—'} />
                <Stat label="Critical threshold breach" value="Not detected" tone="ok" />
                <Stat
                  label="Primary affected parameter"
                  value={titleCase(insight.parameter) || '—'}
                />
                <Stat label="Time to threshold" value="Not available" />
              </div>
            </section>
          )}

          {/* ---- 3. Threshold already breached: the readings and their limits ---- */}
          {hasBreach && (
            <section className="axp-section">
              <div className="axp-section-head">
                <ShieldAlert size={16} /> Fault intelligence
              </div>
              <div className={`axp-hero ${tone}`}>
                {severity === 'CRITICAL'
                  ? 'Critical operating limits exceeded'
                  : 'Operating limits approaching'}
              </div>
              <p className="axp-para">
                {breached.length} monitored parameter{breached.length === 1 ? '' : 's'}{' '}
                {breached.length === 1 ? 'broke its' : 'broke their'} limit at fault detection.
              </p>

              <div className="axp-param-grid">
                {breached.map((p) => {
                  const pct = overshootPercent(p.observed, p.threshold);
                  const dir = breachDirection(p);
                  const ref = p.reference || {};
                  const scale = Number(ref.critical_threshold ?? p.threshold) * 1.25 || 1;
                  const fill = Math.max(4, Math.min(100, (Math.abs(p.observed) / scale) * 100));
                  return (
                    <div key={p.name} className={`axp-param ${sev(p.status)}`}>
                      <div className="axp-param-label">{p.label}</div>
                      <div className={`axp-param-value ${sev(p.status)}`}>{fmt(p.observed, p.unit)}</div>
                      <div className="axp-param-track">
                        <div className={`axp-param-fill ${sev(p.status)}`} style={{ width: `${fill}%` }} />
                      </div>
                      <div className="axp-param-foot">
                        <span>
                          {p.status === 'CRITICAL' ? 'Critical' : 'Warning'} limit:{' '}
                          {fmt(p.threshold, p.unit)}
                        </span>
                        {pct !== null && (
                          <span className={`axp-param-delta ${sev(p.status)}`}>
                            {dir === 'low' ? '↓' : '↑'} {pct.toFixed(2)}%{' '}
                            {dir === 'low' ? 'below' : 'above'} limit
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="axp-stat-row">
                <Stat label="Threshold crossing" value="Already breached" tone="crit" />
                <Stat
                  label="Maintenance priority"
                  value={guidance?.priority || frozen?.maintenance_priority || '—'}
                />
                <Stat
                  label="Historical ML prediction"
                  value={assessment?.predictive_warning_count ? 'Available' : 'Unavailable'}
                />
                <Stat label="Nearest maintenance depot" value={ticket?.workshopDepot || '—'} />
              </div>
            </section>
          )}

          {/* ---- What the ML side had to say, when it had nothing ---- */}
          {predictive && !insight && (
            <div className="axp-note">
              <BrainCircuit size={15} />
              <span>
                ML advisory: <strong>{titleCase(predictive.status)}</strong>
                {predictive.reason ? ` (${titleCase(predictive.reason)})` : ''} · stage{' '}
                {titleCase(predictive.assessment_stage) || '—'} ·{' '}
                {predictive.available_history_windows ?? '—'}/{predictive.full_history_windows ?? '—'}{' '}
                history windows. No forecast or anomaly score was published for this alert, so none is
                shown.
              </span>
            </div>
          )}

          {causes.length > 0 && (
            <section className="axp-section">
              <div className="axp-section-head">
                <Gauge size={16} /> Probable causes
              </div>
              <ul className="axp-list">
                {causes.map((c) => (
                  <li key={c}>{sentence(c)}</li>
                ))}
              </ul>
            </section>
          )}

          {actions.length > 0 && (
            <div className={`axp-action ${tone}`}>
              <Wrench size={18} />
              <div>
                <div className="axp-action-label">
                  {forecast ? 'Preventive maintenance action' : 'Corrective maintenance action'}
                </div>
                <ul className="axp-list tight">
                  {actions.slice(0, 4).map((a) => (
                    <li key={a}>{a}</li>
                  ))}
                </ul>
                {guidance?.responsible_team && (
                  <div className="axp-action-team">Responsible team: {guidance.responsible_team}</div>
                )}
              </div>
            </div>
          )}

          {/* ---- Everything the assessment carried, for whoever wants it ---- */}
          <details className="axp-tech">
            <summary>Technical details — telemetry, model outputs and assessment timestamps</summary>

            {subsystem?.parameters?.length > 0 && (
              <div className="axp-table-wrap">
                <table className="axp-table">
                  <thead>
                    <tr>
                      <th>Parameter</th>
                      <th>State</th>
                      <th>Observed</th>
                      <th>Threshold</th>
                      <th>Score</th>
                      <th>Basis</th>
                      <th>Sampled</th>
                      <th>Age</th>
                    </tr>
                  </thead>
                  <tbody>
                    {subsystem.parameters.map((p) => (
                      <tr key={p.name}>
                        <td>{titleCase(p.name)}</td>
                        <td>
                          <span className={`axp-chip sm ${sev(p.status)}`}>{p.status}</span>
                        </td>
                        <td className="mono">{fmt(p.observed_value, p.unit)}</td>
                        <td className="mono">{fmt(p.threshold, p.unit)}</td>
                        <td className="mono">{p.health_score ?? '—'}</td>
                        <td>{titleCase(p.scoring_method || p.assessment_basis)}</td>
                        <td className="mono">
                          {p.sampling_interval_seconds ? `${p.sampling_interval_seconds}s` : '—'}
                        </td>
                        <td className="mono">
                          {p.age_at_window_seconds ?? '—'}
                          {p.carried_forward ? ' · carried' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {findings.length > 0 && (
              <ul className="axp-list">
                {findings.map((f) => (
                  <li key={f.code}>
                    <strong>{sentence(f.code)}</strong> — {titleCase(f.classification)} ·{' '}
                    {String(f.severity || '').toUpperCase()}
                    {f.maintenance_recommendation ? ` · ${f.maintenance_recommendation}` : ''}
                  </li>
                ))}
              </ul>
            )}
          </details>
        </div>

        <div className="axp-foot">
          <span className="axp-foot-item">
            <Clock size={13} /> Fault detected: <strong>{formatIst(triggeredAt)}</strong>
          </span>
          {recovered && (
            <span className="axp-foot-item">
              Alert state: <strong>Recovered — inspection pending</strong>
            </span>
          )}
          <span className="axp-foot-item">
            Source: <strong>{ticket?.source === 'AWS_CLOUD' ? 'AWS Cloud rule engine' : titleCase(ticket?.source)}</strong>
          </span>
          <button type="button" className="btn btn-outline btn-sm" onClick={onClose}>
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
