import express from 'express';
import {
  ROLES,
  ROLE_LABELS,
  ENGINEER_SPECIALTIES,
  SPECIALTY_LABELS,
  STATES_AND_DEPOTS,
  FLEET_POSTINGS,
  PARAMETER_REGISTER,
  WORKFLOW_STATUS,
  CHAT_CHANNELS,
  CHAT_CHANNEL_LABELS,
} from '../config/constants.js';
import { User } from '../models/User.js';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { Locomotive } from '../models/Locomotive.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

router.get('/config', (_req, res) => {
  res.json({
    roles: ROLES,
    roleLabels: ROLE_LABELS,
    specialties: ENGINEER_SPECIALTIES,
    specialtyLabels: SPECIALTY_LABELS,
    statesAndDepots: STATES_AND_DEPOTS,
    fleetPostings: FLEET_POSTINGS,
    parameterRegister: PARAMETER_REGISTER,
    workflowStatus: WORKFLOW_STATUS,
    chatChannels: CHAT_CHANNELS,
    chatChannelLabels: CHAT_CHANNEL_LABELS,
  });
});

/**
 * Directory lookup for assigning Assistant Maintenance Supervisors or Specialty Engineers.
 * When ?withStats=true is passed, attaches depot workshop counts for AMS and repair history for Engineers.
 */
router.get('/personnel', requireAuth, async (req, res) => {
  try {
    const { role, state, depot, specialty, withStats } = req.query;
    const filter = {};
    if (role) filter.role = role;
    if (state) filter.state = state;
    if (depot) filter.depot = depot;
    if (specialty) filter.specialty = specialty;

    const users = await User.find(filter)
      .select('name email role state zoneCode depot specialty employeeId createdAt')
      .sort({ name: 1 })
      .lean();

    if (withStats !== 'true') {
      return res.json({ users });
    }

    const reqFilter = {};
    if (state) reqFilter.state = state;
    if (depot) reqFilter.workshopDepot = depot;

    const [tickets, locomotives, depotEngineers] = await Promise.all([
      MaintenanceRequest.find(reqFilter)
        .select(
          'ticketCode nodeId locomotiveName state zoneCode workshopDepot subsystem requiredSpecialty severity status faultSummary repairReport assistantSupervisorId engineerId createdAt updatedAt'
        )
        .sort({ updatedAt: -1 })
        .lean(),
      Locomotive.find(state ? { state } : {})
        .select('nodeId name nearestDepot operationalStatus')
        .lean(),
      User.find({
        role: ROLES.MAINTENANCE_ENGINEER,
        ...(state ? { state } : {}),
        ...(depot ? { depot } : {}),
      })
        .select('depot')
        .lean(),
    ]);

    const ACTIVE_DEPOT_STATUSES = [
      WORKFLOW_STATUS.ASSIGNED_TO_AMS,
      WORKFLOW_STATUS.ASSIGNED_TO_ENGINEER,
      WORKFLOW_STATUS.IN_REPAIR,
      WORKFLOW_STATUS.REPAIR_COMPLETED,
    ];
    const COMPLETED_STATUSES = [
      WORKFLOW_STATUS.AMS_APPROVED,
      WORKFLOW_STATUS.SUPERVISOR_ACCEPTED,
      WORKFLOW_STATUS.SCHEDULED,
    ];
    const ENG_ACTIVE_STATUSES = [
      WORKFLOW_STATUS.ASSIGNED_TO_ENGINEER,
      WORKFLOW_STATUS.IN_REPAIR,
    ];
    const ENG_DONE_STATUSES = [
      WORKFLOW_STATUS.REPAIR_COMPLETED,
      WORKFLOW_STATUS.AMS_APPROVED,
      WORKFLOW_STATUS.SUPERVISOR_ACCEPTED,
      WORKFLOW_STATUS.SCHEDULED,
    ];

    const enrichedUsers = users.map((u) => {
      if (u.role === ROLES.ASSISTANT_SUPERVISOR) {
        const depotTickets = tickets.filter((t) => t.workshopDepot === u.depot);
        const activeTickets = depotTickets.filter((t) => ACTIVE_DEPOT_STATUSES.includes(t.status));
        const completedTickets = depotTickets.filter((t) => COMPLETED_STATUSES.includes(t.status));
        const distinctActiveTrains = new Set(activeTickets.map((t) => t.nodeId));
        const workshopLocos = locomotives.filter(
          (l) => l.nearestDepot === u.depot && l.operationalStatus === 'IN_WORKSHOP'
        );
        workshopLocos.forEach((l) => distinctActiveTrains.add(l.nodeId));

        return {
          ...u,
          depotStats: {
            trainsAtDepotCount: distinctActiveTrains.size,
            activeRequestsCount: activeTickets.length,
            pendingAssignment: depotTickets.filter((t) => t.status === WORKFLOW_STATUS.ASSIGNED_TO_AMS).length,
            inRepair: depotTickets.filter((t) =>
              [WORKFLOW_STATUS.ASSIGNED_TO_ENGINEER, WORKFLOW_STATUS.IN_REPAIR].includes(t.status)
            ).length,
            awaitingApproval: depotTickets.filter((t) => t.status === WORKFLOW_STATUS.REPAIR_COMPLETED).length,
            completedTotal: completedTickets.length,
            totalHandled: depotTickets.length,
            engineersCount: depotEngineers.filter((e) => e.depot === u.depot).length,
            activeTrains: activeTickets.slice(0, 8).map((t) => ({
              ticketId: t._id,
              ticketCode: t.ticketCode,
              nodeId: t.nodeId,
              locomotiveName: t.locomotiveName,
              subsystem: t.subsystem,
              severity: t.severity,
              status: t.status,
              updatedAt: t.updatedAt,
            })),
          },
        };
      }

      if (u.role === ROLES.MAINTENANCE_ENGINEER) {
        const engTickets = tickets.filter((t) => String(t.engineerId) === String(u._id));
        const activeJobs = engTickets.filter((t) => ENG_ACTIVE_STATUSES.includes(t.status));
        const completedJobs = engTickets.filter((t) => ENG_DONE_STATUSES.includes(t.status));
        return {
          ...u,
          engineerStats: {
            activeJobsCount: activeJobs.length,
            completedRepairsCount: completedJobs.length,
            totalAssignedCount: engTickets.length,
            repairHistory: engTickets.slice(0, 12).map((t) => ({
              ticketId: t._id,
              ticketCode: t.ticketCode,
              nodeId: t.nodeId,
              locomotiveName: t.locomotiveName,
              workshopDepot: t.workshopDepot,
              subsystem: t.subsystem,
              severity: t.severity,
              status: t.status,
              faultSummary: t.faultSummary,
              repairReport: t.repairReport,
              createdAt: t.createdAt,
              updatedAt: t.updatedAt,
            })),
          },
        };
      }

      return u;
    });

    res.json({ users: enrichedUsers });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
