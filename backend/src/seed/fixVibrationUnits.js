/**
 * Repairs stored traction motor vibration readings after the parameter changed
 * from a binary SW-420 trip (0/1) to the cloud's acceleration reading in g.
 *
 * Until now the AWS sync collapsed every traction motor window to 0 or 1
 * because the register marked vibration as binary, so months of cloud readings
 * were archived as a flat 0 even though the cloud reported values like
 * 0.089 g. Those rows are wrong in the new unit and have to go.
 *
 * What it does:
 *   1. Re-pulls the newest history windows from AWS for every locomotive and
 *      re-archives them, which overwrites those windows with real g values.
 *   2. Drops the bogus `metrics.vibration` from the older AWS rows it could not
 *      re-pull, so the trend chart shows a gap instead of a false flat line.
 *      Every other metric in those rows is kept.
 *
 * Readings posted by the physical ESP32 bench node are left alone: its SW-420
 * is a real digital trip, and 0 / 1 still reads correctly in g.
 *
 * Simulator-era rows (`SIMULATED`, vibration exactly 0) are left alone unless
 * --simulated is passed, in which case their vibration is dropped too.
 *
 * Run it with:
 *   npm run fix:vibration            (report only — changes nothing)
 *   npm run fix:vibration -- --apply
 *   npm run fix:vibration -- --apply --simulated
 */
import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { TelemetryReading } from '../models/TelemetryReading.js';
import { backfillAwsHistory, isAwsCloudEnabled } from '../services/awsCloudService.js';
import { INITIAL_LOCOMOTIVES } from '../config/constants.js';

const BINARY = { $in: [0, 1] };

async function report() {
  const rows = await TelemetryReading.aggregate([
    { $match: { subsystem: 'traction_motor', 'metrics.vibration': BINARY } },
    {
      $group: {
        _id: { source: '$source', value: '$metrics.vibration' },
        count: { $sum: 1 },
        newest: { $max: '$recordedAt' },
      },
    },
    { $sort: { count: -1 } },
  ]);

  console.log('[Vibration] Readings still on the 0/1 scale:');
  if (rows.length === 0) console.log('  none');
  for (const r of rows) {
    console.log(
      `  ${String(r._id.source).padEnd(16)} vibration=${r._id.value}  ${String(r.count).padStart(6)} rows` +
        `  newest ${new Date(r.newest).toISOString()}`
    );
  }
  return rows;
}

async function run() {
  const apply = process.argv.includes('--apply');
  const includeSimulated = process.argv.includes('--simulated');

  await connectDB();
  console.log(`[Vibration] Database: ${mongoose.connection.name} @ ${mongoose.connection.host}`);
  await report();

  if (!apply) {
    console.log('\n[Vibration] Report only. Re-run with --apply to repair these rows.');
    await mongoose.disconnect();
    return;
  }

  // 1. Pull back what AWS can still give us, at the new precision.
  if (isAwsCloudEnabled()) {
    let restored = 0;
    for (const loco of INITIAL_LOCOMOTIVES) {
      restored += await backfillAwsHistory(loco.nodeId, 'traction_motor', 60);
    }
    console.log(`[Vibration] Re-archived ${restored} window(s) from AWS with real g values.`);
  } else {
    console.log('[Vibration] AWS cloud is not configured — skipping the re-pull.');
  }

  // 2. Drop the readings that are still a binary value in a field that now
  //    carries acceleration in g.
  const sources = includeSimulated ? ['AWS_CLOUD', 'SIMULATED'] : ['AWS_CLOUD'];
  const { modifiedCount } = await TelemetryReading.updateMany(
    { subsystem: 'traction_motor', source: { $in: sources }, 'metrics.vibration': BINARY },
    { $unset: { 'metrics.vibration': '' } }
  );
  console.log(
    `[Vibration] Cleared the stale vibration value from ${modifiedCount} row(s) (${sources.join(', ')}).`
  );
  if (!includeSimulated) {
    console.log('[Vibration] Simulator rows were kept. Add --simulated to clear those too.');
  }
  console.log('[Vibration] ESP32 bench readings were left untouched.');

  await report();
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
