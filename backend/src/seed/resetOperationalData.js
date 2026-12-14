/**
 * Clears every piece of operational history from the database and puts the 5
 * locomotive nodes back to a clean, ACTIVE state, as if the platform had just
 * been installed.
 *
 * Removed:  maintenance requests (open and closed), ticket chat messages and
 *           their attachment records, per-user chat read state, stored
 *           telemetry readings, and IRCTC train schedules.
 * Kept:     user accounts (logins and passwords) and the locomotive nodes
 *           themselves, which are reset rather than deleted.
 *
 * This is destructive and cannot be undone. Run it with:
 *   npm run reset:data -- --yes
 *
 * Add --keep-telemetry to preserve the stored readings (and with them the
 * trend charts' history) while still clearing every request and conversation.
 *
 * It refuses to run without --yes so it can never fire by accident.
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { MaintenanceRequest } from '../models/MaintenanceRequest.js';
import { TicketMessage } from '../models/TicketMessage.js';
import { ChatAttachment } from '../models/ChatAttachment.js';
import { ChatThreadState } from '../models/ChatThreadState.js';
import { TelemetryReading } from '../models/TelemetryReading.js';
import { TrainSchedule } from '../models/TrainSchedule.js';
import { Locomotive } from '../models/Locomotive.js';
import { INITIAL_LOCOMOTIVES } from '../config/constants.js';

const SUBSYSTEM_KEYS = [
  'traction_motor',
  'gearbox',
  'transformer',
  'cooling_system',
  'braking_system',
];

function blankSubsystem() {
  return {
    status: 'NORMAL',
    dataStatus: 'UNKNOWN',
    source: 'SIMULATED',
    latestValues: {},
    parameterStatuses: {},
    equipmentProfile: '',
    lastUpdatedAt: null,
  };
}

async function run() {
  if (!process.argv.includes('--yes')) {
    console.error(
      'Refusing to run without --yes.\n' +
        'This permanently deletes all requests, chat history, telemetry and schedules.\n' +
        'Re-run as: npm run reset:data -- --yes'
    );
    process.exit(1);
  }

  await connectDB();
  const host = mongoose.connection.host;
  const dbName = mongoose.connection.name;
  console.log(`[Reset] Target database: ${dbName} @ ${host}`);

  const keepTelemetry = process.argv.includes('--keep-telemetry');
  const targets = [
    ['Maintenance requests', MaintenanceRequest],
    ['Ticket chat messages', TicketMessage],
    ['Chat attachments', ChatAttachment],
    ['Chat read state', ChatThreadState],
    ['Train schedules', TrainSchedule],
  ];
  if (!keepTelemetry) targets.push(['Telemetry readings', TelemetryReading]);

  const results = [];
  for (const [label, model] of targets) {
    const { deletedCount } = await model.deleteMany({});
    results.push(`${label}: ${deletedCount}`);
  }

  // Put each node back to its defined posting and a clean telemetry state.
  let reset = 0;
  for (const seedLoco of INITIAL_LOCOMOTIVES) {
    const loco = await Locomotive.findOne({ nodeId: seedLoco.nodeId });
    if (!loco) continue;
    loco.state = seedLoco.state;
    loco.zoneCode = seedLoco.zoneCode;
    loco.currentLocation = seedLoco.currentLocation;
    loco.nearestDepot = seedLoco.nearestDepot;
    loco.operationalStatus = 'ACTIVE';
    loco.awsDataStatus = 'UNKNOWN';
    loco.awsLastUpdatedAt = null;
    for (const key of SUBSYSTEM_KEYS) {
      loco.subsystems[key] = blankSubsystem();
    }
    await loco.save();
    reset += 1;
  }

  console.log(`[Reset] Deleted — ${results.join(', ')}`);
  console.log(`[Reset] Reset ${reset} locomotive node(s) to ACTIVE with a clean live state.`);
  if (keepTelemetry) console.log('[Reset] Stored telemetry readings were kept (--keep-telemetry).');
  console.log('[Reset] User accounts were left untouched.');
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
