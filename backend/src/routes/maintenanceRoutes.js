import express from 'express';
import {
  ROLES,
  WORKFLOW_STATUS,
  SUBSYSTEM_TO_SPECIALTY,
  CHAT_CHANNELS,
} from '../config/constants.js';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { Locomotive } from '../models/Locomotive.js';
import { User } from '../models/User.js';
import { TrainSchedule } from '../models/TrainSchedule.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { wsHub } from '../services/wsService.js';
import { postSystemMessage } from '../services/chatService.js';
import {
  createTicketForIncident,
  isAwsCloudEnabled,
  resolveAwsIncident,
} from '../services/awsCloudService.js';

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
 * Zone-wise fleet & maintenance analytics for Railway Board Management (or state-scoped for Supervisors).
 */
router.get('/analytics', requireAuth, async (req, res) => {
  try {
    const { role, state: userState } = req.user;
    const isGlobal = role === ROLES.RAILWAY_BOARD;
    const locoFilter = isGlobal ? {} : userState ? { state: userState } : {};
    const reqFilter = isGlobal ? {} : userState ? { state: userState } : {};

    const [locomotives, requests] = await Promise.all([
      Locomotive.find(locoFilter).sort({ nodeNumber: 1 }).lean(),
      MaintenanceRequest.find(reqFilter)
        .populate('supervisorId', 'name email state zoneCode')
        .populate('assistantSupervisorId', 'name email state depot')
        .populate('engineerId', 'name email depot specialty')
        .populate('scheduledById', 'name email')
        .populate('trainScheduleId')
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const openTicketsByNode = new Map();
    for (const r of requests) {
      if (r.status !== WORKFLOW_STATUS.SCHEDULED) {
        const list = openTicketsByNode.get(r.nodeId) || [];
        list.push(r);
        openTicketsByNode.set(r.nodeId, list);
      }
    }

    const zoneMap = new Map();

    const getZoneBucket = (state, zoneCode) => {
      const key = `${state}__${zoneCode}`;
      if (!zoneMap.has(key)) {
        zoneMap.set(key, {
          state,
          zoneCode,
          totalTrains: 0,
          runningTrains: 0,
          healthyTrains: 0,
          inMaintenanceTrains: 0,
          criticalTrains: 0,
          warningTrains: 0,
          readyToScheduleTrains: 0,
          openTicketsCount: 0,
          completedTicketsCount: 0,
          locomotives: [],
        });
      }
      return zoneMap.get(key);
    };

    const summary = {
      totalTrains: locomotives.length,
      runningTrains: 0,
      healthyTrains: 0,
      inMaintenanceTrains: 0,
      criticalTrains: 0,
      warningTrains: 0,
      readyToScheduleTrains: 0,
      openTicketsCount: 0,
      completedTicketsCount: 0,
    };

    for (const loco of locomotives) {
      const subs = Object.values(loco.subsystems || {});
      const hasCritical = subs.some((s) => s?.status === 'CRITICAL');
      const hasWarning = !hasCritical && subs.some((s) => s?.status === 'WARNING');
      const hasUnknown = !hasCritical && !hasWarning && subs.some((s) => s?.status === 'UNKNOWN');
      const worstSeverity = hasCritical
        ? 'CRITICAL'
        : hasWarning
        ? 'WARNING'
        : hasUnknown
        ? 'UNKNOWN'
        : 'NORMAL';

      const nodeOpenTickets = openTicketsByNode.get(loco.nodeId) || [];
      const isReady =
        loco.operationalStatus === 'READY_FOR_SCHEDULING' ||
        nodeOpenTickets.some((t) => t.status === WORKFLOW_STATUS.SUPERVISOR_ACCEPTED);
      const isInMaintenance =
        !isReady &&
        (loco.operationalStatus === 'MAINTENANCE_REQUIRED' ||
          loco.operationalStatus === 'IN_WORKSHOP' ||
          nodeOpenTickets.length > 0);
      const isRunning = !isInMaintenance && !isReady;
      const isHealthy = worstSeverity === 'NORMAL' && !isInMaintenance;

      const bucket = getZoneBucket(loco.state, loco.zoneCode);
      bucket.totalTrains += 1;
      if (isRunning) {
        bucket.runningTrains += 1;
        summary.runningTrains += 1;
      }
      if (isHealthy) {
        bucket.healthyTrains += 1;
        summary.healthyTrains += 1;
      }
      if (isInMaintenance) {
        bucket.inMaintenanceTrains += 1;
        summary.inMaintenanceTrains += 1;
      }
      if (hasCritical) {
        bucket.criticalTrains += 1;
        summary.criticalTrains += 1;
      }
      if (hasWarning) {
        bucket.warningTrains += 1;
        summary.warningTrains += 1;
      }
      if (isReady) {
        bucket.readyToScheduleTrains += 1;
        summary.readyToScheduleTrains += 1;
      }

      bucket.locomotives.push({
        nodeId: loco.nodeId,
        name: loco.name,
        model: loco.model,
        currentLocation: loco.currentLocation,
        nearestDepot: loco.nearestDepot,
        operationalStatus: loco.operationalStatus,
        worstSeverity,
        isRunning,
        isHealthy,
        isInMaintenance,
        isReadyToSchedule: isReady,
        openTicketCount: nodeOpenTickets.length,
      });
    }

    for (const r of requests) {
      const bucket = getZoneBucket(r.state, r.zoneCode);
      if (r.status === WORKFLOW_STATUS.SCHEDULED) {
        bucket.completedTicketsCount += 1;
        summary.completedTicketsCount += 1;
      } else {
        bucket.openTicketsCount += 1;
        summary.openTicketsCount += 1;
      }
    }

    const readyToSchedule = requests.filter((r) => r.status === WORKFLOW_STATUS.SUPERVISOR_ACCEPTED);

    res.json({
      summary,
      zoneBreakdown: Array.from(zoneMap.values()),
      readyToSchedule,
      generatedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/**
 * Raise a maintenance request by hand from an AWS incident — the path behind
 * "Create Maintenance Ticket" on a predictive alert card.
 *
 * The cloud files tickets on its own: WARNING and CRITICAL immediately, and a
 * PREDICTIVE forecast once it has stood for a minute. This route is the
 * early-intervention path — a supervisor who does not want to wait out that
 * minute opens the work order here. Only the incident id crosses the wire: the
 * incident, its locomotive, its subsystem and its severity are all read back
 * from AWS, so the browser cannot invent a work order.
 */
router.post(
  '/from-aws-alert',
  requireAuth,
  requireRole(ROLES.MAINTENANCE_SUPERVISOR, ROLES.RAILWAY_BOARD),
  async (req, res) => {
    try {
      if (!isAwsCloudEnabled()) {
        return res.status(400).json({ error: 'AWS Cloud mode is not active.' });
      }

      const incident = await resolveAwsIncident(req.body?.incidentId);
      if (incident.existingTicket) {
        return res.json({ request: incident.existingTicket, alreadyFiled: true });
      }

      // A Supervisor may only raise work in their own state; the Board may
      // raise it anywhere. Checked after the lookup, because only AWS can say
      // which locomotive — and therefore which state — the incident belongs to.
      if (
        req.user.role === ROLES.MAINTENANCE_SUPERVISOR &&
        incident.locomotive.state !== req.user.state
      ) {
        return res.status(403).json({
          error: `That locomotive is posted to ${incident.locomotive.state}, outside your ${req.user.state} zone.`,
        });
      }

      const ticket = await createTicketForIncident(incident, {
        actorId: req.user._id,
        actorName: req.user.name,
        actorRole: req.user.role,
      });

      return res.status(201).json({ request: ticket, alreadyFiled: false });
    } catch (err) {
      // The rule engine files its own ticket for a sustained forecast, so a
      // supervisor clicking the button a moment too late is a normal race, not
      // a failure: hand back the ticket that already covers the job.
      if (err.status === 409 && err.ticket) {
        return res.json({ request: err.ticket, alreadyFiled: true });
      }
      return res.status(err.status || 500).json({ error: err.message });
    }
  }
);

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
      // Taking charge of the fault opens the conversation with the Board
      await postSystemMessage(
        ticket._id,
        CHAT_CHANNELS.BOARD_SUPERVISOR,
        `${req.user.name} took charge of ${ticket.ticketCode} — ${ticket.subsystem} fault (${ticket.severity}) on ${ticket.nodeId} ${ticket.locomotiveName}.`
      );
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
      // This hand-off is what opens the Supervisor <-> AMS conversation, so the
      // first thing in it says what was received and from whom.
      await postSystemMessage(
        ticket._id,
        CHAT_CHANNELS.SUPERVISOR_AMS,
        `Request received — ${ticket.ticketCode}: ${ticket.subsystem} fault (${ticket.severity}) on ${ticket.nodeId} ${ticket.locomotiveName}. ` +
          `Assigned to ${amsUser.name} at ${ticket.workshopDepot} by ${req.user.name}. ` +
          'This conversation stays open until the completed repair is accepted back.'
      );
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
      // Opens the AMS <-> Engineer conversation for the assigned engineer only
      await postSystemMessage(
        ticket._id,
        CHAT_CHANNELS.AMS_ENGINEER,
        `Work assigned — ${ticket.ticketCode}: ${ticket.subsystem} fault (${ticket.severity}) on ${ticket.nodeId} ${ticket.locomotiveName}. ` +
          `Assigned to ${engineer.name} by ${req.user.name} at ${ticket.workshopDepot}. ` +
          'This conversation stays open until the repair is approved.'
      );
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
      const { rootCause, actionTaken, partsReplaced, repairCost } = req.body;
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

      // Cost is optional, but a figure that is not a positive number is kept
      // out of the record rather than stored as 0 or NaN.
      const costNum = Number(repairCost);
      const cleanCost = repairCost === '' || repairCost === null || repairCost === undefined || Number.isNaN(costNum) || costNum < 0
        ? null
        : Math.round(costNum);

      ticket.repairReport = {
        rootCause,
        actionTaken,
        partsReplaced: partsReplaced || 'None',
        repairCost: cleanCost,
        completedAt: new Date(),
      };
      ticket.status = WORKFLOW_STATUS.REPAIR_COMPLETED;
      ticket.history.push({
        status: WORKFLOW_STATUS.REPAIR_COMPLETED,
        actorId: req.user._id,
        actorName: req.user.name,
        actorRole: req.user.role,
        note:
          `Repair completed. Root cause: ${rootCause}. Action: ${actionTaken}. ` +
          `Parts replaced: ${partsReplaced || 'None'}.` +
          (cleanCost !== null ? ` Repair cost: ₹${cleanCost.toLocaleString('en-IN')}.` : ''),
      });

      await ticket.save();
      const populated = await ticket.populate([
        { path: 'supervisorId', select: 'name email state zoneCode' },
        { path: 'assistantSupervisorId', select: 'name email state depot' },
        { path: 'engineerId', select: 'name email depot specialty' },
      ]);
      await postSystemMessage(
        ticket._id,
        CHAT_CHANNELS.AMS_ENGINEER,
        `${req.user.name} submitted the completed repair for ${ticket.ticketCode} and sent it to the Depot AMS for approval.`
      );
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
      if (approved === false) {
        await postSystemMessage(
          ticket._id,
          CHAT_CHANNELS.AMS_ENGINEER,
          `${req.user.name} returned ${ticket.ticketCode} to the engineer for rework.`
        );
      } else {
        // Approval ends the engineer's job, so their conversation closes here
        await postSystemMessage(
          ticket._id,
          CHAT_CHANNELS.AMS_ENGINEER,
          `Conversation closed — ${req.user.name} approved the repair on ${ticket.ticketCode}. The thread is kept as a record.`
        );
        await postSystemMessage(
          ticket._id,
          CHAT_CHANNELS.SUPERVISOR_AMS,
          `${req.user.name} approved ${ticket.ticketCode} and sent it back to the State Maintenance Supervisor for acceptance.`
        );
      }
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
      if (accepted === false) {
        await postSystemMessage(
          ticket._id,
          CHAT_CHANNELS.SUPERVISOR_AMS,
          `${req.user.name} rejected ${ticket.ticketCode} and returned it to the Depot AMS for re-inspection.`
        );
      } else {
        // The job is back with the Supervisor and accepted — the AMS
        // conversation has served its purpose and closes.
        await postSystemMessage(
          ticket._id,
          CHAT_CHANNELS.SUPERVISOR_AMS,
          `Conversation closed — ${req.user.name} accepted the completed repair on ${ticket.ticketCode}. The thread is kept as a record.`
        );
        await postSystemMessage(
          ticket._id,
          CHAT_CHANNELS.BOARD_SUPERVISOR,
          `${req.user.name} accepted ${ticket.ticketCode} and forwarded it to the Railway Board for IRCTC scheduling.`
        );
      }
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
      const { trainNumber, trainName, originStation, destinationStation, viaStations, departureTime, priority, remarks, irctcTeam } = req.body;
      const ticket = await MaintenanceRequest.findById(req.params.id);
      if (!ticket) return res.status(404).json({ error: 'Maintenance request not found.' });

      if (ticket.status !== WORKFLOW_STATUS.SUPERVISOR_ACCEPTED) {
        return res.status(400).json({
          error: `Train can only be sent for scheduling after Maintenance Supervisor acceptance (current: ${ticket.status}).`,
        });
      }

      if (!trainNumber || !trainName || !originStation || !destinationStation || !departureTime) {
        return res.status(400).json({
          error: 'Train number, train name, origin, destination, and departure time are required.',
        });
      }

      const resolvedIrctcTeam = irctcTeam || 'IRCTC Central Scheduling Team';

      const schedule = await TrainSchedule.create({
        trainNumber,
        trainName,
        nodeId: ticket.nodeId,
        locomotiveName: ticket.locomotiveName,
        originStation,
        destinationStation,
        viaStations: viaStations || '',
        departureTime: new Date(departureTime),
        priority: priority || 'EXPRESS',
        status: 'SCHEDULED',
        linkedRequestId: ticket._id,
        irctcTeam: resolvedIrctcTeam,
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
        note: `Sent to ${resolvedIrctcTeam} for scheduling on Train ${trainNumber} (${trainName}): ${originStation} → ${destinationStation}${
          viaStations ? ` via ${viaStations}` : ''
        }.`,
      });

      await Locomotive.updateOne(
        { nodeId: ticket.nodeId },
        {
          operationalStatus: 'SCHEDULED',
          currentLocation: originStation,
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

      await postSystemMessage(
        ticket._id,
        CHAT_CHANNELS.BOARD_SUPERVISOR,
        `Conversation closed — ${ticket.nodeId} is back in service on Train ${trainNumber} (${trainName}). The thread is kept as a record.`
      );
      wsHub.broadcast('MAINTENANCE_REQUEST_UPDATED', populated);
      wsHub.broadcast('TRAIN_SCHEDULED', schedule);
      res.status(201).json({ request: populated, schedule });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  }
);

export default router;
