import app, { ensureInitialized } from '../backend/src/app.js';

export default async function handler(req, res) {
  try {
    await ensureInitialized();
    return app(req, res);
  } catch (err) {
    console.error('[Vercel Serverless Error]', err);
    return res.status(500).json({ error: err.message || 'Server initialization failed' });
  }
}
