import https from 'https';
import {
  PARAMETER_REGISTER,
  SUBSYSTEM_TO_SPECIALTY,
  WORKFLOW_STATUS,
} from '../config/constants.js';
import { Locomotive } from '../models/Locomotive.js';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { TelemetryReading } from '../models/TelemetryReading.js';
import { getLastPhysicalPacketTime } from './telemetryService.js';
import { wsHub } from './wsService.js';

const awsHttpsAgent = new https.Agent({
  keepAlive: true,
  family: 4,
  maxSockets: 6,
});

// The cloud closes a window every 10s and publishes it about 11s later. Polling
// at half that rate means a finished window is picked up within ~5s of landing,
// which keeps the per-second replay fed instead of leaving it idle for a cycle.
const SYNC_TTL_MS = 5000;
const SYNC_INTERVAL_MS = 5000;
const AWS_REQ_TIMEOUT_MS = process.env.VERCEL ? 8000 : 20000;
const AWS_LOCO_IDS = ['LOCO-001', 'LOCO-002', 'LOCO-003', 'LOCO-004', 'LOCO-005'];

let lastSyncedAt = 0;
let syncPromise = null;
let backgroundTimer = null;
let authInvalid = false;
let lastError = null;
let lastFleetSummary = null;
let lastAlertsSummary = null;

export function isAwsCloudEnabled() {
  return (
    process.env.USE_AWS_CLOUD === 'true' &&
    Boolean(process.env.AWS_DASHBOARD_TOKEN) &&
    Boolean(process.env.AWS_API_BASE_URL)
  );
}

export function toAwsLocoId(nodeId) {
  const upper = String(nodeId || '').toUpperCase();
  const match = /^LOCO-0?(\d+)$/.exec(upper);
  if (!match) return upper;
  return `LOCO-${match[1].padStart(3, '0')}`;
}

export function toLocalNodeId(awsId) {
  const upper = String(awsId || '').toUpperCase();
  const match = /^LOCO-0*(\d+)$/.exec(upper);
  if (!match) return upper;
  return `LOCO-${match[1].padStart(2, '0')}`;
}

export function mapAwsSeverity(status) {
  const s = String(status || '').toUpperCase();
  if (s === 'CRITICAL') return 'CRITICAL';
  if (s === 'WARNING') return 'WARNING';
  // A forecast tier: the reading is still inside its limits, but the cloud
  // expects it to cross one. It is not a condition anybody can measure right
  // now, so it never stands in for a current status — see toConditionStatus.
  if (s === 'PREDICTIVE') return 'PREDICTIVE';
  if (s === 'HEALTHY' || s === 'NORMAL') return 'NORMAL';
  return 'UNKNOWN';
}

/**
 * The same severity, reduced to what a stored condition may be.
 *
 * `Locomotive.subsystems.status` and `TelemetryReading.severity` only accept
 * NORMAL / WARNING / CRITICAL (/ UNKNOWN), and a locomotive with a prediction
 * against it is healthy until the prediction comes true — which is exactly what
 * a predictive alert says. Letting PREDICTIVE through would both mis-state the
 * machine's condition and fail schema validation on save, taking the whole
 * sync down with it.
 */
function toConditionStatus(severity) {
  return severity === 'PREDICTIVE' ? 'NORMAL' : severity;
}

function getBaseUrl() {
  return (process.env.AWS_API_BASE_URL || '').replace(/\/+$/, '');
}

function awsGet(path, timeoutMs = AWS_REQ_TIMEOUT_MS) {
  if (authInvalid) {
    const err = new Error('AWS Dashboard token rejected (401). Update AWS_DASHBOARD_TOKEN.');
    err.status = 401;
    return Promise.reject(err);
  }

  const base = getBaseUrl();
  const token = process.env.AWS_DASHBOARD_TOKEN;
  if (!base || !token) {
    return Promise.reject(new Error('AWS_API_BASE_URL or AWS_DASHBOARD_TOKEN is not configured.'));
  }

  return new Promise((resolve, reject) => {
    const url = new URL(`${base}${path}`);
    const req = https.request(
      url,
      {
        method: 'GET',
        agent: awsHttpsAgent,
        family: 4,
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/json',
        },
      },
      (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => {
          if (res.statusCode === 401) {
            authInvalid = true;
            lastError = 'AWS authentication failed (401). Check DASHBOARD_TOKEN.';
            const err = new Error(lastError);
            err.status = 401;
            reject(err);
            return;
          }

          if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
            reject(
              new Error(`AWS API ${path} failed (${res.statusCode}): ${body || res.statusMessage}`)
            );
            return;
          }

          try {
            resolve(JSON.parse(body));
          } catch (parseErr) {
            reject(new Error(`Invalid JSON from AWS ${path}: ${parseErr.message}`));
          }
        });
      }
    );

    req.on('timeout', () => {
      req.destroy(new Error(`AWS API ${path} timed out after ${timeoutMs / 1000}s`));
    });
    req.on('error', (err) => {
      reject(err);
    });
    req.end();
  });
}

/**
 * Small readings keep three decimals: traction motor vibration is reported in
 * g and sits around 0.089, so rounding it to two would flatten the signal.
 */
function roundReading(value) {
  const n = Number(value);
  return Number(n.toFixed(Math.abs(n) < 10 ? 3 : 2));
}

function extractFeatureValues(features = {}, subsystemKey, ruleParams = {}) {
  const spec = PARAMETER_REGISTER[subsystemKey];
  const metrics = {};
  if (!spec) return metrics;

  for (const param of spec.parameters) {
    const f = features?.[param.key];
    const rule = ruleParams?.[param.key];
    // The value the rule engine judged — the window RMS for vibration, the
    // window average elsewhere — is the one whose status the card shows, so
    // it is the one the card has to display.
    const raw = rule?.observed_value ?? f?.mean ?? f?.max ?? f?.min;
    if (raw === undefined || raw === null || Number.isNaN(Number(raw))) continue;
    metrics[param.key] = roundReading(raw);
  }

  return metrics;
}

/** The rule engine's verdict for a subsystem, sent at the root or under `telemetry`. */
function ruleAssessmentOf(sub) {
  return sub?.rule_assessment || sub?.telemetry?.rule_assessment || null;
}

function extractParameterStatuses(sub) {
  const statuses = {};
  if (Array.isArray(sub.parameter_states)) {
    for (const ps of sub.parameter_states) {
      if (ps?.parameter) {
        statuses[ps.parameter] = mapAwsSeverity(ps.status);
      }
    }
  }
  const ruleParams = ruleAssessmentOf(sub)?.parameters;
  if (ruleParams && typeof ruleParams === 'object') {
    for (const [key, val] of Object.entries(ruleParams)) {
      if (val?.status) {
        statuses[key] = mapAwsSeverity(val.status);
      }
    }
  }
  return statuses;
}

/**
 * The health of one subsystem as the depot should see it.
 *
 * AWS leaves the subsystem roll-up `status` at UNKNOWN while a correlated fault
 * on it is still UNASSESSED — the transformer reports UNKNOWN on every
 * locomotive even though its rule assessment and all five of its parameters
 * read HEALTHY. The rule engine has judged the readings, so its verdict stands
 * in whenever AWS has no roll-up of its own; a subsystem that genuinely has no
 * readings (NO_DATA, no parameters) is the only one left UNKNOWN, and still
 * shows as such.
 */
export function resolveSubsystemStatus(sub) {
  const direct = toConditionStatus(mapAwsSeverity(sub?.status));
  if (direct !== 'UNKNOWN') return direct;

  const rule = toConditionStatus(mapAwsSeverity(ruleAssessmentOf(sub)?.status));
  if (rule !== 'UNKNOWN') return rule;

  const states = Object.values(extractParameterStatuses(sub));
  if (states.includes('CRITICAL')) return 'CRITICAL';
  if (states.includes('WARNING')) return 'WARNING';
  // A parameter under a prediction is still reading inside its limits, so the
  // subsystem roll-up stays NORMAL; the forecast is carried by the alert.
  if (states.includes('NORMAL') || states.includes('PREDICTIVE')) return 'NORMAL';
  return 'UNKNOWN';
}

/**
 * The bucket AWS files a correlated-fault incident under. Such an alert is not
 * a single out-of-range parameter: it is a named fault (GEARBOX_LUBRICATION_LOSS)
 * backed by several readings at once, listed in `evidence`, with the real
 * subsystem given as `primary_subsystem`.
 */
const CORRELATED_SUBSYSTEM = '_correlated_faults';

export function isCorrelatedAlert(alert) {
  return String(alert?.subsystem || '').toLowerCase() === CORRELATED_SUBSYSTEM;
}

/** The subsystem an alert belongs to, whether it is correlated or not. */
export function alertSubsystem(alert) {
  const direct = String(alert?.subsystem || '').toLowerCase();
  if (direct && direct !== CORRELATED_SUBSYSTEM && PARAMETER_REGISTER[direct]) return direct;
  const primary = String(alert?.primary_subsystem || '').toLowerCase();
  return PARAMETER_REGISTER[primary] ? primary : '';
}

/**
 * A forecast alert: the cloud expects a parameter to cross a threshold, but it
 * has not crossed one yet. AWS declares it through `alert_type`, and reports
 * the tier in the same `current_status` / `peak_severity` fields as every other
 * alert, so either is enough to recognise it.
 */
const PREDICTIVE_ALERT_TYPES = new Set(['PREDICTIVE', 'PREDICTION', 'PREDICTIVE_WARNING']);

export function isPredictiveAlert(alert) {
  if (PREDICTIVE_ALERT_TYPES.has(String(alert?.alert_type || '').toUpperCase())) return true;
  return (
    mapAwsSeverity(alert?.current_status) === 'PREDICTIVE' ||
    mapAwsSeverity(alert?.peak_severity) === 'PREDICTIVE'
  );
}

/** An alert still open on the cloud, as opposed to resolved/expired/superseded. */
export function isActiveAlert(alert) {
  return String(alert?.lifecycle_status || '').toUpperCase() === 'ACTIVE';
}

/**
 * The severity a ticket should carry for this alert.
 *
 * A correlated incident stays ACTIVE while its evidence cools off, so
 * `current_status` reads HEALTHY on incidents that are still open. The level
 * the incident actually reached is `peak_severity`, which is what the depot
 * has to act on.
 *
 * PREDICTIVE sits below both: it only stands when neither field reports a
 * condition that has actually gone abnormal, so an incident that was once a
 * forecast and has since crossed its threshold still reports WARNING or
 * CRITICAL, and still gets a ticket filed for it automatically.
 */
export function alertSeverity(alert) {
  const current = mapAwsSeverity(alert?.current_status);
  if (current === 'CRITICAL' || current === 'WARNING') return current;
  const peak = mapAwsSeverity(alert?.peak_severity);
  if (peak === 'CRITICAL' || peak === 'WARNING') return peak;
  if (isPredictiveAlert(alert)) return 'PREDICTIVE';
  return 'NORMAL';
}

/** AWS sends plain-ASCII units ("C"); the register and the UI show "°C". */
function displayUnit(unit) {
  const u = String(unit || '').trim();
  if (!u) return '';
  if (u === 'C' || u.toLowerCase() === 'degc') return '°C';
  return u;
}

/** The register entry for a parameter, for its label and its unit. */
function registerParameter(subsystem, parameter) {
  const spec = PARAMETER_REGISTER[String(subsystem || '').toLowerCase()];
  if (!spec || !parameter) return null;
  return spec.parameters.find((p) => p.key === parameter) || null;
}

function humanize(text) {
  const t = String(text || '').replace(/_/g, ' ').trim().toLowerCase();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

/** "45.98 %", "87.83 °C", "N/A" — a reading always carries its unit. */
function formatReading(value, unit) {
  if (value === undefined || value === null || value === '' || Number.isNaN(Number(value))) {
    return 'N/A';
  }
  // Two decimals at most, with no trailing zeros: 45.98 %, 4.5 mm/s, 60 %
  const text = String(Number(Number(value).toFixed(2)));
  const u = displayUnit(unit);
  return u ? `${text} ${u}` : text;
}

/**
 * The limit an alert is measured against, and which limit it is.
 *
 * A forecast names the level it expects to cross as `warning_threshold` or
 * `critical_threshold`; a rule breach sends a plain `threshold`. Reading only
 * `threshold` left every predictive alert with no limit at all, and labelling
 * whatever turned up as "warning" mis-stated a critical one.
 */
function resolveThreshold(source, fallbackStatus) {
  if (!source) return { value: null, kind: '' };

  const warning = source.warning_threshold;
  const critical = source.critical_threshold;
  const plain = source.threshold;

  if (warning !== undefined && warning !== null && warning !== '') {
    return { value: warning, kind: 'WARNING' };
  }
  if (critical !== undefined && critical !== null && critical !== '') {
    return { value: critical, kind: 'CRITICAL' };
  }
  if (plain !== undefined && plain !== null && plain !== '') {
    // A bare threshold belongs to whichever tier the alert is reporting.
    const s = mapAwsSeverity(fallbackStatus);
    return { value: plain, kind: s === 'CRITICAL' ? 'CRITICAL' : 'WARNING' };
  }
  return { value: null, kind: '' };
}

/**
 * Seconds until the forecast crossing.
 *
 * `estimated_remaining_seconds` is the direct answer; `estimated_crossing_at`
 * is the same thing as a timestamp, and is used when the cloud sends only that.
 */
function resolveEtaSeconds(alert) {
  const direct = Number(alert?.estimated_remaining_seconds);
  if (Number.isFinite(direct) && direct > 0) return direct;

  const at = Date.parse(alert?.estimated_crossing_at || alert?.estimated_crossing_time || '');
  if (Number.isNaN(at)) return null;
  const secs = (at - Date.now()) / 1000;
  return secs > 0 ? secs : null;
}

/**
 * Which way a reading broke its limit: 'low' or 'high'.
 *
 * The cloud states it in `direction` when it bothers to. When it does not, the
 * two numbers say it plainly — oil level 45.98 against a 60 limit is *below*,
 * and printing "above" there told the depot the opposite of the truth.
 */
function breachDirection(row) {
  const stated = String(row?.direction || '').toLowerCase();
  if (stated === 'low' || stated === 'below' || stated === 'under') return 'low';
  if (stated === 'high' || stated === 'above' || stated === 'over') return 'high';

  const observed = Number(row?.observed_value);
  const threshold = Number(row?.threshold);
  if (Number.isFinite(observed) && Number.isFinite(threshold)) {
    return observed < threshold ? 'low' : 'high';
  }
  return 'high';
}

/**
 * How far past its limit a reading sits, as a percentage of that limit.
 * Null when either figure is missing, or when the limit is zero and a
 * percentage of it would mean nothing.
 */
function overshootPercent(observed, threshold) {
  const o = Number(observed);
  const t = Number(threshold);
  if (!Number.isFinite(o) || !Number.isFinite(t) || t === 0) return null;
  return Number((Math.abs((o - t) / t) * 100).toFixed(2));
}

/** The readings behind an alert: the evidence rows, or the alert's own value. */
function alertReadings(alert, subsystem) {
  const rows = Array.isArray(alert?.evidence) && alert.evidence.length > 0
    ? alert.evidence.map((row) => {
        const limit = resolveThreshold(row, row?.status ?? alert?.current_status);
        return { ...row, threshold: limit.value ?? row?.threshold, threshold_kind: limit.kind };
      })
    : [
        (() => {
          const limit = resolveThreshold(alert, alert?.current_status ?? alert?.peak_severity);
          return {
            parameter: alert?.parameter,
            // A predictive alert reports the reading it took as `current_value`;
            // a rule breach reports it as `observed_value`.
            observed_value: alert?.observed_value ?? alert?.current_value,
            threshold: limit.value,
            threshold_kind: limit.kind,
            direction: alert?.direction,
            unit: alert?.unit,
            subsystem: alert?.subsystem,
            status: alert?.current_status,
          };
        })(),
      ];

  return rows.filter((row) => {
    if (!row?.parameter) return false;
    // A correlated fault can cite a reading from a neighbouring subsystem;
    // the ticket only carries the ones it is actually raised against.
    const rowSub = String(row.subsystem || subsystem).toLowerCase();
    return rowSub === CORRELATED_SUBSYSTEM || rowSub === subsystem;
  });
}

/**
 * One line of fault text, in the units AWS reported:
 *   "Gearbox lubrication loss — Oil Level 45.98 % below 60 %, Vibration …"
 */
export function describeAlert(alert, subsystem) {
  const faultLabel = humanize(alert?.fault_code) || humanize(subsystem);

  // A forecast reads the other way round: nothing has been breached yet, so the
  // line states the reading, where it is heading and how long that leaves.
  if (isPredictiveAlert(alert)) {
    const spec = registerParameter(alert?.subsystem || subsystem, alert?.parameter);
    const unit = alert?.unit || spec?.unit;
    const label = spec?.label || humanize(alert?.parameter) || 'Reading';
    const eta = resolveEtaSeconds(alert);
    const limit = resolveThreshold(alert, alert?.current_status ?? alert?.peak_severity);
    const limitWord = limit.kind === 'CRITICAL' ? 'critical limit' : 'warning limit';
    const parts = [
      `now ${formatReading(alert?.current_value ?? alert?.observed_value, unit)}`,
      `predicted ${formatReading(alert?.predicted_value, unit)}`,
      limit.value === null ? '' : `${limitWord} ${formatReading(limit.value, unit)}`,
      eta !== null ? `≈${Math.round(eta)}s to crossing` : '',
    ].filter(Boolean);
    return `${faultLabel || 'Predicted fault'} (predicted) — ${label} ${parts.join(', ')}`;
  }

  const readings = alertReadings(alert, subsystem);
  const parts = readings.map((row) => {
    const spec = registerParameter(row.subsystem || subsystem, row.parameter);
    const unit = row.unit || spec?.unit;
    const label = spec?.label || humanize(row.parameter);
    const direction = breachDirection(row) === 'low' ? 'below' : 'above';
    return `${label} ${formatReading(row.observed_value, unit)} ${direction} ${formatReading(
      row.threshold,
      unit
    )}`;
  });

  if (parts.length === 0) return `${faultLabel} (${alertSeverity(alert).toLowerCase()})`;
  return isCorrelatedAlert(alert) ? `${faultLabel} — ${parts.join(', ')}` : parts.join(', ');
}

/** The observed values that triggered the ticket, keyed by parameter. */
function triggerReadingsFrom(alerts, subsystem) {
  const readings = {};
  for (const alert of alerts) {
    for (const row of alertReadings(alert, subsystem)) {
      const value = Number(row.observed_value);
      if (row.observed_value === null || row.observed_value === undefined || Number.isNaN(value)) {
        continue;
      }
      readings[row.parameter] = Number(value.toFixed(2));
    }
  }
  return readings;
}

const numberOrNull = (raw) => {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
};

/**
 * The alert's own evidence, frozen onto the ticket: each reading beside the
 * limit it broke, or — for a forecast — the value predicted and the time that
 * left before the crossing.
 *
 * This is the record of what the cloud said when it raised the alarm. It is
 * written once and never refreshed, because by the time somebody opens the
 * ticket the locomotive may well be reading perfectly normally; that is the
 * machine's current health, which the dashboards show on its own.
 */
function buildTriggerEvidence(alerts, subsystem) {
  const rows = [];
  const seen = new Set();

  for (const alert of alerts) {
    const predicted = isPredictiveAlert(alert);

    for (const row of alertReadings(alert, subsystem)) {
      const key = `${alert?.incident_id || ''}::${row.parameter}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const spec = registerParameter(row.subsystem || subsystem, row.parameter);
      const observedValue = numberOrNull(row.observed_value ?? alert?.current_value);
      const threshold = numberOrNull(row.threshold);
      const direction = breachDirection(row);
      const eta = predicted ? resolveEtaSeconds(alert) : null;

      rows.push({
        parameter: row.parameter,
        label: spec?.label || humanize(row.parameter) || 'Reading',
        unit: displayUnit(row.unit || spec?.unit || ''),
        observedValue,
        threshold,
        // WARNING or CRITICAL — which limit this reading is measured against,
        // so the panel never labels a critical limit as a warning one.
        thresholdKind: row.threshold_kind || '',
        direction,
        // Worked out here, from the two numbers, so every surface that shows
        // this evidence agrees on the figure.
        overshootPercent: predicted ? null : overshootPercent(observedValue, threshold),
        status: predicted ? 'PREDICTIVE' : mapAwsSeverity(row.status ?? alert?.current_status),
        predictedValue: predicted ? numberOrNull(alert?.predicted_value) : null,
        etaSeconds: eta,
        crossingAt: predicted
          ? alert?.estimated_crossing_at || alert?.estimated_crossing_time || null
          : null,
        predictionSource: predicted ? alert?.prediction_source || '' : '',
        incidentId: alert?.incident_id || '',
        faultCode: alert?.fault_code || '',
        detectedAt: alert?.opened_at || alert?.first_detected_at || alert?.detected_at || null,
      });
    }
  }

  return rows;
}

/* ------------------------------------------------------------------------ *
 * Per-second replay
 *
 * The cloud publishes one window every 10 seconds, but each window carries the
 * individual samples the device took inside it: vibration, current and voltage
 * once a second, temperature once per window. Pushing a whole window at once
 * made every gauge jump in a single 10-second step, whatever its sampling
 * interval. The samples are queued here instead and released one per second,
 * so each parameter moves at the rate it is actually sampled at.
 * ------------------------------------------------------------------------ */
const SAMPLE_TICK_MS = 1000;
// About two windows' worth. A sync that stalls catches up by dropping the
// oldest samples rather than replaying minutes-old readings as if they were live.
const MAX_PENDING_SAMPLES = 25;

const sampleStreams = new Map();
let replayTimer = null;

/** The device's raw window message, carried as a JSON string. */
function parseHistorySnapshot(telemetry) {
  const raw = telemetry?.history_snapshot;
  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}

/**
 * One entry per instant the device sampled at, as
 * `{ at: epochMs, metrics: { parameter: value } }`.
 *
 * The snapshot stores each parameter as [offsetMs, value] pairs, so a 1s
 * parameter contributes ten entries to a 10s window and a 10s parameter one.
 */
function samplesFromSnapshot(snapshot, subsystemKey) {
  const spec = PARAMETER_REGISTER[subsystemKey];
  const series = snapshot?.subsystems?.[subsystemKey];
  const startMs = Date.parse(snapshot?.window_start || '');
  if (!spec || !series || Number.isNaN(startMs)) return [];

  const known = new Set(spec.parameters.map((p) => p.key));
  const byOffset = new Map();
  for (const [parameter, points] of Object.entries(series)) {
    if (!known.has(parameter) || !Array.isArray(points)) continue;
    for (const point of points) {
      const [offset, value] = Array.isArray(point) ? point : [];
      if (typeof offset !== 'number' || typeof value !== 'number') continue;
      if (!byOffset.has(offset)) byOffset.set(offset, {});
      byOffset.get(offset)[parameter] = roundReading(value);
    }
  }

  return [...byOffset.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([offset, metrics]) => ({ at: startMs + offset, metrics }));
}

/** Hands one window's samples to the replay, newest window last. */
function queueWindowSamples(nodeId, subsystem, samples, context, seedValues = {}) {
  if (samples.length === 0) return false;

  const key = `${nodeId}::${subsystem}`;
  let stream = sampleStreams.get(key);
  if (!stream) {
    stream = { pending: [], lastAt: 0, values: { ...seedValues } };
    sampleStreams.set(key, stream);
  }
  stream.context = context;

  let added = 0;
  for (const sample of samples) {
    if (sample.at <= stream.lastAt) continue;
    stream.pending.push(sample);
    stream.lastAt = sample.at;
    added += 1;
  }
  if (stream.pending.length > MAX_PENDING_SAMPLES) {
    stream.pending.splice(0, stream.pending.length - MAX_PENDING_SAMPLES);
  }
  return added > 0;
}

/** Releases one sample per stream — called once a second. */
function releaseQueuedSamples() {
  for (const [key, stream] of sampleStreams.entries()) {
    const sample = stream.pending.shift();
    if (!sample) continue;

    const [nodeId, subsystem] = key.split('::');
    // Slow parameters keep their last value between their own samples, so the
    // card always shows a full set of readings.
    stream.values = { ...stream.values, ...sample.metrics };
    const ctx = stream.context || {};

    wsHub.broadcast('TELEMETRY_UPDATE', {
      nodeId,
      subsystem,
      source: 'AWS_CLOUD',
      protocol: 'AWS_HTTP',
      metrics: stream.values,
      parameterStatuses: ctx.parameterStatuses || {},
      dataStatus: ctx.dataStatus || 'UNKNOWN',
      severity: ctx.severity || 'UNKNOWN',
      anomalies: [],
      recordedAt: new Date(sample.at).toISOString(),
      operationalStatus: ctx.operationalStatus,
    });
  }
}

export function startSampleReplayLoop() {
  if (replayTimer) return;
  replayTimer = setInterval(releaseQueuedSamples, SAMPLE_TICK_MS);
}

export function stopSampleReplayLoop() {
  if (replayTimer) {
    clearInterval(replayTimer);
    replayTimer = null;
  }
  sampleStreams.clear();
}

function generateTicketCode() {
  const now = new Date();
  const stamp = `${now.getFullYear().toString().slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `LP-${stamp}-${rand}`;
}

/** The rule engine files its own tickets; a person filing one is named instead. */
const RULE_ENGINE_ACTOR = {
  actorName: 'AWS Cloud Rule Engine (ap-southeast-2)',
  actorRole: 'SYSTEM',
};

/** A ticket only ever moves up this scale, never down. */
const SEVERITY_RANK = { PREDICTIVE: 1, WARNING: 2, CRITICAL: 3 };

/**
 * How long a forecast has to stand before it becomes a work order.
 *
 * A prediction that flickers for one window is noise; one the cloud is still
 * reporting a minute later is a fault on its way, and the whole point of
 * predicting it is to have somebody looking at the machine before it breaks.
 */
const PREDICTIVE_SUSTAIN_MS = 60_000;

/** A resolved incident is still worth a ticket if it was reported this recently. */
const RECOVERED_ALERT_GRACE_MS = 10 * 60_000;

/** Forgets a forecast nobody has republished for this long. */
const PREDICTIVE_TRACKER_TTL_MS = 15 * 60_000;

// How long each open forecast has been standing: incident key -> first seen.
const predictiveFirstSeen = new Map();

/** The cloud run an alert belongs to, under whichever name it was published. */
export function alertRunId(alert, fallback = '') {
  return String(
    alert?.run_id ||
      alert?.simulation_run_id ||
      alert?.processing_run_id ||
      alert?.ml_run_id ||
      alert?.session_id ||
      fallback ||
      ''
  );
}

/** When the cloud opened the incident, in epoch ms, or null. */
function alertDetectedAt(alert) {
  const ms = Date.parse(
    alert?.opened_at || alert?.first_detected_at || alert?.detected_at || alert?.created_at || ''
  );
  return Number.isNaN(ms) ? null : ms;
}

/** When the cloud last re-published the forecast, in epoch ms, or null. */
function lastForecastAt(alert) {
  const ms = Date.parse(
    alert?.last_forecast_at || alert?.last_predicted_at || alert?.last_updated || ''
  );
  return Number.isNaN(ms) ? null : ms;
}

/** When the cloud last said anything about it, in epoch ms, or null. */
function alertUpdatedAt(alert) {
  const ms = Date.parse(
    alert?.resolved_at ||
      alert?.last_updated ||
      alert?.updated_at ||
      alert?.detected_at ||
      alert?.first_detected_at ||
      ''
  );
  return Number.isNaN(ms) ? null : ms;
}

function prunePredictiveTracker(now) {
  for (const [key, entry] of predictiveFirstSeen.entries()) {
    if (now - entry.lastSeenAt > PREDICTIVE_TRACKER_TTL_MS) predictiveFirstSeen.delete(key);
  }
}

/**
 * How long this forecast has stood, in ms.
 *
 * The cloud's own window is the answer: `last_forecast_at - opened_at` is how
 * long it has gone on re-publishing the same prediction, which is exactly what
 * "sustained" means. Measuring from our first sighting instead would restart
 * the clock every time this server did, and measuring to `now` would let an
 * incident the cloud stopped forecasting an hour ago look sustained merely for
 * still being on the alert page.
 *
 * Our own first sighting is the fallback for a feed that sends neither stamp.
 */
function predictiveSustainedMs(alert, trackKey, now, active) {
  let entry = predictiveFirstSeen.get(trackKey);
  if (!entry) {
    entry = { firstSeenAt: now, lastSeenAt: now };
    predictiveFirstSeen.set(trackKey, entry);
  }
  entry.lastSeenAt = now;

  const openedAt = alertDetectedAt(alert);
  const forecastAt = lastForecastAt(alert);
  if (openedAt !== null && forecastAt !== null) {
    return Math.max(0, forecastAt - openedAt);
  }

  // No pair of cloud stamps. Fall back to whichever start we do know, measured
  // to now while the alert is live and to its resolution once it is not.
  if (openedAt !== null && openedAt < entry.firstSeenAt) entry.firstSeenAt = openedAt;
  const endedAt = active ? now : alertUpdatedAt(alert) ?? now;
  return Math.max(0, endedAt - entry.firstSeenAt);
}

/**
 * The ticket an alert group belongs to, if one is already filed.
 *
 * Scoped to the cloud run when the feed names one: run + locomotive +
 * subsystem is the identity of a job, so the same incident reported in twenty
 * consecutive windows raises one ticket, while a fault raised by the *next*
 * run is never swallowed by a work order left over from the last one.
 *
 * Incident ids are matched too, in both directions, so an escalation the cloud
 * republishes under a new id lands on the ticket it escalated from.
 */
async function findTicketForAlertGroup({ nodeId, subsystem, runId, incidentIds = [] }) {
  const or = [];

  if (incidentIds.length > 0) {
    or.push({ awsIncidentId: { $in: incidentIds } }, { awsIncidentIds: { $in: incidentIds } });
  }

  if (runId) {
    or.push({ awsRunId: runId });
  } else {
    // No run id to scope by. An escalation is then matched to whatever work
    // order is still open and still live on this subsystem; a recovered one,
    // or one already scheduled out, never blocks a fresh ticket. Tickets filed
    // before the lifecycle field existed carry no value at all, and those are
    // live by definition — hence $ne rather than an equality test.
    or.push({
      source: 'AWS_CLOUD',
      alertLifecycleStatus: { $ne: 'RECOVERED' },
      status: { $ne: WORKFLOW_STATUS.SCHEDULED },
    });
  }

  if (or.length === 0) return null;
  return MaintenanceRequest.findOne({ nodeId, subsystem, $or: or }).sort({ createdAt: -1 });
}

/**
 * Bring an existing ticket up to date with the latest state of its alert.
 *
 * Two things can happen to an open job: the condition gets worse, in which case
 * the same ticket is upgraded rather than a second one opened; or the readings
 * come back inside their limits, in which case the ticket is marked recovered
 * and *stays open*. Equipment that misbehaved and then settled is exactly the
 * equipment that needs looking at, so nothing here ever closes a work order —
 * only an engineer's repair and the sign-off chain can do that.
 */
async function applyAlertUpdateToTicket(ticket, { alerts, severity, lifecycle, subsystem }) {
  // A job that has been repaired and scheduled out is history. It is matched
  // here only so the cloud cannot raise it a second time while it keeps
  // reporting the incident; nothing about it is touched.
  if (ticket.status === WORKFLOW_STATUS.SCHEDULED) return null;

  const incidentIds = [...new Set(alerts.map((a) => a.incident_id).filter(Boolean))];
  const known = new Set([...(ticket.awsIncidentIds || []), ticket.awsIncidentId].filter(Boolean));
  const added = incidentIds.filter((id) => !known.has(id));
  let changed = false;

  if (added.length > 0) {
    ticket.awsIncidentIds = [...known, ...added];
    if (!ticket.awsIncidentId) ticket.awsIncidentId = added[0];
    changed = true;
  }

  const current = SEVERITY_RANK[ticket.severity] || 0;
  const next = SEVERITY_RANK[severity] || 0;

  if (next > current) {
    const faultSummary = alerts.map((a) => describeAlert(a, subsystem)).join('; ');
    const recommendation = [
      ...new Set(alerts.map((a) => a.maintenance_recommendation).filter(Boolean)),
    ].join(' ');
    const causes = [
      ...new Set([
        ...(ticket.possibleCauses || []),
        ...alerts.flatMap((a) => (Array.isArray(a.possible_causes) ? a.possible_causes : [])),
      ]),
    ];

    const from = ticket.severity;
    ticket.severity = severity;
    ticket.faultSummary = faultSummary;
    ticket.possibleCauses = causes;
    if (recommendation) ticket.maintenanceRecommendation = recommendation;
    ticket.faultCode = alerts.find((a) => a.fault_code)?.fault_code || ticket.faultCode;
    ticket.triggerReadings = {
      ...(ticket.triggerReadings || {}),
      ...triggerReadingsFrom(alerts, subsystem),
    };
    ticket.triggerEvidence = [
      ...(ticket.triggerEvidence || []),
      ...buildTriggerEvidence(alerts, subsystem),
    ];

    // An escalation is a new assessment of the equipment, not a footnote on the
    // old one: a forecast scored P3 · Preventive that has since broken a limit
    // is not still P3. The snapshot is re-taken so the priority, score and
    // advice on the ticket describe the condition the depot now has to act on,
    // while the readings above keep the whole history of how it got here.
    const escalatedSnapshot = await captureHealthSnapshot(ticket.nodeId, subsystem, {
      runId: ticket.awsRunId,
      incidentId: ticket.awsIncidentId,
      triggeredAt: new Date().toISOString(),
    });
    if (escalatedSnapshot) ticket.healthSnapshot = escalatedSnapshot;

    ticket.history.push({
      ...RULE_ENGINE_ACTOR,
      status: ticket.status,
      note: `Severity raised ${from} → ${severity} by the cloud rule engine: ${faultSummary}`,
      timestamp: new Date(),
    });
    changed = true;

    // A forecast that has now actually broken a limit takes the locomotive out
    // of normal service, which a forecast on its own never does.
    if (severity === 'WARNING' || severity === 'CRITICAL') {
      const loco = await Locomotive.findOne({ nodeId: ticket.nodeId });
      if (loco && ['ACTIVE', 'SCHEDULED'].includes(loco.operationalStatus)) {
        loco.operationalStatus = 'MAINTENANCE_REQUIRED';
        await loco.save();
      }
    }
  }

  if (lifecycle && lifecycle !== ticket.alertLifecycleStatus) {
    // A ticket filed before this field existed carries no previous value, so
    // filling it in is bookkeeping, not an event worth a line in the log.
    const wasKnown = Boolean(ticket.alertLifecycleStatus);
    ticket.alertLifecycleStatus = lifecycle;
    if (wasKnown || lifecycle === 'RECOVERED') {
      ticket.history.push({
        ...RULE_ENGINE_ACTOR,
        status: ticket.status,
        note:
          lifecycle === 'RECOVERED'
            ? 'Readings returned inside their limits. The request stays open — recovered equipment is still due an inspection.'
            : 'The cloud is reporting this condition again.',
        timestamp: new Date(),
      });
    }
    changed = true;
  }

  if (!changed) return null;

  await ticket.save();
  wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', ticket);
  return ticket;
}

/**
 * File one ticket for a group of AWS alerts raised on the same locomotive and
 * subsystem.
 *
 * Returns the created ticket, or null when the locomotive is unknown to us or
 * the job already has a work order — one job is one work order, however many
 * windows the cloud keeps reporting it in.
 */
async function fileTicketForAlertGroup({
  nodeId,
  subsystem,
  alerts,
  severity,
  runId = '',
  lifecycle = 'ACTIVE',
  autoFiled = true,
  actor = RULE_ENGINE_ACTOR,
  noteLead = 'AWS active incident detected',
}) {
  const incidentIds = [...new Set(alerts.map((a) => a.incident_id).filter(Boolean))];
  const existing = await findTicketForAlertGroup({ nodeId, subsystem, runId, incidentIds });
  if (existing) return null;

  const loco = await Locomotive.findOne({ nodeId });
  if (!loco) return null;

  const faultSummary = alerts.map((a) => describeAlert(a, subsystem)).join('; ');
  const incidentId = incidentIds[0] || '';
  const faultCode = alerts.find((a) => a.fault_code)?.fault_code || '';
  const possibleCauses = [
    ...new Set(alerts.flatMap((a) => (Array.isArray(a.possible_causes) ? a.possible_causes : []))),
  ];
  const recommendation = [
    ...new Set(alerts.map((a) => a.maintenance_recommendation).filter(Boolean)),
  ].join(' ');
  const detectedAtMs = alerts
    .map(alertDetectedAt)
    .filter((ms) => ms !== null)
    .sort((a, b) => a - b)[0];

  // Taken before the ticket is written, so the card on the ticket always
  // shows the assessment that went with this alert — scored fresh, and stamped
  // with the run and the incident it belongs to.
  const healthSnapshot = await captureHealthSnapshot(loco.nodeId, subsystem, {
    runId,
    incidentId,
    triggeredAt: detectedAtMs ? new Date(detectedAtMs).toISOString() : null,
  });

  const ticket = await MaintenanceRequest.create({
    ticketCode: generateTicketCode(),
    healthSnapshot,
    nodeId: loco.nodeId,
    locomotiveName: loco.name,
    state: loco.state,
    zoneCode: loco.zoneCode,
    trainLocation: loco.currentLocation,
    workshopDepot: loco.nearestDepot,
    subsystem,
    requiredSpecialty: SUBSYSTEM_TO_SPECIALTY[subsystem],
    severity,
    source: 'AWS_CLOUD',
    faultSummary,
    awsIncidentId: incidentId,
    awsIncidentIds: incidentIds,
    awsRunId: runId,
    alertLifecycleStatus: lifecycle,
    alertTriggeredAt: detectedAtMs ? new Date(detectedAtMs) : new Date(),
    autoFiled,
    faultCode,
    possibleCauses,
    maintenanceRecommendation: recommendation,
    // The values that actually tripped the rule, with the subsystem's last
    // known readings underneath for anything the incident did not cite.
    triggerReadings: {
      ...(loco.subsystems?.[subsystem]?.latestValues || {}),
      ...triggerReadingsFrom(alerts, subsystem),
    },
    triggerEvidence: buildTriggerEvidence(alerts, subsystem),
    status: WORKFLOW_STATUS.DETECTED,
    history: [
      {
        ...actor,
        status: WORKFLOW_STATUS.DETECTED,
        note:
          `${noteLead} (${severity}): ${faultSummary}` +
          (possibleCauses.length > 0 ? ` · Possible causes: ${possibleCauses.join(', ')}` : '') +
          (recommendation ? ` · ${recommendation}` : '') +
          (lifecycle === 'RECOVERED'
            ? ' · The readings had already recovered when this was filed; the request stays open for inspection.'
            : ''),
        timestamp: new Date(),
      },
    ],
  });

  // A forecast does not take a locomotive out of service: nothing has broken a
  // limit yet, and the ticket exists so somebody looks before it does.
  if (
    (severity === 'WARNING' || severity === 'CRITICAL') &&
    (loco.operationalStatus === 'ACTIVE' || loco.operationalStatus === 'SCHEDULED')
  ) {
    loco.operationalStatus = 'MAINTENANCE_REQUIRED';
    await loco.save();
  }

  wsHub.broadcast('MAINTENANCE_REQUEST_CREATED', ticket);
  return ticket;
}

/**
 * Raise a ticket by hand for one AWS incident, by incident id.
 *
 * This is the path behind the dashboard's "Create Maintenance Ticket" button on
 * a predictive alert. The rule engine now files its own ticket for a forecast
 * once that forecast has stood for a minute, so this is the early-intervention
 * route: a supervisor who does not want to wait out the minute can open the
 * work order on the spot. The incident is read back from AWS here rather than
 * taken from the browser, so the ticket always carries the cloud's own
 * evidence, and an incident already ticketed comes back as that ticket instead
 * of raising a second one.
 */
export async function resolveAwsIncident(incidentId) {
  const id = String(incidentId || '').trim();
  if (!id) {
    const err = new Error('An incident id is required.');
    err.status = 400;
    throw err;
  }

  const existing = await MaintenanceRequest.findOne({
    $or: [{ awsIncidentId: id }, { awsIncidentIds: id }],
  });
  if (existing) return { incidentId: id, existingTicket: existing };

  const data = await fetchAwsAlerts({ limit: 60 });
  const alerts = (data?.alerts || []).filter((a) => a.incident_id === id);
  if (alerts.length === 0) {
    const err = new Error('That incident is no longer published by the cloud.');
    err.status = 404;
    throw err;
  }
  if (!alerts.some(isActiveAlert)) {
    const err = new Error('That incident is no longer active — nothing to raise.');
    err.status = 409;
    throw err;
  }

  const subsystem = alerts.map(alertSubsystem).find(Boolean);
  if (!subsystem) {
    const err = new Error('That incident does not name a subsystem we monitor.');
    err.status = 422;
    throw err;
  }

  const nodeId = toLocalNodeId(alerts[0].locomotive_id);
  const locomotive = await Locomotive.findOne({ nodeId });
  if (!locomotive) {
    const err = new Error(`${nodeId} is not a locomotive on this platform.`);
    err.status = 404;
    throw err;
  }

  // The worst tier any copy of the incident reached. A forecast is filed as
  // PREDICTIVE in its own right now, rather than being rounded up to WARNING.
  const severity = alerts
    .map(alertSeverity)
    .filter((s) => SEVERITY_RANK[s])
    .sort((a, b) => SEVERITY_RANK[b] - SEVERITY_RANK[a])[0] || 'WARNING';

  return {
    incidentId: id,
    existingTicket: null,
    alerts,
    nodeId,
    subsystem,
    locomotive,
    runId: alertRunId(alerts[0], ''),
    severity,
    predicted: alerts.every(isPredictiveAlert),
  };
}

/** File the ticket for an incident already resolved by resolveAwsIncident. */
export async function createTicketForIncident(incident, actor = RULE_ENGINE_ACTOR) {
  const { alerts, nodeId, subsystem, severity, predicted, runId = '' } = incident;

  const ticket = await fileTicketForAlertGroup({
    nodeId,
    subsystem,
    runId,
    alerts,
    severity,
    autoFiled: false,
    actor,
    noteLead: predicted
      ? 'Raised by hand from an AWS predictive alert, before the automatic 60-second hold elapsed'
      : 'Raised by hand from an AWS incident',
  });

  if (ticket) return ticket;

  // Something else already covers this job. Name it, so the dashboard can send
  // the supervisor to the open work order instead of showing a bare refusal.
  const blocking = await findTicketForAlertGroup({
    nodeId,
    subsystem,
    runId,
    incidentIds: [...new Set(alerts.map((a) => a.incident_id).filter(Boolean))],
  });
  const err = new Error(
    `A maintenance request for the ${subsystem.replace(/_/g, ' ')} on ${nodeId} is already open` +
      (blocking?.ticketCode ? ` as ${blocking.ticketCode}.` : '.')
  );
  err.status = 409;
  err.ticket = blocking || null;
  throw err;
}

/** The run the newest alert in the feed belongs to. */
function latestRunIdIn(alerts, fallback) {
  let bestAt = -Infinity;
  let bestRun = String(fallback || '');
  for (const alert of alerts) {
    const runId = alertRunId(alert, fallback);
    if (!runId) continue;
    const at = alertUpdatedAt(alert) ?? alertDetectedAt(alert) ?? 0;
    if (at > bestAt) {
      bestAt = at;
      bestRun = runId;
    }
  }
  return bestRun;
}

/**
 * Turn the cloud's alert page into work orders.
 *
 * Everything the cloud raises an alarm about ends up as a ticket:
 *
 *   WARNING / CRITICAL — immediately, as before. A limit has been broken.
 *   PREDICTIVE         — once the forecast has stood for a minute. A forecast
 *                        that flickers for one window is noise; one the cloud
 *                        is still reporting sixty seconds later is a fault on
 *                        its way, and the point of predicting it is to have
 *                        somebody at the machine before it breaks.
 *
 * A resolved incident from the newest run counts too: the feed is polled every
 * few seconds and an incident can open and recover between two reads, so the
 * one case where nobody would ever see the fault is the one most worth filing.
 * Such a ticket is filed as RECOVERED and, like every other, stays open.
 *
 * Nothing here ever closes a ticket.
 */
async function createMaintenanceTicketsFromAlerts(alerts = [], payloadRunId = '') {
  if (!Array.isArray(alerts) || alerts.length === 0) return;

  const now = Date.now();
  prunePredictiveTracker(now);
  const latestRunId = latestRunIdIn(alerts, payloadRunId);

  // run + locomotive + subsystem — the identity of one job.
  const grouped = new Map();

  for (const alert of alerts) {
    const severity = alertSeverity(alert);
    if (!SEVERITY_RANK[severity]) continue; // NORMAL / UNKNOWN raise nothing

    // A correlated fault names its subsystem in `primary_subsystem`.
    const subsystem = alertSubsystem(alert);
    if (!subsystem) continue;

    const nodeId = toLocalNodeId(alert.locomotive_id);
    const runId = alertRunId(alert, payloadRunId);
    const active = isActiveAlert(alert);

    if (!active) {
      // Only the newest run's recent recoveries are back-filled. An older one
      // has either been ticketed already or belongs to a simulation nobody is
      // watching, and the whole page of resolved history the cloud keeps must
      // never turn into work orders the first time this server starts up.
      const sameRun = !latestRunId || runId === latestRunId;
      const recent = (alertUpdatedAt(alert) ?? 0) >= now - RECOVERED_ALERT_GRACE_MS;
      if (!sameRun || !recent) continue;
    }

    if (severity === 'PREDICTIVE') {
      const trackKey = `${runId}::${nodeId}::${subsystem}::${alert.incident_id || 'na'}`;
      if (predictiveSustainedMs(alert, trackKey, now, active) < PREDICTIVE_SUSTAIN_MS) continue;
    }

    const key = `${runId}::${nodeId}::${subsystem}`;
    if (!grouped.has(key)) {
      grouped.set(key, { nodeId, subsystem, runId, alerts: [], severity, active: false });
    }
    const group = grouped.get(key);
    group.alerts.push(alert);
    group.active = group.active || active;
    if ((SEVERITY_RANK[severity] || 0) > (SEVERITY_RANK[group.severity] || 0)) {
      group.severity = severity;
    }
  }

  for (const group of grouped.values()) {
    const { nodeId, subsystem, runId, alerts: groupAlerts, severity } = group;
    const lifecycle = group.active ? 'ACTIVE' : 'RECOVERED';
    const incidentIds = [...new Set(groupAlerts.map((a) => a.incident_id).filter(Boolean))];

    try {
      const existing = await findTicketForAlertGroup({ nodeId, subsystem, runId, incidentIds });
      if (existing) {
        await applyAlertUpdateToTicket(existing, {
          alerts: groupAlerts,
          severity,
          lifecycle,
          subsystem,
        });
        continue;
      }

      await fileTicketForAlertGroup({
        nodeId,
        subsystem,
        runId,
        alerts: groupAlerts,
        severity,
        lifecycle,
        noteLead:
          severity === 'PREDICTIVE'
            ? `AWS predictive alert sustained for ${PREDICTIVE_SUSTAIN_MS / 1000}s before any threshold was crossed`
            : 'AWS active incident detected',
      });
    } catch (err) {
      // One bad group must not stop the rest of the fleet being ticketed.
      console.warn(`[AWS Ticketing ${nodeId}/${subsystem}]`, err.message);
    }
  }
}

export async function syncFromAwsCloud(force = false) {
  if (!isAwsCloudEnabled() || authInvalid) return null;

  const now = Date.now();
  if (!force && lastSyncedAt && now - lastSyncedAt < SYNC_TTL_MS) {
    return lastFleetSummary;
  }

  if (syncPromise) return syncPromise;

  syncPromise = (async () => {
    try {
      const [fleetData, alertsData, ...locoDetails] = await Promise.all([
        awsGet('/fleet'),
        // 60 is the API's page maximum: the fleet carries well over a hundred
        // alerts in all, and the open incidents have to be in the page we read.
        awsGet('/alerts?limit=60'),
        ...AWS_LOCO_IDS.map((awsId) =>
          awsGet(`/locomotives/${awsId}`).catch((err) => {
            console.warn(`[AWS Loco ${awsId}]`, err.message);
            return null;
          })
        ),
      ]);

      lastFleetSummary = {
        totalLocomotives: fleetData.total_locomotives,
        healthy: fleetData.healthy,
        warning: fleetData.warning,
        critical: fleetData.critical,
        unknown: fleetData.unknown,
        activeFaultCount: fleetData.active_fault_count ?? 0,
        predictionCount: fleetData.prediction_count ?? 0,
        locomotivesRequiringMaintenance: fleetData.locomotives_requiring_maintenance ?? 0,
        locomotivesWithPredictions: fleetData.locomotives_with_predictions ?? 0,
        locomotivesFullyMonitored: fleetData.locomotives_fully_monitored ?? 0,
      };

      const alertList = alertsData.alerts || [];
      // The run the whole page belongs to, when the feed states one at the top
      // level. It is the fallback for alerts that carry no run id of their own.
      const payloadRunId = String(
        alertsData.run_id || alertsData.simulation_run_id || fleetData.run_id || ''
      );
      lastAlertsSummary = {
        runId: payloadRunId,
        totalAlerts: alertsData.total_alerts ?? alertList.length,
        // Counts come from AWS itself: the response is a page of `limit`
        // alerts, so counting the page would under-report the fleet.
        activeAlerts: alertsData.active_alert_count ?? alertList.filter(isActiveAlert).length,
        correlatedAlerts:
          alertsData.correlated_alert_count ?? alertList.filter(isCorrelatedAlert).length,
        // Forecasts that are still open. They never raise a ticket on their
        // own, so this is the only count that tells the dashboard they exist.
        predictiveAlerts:
          alertsData.predictive_alert_count ??
          alertList.filter((a) => isPredictiveAlert(a) && isActiveAlert(a)).length,
        alerts: alertList,
      };

      for (const detail of locoDetails) {
        if (!detail || !detail.locomotive_id) continue;
        const nodeId = toLocalNodeId(detail.locomotive_id);
        const loco = await Locomotive.findOne({ nodeId });
        if (!loco) continue;

        loco.awsDataStatus = detail.data_status || 'UNKNOWN';
        loco.awsLastUpdatedAt = detail.last_updated ? new Date(detail.last_updated) : null;
        const archiveBatch = [];

        for (const sub of detail.subsystems || []) {
          const subKey = String(sub.subsystem || '').toLowerCase();
          if (!PARAMETER_REGISTER[subKey]) continue;

          // Keep recent physical ESP32 packet on LOCO-01 traction_motor if AWS has no data yet
          const lastPhysical = loco.isPhysicalTractionNode ? getLastPhysicalPacketTime(nodeId) : null;
          const esp32Fresh = lastPhysical && Date.now() - lastPhysical < 20000;
          if (
            loco.isPhysicalTractionNode &&
            subKey === 'traction_motor' &&
            esp32Fresh &&
            (sub.data_status === 'NO_DATA' || sub.status === 'UNKNOWN')
          ) {
            continue;
          }

          const mappedStatus = resolveSubsystemStatus(sub);
          const features = sub.telemetry?.features || sub.features || {};
          const extractedValues = extractFeatureValues(
            features,
            subKey,
            ruleAssessmentOf(sub)?.parameters
          );
          const paramStatuses = extractParameterStatuses(sub);
          const profile =
            ruleAssessmentOf(sub)?.equipment_profile ||
            sub.parameter_states?.[0]?.equipment_profile ||
            '';

          loco.subsystems[subKey] = {
            status: mappedStatus,
            dataStatus: sub.data_status || 'UNKNOWN',
            source: 'AWS_CLOUD',
            latestValues: extractedValues,
            parameterStatuses: paramStatuses,
            equipmentProfile: profile,
            lastUpdatedAt: sub.last_updated ? new Date(sub.last_updated) : null,
          };

          if (sub.last_updated && Object.keys(extractedValues).length > 0) {
            archiveBatch.push({
              nodeId: loco.nodeId,
              subsystem: subKey,
              metrics: extractedValues,
              severity: mappedStatus,
              anomalies: [],
              recordedAt: sub.last_updated,
              protocol: 'AWS_HTTP',
            });
          }

          // Hand the window's own samples to the replay so each parameter
          // moves at its sampling interval. Only a subsystem whose window
          // carries no samples is pushed as one update per sync.
          const context = {
            parameterStatuses: paramStatuses,
            dataStatus: loco.subsystems[subKey].dataStatus,
            severity: mappedStatus,
            operationalStatus: loco.operationalStatus,
          };
          const samples = samplesFromSnapshot(parseHistorySnapshot(sub.telemetry), subKey);
          const queued = queueWindowSamples(
            loco.nodeId,
            subKey,
            samples,
            context,
            extractedValues
          );

          if (!queued) {
            wsHub.broadcast('TELEMETRY_UPDATE', {
              nodeId: loco.nodeId,
              subsystem: subKey,
              source: 'AWS_CLOUD',
              protocol: 'AWS_HTTP',
              metrics: extractedValues,
              ...context,
              anomalies: [],
              recordedAt: sub.last_updated || new Date().toISOString(),
            });
          }
        }

        await loco.save();
        await archiveReadings(archiveBatch);
      }

      await createMaintenanceTicketsFromAlerts(alertList, payloadRunId);

      lastSyncedAt = Date.now();
      lastError = null;
      return lastFleetSummary;
    } catch (err) {
      lastError = err.message;
      console.error('[AWS Cloud Sync Error]', err.message);
      return null;
    } finally {
      syncPromise = null;
    }
  })();

  return syncPromise;
}

/**
 * Store AWS readings in MongoDB so engineers can export a real history window
 * instead of only the handful of windows the AWS API returns per call.
 * One row per node + subsystem + window — re-archiving the same window updates it.
 */
export async function archiveReadings(readings = []) {
  const usable = readings.filter(
    (r) => r?.nodeId && r?.subsystem && r?.recordedAt && r.metrics && Object.keys(r.metrics).length > 0
  );
  if (usable.length === 0) return 0;

  const ops = usable.map((r) => ({
    updateOne: {
      filter: {
        nodeId: r.nodeId,
        subsystem: r.subsystem,
        recordedAt: new Date(r.recordedAt),
      },
      update: {
        $set: {
          metrics: r.metrics,
          // The archive stores measured conditions only: an UNKNOWN roll-up or
          // a forecast tier is filed as NORMAL, which is what the readings in
          // the row actually say.
          severity:
            r.severity === 'UNKNOWN' || r.severity === 'PREDICTIVE'
              ? 'NORMAL'
              : r.severity || 'NORMAL',
          anomalies: r.anomalies || [],
          source: 'AWS_CLOUD',
          protocol: r.protocol === 'ESP32 → AWS IoT' ? 'ESP32_AWS_IOT' : 'AWS_HTTP',
        },
      },
      upsert: true,
    },
  }));

  try {
    const result = await TelemetryReading.bulkWrite(ops, { ordered: false });
    return (result.upsertedCount || 0) + (result.modifiedCount || 0);
  } catch (err) {
    console.warn('[AWS Archive]', err.message);
    return 0;
  }
}

/**
 * Pull the latest AWS history windows for one subsystem and archive them.
 * Used by the export endpoint so a download always includes the newest data,
 * even for a window the background sync missed.
 */
export async function backfillAwsHistory(nodeId, subsystem, limit = 60) {
  try {
    const readings = await fetchAwsHistory(nodeId, subsystem, limit);
    return await archiveReadings(readings);
  } catch (err) {
    console.warn(`[AWS Backfill ${nodeId}/${subsystem}]`, err.message);
    return 0;
  }
}

export async function fetchAwsHistory(nodeId, subsystem, limit = 20) {
  const awsId = toAwsLocoId(nodeId);
  const clamped = Math.min(Math.max(Number(limit) || 20, 1), 60);
  const qs = new URLSearchParams({ limit: String(clamped) });
  if (subsystem) qs.set('subsystem', subsystem);

  const data = await awsGet(`/locomotives/${encodeURIComponent(awsId)}/history?${qs.toString()}`);
  const subKey = subsystem || 'traction_motor';
  const windows = data?.subsystems?.[subKey] || [];

  return windows.map((w, idx) => {
    const metrics = extractFeatureValues(
      w.features || {},
      subKey,
      ruleAssessmentOf(w)?.parameters
    );
    const ruleStatus =
      w.rule_assessment?.status ||
      w.rule_status ||
      w.status ||
      (Array.isArray(w.suspected_faults) && w.suspected_faults.length > 0 ? 'WARNING' : 'HEALTHY');
    // A history row is a window that was measured, so it carries a measured
    // condition; a forecast tier belongs to an alert, not to a past reading.
    const severity = toConditionStatus(mapAwsSeverity(ruleStatus));
    return {
      _id: w.message_id || `${awsId}-${subKey}-${idx}`,
      nodeId: toLocalNodeId(awsId),
      subsystem: subKey,
      source: 'AWS_CLOUD',
      protocol: w.source === 'physical' ? 'ESP32 → AWS IoT' : 'AWS Cloud',
      metrics,
      severity,
      anomalies: Array.isArray(w.suspected_faults) ? w.suspected_faults : [],
      recordedAt: w.window_start || w.processed_at,
    };
  });
}

export async function fetchAwsAlerts({ nodeId, limit = 20 } = {}) {
  const qs = new URLSearchParams({ limit: String(Math.min(Number(limit) || 20, 60)) });
  if (nodeId) qs.set('locomotive_id', toAwsLocoId(nodeId));
  return awsGet(`/alerts?${qs.toString()}`);
}

export function startAwsSyncLoop() {
  if (!isAwsCloudEnabled() || backgroundTimer) return;
  syncFromAwsCloud(true).catch(() => {});
  backgroundTimer = setInterval(() => {
    syncFromAwsCloud(true).catch(() => {});
  }, SYNC_INTERVAL_MS);
  startSampleReplayLoop();
  console.log(
    `[AWS Cloud] Connected to ${getBaseUrl()} ` +
      `(${SYNC_INTERVAL_MS / 1000}s window sync, readings replayed to the dashboard once a second)`
  );
}

export function stopAwsSyncLoop() {
  if (backgroundTimer) {
    clearInterval(backgroundTimer);
    backgroundTimer = null;
  }
  stopSampleReplayLoop();
  predictiveFirstSeen.clear();
}

export function getAwsCloudStatus() {
  return {
    enabled: isAwsCloudEnabled(),
    connected: isAwsCloudEnabled() && !authInvalid && !lastError && Boolean(lastSyncedAt),
    baseUrl: isAwsCloudEnabled() ? getBaseUrl() : null,
    region: 'ap-southeast-2',
    lastSyncedAt: lastSyncedAt ? new Date(lastSyncedAt).toISOString() : null,
    lastError,
    authInvalid,
    fleetSummary: lastFleetSummary,
    activeAlertsCount: lastAlertsSummary?.activeAlerts ?? 0,
    correlatedAlertsCount: lastAlertsSummary?.correlatedAlerts ?? 0,
    predictiveAlertsCount: lastAlertsSummary?.predictiveAlerts ?? 0,
    totalAlertsCount: lastAlertsSummary?.totalAlerts ?? 0,
  };
}

/* ---------------------------------------------------------------------- *
 * Unified Health API (contract 2.1.1)
 *
 * One health index per locomotive, scored on the cloud from the latest valid
 * observations. The dashboard token stays here on the server — the contract
 * is explicit that it must not reach browser code — so the frontend reads
 * these through /api/health/*.
 * ---------------------------------------------------------------------- */

/**
 * The fleet assessment is scored on request and takes 12-15s upstream, well
 * past the per-call budget the sync loop uses. It is given its own timeout and
 * a cache long enough that a dashboard refresh almost never waits on it: the
 * cloud only rescores every few minutes, and data_status reports the age.
 */
const UHA_TIMEOUT_MS = 25_000;
// Short, deliberately. A ticket is judged on the assessment taken when it was
// raised, and a five-minute cache meant a fault filed at 11:02 could be stamped
// with how the locomotive looked at 10:58 — which is how subsystems that the
// cloud had in fact scored kept arriving as UNKNOWN.
const UHA_CACHE_MS = 10_000;
// A serverless invocation has far less time than a long-lived server, so there
// the fleet endpoint only gets a short try before we assemble the same view
// from the per-locomotive endpoints, which answer in ~3s each and run in
// parallel.
const FLEET_BUDGET_MS = process.env.VERCEL ? 6_000 : UHA_TIMEOUT_MS;
const DETAIL_TIMEOUT_MS = process.env.VERCEL ? 7_000 : 15_000;
let fleetHealthCache = { at: 0, data: null };
const locoHealthCache = new Map();

/** Same fleet shape, assembled from the five per-locomotive assessments. */
async function buildFleetFromDetails() {
  const results = await Promise.allSettled(
    AWS_LOCO_IDS.map((id) => awsGet(`/health/${id}`, DETAIL_TIMEOUT_MS))
  );

  const summary = { total: 0, healthy: 0, warning: 0, critical: 0, unknown: 0 };
  const locomotives = [];
  let version = '2.1.1';

  for (const result of results) {
    if (result.status !== 'fulfilled') continue;
    const detail = result.value;
    const h = detail.health || {};
    const m = detail.maintenance || {};
    version = detail.assessment_version || version;

    const status = String(h.status || h.current_status || 'UNKNOWN').toUpperCase();
    summary.total += 1;
    if (status === 'HEALTHY' || status === 'NORMAL') summary.healthy += 1;
    else if (status === 'WARNING') summary.warning += 1;
    else if (status === 'CRITICAL') summary.critical += 1;
    else summary.unknown += 1;

    locomotives.push({
      locomotive_id: detail.locomotive_id,
      health_score: typeof h.score === 'number' ? h.score : null,
      current_status: status,
      score_status: h.score_status || 'AVAILABLE',
      maintenance_priority: m.priority || 'MONITORING_REQUIRED',
      primary_issue: m.primary_issue ?? null,
      affected_subsystem: m.affected_subsystem ?? h.primary_affected_subsystem ?? null,
      assessment_coverage_percent: h.assessment_coverage_percent ?? null,
      data_status: h.data_status || 'UNKNOWN',
      condition_basis: h.condition_basis || null,
      last_updated: h.last_updated || detail.assessed_at || null,
      recommended_action: (m.recommended_actions || [])[0] || null,
      predictive_alert_count: (detail.predictive_insights || []).length,
    });
  }

  if (!locomotives.length) {
    throw new Error('No locomotive assessments could be fetched.');
  }

  return {
    assessment_version: version,
    fleet_summary: summary,
    locomotives,
    assembled_from: 'per_locomotive_assessments',
  };
}

/** Fleet-wide health assessment, cached so many open dashboards do not each
 *  pay the upstream scoring cost. A failed refresh falls back to the last good
 *  payload rather than blanking the cards. */
export async function fetchUnifiedFleetHealth(force = false) {
  if (!force && fleetHealthCache.data && Date.now() - fleetHealthCache.at < UHA_CACHE_MS) {
    return fleetHealthCache.data;
  }
  // The fleet endpoint is authoritative (it carries maintenance_rank), but it
  // scores on request and runs ~15s. A serverless invocation cannot wait that
  // long, so there we assemble the view from the per-locomotive endpoints
  // first and keep the fleet call as the fallback.
  const fromFleet = () => awsGet('/health/fleet', FLEET_BUDGET_MS);
  const strategies = process.env.VERCEL
    ? [buildFleetFromDetails, fromFleet]
    : [fromFleet, buildFleetFromDetails];

  let firstError = null;
  for (const strategy of strategies) {
    try {
      const data = await strategy();
      fleetHealthCache = { at: Date.now(), data };
      return data;
    } catch (err) {
      if (!firstError) firstError = err;
      if (err.status === 401) break; // a rejected token will not pass either way
    }
  }

  if (fleetHealthCache.data) {
    return {
      ...fleetHealthCache.data,
      served_from_cache: true,
      cache_age_ms: Date.now() - fleetHealthCache.at,
    };
  }
  throw firstError;
}

/** Full assessment for one locomotive, by local node id (LOCO-05) or AWS id. */
export async function fetchUnifiedLocoHealth(nodeId, force = false) {
  const awsId = toAwsLocoId(nodeId);
  const cached = locoHealthCache.get(awsId);
  if (!force && cached && Date.now() - cached.at < UHA_CACHE_MS) {
    return cached.data;
  }
  try {
    const data = await awsGet(`/health/${encodeURIComponent(awsId)}`, UHA_TIMEOUT_MS);
    locoHealthCache.set(awsId, { at: Date.now(), data });
    return data;
  } catch (err) {
    if (cached?.data) {
      return { ...cached.data, served_from_cache: true, cache_age_ms: Date.now() - cached.at };
    }
    throw err;
  }
}

/**
 * Freeze the Unified Health assessment for one locomotive, to be stored on the
 * ticket raised at this moment.
 *
 * The locomotive keeps running after a fault is filed and the cloud keeps
 * rescoring it, so reading the live assessment later tells the supervisor how
 * the machine is doing *now* — not how bad it was when the alert fired. The
 * ticket needs the latter, so the row is copied once, at creation, and never
 * refreshed. Returns null when the cloud cannot be reached, in which case the
 * dashboards fall back to the live feed as before.
 */
export async function captureHealthSnapshot(nodeId, subsystem = '', incident = {}) {
  if (!isAwsCloudEnabled()) {
    return null;
  }

  const stamp = (row) => ({
    ...row,
    nodeId,
    captured_at: new Date().toISOString(),
    // What this assessment was taken for, so a reader can tell whether it
    // actually lines up with the incident rather than having to assume it does.
    alert_context: {
      subsystem: subsystem || null,
      run_id: incident.runId || null,
      incident_id: incident.incidentId || null,
      triggered_at: incident.triggeredAt || null,
    },
  });

  // The detailed evidence behind the faulted subsystem: the readings that
  // broke their limits, the thresholds they broke, what the rule engine made
  // of them and what the ML side had (or had not) assessed. It is frozen with
  // the ticket so "Detailed Explanation" always reconstructs the alert, not
  // whatever the locomotive is doing by the time somebody opens it.
  //
  // Read fresh, never from cache: the whole value of this row is that it
  // belongs to the moment the alert fired.
  let detail = null;
  let fetchError = null;
  try {
    detail = await fetchUnifiedLocoHealth(nodeId, true);
  } catch (err) {
    fetchError = err?.message || 'The cloud assessment could not be read.';
    detail = null;
  }

  const subsystemDetail = subsystem
    ? (detail?.subsystems || []).find(
        (s) => String(s.subsystem || '').toLowerCase() === String(subsystem).toLowerCase()
      ) || null
    : null;

  /**
   * Why there is no usable subsystem assessment, when there is none.
   *
   * An UNKNOWN with no explanation is the least useful thing a maintenance
   * screen can show: it reads as a bug, and a depot cannot tell "the sensor is
   * dead" from "the cloud was busy". Each case is named instead.
   */
  const unavailableReason = (() => {
    if (fetchError) return { code: 'CLOUD_UNREACHABLE', detail: fetchError };
    if (!subsystem) return null;
    if (!detail) return { code: 'CLOUD_UNREACHABLE', detail: 'No assessment was returned.' };
    if (!subsystemDetail) {
      return {
        code: 'SUBSYSTEM_NOT_ASSESSED',
        detail: `The assessment covered ${(detail.subsystems || []).length} subsystem(s) and did not include ${subsystem.replace(/_/g, ' ')}.`,
      };
    }
    const dataStatus = String(subsystemDetail.data_status || '').toUpperCase();
    if (dataStatus === 'NO_DATA') {
      return {
        code: 'NO_DATA',
        detail: 'The cloud received no readings for this subsystem in the scored window.',
      };
    }
    const status = String(
      subsystemDetail.current_status || subsystemDetail.status || ''
    ).toUpperCase();
    if (!status || status === 'UNKNOWN') {
      const pa = subsystemDetail.predictive_assessment;
      if (pa?.status) {
        return {
          code: 'ML_UNASSESSED',
          detail: `The model reports ${String(pa.status).replace(/_/g, ' ').toLowerCase()}${
            pa.reason ? ` (${String(pa.reason).replace(/_/g, ' ').toLowerCase()})` : ''
          }; ${pa.available_history_windows ?? '—'} of ${pa.full_history_windows ?? '—'} history windows are available.`,
        };
      }
      return { code: 'NOT_SCORED', detail: 'The cloud published no status for this subsystem.' };
    }
    return null;
  })();

  // The run the assessment was scored in, against the run the alert came from.
  // When they disagree the assessment describes a different pass over the data,
  // which is worth saying rather than presenting it as this incident's own.
  const assessmentRunId = detail?.ml_run_id || null;
  const runMismatch = Boolean(
    incident.runId && assessmentRunId && String(assessmentRunId) !== String(incident.runId)
  );

  const context = detail
    ? {
        subsystem_detail: subsystemDetail,
        subsystem_key: subsystem || null,
        unavailable_reason: unavailableReason,
        active_faults: (detail.active_faults || []).filter(
          (f) =>
            !subsystem ||
            String(f.subsystem || '').toLowerCase() === String(subsystem).toLowerCase()
        ),
        assessment: {
          assessed_at: detail.assessed_at || null,
          assessment_version: detail.assessment_version || null,
          scoring_policy_version: detail.scoring_policy_version || null,
          ml_run_id: assessmentRunId,
          alert_run_id: incident.runId || null,
          run_mismatch: runMismatch,
          // How far the assessment sits from the moment the alert fired.
          lag_ms:
            incident.triggeredAt && detail.assessed_at
              ? Math.abs(Date.parse(detail.assessed_at) - Date.parse(incident.triggeredAt)) || null
              : null,
          ml_processing: detail.ml_processing ?? null,
          predictive_warning_count: detail.predictive_warning_count ?? 0,
          anomaly_count: detail.anomaly_count ?? 0,
          assessment_quality: detail.assessment_quality || null,
        },
      }
    : {
        subsystem_detail: null,
        subsystem_key: subsystem || null,
        unavailable_reason: unavailableReason,
      };

  // The fleet row carries maintenance_rank, which nothing here depends on, and
  // scoring it costs 12-15s upstream. Now that the cache is ten seconds, asking
  // for it would re-score the whole fleet on every ticket and stall the sync
  // loop, so only an already-cached fleet payload is consulted — never a fetch.
  const fleetRow = (fleetHealthCache.data?.locomotives || []).find(
    (r) => toLocalNodeId(r.locomotive_id) === nodeId
  );
  if (fleetRow && detail) {
    // The per-locomotive assessment was just read fresh, so it wins wherever
    // the two disagree; the fleet row only fills in what it alone knows.
    const h = detail.health || {};
    const m = detail.maintenance || {};
    return stamp({
      ...fleetRow,
      health_score: typeof h.score === 'number' ? h.score : fleetRow.health_score,
      current_status: String(
        h.status || h.current_status || fleetRow.current_status || 'UNKNOWN'
      ).toUpperCase(),
      score_status: h.score_status || fleetRow.score_status || 'AVAILABLE',
      maintenance_priority: m.priority || fleetRow.maintenance_priority,
      primary_issue: m.primary_issue ?? fleetRow.primary_issue ?? null,
      data_status: h.data_status || fleetRow.data_status || 'UNKNOWN',
      last_updated: h.last_updated || detail.assessed_at || fleetRow.last_updated || null,
      recommended_action: (m.recommended_actions || [])[0] || fleetRow.recommended_action || null,
      ...context,
    });
  }
  if (fleetRow && !detail) return stamp({ ...fleetRow, ...context });

  // No assessment at all. The row is still written, carrying the reason, so
  // the ticket can say why rather than showing a bare UNKNOWN.
  if (!detail) {
    return stamp({
      locomotive_id: toAwsLocoId(nodeId),
      health_score: null,
      current_status: 'UNKNOWN',
      score_status: 'UNAVAILABLE',
      maintenance_priority: 'MONITORING_REQUIRED',
      primary_issue: null,
      affected_subsystem: subsystem || null,
      data_status: 'UNKNOWN',
      last_updated: null,
      recommended_action: null,
      ...context,
    });
  }

  const h = detail.health || {};
  const m = detail.maintenance || {};
  return stamp({
    locomotive_id: detail.locomotive_id || toAwsLocoId(nodeId),
    health_score: typeof h.score === 'number' ? h.score : null,
    current_status: String(h.status || h.current_status || 'UNKNOWN').toUpperCase(),
    score_status: h.score_status || 'AVAILABLE',
    maintenance_priority: m.priority || 'MONITORING_REQUIRED',
    primary_issue: m.primary_issue ?? null,
    affected_subsystem: m.affected_subsystem ?? h.primary_affected_subsystem ?? null,
    assessment_coverage_percent: h.assessment_coverage_percent ?? null,
    data_status: h.data_status || 'UNKNOWN',
    last_updated: h.last_updated || detail.assessed_at || null,
    recommended_action: (m.recommended_actions || [])[0] || null,
    ...context,
  });
}
