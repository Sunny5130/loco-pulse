import 'dotenv/config';
import http from 'http';
import app, { ensureInitialized } from './app.js';
import { stopAutoStartedMongod } from './config/db.js';
import { wsHub } from './services/wsService.js';
import { startMqttService } from './services/mqttService.js';
import { startSimulator } from './services/simulatorService.js';
import { isAwsCloudEnabled, startAwsSyncLoop, stopAwsSyncLoop } from './services/awsCloudService.js';

const PORT = Number(process.env.PORT || 5000);
const server = http.createServer(app);
wsHub.attach(server);

async function bootstrap() {
  try {
    await ensureInitialized();
    startMqttService();
    if (isAwsCloudEnabled()) {
      startAwsSyncLoop();
    } else {
      startSimulator();
    }

    server.listen(PORT, () => {
      console.log(`[Server] LocoPulse backend running on http://localhost:${PORT}`);
    });
  } catch (err) {
    console.error('[Bootstrap Error]', err);
    process.exit(1);
  }
}


bootstrap();

process.on('SIGINT', () => {
  stopAwsSyncLoop();
  stopAutoStartedMongod();
  process.exit(0);
});

process.on('SIGTERM', () => {
  stopAwsSyncLoop();
  stopAutoStartedMongod();
  process.exit(0);
});


