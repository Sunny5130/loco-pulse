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
    severity: {
      type: String,
      enum: ['WARNING', 'CRITICAL'],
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
