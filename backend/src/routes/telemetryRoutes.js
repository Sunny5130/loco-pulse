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
  backfillAwsHistory,
  fetchAwsAlerts,
  fetchAwsHistory,
  getAwsCloudStatus,
  isAwsCloudEnabled,
  syncFromAwsCloud,
} from '../services/awsCloudService.js';
import {
  MAX_EXPORT_DAYS,
  MAX_PDF_ROWS,
  buildCsv,
  buildJson,
  buildPdf,
  exportFilename,
  queryTelemetryWindow,
} from '../services/telemetryExportService.js';
import {
  listHistoryRanges,
  queryHistoryRange,
  resolveRange,
} from '../services/telemetryHistoryService.js';
import { PARAMETER_REGISTER } from '../config/constants.js';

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
 * The time ranges the dashboard trend charts can be switched to.
 */
router.get('/history-ranges', requireAuth, (_req, res) => {
  res.json({ ranges: listHistoryRanges() });
});

/**
 * Get recent telemetry time-series for a locomotive (optionally filtered by subsystem).
 *
 * `range=live` (default) returns the newest readings straight off the feed.
 * Any other range (today, 24h, 3d, 7d) is read back from the stored archive and
 * averaged into chart-sized time buckets.
 */
router.get('/history/:nodeId', requireAuth, async (req, res) => {
  try {
    const { nodeId } = req.params;
    const { subsystem, limit = 40, range } = req.query;

    const resolved = resolveRange(range);
    if (range && !resolved.live) {
      // Readings of one subsystem are averaged per time bucket, so a historical
      // range is always read one subsystem at a time.
      if (!subsystem || !PARAMETER_REGISTER[subsystem]) {
        return res.status(400).json({
          error: `A known subsystem is required for range=${resolved.key}.`,
        });
      }

      // Pull the newest AWS windows into the archive first, so a historical
      // range always ends at the latest reading the cloud has.
      if (isAwsCloudEnabled()) {
        await backfillAwsHistory(nodeId, subsystem, 60).catch(() => {});
      }

      const { readings, meta } = await queryHistoryRange({
        nodeId,
        subsystem,
        range: resolved.key,
      });
      return res.json({
        readings,
        meta,
        source: isAwsCloudEnabled() ? 'ARCHIVE_AWS_CLOUD' : 'ARCHIVE_MONGODB',
      });
    }

    if (isAwsCloudEnabled()) {
      if (!subsystem) {
        return res.json({ readings: [], meta: { range: 'live' }, source: 'AWS_CLOUD' });
      }
      const awsReadings = await fetchAwsHistory(nodeId, subsystem, limit);
      return res.json({
        readings: awsReadings,
        meta: { range: 'live', rangeLabel: 'Live (latest readings)', pointCount: awsReadings.length, sampled: false },
        source: 'AWS_CLOUD',
      });
    }

    const filter = { nodeId: nodeId.toUpperCase() };
    if (subsystem) filter.subsystem = subsystem;

    const readings = await TelemetryReading.find(filter)
      .sort({ recordedAt: -1 })
      .limit(Math.min(Number(limit) || 40, 200))
      .lean();

    const ordered = readings.reverse();
    res.json({
      readings: ordered,
      meta: { range: 'live', rangeLabel: 'Live (latest readings)', pointCount: ordered.length, sampled: false },
      source: 'MONGODB',
    });
  } catch (err) {
    res.status(err.status || 502).json({ error: err.message });
  }
});

/**
 * Download stored sensor readings for a locomotive over the last N days
 * (max 10) as CSV or JSON. Used by the maintenance engineer's export panel.
 */
router.get('/export/:nodeId', requireAuth, async (req, res) => {
  try {
    const { nodeId } = req.params;
    const { subsystem, days = MAX_EXPORT_DAYS, format = 'pdf' } = req.query;

    const subKey = !subsystem || subsystem === 'all' ? null : String(subsystem);
    if (subKey && !PARAMETER_REGISTER[subKey]) {
      return res.status(400).json({ error: `Unknown subsystem: ${subKey}` });
    }

    // Pull the newest AWS windows into the archive first, so a download always
    // includes readings the background sync may not have stored yet.
    if (isAwsCloudEnabled()) {
      const targets = subKey ? [subKey] : Object.keys(PARAMETER_REGISTER);
      await Promise.all(targets.map((key) => backfillAwsHistory(nodeId, key, 60)));
    }

    const { readings, meta } = await queryTelemetryWindow({ nodeId, subsystem: subKey, days });

    res.setHeader('X-Export-Rows', String(meta.rowCount));
    res.setHeader('X-Export-From', meta.oldestReadingAt || meta.from);
    res.setHeader('X-Export-To', meta.newestReadingAt || meta.to);
    const chosenFormat = String(format).toLowerCase();
    const pdfRows = chosenFormat === 'pdf' ? Math.min(meta.rowCount, MAX_PDF_ROWS) : meta.rowCount;

    res.setHeader('X-Export-Truncated', String(meta.truncated || pdfRows < meta.rowCount));
    res.setHeader('X-Export-Printed-Rows', String(pdfRows));
    res.setHeader(
      'Access-Control-Expose-Headers',
      'X-Export-Rows, X-Export-Printed-Rows, X-Export-From, X-Export-To, X-Export-Truncated, Content-Disposition'
    );

    if (chosenFormat === 'pdf') {
      const pdf = await buildPdf(readings, meta, { generatedFor: req.user?.name });
      res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(meta, 'pdf')}"`);
      res.setHeader('Content-Type', 'application/pdf');
      return res.send(pdf);
    }

    if (chosenFormat === 'json') {
      res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(meta, 'json')}"`);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      return res.send(JSON.stringify(buildJson(readings, meta), null, 2));
    }

    res.setHeader('Content-Disposition', `attachment; filename="${exportFilename(meta, 'csv')}"`);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    return res.send(buildCsv(readings, meta));
  } catch (err) {
    return res.status(err.status || 500).json({ error: err.message });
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
