import express from 'express';
import { Locomotive } from '../models/Locomotive.js';
import { TelemetryReading } from '../models/TelemetryReading.js';
import { requireAuth } from '../middleware/auth.js';
import {
  getLastPhysicalPacketTime,
  ingestTelemetry,
} from '../services/telemetryService.js';
import {
  generateFaultPayload,
  getSimulatorStatus,
  setSimulatorOptions,
  triggerOnDemandSimTick,
} from '../services/simulatorService.js';
import { getMqttStatus } from '../services/mqttService.js';
import {
  fetchAwsAlerts,
  fetchAwsHistory,
  getAwsCloudStatus,
  isAwsCloudEnabled,
  syncFromAwsCloud,
} from '../services/awsCloudService.js';

const router = express.Router();

/**
 * Public / ESP32 HTTP REST ingestion endpoint for Node 1 physical traction motor (or test devices).
 * Example ESP32 POST body:
 * { "nodeId": "LOCO-01", "subsystem": "traction_motor", "source": "PHYSICAL_ESP32", "metrics": { "temperature": 42.5, "vibration": 0, "current": 1.45, "voltage": 12.1 } }
 */
router.post('/ingest', async (req, res) => {
  try {
    const { nodeId = 'LOCO-01', subsystem = 'traction_motor', metrics, source, ...flatMetrics } = req.body;
    const resolvedMetrics = metrics || flatMetrics;

    if (!resolvedMetrics || Object.keys(resolvedMetrics).length === 0) {
      return res.status(400).json({ error: 'Telemetry metrics object is required.' });
    }

    const resolvedSource =
      source || (nodeId === 'LOCO-01' && subsystem === 'traction_motor' ? 'PHYSICAL_ESP32' : 'SIMULATED');

    const result = await ingestTelemetry({
      nodeId: nodeId.toUpperCase(),
      subsystem,
      metrics: resolvedMetrics,
      source: resolvedSource,
      protocol: 'HTTP_REST',
    });

    return res.status(201).json({
      ok: true,
      severity: result.reading.severity,
      anomalies: result.reading.anomalies,
      createdTicket: result.createdTicket ? result.createdTicket.ticketCode : null,
      recordedAt: result.reading.recordedAt,
    });
  } catch (err) {
    return res.status(400).json({ error: err.message });
  }
});

/**
 * Get all 5 locomotives and their latest subsystem statuses + metrics.
 */
router.get('/locomotives', requireAuth, async (req, res) => {
  try {
    if (isAwsCloudEnabled()) {
      await syncFromAwsCloud().catch(() => {});
    } else {
      await triggerOnDemandSimTick().catch(() => {});
    }
    const locomotives = await Locomotive.find().sort({ nodeNumber: 1 }).lean();
    const enriched = locomotives.map((loco) => {
      const memEsp32 = loco.isPhysicalTractionNode ? getLastPhysicalPacketTime(loco.nodeId) : null;
      const dbTraction = loco.subsystems?.traction_motor;
      const dbEsp32 =
        loco.isPhysicalTractionNode && dbTraction?.source === 'PHYSICAL_ESP32' && dbTraction?.lastUpdatedAt
          ? new Date(dbTraction.lastUpdatedAt).getTime()
          : null;
      const lastEsp32 = memEsp32 || dbEsp32;
      return {
        ...loco,
        esp32Online: Boolean(lastEsp32 && Date.now() - lastEsp32 < 20000),
        lastEsp32PacketAt: lastEsp32 ? new Date(lastEsp32).toISOString() : null,
      };
    });

    res.json({
      locomotives: enriched,
      simulator: getSimulatorStatus(),
      mqtt: getMqttStatus(),
      awsCloud: getAwsCloudStatus(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Get recent telemetry time-series for a locomotive (optionally filtered by subsystem).
 */
router.get('/history/:nodeId', requireAuth, async (req, res) => {
  try {
    const { nodeId } = req.params;
    const { subsystem, limit = 40 } = req.query;

    if (isAwsCloudEnabled()) {
      if (!subsystem) {
        return res.json({ readings: [], source: 'AWS_CLOUD' });
      }
      const awsReadings = await fetchAwsHistory(nodeId, subsystem, limit);
      return res.json({ readings: awsReadings, source: 'AWS_CLOUD' });
    }

    const filter = { nodeId: nodeId.toUpperCase() };
    if (subsystem) filter.subsystem = subsystem;

    const readings = await TelemetryReading.find(filter)
      .sort({ recordedAt: -1 })
      .limit(Math.min(Number(limit) || 40, 200))
      .lean();

    res.json({ readings: readings.reverse(), source: 'MONGODB' });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message });
  }
});

router.get('/aws-alerts', requireAuth, async (req, res) => {
  try {
    if (!isAwsCloudEnabled()) {
      return res.json({ total_alerts: 0, alerts: [], enabled: false });
    }
    const { nodeId, limit = 25 } = req.query;
    const data = await fetchAwsAlerts({ nodeId, limit });
    res.json({ ...data, enabled: true });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message });
  }
});

/**
 * Trigger an intentional simulated fault on any locomotive & subsystem to demo the workflow.
 */
router.post('/trigger-fault', requireAuth, async (req, res) => {
  try {
    if (isAwsCloudEnabled()) {
      return res.status(400).json({
        error: 'Local config fault simulation is disconnected while AWS Cloud mode is active.',
      });
    }
    const { nodeId = 'LOCO-01', subsystem = 'traction_motor', customMetrics } = req.body;
    const metrics = customMetrics || generateFaultPayload(subsystem);
    const source = nodeId === 'LOCO-01' && subsystem === 'traction_motor' ? 'PHYSICAL_ESP32' : 'SIMULATED';

    const result = await ingestTelemetry({
      nodeId: nodeId.toUpperCase(),
      subsystem,
      metrics,
      source,
      protocol: 'HTTP_REST',
    });

    res.status(201).json({
      ok: true,
      reading: result.reading,
      createdTicket: result.createdTicket,
    });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

/**
 * Toggle simulator options (e.g., turn on Node 1 Traction Motor fallback demo simulation when ESP32 isn't plugged in).
 */
router.post('/simulator/config', requireAuth, (req, res) => {
  if (isAwsCloudEnabled()) {
    return res.status(400).json({
      error: 'Local simulator is permanently disconnected in AWS Cloud mode.',
    });
  }
  const { enabled, node1Fallback } = req.body;
  const status = setSimulatorOptions({ enabled, node1Fallback });
  res.json({ simulator: status });
});

router.get('/status', requireAuth, (_req, res) => {
  res.json({
    simulator: getSimulatorStatus(),
    mqtt: getMqttStatus(),
    awsCloud: getAwsCloudStatus(),
  });
});

export default router;
