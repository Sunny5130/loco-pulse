import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { connectDB } from './config/db.js';
import { seedDatabaseIfEmpty } from './seed/seedData.js';

import authRoutes from './routes/authRoutes.js';
import metaRoutes from './routes/metaRoutes.js';
import telemetryRoutes from './routes/telemetryRoutes.js';
import maintenanceRoutes from './routes/maintenanceRoutes.js';
import scheduleRoutes from './routes/scheduleRoutes.js';

const app = express();

app.use(
  cors({
    origin: process.env.CLIENT_ORIGIN ? process.env.CLIENT_ORIGIN.split(',') : true,
    credentials: true,
  })
);
app.use(express.json({ limit: '1mb' }));

let initPromise = null;
let seeded = false;

export async function ensureInitialized() {
  await connectDB();
  if (!seeded) {
    if (!initPromise) {
      initPromise = seedDatabaseIfEmpty()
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

app.use('/',(req,res)=>{
  res.send("backend is running")});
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

export default app;
