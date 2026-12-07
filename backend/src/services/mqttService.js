import net from 'net';
import Aedes from 'aedes';
import mqtt from 'mqtt';
import { ingestTelemetry } from './telemetryService.js';

let aedesInstance = null;
let tcpServer = null;
let externalClient = null;

async function handleIncomingTopicPayload(topic, rawPayload) {
  try {
    // Expected topic format: locopulse/<nodeId>/<subsystem>
    // e.g. locopulse/LOCO-01/traction_motor or locopulse/node-1/traction_motor
    const parts = topic.split('/').filter(Boolean);
    if (parts.length < 3 || parts[0].toLowerCase() !== 'locopulse') return;

    let nodeId = parts[1].toUpperCase();
    if (nodeId === 'NODE-1' || nodeId === 'NODE1') nodeId = 'LOCO-01';
    if (nodeId === 'NODE-2' || nodeId === 'NODE2') nodeId = 'LOCO-02';
    if (nodeId === 'NODE-3' || nodeId === 'NODE3') nodeId = 'LOCO-03';
    if (nodeId === 'NODE-4' || nodeId === 'NODE4') nodeId = 'LOCO-04';
    if (nodeId === 'NODE-5' || nodeId === 'NODE5') nodeId = 'LOCO-05';

    const subsystem = parts[2].toLowerCase();
    const parsed = JSON.parse(rawPayload.toString('utf8'));

    const metrics = parsed.metrics || parsed;
    const isNode1Traction = nodeId === 'LOCO-01' && subsystem === 'traction_motor';
    const source = parsed.source || (isNode1Traction ? 'PHYSICAL_ESP32' : 'SIMULATED');

    await ingestTelemetry({
      nodeId,
      subsystem,
      metrics,
      source,
      protocol: 'MQTT',
    });
  } catch (err) {
    console.error(`[MQTT] Failed to process message on topic ${topic}:`, err.message);
  }
}

export function startMqttService() {
  const mqttPort = Number(process.env.MQTT_PORT || 1883);
  aedesInstance = new Aedes();

  aedesInstance.on('client', (client) => {
    console.log(`[MQTT Broker] Client connected: ${client?.id}`);
  });

  aedesInstance.on('publish', (packet, client) => {
    if (!client) return; // Ignore internal broker $SYS packets
    if (packet.topic.startsWith('locopulse/')) {
      handleIncomingTopicPayload(packet.topic, packet.payload);
    }
  });

  tcpServer = net.createServer(aedesInstance.handle);
  tcpServer.listen(mqttPort, () => {
    console.log(`[MQTT Broker] Aedes embedded broker listening on mqtt://0.0.0.0:${mqttPort}`);
    console.log(`[MQTT Broker] ESP32 Node 1 publish topic: locopulse/LOCO-01/traction_motor`);
  });

  tcpServer.on('error', (err) => {
    console.warn(`[MQTT Broker] Could not bind port ${mqttPort}: ${err.message}`);
  });

  // Optional external MQTT broker bridge (e.g. AWS IoT / Mosquitto)
  if (process.env.EXTERNAL_MQTT_URL) {
    externalClient = mqtt.connect(process.env.EXTERNAL_MQTT_URL);
    externalClient.on('connect', () => {
      console.log(`[MQTT Client] Connected to external broker ${process.env.EXTERNAL_MQTT_URL}`);
      externalClient.subscribe('locopulse/#');
    });
    externalClient.on('message', (topic, message) => {
      handleIncomingTopicPayload(topic, message);
    });
  }
}

export function stopMqttService() {
  if (externalClient) externalClient.end();
  if (tcpServer) tcpServer.close();
  if (aedesInstance) aedesInstance.close();
}

export function getMqttStatus() {
  return {
    brokerPort: Number(process.env.MQTT_PORT || 1883),
    brokerRunning: Boolean(tcpServer?.listening),
    connectedClients: aedesInstance ? Object.keys(aedesInstance.clients || {}).length : 0,
    externalBroker: process.env.EXTERNAL_MQTT_URL || null,
    esp32Topic: 'locopulse/LOCO-01/traction_motor',
  };
}
