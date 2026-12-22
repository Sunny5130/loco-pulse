/**
 * Predictive alerts, as the dashboard shows them.
 *
 * AWS publishes three alert categories through one `/alerts` feed, which the
 * server proxies at /api/telemetry/aws-alerts. A PREDICTIVE alert is a forecast:
 * the reading is still inside its limits, but the cloud expects it to cross one,
 * and says roughly when. These are never hidden behind a locomotive's health —
 * a healthy locomotive is exactly the one worth warning about.
 *
 * A forecast that the cloud keeps reporting for a minute raises a maintenance
 * request on the server, without anybody asking. The card then shows that
 * request's number instead of an invitation to raise one; the manual button
 * stays for the supervisor who wants to act before the minute is up.
 */

/** PREDICTIVE < WARNING < CRITICAL. Yellow, orange, red. */
export const ALERT_CATEGORIES = {
  PREDICTIVE: {
    key: 'PREDICTIVE',
    label: 'Predictive Alert',
    dot: '🟡',
    meaning: 'Potential upcoming fault',
  },
  WARNING: {
    key: 'WARNING',
    label: 'Warning Alert',
    dot: '🟠',
    meaning: 'Confirmed abnormal condition',
  },
  CRITICAL: {
    key: 'CRITICAL',
    label: 'Critical Alert',
    dot: '🔴',
    meaning: 'Severe abnormal condition',
  },
};

const PREDICTIVE_ALERT_TYPES = new Set(['PREDICTIVE', 'PREDICTION', 'PREDICTIVE_WARNING']);

const upper = (value) => String(value ?? '').toUpperCase();

/** AWS numbers its locomotives LOCO-005; this platform calls that one LOCO-05. */
export function toNodeId(awsId) {
  const match = /^LOCO-0*(\d+)$/.exec(upper(awsId));
  return match ? `LOCO-${match[1].padStart(2, '0')}` : upper(awsId);
}

/** The category an alert belongs to, from whichever field AWS filled in. */
export function alertCategory(alert) {
  if (PREDICTIVE_ALERT_TYPES.has(upper(alert?.alert_type))) return 'PREDICTIVE';
  const current = upper(alert?.current_status);
  const peak = upper(alert?.peak_severity);
  if (current === 'CRITICAL' || peak === 'CRITICAL') return 'CRITICAL';
  if (current === 'WARNING' || peak === 'WARNING') return 'WARNING';
  if (current === 'PREDICTIVE' || peak === 'PREDICTIVE') return 'PREDICTIVE';
  return 'UNKNOWN';
}

export function isActiveAlert(alert) {
  return upper(alert?.lifecycle_status) === 'ACTIVE';
}

/**
 * A forecast figure, or null when the cloud has not produced one.
 *
 * An absent forecast arrives as null, as an empty string, or as a plain 0 — and
 * 0 °C predicted, a 0 threshold or 0 seconds to a crossing all mean "not
 * computed", never a real reading. All three are dropped so the card can leave
 * the row out instead of printing a zero nobody should act on.
 */
export function forecastValue(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  if (!Number.isFinite(num) || num === 0) return null;
  return num;
}

/** A measured reading. Unlike a forecast, 0 here is a real value. */
function readingValue(raw) {
  if (raw === null || raw === undefined || raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) ? num : null;
}

/** AWS sends plain-ASCII units ("C"); the register and the UI show "°C". */
export function displayUnit(unit) {
  const u = String(unit ?? '').trim();
  if (!u) return '';
  if (u === 'C' || u.toLowerCase() === 'degc') return '°C';
  return u;
}

/** "80.74 °C" — a reading always carries its unit; trailing zeros are dropped. */
export function formatReading(value, unit) {
  if (value === null || value === undefined) return null;
  const text = String(Number(Number(value).toFixed(2)));
  const u = displayUnit(unit);
  return u ? `${text} ${u}` : text;
}

/**
 * The limit a forecast expects to cross, and which limit it is.
 *
 * The cloud names it `warning_threshold` or `critical_threshold`; only a rule
 * breach sends a plain `threshold`. Reading `threshold` alone left every
 * predictive card with no limit row at all, and calling whatever it found a
 * "Warning threshold" mislabelled the critical ones.
 */
export function resolveThreshold(alert) {
  const warning = forecastValue(alert?.warning_threshold);
  if (warning !== null) return { value: warning, kind: 'WARNING', label: 'Warning threshold' };

  const critical = forecastValue(alert?.critical_threshold);
  if (critical !== null) return { value: critical, kind: 'CRITICAL', label: 'Critical threshold' };

  const plain = forecastValue(alert?.threshold);
  if (plain === null) return { value: null, kind: '', label: 'Threshold' };

  const tier = upper(alert?.peak_severity) === 'CRITICAL' ? 'CRITICAL' : 'WARNING';
  return {
    value: plain,
    kind: tier,
    label: tier === 'CRITICAL' ? 'Critical threshold' : 'Warning threshold',
  };
}

/**
 * Seconds to the forecast crossing, from whichever field the cloud sent:
 * the countdown itself, or the timestamp it counts down to.
 */
export function resolveEtaSeconds(alert) {
  const direct = forecastValue(alert?.estimated_remaining_seconds);
  if (direct !== null && direct > 0) return direct;

  const at = Date.parse(alert?.estimated_crossing_at || alert?.estimated_crossing_time || '');
  if (Number.isNaN(at)) return null;
  const secs = (at - Date.now()) / 1000;
  return secs > 0 ? secs : null;
}

/** "58 seconds", "4 min 20 sec", "1 hr 5 min". */
export function formatEta(seconds) {
  const secs = forecastValue(seconds);
  if (secs === null || secs < 0) return null;
  const whole = Math.round(secs);
  if (whole < 90) return `${whole} ${whole === 1 ? 'second' : 'seconds'}`;
  const mins = Math.floor(whole / 60);
  if (mins < 60) {
    const rest = whole % 60;
    return rest ? `${mins} min ${rest} sec` : `${mins} min`;
  }
  const hrs = Math.floor(mins / 60);
  const restMins = mins % 60;
  return restMins ? `${hrs} hr ${restMins} min` : `${hrs} hr`;
}

export function humanize(text) {
  const t = String(text ?? '').replace(/_/g, ' ').trim().toLowerCase();
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

/** The subsystem an alert belongs to; a correlated fault names it separately. */
export function alertSubsystemKey(alert, register = {}) {
  const direct = String(alert?.subsystem ?? '').toLowerCase();
  if (direct && register[direct]) return direct;
  const primary = String(alert?.primary_subsystem ?? '').toLowerCase();
  return register[primary] ? primary : '';
}

/** When the alert last changed, for dedupe and for ordering. */
function alertStamp(alert) {
  const raw =
    alert?.last_updated ||
    alert?.updated_at ||
    alert?.detected_at ||
    alert?.first_detected_at ||
    alert?.created_at;
  const ms = Date.parse(raw || '');
  return Number.isNaN(ms) ? 0 : ms;
}

/**
 * One predictive alert, in the shape the card renders.
 *
 * Every forecast figure may come back null: the card leaves those rows out
 * rather than showing a zero.
 */
function toCard(alert, register) {
  const subsystemKey = alertSubsystemKey(alert, register);
  const spec = register[subsystemKey];
  const param = (spec?.parameters || []).find((p) => p.key === alert?.parameter) || null;
  const unit = alert?.unit || param?.unit || '';
  const nodeId = toNodeId(alert?.locomotive_id);
  const etaSeconds = resolveEtaSeconds(alert);
  const limit = resolveThreshold(alert);

  return {
    // The cloud's own identity for the incident. It is stable while the
    // incident is open, so a card tracks one incident across refreshes instead
    // of being torn down and rebuilt as a duplicate.
    incidentId: alert?.incident_id || `${nodeId}:${subsystemKey}:${alert?.parameter || 'alert'}`,
    category: 'PREDICTIVE',
    nodeId,
    locomotiveId: alert?.locomotive_id || nodeId,
    subsystemKey,
    subsystemLabel: spec?.label || humanize(alert?.subsystem) || 'Unassigned subsystem',
    parameterKey: alert?.parameter || '',
    parameterLabel: param?.label || humanize(alert?.parameter) || 'Reading',
    unit: displayUnit(unit),
    headline:
      humanize(alert?.fault_code) ||
      humanize(alert?.title) ||
      `${param?.label || humanize(alert?.parameter) || 'Reading'} predicted to cross its threshold`,
    currentValue: readingValue(alert?.current_value ?? alert?.observed_value),
    predictedValue: forecastValue(alert?.predicted_value),
    threshold: limit.value,
    thresholdKind: limit.kind,
    thresholdLabel: limit.label,
    etaSeconds,
    etaText: formatEta(etaSeconds),
    crossingAt: alert?.estimated_crossing_at || alert?.estimated_crossing_time || null,
    // The cloud run this forecast belongs to, so a card is matched only to a
    // ticket raised by the same run.
    runId: String(
      alert?.run_id || alert?.simulation_run_id || alert?.processing_run_id || alert?.session_id || ''
    ),
    predictionSource: alert?.prediction_source || '',
    recommendation: alert?.maintenance_recommendation || '',
    possibleCauses: Array.isArray(alert?.possible_causes) ? alert.possible_causes : [],
    detectedAt: alert?.detected_at || alert?.first_detected_at || null,
    updatedAt: alertStamp(alert),
  };
}

/**
 * The active predictive alerts in an /aws-alerts response, deduplicated by
 * incident id and ordered by how soon each crossing is expected.
 *
 * `nodeIds`, when given, limits the list to the locomotives the signed-in user
 * is responsible for. It is a scope, not a health filter: an alert is never
 * dropped for sitting on a locomotive that currently reads healthy.
 */
export function selectPredictiveAlerts(payload, { register = {}, nodeIds = null } = {}) {
  const alerts = Array.isArray(payload?.alerts) ? payload.alerts : [];

  const byIncident = new Map();
  for (const alert of alerts) {
    if (alertCategory(alert) !== 'PREDICTIVE' || !isActiveAlert(alert)) continue;
    const card = toCard(alert, register);
    if (nodeIds && !nodeIds.has(card.nodeId)) continue;
    // The cloud can republish one incident across windows. The newest copy
    // wins, so a card follows the latest forecast instead of stacking up.
    const seen = byIncident.get(card.incidentId);
    if (!seen || card.updatedAt >= seen.updatedAt) byIncident.set(card.incidentId, card);
  }

  return [...byIncident.values()].sort((a, b) => {
    // Soonest crossing first; an alert with no estimate sits after those with one.
    if (a.etaSeconds !== null && b.etaSeconds !== null) return a.etaSeconds - b.etaSeconds;
    if (a.etaSeconds !== null) return -1;
    if (b.etaSeconds !== null) return 1;
    return a.nodeId.localeCompare(b.nodeId);
  });
}

/**
 * The maintenance request already covering this alert, if there is one.
 *
 * The server stamps every incident id it has absorbed onto the ticket, so an
 * exact id match is the first and best answer. Failing that, a ticket on the
 * same locomotive and subsystem from the same cloud run is the same job — that
 * is how a card finds the ticket raised for a forecast whose incident id the
 * cloud has since replaced with an escalated one.
 */
export function findTicketForAlert(alert, requests = []) {
  if (!alert || !Array.isArray(requests) || requests.length === 0) return null;

  for (const ticket of requests) {
    const ids = Array.isArray(ticket?.awsIncidentIds) ? ticket.awsIncidentIds : [];
    if (ticket?.awsIncidentId === alert.incidentId || ids.includes(alert.incidentId)) {
      return ticket;
    }
  }

  for (const ticket of requests) {
    if (!ticket || ticket.nodeId !== alert.nodeId || ticket.subsystem !== alert.subsystemKey) {
      continue;
    }
    // A job that has been repaired and scheduled out is not this forecast.
    if (ticket.status === 'SCHEDULED') continue;
    // Different runs are different jobs, when the cloud names the run.
    if (alert.runId && ticket.awsRunId && ticket.awsRunId !== alert.runId) continue;
    return ticket;
  }

  return null;
}

/**
 * Counts per category across the open alerts, for the dashboard tiles.
 *
 * Counted by incident, not by row: the cloud republishes one incident across
 * windows, and a tile that counted each copy would report more open faults
 * than there are.
 */
const CATEGORY_RANK = { PREDICTIVE: 1, WARNING: 2, CRITICAL: 3 };

export function countActiveByCategory(payload) {
  const seen = new Map();
  for (const alert of Array.isArray(payload?.alerts) ? payload.alerts : []) {
    if (!isActiveAlert(alert)) continue;
    const category = alertCategory(alert);
    if (!CATEGORY_RANK[category]) continue;
    const id = alert?.incident_id || `${alert?.locomotive_id}:${alert?.subsystem}:${category}`;
    // An incident whose copies disagree is counted at the worst tier reported.
    if (!seen.has(id) || CATEGORY_RANK[category] > CATEGORY_RANK[seen.get(id)]) {
      seen.set(id, category);
    }
  }

  const counts = { PREDICTIVE: 0, WARNING: 0, CRITICAL: 0 };
  for (const category of seen.values()) counts[category] += 1;
  return counts;
}
