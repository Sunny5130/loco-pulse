import mongoose from 'mongoose';

const telemetryReadingSchema = new mongoose.Schema(
  {
    nodeId: {
      type: String,
      required: true,
      index: true,
    },
    subsystem: {
      type: String,
      required: true,
      enum: ['traction_motor', 'gearbox', 'transformer', 'cooling_system', 'braking_system'],
      index: true,
    },
    source: {
      type: String,
      enum: ['PHYSICAL_ESP32', 'SIMULATED'],
      required: true,
    },
    protocol: {
      type: String,
      enum: ['MQTT', 'HTTP_REST', 'INTERNAL_SIM'],
      default: 'INTERNAL_SIM',
    },
    metrics: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    severity: {
      type: String,
      enum: ['NORMAL', 'WARNING', 'CRITICAL'],
      default: 'NORMAL',
    },
    anomalies: {
      type: [String],
      default: [],
    },
    recordedAt: {
      type: Date,
      default: Date.now,
    },
  },
  { timestamps: false }
);

telemetryReadingSchema.index({ nodeId: 1, subsystem: 1, recordedAt: -1 });
// Automatically expire high-frequency telemetry older than 7 days to keep MongoDB lean
telemetryReadingSchema.index({ recordedAt: 1 }, { expireAfterSeconds: 604800 });

export const TelemetryReading = mongoose.model('TelemetryReading', telemetryReadingSchema);
