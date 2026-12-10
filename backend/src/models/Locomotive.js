import mongoose from 'mongoose';

const subsystemStateSchema = new mongoose.Schema(
  {
    status: {
      type: String,
      enum: ['NORMAL', 'WARNING', 'CRITICAL', 'UNKNOWN'],
      default: 'NORMAL',
    },
    dataStatus: {
      type: String,
      default: 'UNKNOWN',
    },
    source: {
      type: String,
      enum: ['PHYSICAL_ESP32', 'SIMULATED', 'AWS_CLOUD'],
      default: 'SIMULATED',
    },
    latestValues: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    parameterStatuses: {
      type: mongoose.Schema.Types.Mixed,
      default: {},
    },
    equipmentProfile: {
      type: String,
      default: '',
    },
    lastUpdatedAt: {
      type: Date,
      default: null,
    },
  },
  { _id: false }
);

const locomotiveSchema = new mongoose.Schema(
  {
    nodeId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    nodeNumber: {
      type: Number,
      required: true,
    },
    name: {
      type: String,
      required: true,
    },
    model: {
      type: String,
      required: true,
    },
    state: {
      type: String,
      required: true,
    },
    zoneCode: {
      type: String,
      required: true,
    },
    currentLocation: {
      type: String,
      required: true,
    },
    nearestDepot: {
      type: String,
      required: true,
    },
    isPhysicalTractionNode: {
      type: Boolean,
      default: false,
    },
    operationalStatus: {
      type: String,
      enum: ['ACTIVE', 'MAINTENANCE_REQUIRED', 'IN_WORKSHOP', 'READY_FOR_SCHEDULING', 'SCHEDULED'],
      default: 'ACTIVE',
    },
    awsDataStatus: {
      type: String,
      default: 'UNKNOWN',
    },
    awsLastUpdatedAt: {
      type: Date,
      default: null,
    },
    subsystems: {
      traction_motor: { type: subsystemStateSchema, default: () => ({}) },
      gearbox: { type: subsystemStateSchema, default: () => ({}) },
      transformer: { type: subsystemStateSchema, default: () => ({}) },
      cooling_system: { type: subsystemStateSchema, default: () => ({}) },
      braking_system: { type: subsystemStateSchema, default: () => ({}) },
    },
  },
  { timestamps: true }
);

export const Locomotive = mongoose.model('Locomotive', locomotiveSchema);
