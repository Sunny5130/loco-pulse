import { WebSocketServer } from 'ws';

class WebSocketHub {
  constructor() {
    this.wss = null;
  }

  attach(httpServer) {
    this.wss = new WebSocketServer({ server: httpServer, path: '/ws' });
    this.wss.on('connection', (ws) => {
      ws.send(
        JSON.stringify({
          type: 'CONNECTED',
          timestamp: new Date().toISOString(),
          message: 'Connected to LocoPulse real-time telemetry & workflow stream.',
        })
      );
    });
    console.log('[WS] WebSocket server attached at /ws');
  }

  broadcast(type, payload) {
    if (!this.wss) return;
    const message = JSON.stringify({
      type,
      timestamp: new Date().toISOString(),
      payload,
    });
    for (const client of this.wss.clients) {
      if (client.readyState === 1) {
        client.send(message);
      }
    }
  }
}

export const wsHub = new WebSocketHub();
