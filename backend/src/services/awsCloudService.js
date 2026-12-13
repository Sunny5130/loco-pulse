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

const SYNC_TTL_MS = 10000;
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
  if (s === 'HEALTHY' || s === 'NORMAL') return 'NORMAL';
  return 'UNKNOWN';
}

function getBaseUrl() {
  return (process.env.AWS_API_BASE_URL || '').replace(/\/+$/, '');
}

function awsGet(path) {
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
        timeout: AWS_REQ_TIMEOUT_MS,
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
      req.destroy(new Error(`AWS API ${path} timed out after ${AWS_REQ_TIMEOUT_MS / 1000}s`));
    });
    req.on('error', (err) => {
      reject(err);
    });
    req.end();
  });
}

function extractFeatureValues(features = {}, subsystemKey) {
  const spec = PARAMETER_REGISTER[subsystemKey];
  const metrics = {};
  if (!spec) return metrics;

  for (const param of spec.parameters) {
    const f = features?.[param.key];
    if (!f || typeof f !== 'object') continue;

    if (param.isBinary) {
      if (typeof f.sample_count === 'number' && f.sample_count > 0) {
        metrics[param.key] = f.active_count > 0 ? 1 : 0;
      }
      continue;
    }

    const raw = f.mean ?? f.max ?? f.min ?? f.observed_value;
    if (raw !== undefined && raw !== null && !Number.isNaN(Number(raw))) {
      metrics[param.key] = Number(Number(raw).toFixed(2));
    }
  }

  return metrics;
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
  const ruleParams = sub.telemetry?.rule_assessment?.parameters;
  if (ruleParams && typeof ruleParams === 'object') {
    for (const [key, val] of Object.entries(ruleParams)) {
      if (val?.status) {
        statuses[key] = mapAwsSeverity(val.status);
      }
    }
  }
  return statuses;
}

function generateTicketCode() {
  const now = new Date();
  const stamp = `${now.getFullYear().toString().slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `LP-${stamp}-${rand}`;
}

async function createMaintenanceTicketsFromAlerts(alerts = []) {
  const activeAlerts = alerts.filter(
    (a) =>
      String(a.lifecycle_status || '').toUpperCase() === 'ACTIVE' &&
      ['WARNING', 'CRITICAL'].includes(String(a.current_status || '').toUpperCase())
  );

  // Group active alerts by nodeId + subsystem
  const grouped = new Map();
  for (const alert of activeAlerts) {
    const nodeId = toLocalNodeId(alert.locomotive_id);
    const subsystem = String(alert.subsystem || '').toLowerCase();
    if (!PARAMETER_REGISTER[subsystem]) continue;
    const key = `${nodeId}::${subsystem}`;
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(alert);
  }

  for (const [key, groupAlerts] of grouped.entries()) {
    const [nodeId, subsystem] = key.split('::');
    const existingOpen = await MaintenanceRequest.findOne({
      nodeId,
      subsystem,
      status: { $ne: WORKFLOW_STATUS.SCHEDULED },
    });
    if (existingOpen) continue;

    const loco = await Locomotive.findOne({ nodeId });
    if (!loco) continue;

    const hasCritical = groupAlerts.some(
      (a) => String(a.current_status || '').toUpperCase() === 'CRITICAL'
    );
    const severity = hasCritical ? 'CRITICAL' : 'WARNING';

    const faultSummary = groupAlerts
      .map((a) => {
        const paramLabel = a.parameter ? a.parameter.replace(/_/g, ' ') : subsystem;
        const obs = a.observed_value !== undefined && a.observed_value !== null ? a.observed_value : 'N/A';
        const thr = a.threshold !== undefined && a.threshold !== null ? a.threshold : 'N/A';
        return `${paramLabel} ${String(a.current_status).toLowerCase()} (${obs} vs threshold ${thr})`;
      })
      .join('; ');

    const ticket = await MaintenanceRequest.create({
      ticketCode: generateTicketCode(),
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
      triggerReadings: loco.subsystems?.[subsystem]?.latestValues || {},
      status: WORKFLOW_STATUS.DETECTED,
      history: [
        {
          status: WORKFLOW_STATUS.DETECTED,
          actorName: 'AWS Cloud Rule Engine (ap-southeast-2)',
          actorRole: 'SYSTEM',
          note: `AWS active incident detected (${severity}): ${faultSummary}`,
          timestamp: new Date(),
        },
      ],
    });

    if (loco.operationalStatus === 'ACTIVE' || loco.operationalStatus === 'SCHEDULED') {
      loco.operationalStatus = 'MAINTENANCE_REQUIRED';
      await loco.save();
    }

    wsHub.broadcast('MAINTENANCE_REQUEST_CREATED', ticket);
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
        awsGet('/alerts?limit=50'),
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
      };
      lastAlertsSummary = {
        totalAlerts: alertsData.total_alerts ?? (alertsData.alerts || []).length,
        alerts: alertsData.alerts || [],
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

          const mappedStatus = mapAwsSeverity(sub.status);
          const features = sub.telemetry?.features || {};
          const extractedValues = extractFeatureValues(features, subKey);
          const paramStatuses = extractParameterStatuses(sub);
          const profile =
            sub.telemetry?.rule_assessment?.equipment_profile ||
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

          wsHub.broadcast('TELEMETRY_UPDATE', {
            nodeId: loco.nodeId,
            subsystem: subKey,
            source: 'AWS_CLOUD',
            protocol: 'AWS_HTTP',
            metrics: extractedValues,
            parameterStatuses: paramStatuses,
            dataStatus: loco.subsystems[subKey].dataStatus,
            severity: mappedStatus,
            anomalies: [],
            recordedAt: sub.last_updated || new Date().toISOString(),
            operationalStatus: loco.operationalStatus,
          });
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
          severity: r.severity === 'UNKNOWN' ? 'NORMAL' : r.severity || 'NORMAL',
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
    const metrics = extractFeatureValues(w.features || {}, subKey);
    const ruleStatus =
      w.rule_assessment?.status ||
      w.rule_status ||
      w.status ||
      (Array.isArray(w.suspected_faults) && w.suspected_faults.length > 0 ? 'WARNING' : 'HEALTHY');
    const severity = mapAwsSeverity(ruleStatus);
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
  const qs = new URLSearchParams({ limit: String(Math.min(Number(limit) || 20, 50)) });
  if (nodeId) qs.set('locomotive_id', toAwsLocoId(nodeId));
  return awsGet(`/alerts?${qs.toString()}`);
}

export function startAwsSyncLoop() {
  if (!isAwsCloudEnabled() || backgroundTimer) return;
  syncFromAwsCloud(true).catch(() => {});
  backgroundTimer = setInterval(() => {
    syncFromAwsCloud(true).catch(() => {});
  }, 10000);
  console.log(`[AWS Cloud] Connected to ${getBaseUrl()} (10s polling sync active)`);
}

export function stopAwsSyncLoop() {
  if (backgroundTimer) {
    clearInterval(backgroundTimer);
    backgroundTimer = null;
  }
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
    activeAlertsCount: lastAlertsSummary
      ? (lastAlertsSummary.alerts || []).filter((a) => a.lifecycle_status === 'ACTIVE').length
      : 0,
  };
}
