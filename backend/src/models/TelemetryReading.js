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
      enum: ['PHYSICAL_ESP32', 'SIMULATED', 'AWS_CLOUD'],
      required: true,
    },
    protocol: {
      type: String,
      enum: ['MQTT', 'HTTP_REST', 'INTERNAL_SIM', 'AWS_HTTP', 'ESP32_AWS_IOT'],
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
// Engineers can export the last 10 days, so readings are kept for 11 days: the
// extra day keeps a full 10-day window available right up to the TTL sweep.
export const TELEMETRY_RETENTION_SECONDS = 11 * 24 * 60 * 60;
telemetryReadingSchema.index({ recordedAt: 1 }, { expireAfterSeconds: TELEMETRY_RETENTION_SECONDS });

export const TelemetryReading = mongoose.model('TelemetryReading', telemetryReadingSchema);

/**
 * An index that already exists with a different expireAfterSeconds cannot be
 * re-created by Mongoose, so the retention change is applied with collMod.
 */
export async function ensureTelemetryRetention() {
  const collection = TelemetryReading.collection;
  try {
    const indexes = await collection.indexes();
    const ttlIndex = indexes.find(
      (idx) => idx.key && Object.keys(idx.key).length === 1 && idx.key.recordedAt === 1 && 'expireAfterSeconds' in idx
    );
    if (!ttlIndex) return;
    if (ttlIndex.expireAfterSeconds === TELEMETRY_RETENTION_SECONDS) return;

    await TelemetryReading.db.db.command({
      collMod: collection.collectionName,
      index: { name: ttlIndex.name, expireAfterSeconds: TELEMETRY_RETENTION_SECONDS },
    });
    console.log(`[DB] Telemetry retention updated to ${TELEMETRY_RETENTION_SECONDS / 86400} days`);
  } catch (err) {
    console.warn(`[DB] Could not update telemetry retention: ${err.message}`);
  }
}
