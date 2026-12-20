import {
  PARAMETER_REGISTER,
  SUBSYSTEM_TO_SPECIALTY,
  WORKFLOW_STATUS,
} from '../config/constants.js';
import { Locomotive } from '../models/Locomotive.js';
import { TelemetryReading } from '../models/TelemetryReading.js';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { wsHub } from './wsService.js';

// Track last physical ESP32 packet time per node
const lastPhysicalPacketByNode = new Map();

export function markPhysicalTelemetryReceived(nodeId) {
  lastPhysicalPacketByNode.set(nodeId, Date.now());
}

export function getLastPhysicalPacketTime(nodeId) {
  return lastPhysicalPacketByNode.get(nodeId) || null;
}

/**
 * Evaluates incoming parameter metrics against the PDF parameter register thresholds.
 */
export function evaluateSubsystemMetrics(subsystem, metrics) {
  const spec = PARAMETER_REGISTER[subsystem];
  if (!spec) {
    throw new Error(`Unknown subsystem: ${subsystem}`);
  }

  let severity = 'NORMAL';
  const anomalies = [];

  for (const param of spec.parameters) {
    const val = metrics[param.key];
    if (val === undefined || val === null || Number.isNaN(Number(val))) continue;
    const num = Number(val);

    if (param.isBinary) {
      if (num >= 1) {
        severity = 'CRITICAL';
        anomalies.push(`${param.label} triggered (1)`);
      }
      continue;
    }

    if (param.criticalThreshold !== undefined && num >= param.criticalThreshold) {
      severity = 'CRITICAL';
      anomalies.push(`${param.label} critical high (${num} ${param.unit} >= ${param.criticalThreshold} ${param.unit})`);
    } else if (param.lowCriticalThreshold !== undefined && num <= param.lowCriticalThreshold) {
      severity = 'CRITICAL';
      anomalies.push(`${param.label} critical low (${num} ${param.unit} <= ${param.lowCriticalThreshold} ${param.unit})`);
    } else if (param.warningThreshold !== undefined && num >= param.warningThreshold) {
      if (severity !== 'CRITICAL') severity = 'WARNING';
      anomalies.push(`${param.label} high warning (${num} ${param.unit} >= ${param.warningThreshold} ${param.unit})`);
    } else if (param.lowWarningThreshold !== undefined && num <= param.lowWarningThreshold) {
      if (severity !== 'CRITICAL') severity = 'WARNING';
      anomalies.push(`${param.label} low warning (${num} ${param.unit} <= ${param.lowWarningThreshold} ${param.unit})`);
    }
  }

  return { severity, anomalies };
}

function generateTicketCode() {
  const now = new Date();
  const stamp = `${now.getFullYear().toString().slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}${String(
    now.getDate()
  ).padStart(2, '0')}`;
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `LP-${stamp}-${rand}`;
}

/**
 * Persists a telemetry sample, updates the locomotive's live state, broadcasts via WebSocket,
 * and automatically creates a MaintenanceRequest if a fault (WARNING/CRITICAL) is detected
 * and no open ticket already exists for that locomotive + subsystem.
 */
export async function ingestTelemetry({
  nodeId,
  subsystem,
  metrics,
  source = 'SIMULATED',
  protocol = 'INTERNAL_SIM',
}) {
  const loco = await Locomotive.findOne({ nodeId });
  if (!loco) {
    throw new Error(`Locomotive ${nodeId} not found.`);
  }

  if (!PARAMETER_REGISTER[subsystem]) {
    throw new Error(`Invalid subsystem: ${subsystem}`);
  }

  if (source === 'PHYSICAL_ESP32') {
    markPhysicalTelemetryReceived(nodeId);
  }

  const { severity, anomalies } = evaluateSubsystemMetrics(subsystem, metrics);

  const reading = await TelemetryReading.create({
    nodeId,
    subsystem,
    source,
    protocol,
    metrics,
    severity,
    anomalies,
    recordedAt: new Date(),
  });

  // Merge new partial metrics with existing subsystem latestValues (since parameters have different sample intervals)
  const currentSub = loco.subsystems[subsystem] || {};
  const mergedValues = { ...(currentSub.latestValues || {}), ...metrics };

  loco.subsystems[subsystem] = {
    status: severity,
    source,
    latestValues: mergedValues,
    lastUpdatedAt: reading.recordedAt,
  };

  // Auto-open maintenance request if WARNING/CRITICAL and not already open
  let createdTicket = null;
  if (severity === 'WARNING' || severity === 'CRITICAL') {
    const existingOpen = await MaintenanceRequest.findOne({
      nodeId,
      subsystem,
      status: { $ne: WORKFLOW_STATUS.SCHEDULED },
    });

    if (!existingOpen) {
      const ticketCode = generateTicketCode();
      const faultSummary =
        anomalies.length > 0
          ? anomalies.join('; ')
          : `${PARAMETER_REGISTER[subsystem].label} anomaly detected`;

      // The health assessment as it stands right now, frozen onto the ticket:
      // the simulation keeps moving the live score, this one must not move.
      // Imported late so the two services can reference each other freely.
      const { captureHealthSnapshot } = await import('./awsCloudService.js');
      const healthSnapshot = await captureHealthSnapshot(loco.nodeId, subsystem);

      createdTicket = await MaintenanceRequest.create({
        ticketCode,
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
        source,
        faultSummary,
        triggerReadings: mergedValues,
        status: WORKFLOW_STATUS.DETECTED,
        history: [
          {
            status: WORKFLOW_STATUS.DETECTED,
            actorName: source === 'PHYSICAL_ESP32' ? 'ESP32 Edge Gateway (Node 1)' : 'Simulation Telemetry Monitor',
            actorRole: 'SYSTEM',
            note: `Auto-detected ${severity} fault via ${protocol}: ${faultSummary}`,
            timestamp: new Date(),
          },
        ],
      });

      if (loco.operationalStatus === 'ACTIVE' || loco.operationalStatus === 'SCHEDULED') {
        loco.operationalStatus = 'MAINTENANCE_REQUIRED';
      }

      wsHub.broadcast('MAINTENANCE_REQUEST_CREATED', createdTicket);
    }
  }

  await loco.save();

  wsHub.broadcast('TELEMETRY_UPDATE', {
    nodeId: loco.nodeId,
    subsystem,
    source,
    protocol,
    metrics: mergedValues,
    deltaMetrics: metrics,
    severity,
    anomalies,
    recordedAt: reading.recordedAt,
    operationalStatus: loco.operationalStatus,
  });

  return { reading, locomotive: loco, createdTicket };
}
