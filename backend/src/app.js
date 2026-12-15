import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { connectDB } from './config/db.js';
import { seedDatabaseIfEmpty } from './seed/seedData.js';
import { ensureTelemetryRetention } from './models/TelemetryReading.js';
import { ensureChatThreadStateIndexes } from './models/ChatThreadState.js';

import authRoutes from './routes/authRoutes.js';
import metaRoutes from './routes/metaRoutes.js';
import telemetryRoutes from './routes/telemetryRoutes.js';
import maintenanceRoutes from './routes/maintenanceRoutes.js';
import scheduleRoutes from './routes/scheduleRoutes.js';
import chatRoutes from './routes/chatRoutes.js';
import healthRoutes from './routes/healthRoutes.js';

const app = express();

app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(',') : true,
    credentials: true,
  })
);
// Chat carries base64 attachments and sets its own (larger) limit inside its
// router, so the global parser must not consume or reject those bodies first.
const globalJson = express.json({ limit: '1mb' });
const LARGE_BODY_PATHS = ['/api/chat/', '/api/auth/avatar'];
app.use((req, res, next) => {
  if (LARGE_BODY_PATHS.some((p) => req.path.startsWith(p))) return next();
  return globalJson(req, res, next);
});

let initPromise = null;
let seeded = false;

export async function ensureInitialized() {
  await connectDB();
  if (!seeded) {
    if (!initPromise) {
      initPromise = seedDatabaseIfEmpty()
        .then(() => ensureTelemetryRetention())
        .then(() => ensureChatThreadStateIndexes())
        .then(() => {
          seeded = true;
        })
        .catch((err) => {
          initPromise = null;
          throw err;
        });
    }
    await initPromise;
  }
}

// Ensure DB & seed are ready for serverless requests too
app.use('/api', async (req, res, next) => {
  if (req.path === '/health') return next();
  try {
    await ensureInitialized();
    next();
  } catch (err) {
    res.status(500).json({ error: `Database initialization error: ${err.message}` });
  }
});

app.get('/', (_req, res) => {
  res.json({
    service: 'LocoPulse API',
    status: 'OK',
    health: '/api/health',
  });
});

app.get('/api/health', async (_req, res) => {
  try {
    await connectDB();
    res.json({
      service: 'LocoPulse API',
      status: 'OK',
      mode: process.env.VERCEL ? 'vercel-serverless' : 'node-server',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(500).json({
      service: 'LocoPulse API',
      status: 'DB_ERROR',
      error: err.message,
    });
  }
});

app.use('/api/auth', authRoutes);
app.use('/api/meta', metaRoutes);
app.use('/api/telemetry', telemetryRoutes);
app.use('/api/maintenance', maintenanceRoutes);
app.use('/api/schedules', scheduleRoutes);
app.use('/api/chat', chatRoutes);
app.use('/api/health', healthRoutes);

// Body-parser failures (oversized upload, malformed JSON) otherwise surface as
// an empty response, which the UI cannot explain to the user.
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err?.type === 'entity.too.large' || err?.status === 413) {
    return res.status(413).json({
      error: req.path.startsWith('/api/chat/')
        ? 'Upload is too large. Each file must be 5 MB or less, with at most 3 files per message.'
        : req.path.startsWith('/api/auth/avatar')
        ? 'Profile photo is too large. Please choose an image of 4 MB or less.'
        : 'Request body is too large.',
    });
  }
  if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
    return res.status(400).json({ error: 'Malformed request body.' });
  }
  return res.status(err?.status || 500).json({ error: err?.message || 'Unexpected server error.' });
});

export default app;
