import mongoose from 'mongoose';
import fs from 'fs';
import path from 'path';
import { spawn } from 'child_process';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let spawnedMongod = null;

// Reuse Mongoose connection across serverless invocations (Vercel)
const globalCache = globalThis.__locopulseMongoose || { conn: null, promise: null };
globalThis.__locopulseMongoose = globalCache;

function findLocalMongodBinary() {
  const candidates = [
    'C:\\Program Files\\MongoDB\\Server\\8.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\7.0\\bin\\mongod.exe',
    'C:\\Program Files\\MongoDB\\Server\\6.0\\bin\\mongod.exe',
  ];
  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }
  return null;
}

async function startLocalMongodIfAvailable() {
  if (process.env.VERCEL || process.env.NODE_ENV === 'production') return false;

  const bin = findLocalMongodBinary();
  if (!bin) return false;

  const dbDir = path.resolve(__dirname, '../../data/db');
  fs.mkdirSync(dbDir, { recursive: true });

  console.log(`[DB] Local MongoDB not running on 27017. Auto-starting mongod with dbpath: ${dbDir}`);
  spawnedMongod = spawn(bin, ['--dbpath', dbDir, '--port', '27017', '--bind_ip', '127.0.0.1'], {
    stdio: 'ignore',
    windowsHide: true,
  });

  spawnedMongod.on('error', (err) => {
    console.warn(`[DB] Failed to auto-start mongod: ${err.message}`);
  });

  await new Promise((r) => setTimeout(r, 2500));
  return true;
}

export async function connectDB() {
  if (globalCache.conn && mongoose.connection.readyState === 1) {
    return globalCache.conn;
  }

  const uri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/locopulse';
  if (process.env.VERCEL && !process.env.MONGODB_URI) {
    throw new Error('MONGODB_URI environment variable is not set in Vercel Project Settings.');
  }

  mongoose.set('strictQuery', true);

  if (!globalCache.promise) {
    globalCache.promise = mongoose
      .connect(uri, {
        serverSelectionTimeoutMS: process.env.VERCEL ? 8000 : 2500,
        bufferCommands: false,
      })
      .catch(async (err) => {
        const isLocalDefault =
          !process.env.VERCEL &&
          (uri.includes('127.0.0.1:27017') || uri.includes('localhost:27017'));

        if (isLocalDefault && (await startLocalMongodIfAvailable())) {
          return mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
        }
        globalCache.promise = null;
        throw err;
      });
  }

  globalCache.conn = await globalCache.promise;
  console.log('[DB] Connected to MongoDB');
  return globalCache.conn;
}

export function stopAutoStartedMongod() {
  if (spawnedMongod && !spawnedMongod.killed) {
    spawnedMongod.kill();
  }
}
