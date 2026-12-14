import 'dotenv/config';
import mongoose from 'mongoose';
import { connectDB } from '../config/db.js';
import { seedDatabaseIfEmpty } from './seedData.js';

async function run() {
  await connectDB();
  await seedDatabaseIfEmpty();
  // Disconnect rather than process.exit: exiting here can cut off the seeder's
  // own console output before it is flushed.
  await mongoose.disconnect();
}

run().catch(async (err) => {
  console.error(err);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
