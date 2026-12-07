import express from 'express';
import {
  ROLES,
  WORKFLOW_STATUS,
  SUBSYSTEM_TO_SPECIALTY,
} from '../config/constants.js';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { Locomotive } from '../models/Locomotive.js';
import { User } from '../models/User.js';
import { TrainSchedule } from '../models/TrainSchedule.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { wsHub } from '../services/wsService.js';

const router = express.Router();

/**
 * List maintenance requests scoped to the logged-in user's role & jurisdiction.
 */
router.get('/', requireAuth, async (req, res) => {
  try {
    const { role, state, depot, specialty, _id } = req.user;
    const { scope } = req.query;
    let filter = {};

    if (scope !== 'all') {
      if (role === ROLES.MAINTENANCE_SUPERVISOR) {
        filter.state = state;
      } else if (role === ROLES.ASSISTANT_SUPERVISOR) {
        filter.state = state;
        filter.workshopDepot = depot;
      } else if (role === ROLES.MAINTENANCE_ENGINEER) {
        filter.state = state;
        filter.workshopDepot = depot;
        filter.$or = [{ engineerId: _id }, { requiredSpecialty: specialty }];
      }
      // RAILWAY_BOARD sees everything across all states
    }

    const requests = await MaintenanceRequest.find(filter)
      .populate('supervisorId', 'name email state zoneCode')
      .populate('assistantSupervisorId', 'name email state depot')
      .populate('engineerId', 'name email depot specialty')
      .populate('scheduledById', 'name email')
      .populate('trainScheduleId')
      .sort({ createdAt: -1 });

    res.json({ requests });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Step 1 (Supervisor): Maintenance Supervisor reserves a detected issue in their state.
 */
router.post(
  '/:id/reserve',
  requireAuth,
  requireRole(ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res) => {
    try {
      const ticket = await MaintenanceRequest.findById(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Maintenance request not found.' });

      if (ticket.state !== req.user.state) {
        return res.status(403).json({
          error: `You can only reserve requests in your assigned state (${req.user.state}).`,
        });
      }

      if (ticket.status !== WORKFLOW_STATUS.DETECTED) {
        return res.status(400).json({ error: `Cannot reserve ticket in status ${ticket.status}.` });
      }

      ticket.status = WORKFLOW_STATUS.RESERVED_BY_SUPERVISOR;
      ticket.supervisorId = req.user._id;
      ticket.history.push({
        status: WORKFLOW_STATUS.RESERVED_BY_SUPERVISOR,
        actorId: req.user._id,
        actorName: req.user.name,
        actorRole: req.user.role,
        note: req.body.note || `Reserved by ${req.user.state} Maintenance Supervisor.`,
      });

      await ticket.save();
      const populated = await ticket.populate([
        { path: 'supervisorId', select: 'name email state zoneCode' },
        { path: 'assistantSupervisorId', select: 'name email state depot' },
        { path: 'engineerId', select: 'name email depot specialty' },
      ]);
      wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', populated);
      res.json({ request: populated });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * Step 2 (Supervisor -> AMS): Send reserved request to Assistant Maintenance Supervisor based on train location / workshop depot.
 */
router.post(
  '/:id/dispatch-ams',
  requireAuth,
  requireRole(ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res) => {
    try {
      const { assistantSupervisorId, workshopDepot, note } = req.body;
      const ticket = await MaintenanceRequest.findById(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Maintenance request not found.' });

      if (ticket.state !== req.user.state) {
        return res.status(403).json({ error: 'Ticket belongs to another state/zone.' });
      }

      if (
        ticket.status !== WORKFLOW_STATUS.RESERVED_BY_SUPERVISOR &&
        ticket.status !== WORKFLOW_STATUS.DETECTED
      ) {
        return res.status(400).json({ error: `Cannot dispatch ticket in status ${ticket.status}.` });
      }

      const amsUser = await User.findById(assistantSupervisorId);
      if (!amsUser || amsUser.role !== ROLES.ASSISTANT_SUPERVISOR || amsUser.state !== req.user.state) {
        return res.status(400).json({
          error: 'Selected Assistant Maintenance Supervisor must belong to your state.',
        });
      }

      ticket.supervisorId = req.user._id;
      ticket.assistantSupervisorId = amsUser._id;
      ticket.workshopDepot = workshopDepot || amsUser.depot;
      ticket.status = WORKFLOW_STATUS.ASSIGNED_TO_AMS;
      ticket.history.push({
        status: WORKFLOW_STATUS.ASSIGNED_TO_AMS,
        actorId: req.user._id,
        actorName: req.user.name,
        actorRole: req.user.role,
        note:
          note ||
          `Dispatched to ${amsUser.name} at ${ticket.workshopDepot} (Train Location: ${ticket.trainLocation}).`,
      });

      await Locomotive.updateOne(
        { nodeId: ticket.nodeId },
        { operationalStatus: 'IN_WORKSHOP', nearestDepot: ticket.workshopDepot }
      );

      await ticket.save();
      const populated = await ticket.populate([
        { path: 'supervisorId', select: 'name email state zoneCode' },
        { path: 'assistantSupervisorId', select: 'name email state depot' },
        { path: 'engineerId', select: 'name email depot specialty' },
      ]);
      wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', populated);
      res.json({ request: populated });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * Step 3 (AMS -> Engineer): Assistant Maintenance Supervisor checks the request and assigns to matching Maintenance Engineer.
 */
router.post(
  '/:id/assign-engineer',
  requireAuth,
  requireRole(ROLES.ASSISTANT_SUPERVISOR),
  async (req, res) => {
    try {
      const { engineerId, note } = req.body;
      const ticket = await MaintenanceRequest.findById(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Maintenance request not found.' });

      if (ticket.state !== req.user.state || ticket.workshopDepot !== req.user.depot) {
        return res.status(403).json({
          error: `Ticket belongs to ${ticket.workshopDepot} (${ticket.state}), not your depot.`,
        });
      }

      if (ticket.status !== WORKFLOW_STATUS.ASSIGNED_TO_AMS) {
        return res.status(400).json({ error: `Cannot assign engineer in status ${ticket.status}.` });
      }

      const engineer = await User.findById(engineerId);
      if (!engineer || engineer.role !== ROLES.MAINTENANCE_ENGINEER) {
        return res.status(400).json({ error: 'Selected user is not a Maintenance Engineer.' });
      }

      if (engineer.depot !== req.user.depot) {
        return res.status(400).json({ error: 'Engineer must belong to your workshop depot.' });
      }

      const expectedSpecialty = SUBSYSTEM_TO_SPECIALTY[ticket.subsystem];
      if (engineer.specialty !== expectedSpecialty) {
        return res.status(400).json({
          error: `Subsystem ${ticket.subsystem} requires a ${expectedSpecialty} specialist.`,
        });
      }

      ticket.engineerId = engineer._id;
      ticket.status = WORKFLOW_STATUS.ASSIGNED_TO_ENGINEER;
      ticket.history.push({
        status: WORKFLOW_STATUS.ASSIGNED_TO_ENGINEER,
        actorId: req.user._id,
        actorName: req.user.name,
        actorRole: req.user.role,
        note: note || `Assigned to ${engineer.name} (${engineer.specialty}).`,
      });

      await ticket.save();
      const populated = await ticket.populate([
        { path: 'supervisorId', select: 'name email state zoneCode' },
        { path: 'assistantSupervisorId', select: 'name email state depot' },
        { path: 'engineerId', select: 'name email depot specialty' },
      ]);
      wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', populated);
      res.json({ request: populated });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * Step 4a (Engineer): Start repair work.
 */
router.post(
  '/:id/start-repair',
  requireAuth,
  requireRole(ROLES.MAINTENANCE_ENGINEER),
  async (req, res) => {
    try {
      const ticket = await MaintenanceRequest.findById(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Maintenance request not found.' });

      if (String(ticket.engineerId) !== String(req.user._id)) {
        return res.status(403).json({ error: 'This request is not assigned to you.' });
      }

      if (ticket.status !== WORKFLOW_STATUS.ASSIGNED_TO_ENGINEER) {
        return res.status(400).json({ error: `Cannot start repair in status ${ticket.status}.` });
      }

      ticket.status = WORKFLOW_STATUS.IN_REPAIR;
      ticket.history.push({
        status: WORKFLOW_STATUS.IN_REPAIR,
        actorId: req.user._id,
        actorName: req.user.name,
        actorRole: req.user.role,
        note: req.body.note || 'Engineer started physical inspection & maintenance.',
      });

      await ticket.save();
      const populated = await ticket.populate([
        { path: 'supervisorId', select: 'name email state zoneCode' },
        { path: 'assistantSupervisorId', select: 'name email state depot' },
        { path: 'engineerId', select: 'name email depot specialty' },
      ]);
      wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', populated);
      res.json({ request: populated });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * Step 4b (Engineer): Complete repair and submit to Assistant Maintenance Supervisor for approval.
 */
router.post(
  '/:id/complete-repair',
  requireAuth,
  requireRole(ROLES.MAINTENANCE_ENGINEER),
  async (req, res) => {
    try {
      const { rootCause, actionTaken, partsReplaced } = req.body;
      const ticket = await MaintenanceRequest.findById(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Maintenance request not found.' });

      if (String(ticket.engineerId) !== String(req.user._id)) {
        return res.status(403).json({ error: 'This request is not assigned to you.' });
      }

      if (
        ticket.status !== WORKFLOW_STATUS.IN_REPAIR &&
        ticket.status !== WORKFLOW_STATUS.ASSIGNED_TO_ENGINEER
      ) {
        return res.status(400).json({ error: `Cannot complete repair in status ${ticket.status}.` });
      }

      if (!rootCause || !actionTaken) {
        return res.status(400).json({ error: 'Root cause and action taken are required.' });
      }

      ticket.repairReport = {
        rootCause,
        actionTaken,
        partsReplaced: partsReplaced || 'None',
        completedAt: new Date(),
      };
      ticket.status = WORKFLOW_STATUS.REPAIR_COMPLETED;
      ticket.history.push({
        status: WORKFLOW_STATUS.REPAIR_COMPLETED,
        actorId: req.user._id,
        actorName: req.user.name,
        actorRole: req.user.role,
        note: `Repair completed. Root cause: ${rootCause}. Action: ${actionTaken}.`,
      });

      await ticket.save();
      const populated = await ticket.populate([
        { path: 'supervisorId', select: 'name email state zoneCode' },
        { path: 'assistantSupervisorId', select: 'name email state depot' },
        { path: 'engineerId', select: 'name email depot specialty' },
      ]);
      wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', populated);
      res.json({ request: populated });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * Step 5 (AMS): Assistant Maintenance Supervisor approves completed repair and forwards to Maintenance Supervisor.
 */
router.post(
  '/:id/ams-approve',
  requireAuth,
  requireRole(ROLES.ASSISTANT_SUPERVISOR),
  async (req, res) => {
    try {
      const { approved = true, note } = req.body;
      const ticket = await MaintenanceRequest.findById(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Maintenance request not found.' });

      if (ticket.state !== req.user.state || ticket.workshopDepot !== req.user.depot) {
        return res.status(403).json({ error: 'Ticket does not belong to your depot.' });
      }

      if (ticket.status !== WORKFLOW_STATUS.REPAIR_COMPLETED) {
        return res.status(400).json({ error: `Cannot approve repair in status ${ticket.status}.` });
      }

      if (approved) {
        ticket.status = WORKFLOW_STATUS.AMS_APPROVED;
        ticket.history.push({
          status: WORKFLOW_STATUS.AMS_APPROVED,
          actorId: req.user._id,
          actorName: req.user.name,
          actorRole: req.user.role,
          note: note || 'Approved by Assistant Maintenance Supervisor. Forwarded to State Maintenance Supervisor.',
        });
      } else {
        ticket.status = WORKFLOW_STATUS.IN_REPAIR;
        ticket.history.push({
          status: WORKFLOW_STATUS.IN_REPAIR,
          actorId: req.user._id,
          actorName: req.user.name,
          actorRole: req.user.role,
          note: note || 'Returned to engineer for rework by Assistant Maintenance Supervisor.',
        });
      }

      await ticket.save();
      const populated = await ticket.populate([
        { path: 'supervisorId', select: 'name email state zoneCode' },
        { path: 'assistantSupervisorId', select: 'name email state depot' },
        { path: 'engineerId', select: 'name email depot specialty' },
      ]);
      wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', populated);
      res.json({ request: populated });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * Step 6 (Supervisor): Maintenance Supervisor checks and accepts the repair, then sends it to Railway Board Management.
 */
router.post(
  '/:id/supervisor-accept',
  requireAuth,
  requireRole(ROLES.MAINTENANCE_SUPERVISOR),
  async (req, res) => {
    try {
      const { accepted = true, note } = req.body;
      const ticket = await MaintenanceRequest.findById(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Maintenance request not found.' });

      if (ticket.state !== req.user.state) {
        return res.status(403).json({ error: 'Ticket belongs to another state.' });
      }

      if (ticket.status !== WORKFLOW_STATUS.AMS_APPROVED) {
        return res.status(400).json({ error: `Cannot accept ticket in status ${ticket.status}.` });
      }

      if (accepted) {
        ticket.status = WORKFLOW_STATUS.SUPERVISOR_ACCEPTED;
        ticket.history.push({
          status: WORKFLOW_STATUS.SUPERVISOR_ACCEPTED,
          actorId: req.user._id,
          actorName: req.user.name,
          actorRole: req.user.role,
          note:
            note ||
            'Accepted by State Maintenance Supervisor. Sent to Railway Board Management for train scheduling.',
        });

        await Locomotive.updateOne(
          { nodeId: ticket.nodeId },
          {
            operationalStatus: 'READY_FOR_SCHEDULING',
            [`subsystems.${ticket.subsystem}.status`]: 'NORMAL',
          }
        );
      } else {
        ticket.status = WORKFLOW_STATUS.ASSIGNED_TO_AMS;
        ticket.history.push({
          status: WORKFLOW_STATUS.ASSIGNED_TO_AMS,
          actorId: req.user._id,
          actorName: req.user.name,
          actorRole: req.user.role,
          note: note || 'Rejected by Maintenance Supervisor. Returned to AMS for re-inspection.',
        });
      }

      await ticket.save();
      const populated = await ticket.populate([
        { path: 'supervisorId', select: 'name email state zoneCode' },
        { path: 'assistantSupervisorId', select: 'name email state depot' },
        { path: 'engineerId', select: 'name email depot specialty' },
      ]);
      wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', populated);
      res.json({ request: populated });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

/**
 * Step 7 (Railway Board Management): Schedule the train after supervisor acceptance.
 */
router.post(
  '/:id/schedule-train',
  requireAuth,
  requireRole(ROLES.RAILWAY_BOARD),
  async (req, res) => {
    try {
      const { trainNumber, trainName, originStation, destinationStation, departureTime, priority, remarks } = req.body;
      const ticket = await MaintenanceRequest.findById(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Maintenance request not found.' });

      if (ticket.status !== WORKFLOW_STATUS.SUPERVISOR_ACCEPTED) {
        return res.status(400).json({
          error: `Train can only be scheduled after Maintenance Supervisor acceptance (current: ${ticket.status}).`,
        });
      }

      if (!trainNumber || !trainName || !originStation || !destinationStation || !departureTime) {
        return res.status(400).json({
          error: 'Train number, train name, origin, destination, and departure time are required.',
        });
      }

      const schedule = await TrainSchedule.create({
        trainNumber,
        trainName,
        nodeId: ticket.nodeId,
        locomotiveName: ticket.locomotiveName,
        originStation,
        destinationStation,
        departureTime: new Date(departureTime),
        priority: priority || 'EXPRESS',
        status: 'SCHEDULED',
        linkedRequestId: ticket._id,
        scheduledBy: req.user._id,
        remarks: remarks || '',
      });

      ticket.status = WORKFLOW_STATUS.SCHEDULED;
      ticket.scheduledById = req.user._id;
      ticket.trainScheduleId = schedule._id;
      ticket.history.push({
        status: WORKFLOW_STATUS.SCHEDULED,
        actorId: req.user._id,
        actorName: req.user.name,
        actorRole: req.user.role,
        note: `Scheduled on Train ${trainNumber} (${trainName}): ${originStation} → ${destinationStation}.`,
      });

      await Locomotive.updateOne(
        { nodeId: ticket.nodeId },
        {
          operationalStatus: 'SCHEDULED',
          currentLocation: `${originStation} (Assigned ${trainNumber})`,
        }
      );

      await ticket.save();
      const populated = await ticket.populate([
        { path: 'supervisorId', select: 'name email state zoneCode' },
        { path: 'assistantSupervisorId', select: 'name email state depot' },
        { path: 'engineerId', select: 'name email depot specialty' },
        { path: 'scheduledById', select: 'name email' },
        { path: 'trainScheduleId' },
      ]);

      wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', populated);
      wsHub.broadcast('TRAIN_SCHEDULED', schedule);
      res.status(201).json({ request: populated, schedule });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

export default router;
