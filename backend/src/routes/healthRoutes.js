import express from 'express';
import { requireAuth } from '../middleware/auth.js';
import {
  fetchUnifiedFleetHealth,
  fetchUnifiedLocoHealth,
  isAwsCloudEnabled,
  toLocalNodeId,
} from '../services/awsCloudService.js';

const router = express.Router();

/**
 * Server-side proxy for the Unified Health API (contract 2.1.1).
 *
 * The dashboard token never leaves the backend, so the browser asks us
 * instead of AWS. Each fleet row is tagged with the local node id
 * (LOCO-005 → LOCO-05) so dashboards can match it to a ticket without
 * knowing the cloud's id format.
 */

function unavailable(res, message) {
  return res.status(503).json({
    error: message,
    available: false,
  });
}

router.get('/fleet', requireAuth, async (req, res) => {
  if (!isAwsCloudEnabled()) {
    return unavailable(res, 'Unified Health API is not configured on this server.');
  }
  try {
    const data = await fetchUnifiedFleetHealth(req.query.force === 'true');
    const locomotives = (data?.locomotives || []).map((row) => ({
      ...row,
      nodeId: toLocalNodeId(row.locomotive_id),
    }));
    res.json({ ...data, locomotives, available: true });
  } catch (err) {
    res.status(err.status === 401 ? 502 : 503).json({
      error: err.message,
      available: false,
    });
  }
});

router.get('/:nodeId', requireAuth, async (req, res) => {
  if (!isAwsCloudEnabled()) {
    return unavailable(res, 'Unified Health API is not configured on this server.');
  }
  try {
    const data = await fetchUnifiedLocoHealth(req.params.nodeId, req.query.force === 'true');
    res.json({ ...data, nodeId: toLocalNodeId(data?.locomotive_id || req.params.nodeId), available: true });
  } catch (err) {
    if (/\(404\)/.test(err.message)) {
      return res.status(404).json({ error: 'Unknown locomotive id.', available: false });
    }
    res.status(err.status === 401 ? 502 : 503).json({
      error: err.message,
      available: false,
    });
  }
});

export default router;
