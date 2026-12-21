import express from 'express';
import { ROLES } from '../config/constants.js';
import { TrainSchedule } from '../models/TrainSchedule.js';
import { Locomotive } from '../models/Locomotive.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { wsHub } from '../services/wsService.js';

const router = express.Router();

router.get('/', requireAuth, async (_req, res) => {
  try {
    const schedules = await TrainSchedule.find({ linkedRequestId: { $ne: null } })
      .populate('scheduledBy', 'name email')
      .populate('linkedRequestId', 'ticketCode subsystem faultSummary repairReport state workshopDepot')
      .sort({ createdAt: -1 });
    res.json({ schedules });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/', requireAuth, requireRole(ROLES.RAILWAY_BOARD), async (req, res) => {
  try {
    const { trainNumber, trainName, nodeId, originStation, destinationStation, viaStations, departureTime, priority, remarks } = req.body;
    const loco = await Locomotive.findOne({ nodeId });
    if (!loco) {
      return res.status(404).json({ error: `Locomotive ${nodeId} not found.` });
    }

    const schedule = await TrainSchedule.create({
      trainNumber,
      trainName,
      nodeId: loco.nodeId,
      locomotiveName: loco.name,
      originStation,
      destinationStation,
      viaStations: viaStations || '',
      departureTime: new Date(departureTime),
      priority: priority || 'EXPRESS',
      scheduledBy: req.user._id,
      remarks: remarks || '',
    });

    loco.operationalStatus = 'SCHEDULED';
    loco.currentLocation = originStation;
    await loco.save();

    wsHub.broadcast('TRAIN_SCHEDULED', schedule);
    res.status(201).json({ schedule });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
