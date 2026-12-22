import mongoose from 'mongoose';
import { WORKFLOW_STATUS, ENGINEER_SPECIALTIES } from '../config/constants.js';

const historyEntrySchema = new mongoose.Schema(
  {
    status: { type: String, required: true },
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    actorName: { type: String, default: 'System Telemetry Monitor' },
    actorRole: { type: String, default: 'SYSTEM' },
    note: { type: String, default: '' },
    timestamp: { type: Date, default: Date.now },
  },
  { _id: false }
);

const maintenanceRequestSchema = new mongoose.Schema(
  {
    ticketCode: {
      type: String,
      required: true,
      unique: true,
    },
    nodeId: {
      type: String,
      required: true,
      index: true,
    },
    locomotiveName: {
      type: String,
      required: true,
    },
    state: {
      type: String,
      required: true,
      index: true,
    },
    zoneCode: {
      type: String,
      required: true,
    },
    trainLocation: {
      type: String,
      required: true,
    },
    workshopDepot: {
      type: String,
      required: true,
      index: true,
    },
    subsystem: {
      type: String,
      required: true,
      enum: ['traction_motor', 'gearbox', 'transformer', 'cooling_system', 'braking_system'],
    },
    requiredSpecialty: {
      type: String,
      required: true,
      enum: Object.values(ENGINEER_SPECIALTIES),
    },
    // PREDICTIVE sits below WARNING: the reading is still inside its limits,
    // but the cloud has forecast a crossing and held that forecast long enough
    // for it to be worth a work order. A ticket only ever moves up this scale.
    severity: {
      type: String,
      enum: ['PREDICTIVE', 'WARNING', 'CRITICAL'],
      required: true,
    },
    source: {
      type: String,
      enum: ['PHYSICAL_ESP32', 'SIMULATED', 'AWS_CLOUD'],
      default: 'SIMULATED',
    },
    faultSummary: {
      type: String,
      required: true,
    },
    // AWS incident this ticket was raised from. One incident raises exactly one
    // ticket, so a repaired job never reappears while AWS still reports it.
    awsIncidentId: {
      type: String,
      default: '',
      index: true,
    },
    // Every AWS incident this ticket has absorbed. A forecast that crosses its
    // threshold is republished by the cloud under a new incident id; it is the
    // same job, so the id is appended here and the ticket is upgraded rather
    // than a second work order being opened against the same equipment.
    awsIncidentIds: {
      type: [String],
      default: [],
      index: true,
    },
    // The cloud simulation/processing run the alert came from. Deduplication is
    // scoped to it — run + locomotive + subsystem — so a ticket left open by an
    // earlier run can never swallow or block a fault raised by the next one.
    awsRunId: {
      type: String,
      default: '',
      index: true,
    },
    // Where the underlying alert stands on the cloud right now.
    //   ACTIVE    — the condition is still being reported
    //   RECOVERED — the readings came back inside their limits
    // A recovery never closes the ticket: equipment that misbehaved and then
    // settled still has to be looked at, so the work order stays in the
    // workflow and only an engineer's sign-off can end it.
    alertLifecycleStatus: {
      type: String,
      enum: ['ACTIVE', 'RECOVERED'],
      default: 'ACTIVE',
      index: true,
    },
    // When the cloud first detected the condition behind this ticket, as
    // opposed to createdAt, which is when we wrote the work order.
    alertTriggeredAt: {
      type: Date,
      default: null,
    },
    // Raised by the rule engine without anyone asking, as opposed to a ticket a
    // supervisor opened by hand from a predictive alert card.
    autoFiled: {
      type: Boolean,
      default: false,
    },
    // The named fault behind a correlated incident, e.g. GEARBOX_LUBRICATION_LOSS
    faultCode: {
      type: String,
      default: '',
    },
    possibleCauses: {
      type: [String],
      default: [],
    },
    maintenanceRecommendation: {
      type: String,
      default: '',
    },
    triggerReadings: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    // The evidence exactly as the alert stated it — each reading with the limit
    // it broke, or, for a forecast, the value predicted and how long that left.
    // This is the historical record of the incident and is never refreshed from
    // the live feed; the locomotive's current health is a separate thing and is
    // shown separately.
    triggerEvidence: {
      type: [mongoose.Schema.Types.Mixed],
      default: [],
    },
    // The Unified Health assessment as it stood the moment this fault was
    // raised. The live feed keeps rescoring the locomotive as the simulation
    // runs, but a ticket is a record of one event: the score the supervisor
    // acts on must be the score that tripped the alert, not today's.
    healthSnapshot: {
      type: mongoose.Schema.Types.Mixed,
      default: null,
    },
    status: {
      type: String,
      enum: Object.values(WORKFLOW_STATUS),
      default: WORKFLOW_STATUS.DETECTED,
      index: true,
    },
    // Role Assignments
    supervisorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    assistantSupervisorId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    engineerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    scheduledById: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    // Engineer Repair Details — filed by the engineer when the job is submitted
    repairReport: {
      rootCause: { type: String, default: '' },
      actionTaken: { type: String, default: '' },
      partsReplaced: { type: String, default: '' },
      // Cost of the repair in rupees; null until the engineer reports one.
      repairCost: { type: Number, default: null },
      completedAt: { type: Date, default: null },
    },
    // Train Scheduling Info (by Railway Board Management)
    trainScheduleId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'TrainSchedule',
      default: null,
    },
    history: {
      type: [historyEntrySchema],
      default: [],
    },
  },
  { timestamps: true }
);

export const MaintenanceRequest = mongoose.model('MaintenanceRequest', maintenanceRequestSchema);
