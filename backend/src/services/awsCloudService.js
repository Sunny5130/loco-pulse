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

/** The readings behind an alert: the evidence rows, or the alert's own value. */
function alertReadings(alert, subsystem) {
  const rows = Array.isArray(alert?.evidence) && alert.evidence.length > 0
    ? alert.evidence
    : [
        {
          parameter: alert?.parameter,
          // A predictive alert reports the reading it took as `current_value`;
          // a rule breach reports it as `observed_value`.
          observed_value: alert?.observed_value ?? alert?.current_value,
          threshold: alert?.threshold,
          direction: alert?.direction,
          unit: alert?.unit,
          subsystem: alert?.subsystem,
          status: alert?.current_status,
        },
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
    const eta = Number(alert?.estimated_remaining_seconds);
    const parts = [
      `now ${formatReading(alert?.current_value ?? alert?.observed_value, unit)}`,
      `predicted ${formatReading(alert?.predicted_value, unit)}`,
      `threshold ${formatReading(alert?.threshold, unit)}`,
      Number.isFinite(eta) && eta > 0 ? `≈${Math.round(eta)}s to crossing` : '',
    ].filter(Boolean);
    return `${faultLabel || 'Predicted fault'} (predicted) — ${label} ${parts.join(', ')}`;
  }

  const readings = alertReadings(alert, subsystem);
  const parts = readings.map((row) => {
    const spec = registerParameter(row.subsystem || subsystem, row.parameter);
    const unit = row.unit || spec?.unit;
    const direction = String(row.direction || '').toLowerCase() === 'low' ? 'below' : 'above';
    const label = spec?.label || humanize(row.parameter);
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

/**
 * File one ticket for a group of AWS alerts raised on the same locomotive and
 * subsystem.
 *
 * Returns the created ticket, or null when the locomotive is unknown to us or
 * that subsystem already has a ticket open — one job is one work order,
 * however many windows the cloud keeps reporting it in.
 */
async function fileTicketForAlertGroup({
  nodeId,
  subsystem,
  alerts,
  severity,
  actor = RULE_ENGINE_ACTOR,
  noteLead = 'AWS active incident detected',
}) {
  const existingOpen = await MaintenanceRequest.findOne({
    nodeId,
    subsystem,
    status: { $ne: WORKFLOW_STATUS.SCHEDULED },
  });
  if (existingOpen) return null;

  const loco = await Locomotive.findOne({ nodeId });
  if (!loco) return null;

  const faultSummary = alerts.map((a) => describeAlert(a, subsystem)).join('; ');
  const incidentId = alerts.find((a) => a.incident_id)?.incident_id || '';
  const faultCode = alerts.find((a) => a.fault_code)?.fault_code || '';
  const possibleCauses = [
    ...new Set(alerts.flatMap((a) => (Array.isArray(a.possible_causes) ? a.possible_causes : []))),
  ];
  const recommendation = [
    ...new Set(alerts.map((a) => a.maintenance_recommendation).filter(Boolean)),
  ].join(' ');

  // Taken before the ticket is written, so the card on the ticket always
  // shows the assessment that went with this alert.
  const healthSnapshot = await captureHealthSnapshot(loco.nodeId, subsystem);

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
    faultCode,
    possibleCauses,
    maintenanceRecommendation: recommendation,
    // The values that actually tripped the rule, with the subsystem's last
    // known readings underneath for anything the incident did not cite.
    triggerReadings: {
      ...(loco.subsystems?.[subsystem]?.latestValues || {}),
      ...triggerReadingsFrom(alerts, subsystem),
    },
    status: WORKFLOW_STATUS.DETECTED,
    history: [
      {
        ...actor,
        status: WORKFLOW_STATUS.DETECTED,
        note:
          `${noteLead} (${severity}): ${faultSummary}` +
          (possibleCauses.length > 0 ? ` · Possible causes: ${possibleCauses.join(', ')}` : '') +
          (recommendation ? ` · ${recommendation}` : ''),
        timestamp: new Date(),
      },
    ],
  });

  if (loco.operationalStatus === 'ACTIVE' || loco.operationalStatus === 'SCHEDULED') {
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
 * a predictive alert: automatic ticketing deliberately stays restricted to
 * WARNING and CRITICAL, so a forecast only becomes a work order when somebody
 * decides it should. The incident is read back from AWS here rather than taken
 * from the browser, so the ticket always carries the cloud's own evidence.
 *
 * A forecast is filed as WARNING — the ticket severity field only carries
 * WARNING or CRITICAL, and a prediction is the milder of the two.
 */
export async function resolveAwsIncident(incidentId) {
  const id = String(incidentId || '').trim();
  if (!id) {
    const err = new Error('An incident id is required.');
    err.status = 400;
    throw err;
  }

  const existing = await MaintenanceRequest.findOne({ awsIncidentId: id });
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

  return {
    incidentId: id,
    existingTicket: null,
    alerts,
    nodeId,
    subsystem,
    locomotive,
    severity: alerts.some((a) => alertSeverity(a) === 'CRITICAL') ? 'CRITICAL' : 'WARNING',
    predicted: alerts.every(isPredictiveAlert),
  };
}

/** File the ticket for an incident already resolved by resolveAwsIncident. */
export async function createTicketForIncident(incident, actor = RULE_ENGINE_ACTOR) {
  const { alerts, nodeId, subsystem, severity, predicted } = incident;

  const ticket = await fileTicketForAlertGroup({
    nodeId,
    subsystem,
    alerts,
    severity,
    actor,
    noteLead: predicted
      ? 'Raised from an AWS predictive alert before any threshold was crossed'
      : 'Raised by hand from an AWS incident',
  });

  if (!ticket) {
    const err = new Error(
      `A maintenance request for the ${subsystem.replace(/_/g, ' ')} on ${nodeId} is already open.`
    );
    err.status = 409;
    throw err;
  }

  return ticket;
}

async function createMaintenanceTicketsFromAlerts(alerts = []) {
  // Automatic ticketing stays restricted to confirmed abnormal conditions.
  // PREDICTIVE alerts are shown on the dashboard and ticketed only on request.
  const activeAlerts = alerts.filter(
    (a) => isActiveAlert(a) && ['WARNING', 'CRITICAL'].includes(alertSeverity(a))
  );
  if (activeAlerts.length === 0) return;

  // One ticket per AWS incident. The incident id is stable for as long as the
  // incident is open, so a job that has already been repaired and scheduled
  // out never comes back as a second ticket while AWS still reports it.
  const incidentIds = [...new Set(activeAlerts.map((a) => a.incident_id).filter(Boolean))];
  const filed = await MaintenanceRequest.find({ awsIncidentId: { $in: incidentIds } })
    .select('awsIncidentId')
    .lean();
  const alreadyFiled = new Set(filed.map((t) => t.awsIncidentId));

  // Group the remaining alerts by nodeId + subsystem
  const grouped = new Map();
  for (const alert of activeAlerts) {
    if (alert.incident_id && alreadyFiled.has(alert.incident_id)) continue;
    // A correlated fault names its subsystem in `primary_subsystem`
    const subsystem = alertSubsystem(alert);
    if (!subsystem) continue;
    const nodeId = toLocalNodeId(alert.locomotive_id);
    const key = `${nodeId}::${subsystem}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(alert);
  }

  for (const [key, groupAlerts] of grouped.entries()) {
    const [nodeId, subsystem] = key.split('::');
    const hasCritical = groupAlerts.some((a) => alertSeverity(a) === 'CRITICAL');
    await fileTicketForAlertGroup({
      nodeId,
      subsystem,
      alerts: groupAlerts,
      severity: hasCritical ? 'CRITICAL' : 'WARNING',
    });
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
      lastAlertsSummary = {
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

      await createMaintenanceTicketsFromAlerts(alertsData.alerts || []);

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
const UHA_CACHE_MS = 5 * 60_000;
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
export async function captureHealthSnapshot(nodeId, subsystem = '') {
  if (!isAwsCloudEnabled()) return null;

  const stamp = (row) => ({ ...row, nodeId, captured_at: new Date().toISOString() });

  // The detailed evidence behind the faulted subsystem: the readings that
  // broke their limits, the thresholds they broke, what the rule engine made
  // of them and what the ML side had (or had not) assessed. It is frozen with
  // the ticket so "Detailed Explanation" always reconstructs the alert, not
  // whatever the locomotive is doing by the time somebody opens it.
  let detail = null;
  try {
    detail = await fetchUnifiedLocoHealth(nodeId);
  } catch {
    detail = null;
  }

  const subsystemDetail = subsystem
    ? (detail?.subsystems || []).find(
        (s) => String(s.subsystem || '').toLowerCase() === String(subsystem).toLowerCase()
      ) || null
    : null;

  const context = detail
    ? {
        subsystem_detail: subsystemDetail,
        active_faults: (detail.active_faults || []).filter(
          (f) =>
            !subsystem ||
            String(f.subsystem || '').toLowerCase() === String(subsystem).toLowerCase()
        ),
        assessment: {
          assessed_at: detail.assessed_at || null,
          assessment_version: detail.assessment_version || null,
          scoring_policy_version: detail.scoring_policy_version || null,
          ml_run_id: detail.ml_run_id || null,
          ml_processing: detail.ml_processing ?? null,
          predictive_warning_count: detail.predictive_warning_count ?? 0,
          anomaly_count: detail.anomaly_count ?? 0,
          assessment_quality: detail.assessment_quality || null,
        },
      }
    : {};

  try {
    const fleet = await fetchUnifiedFleetHealth();
    const row = (fleet?.locomotives || []).find((r) => toLocalNodeId(r.locomotive_id) === nodeId);
    if (row) return stamp({ ...row, ...context });
  } catch {
    // fall through to the per-locomotive assessment we already hold
  }

  if (!detail) return null;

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
