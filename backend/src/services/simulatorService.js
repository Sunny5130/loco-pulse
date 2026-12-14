import { INITIAL_LOCOMOTIVES, PARAMETER_REGISTER } from '../config/constants.js';
import { Locomotive } from '../models/Locomotive.js';
import { getLastPhysicalPacketTime, ingestTelemetry } from './telemetryService.js';
import { isAwsCloudEnabled } from './awsCloudService.js';

let intervalId = null;
let tickCounter = 0;
let simulatorRunning = false;
let simulateNode1TractionFallback = process.env.SIMULATE_NODE1_FALLBACK === 'true';

// Store smoothed baseline state per node/subsystem/parameter for realistic curves
const baselineValues = new Map();

/** Narrow-range parameters (vibration in g) need more than two decimals. */
function decimalsFor(span) {
  return span < 5 ? 3 : 2;
}

function randomAround(min, max, prev, maxStepRatio = 0.08) {
  const span = max - min;
  const dp = decimalsFor(span);
  if (prev === undefined || prev === null) {
    return Number((min + span * (0.35 + Math.random() * 0.3)).toFixed(dp));
  }
  const delta = (Math.random() - 0.5) * 2 * span * maxStepRatio;
  const next = Math.min(max, Math.max(min, prev + delta));
  return Number(next.toFixed(dp));
}

function generateNormalMetricsForSubsystem(nodeId, subsystem, dueParams) {
  const spec = PARAMETER_REGISTER[subsystem];
  const metrics = {};

  for (const param of spec.parameters) {
    if (!dueParams.includes(param.key)) continue;

    const key = `${nodeId}:${subsystem}:${param.key}`;
    if (param.isBinary) {
      metrics[param.key] = 0; // Normal SW-420 state
      baselineValues.set(key, 0);
      continue;
    }

    const [min, max] = param.normalRange;
    const val = randomAround(min, max, baselineValues.get(key));
    baselineValues.set(key, val);
    metrics[param.key] = val;
  }

  return metrics;
}

/**
 * Generates an intentional abnormal payload for any parameter on a locomotive subsystem
 * (useful for demonstrating fault detection during evaluation).
 */
export function generateFaultPayload(subsystem) {
  const spec = PARAMETER_REGISTER[subsystem];
  if (!spec) throw new Error(`Unknown subsystem: ${subsystem}`);

  const metrics = {};
  for (const param of spec.parameters) {
    if (param.isBinary) {
      metrics[param.key] = 1;
    } else if (param.criticalThreshold !== undefined) {
      metrics[param.key] = Number(
        (param.criticalThreshold * 1.08).toFixed(decimalsFor(param.criticalThreshold))
      );
    } else if (param.lowCriticalThreshold !== undefined) {
      metrics[param.key] = Number(
        (param.lowCriticalThreshold * 0.85).toFixed(decimalsFor(param.lowCriticalThreshold))
      );
    } else {
      metrics[param.key] = param.normalRange[1];
    }
  }
  return metrics;
}

async function runSimulationTick() {
  tickCounter += 1;

  const locomotives = await Locomotive.find().lean();
  const nodeList = locomotives.length > 0 ? locomotives : INITIAL_LOCOMOTIVES;

  for (const loco of nodeList) {
    for (const [subsystemKey, spec] of Object.entries(PARAMETER_REGISTER)) {
      // Node 1 Traction Motor is PHYSICAL ESP32; skip simulation unless fallback demo toggle is ON
      // and no real ESP32 packet has arrived in the last 15 seconds.
      if (loco.isPhysicalTractionNode && subsystemKey === 'traction_motor') {
        const lastReal = getLastPhysicalPacketTime(loco.nodeId);
        const esp32RecentlyActive = lastReal && Date.now() - lastReal < 15000;
        if (!simulateNode1TractionFallback || esp32RecentlyActive) {
          continue;
        }
      }

      // Check which parameters are due on this 1-second tick based on PDF sampling intervals
      const dueParams = spec.parameters
        .filter((p) => {
          if (p.intervalSec === 0) {
            // Event-based (brake_response_time): emit occasionally (~every 15s) or on first tick
            return tickCounter === 1 || tickCounter % 15 === 0;
          }
          // On tick 1, seed all parameters so every dashboard card immediately has values
          if (tickCounter === 1) return true;
          return tickCounter % p.intervalSec === 0;
        })
        .map((p) => p.key);

      if (dueParams.length === 0) continue;

      const metrics = generateNormalMetricsForSubsystem(loco.nodeId, subsystemKey, dueParams);
      if (Object.keys(metrics).length === 0) continue;

      await ingestTelemetry({
        nodeId: loco.nodeId,
        subsystem: subsystemKey,
        metrics,
        source: 'SIMULATED',
        protocol: 'INTERNAL_SIM',
      });
    }
  }
}

export function startSimulator() {
  if (intervalId) return;
  if (isAwsCloudEnabled() || process.env.SIMULATOR_ENABLED !== 'true') {
    console.log('[Simulator] Disabled (AWS Cloud / default off)');
    return;
  }

  simulatorRunning = true;
  // Run initial seed tick immediately, then every 1 second (matching the fastest 1s sampling interval)
  setTimeout(() => {
    runSimulationTick().catch((err) => console.error('[Simulator] Tick error:', err.message));
  }, 1000);

  intervalId = setInterval(() => {
    runSimulationTick().catch((err) => console.error('[Simulator] Tick error:', err.message));
  }, 1000);

  console.log('[Simulator] Started 1s cadence telemetry simulator (Nodes 2-5 full + Node 1 non-traction subsystems)');
}

export function stopSimulator() {
  if (intervalId) {
    clearInterval(intervalId);
    intervalId = null;
  }
  simulatorRunning = false;
}

export function setSimulatorOptions({ enabled, node1Fallback }) {
  if (typeof node1Fallback === 'boolean') {
    simulateNode1TractionFallback = node1Fallback;
  }
  if (typeof enabled === 'boolean') {
    if (enabled && !intervalId) {
      simulatorRunning = true;
      intervalId = setInterval(() => {
        runSimulationTick().catch((err) => console.error('[Simulator] Tick error:', err.message));
      }, 1000);
    } else if (!enabled && intervalId) {
      clearInterval(intervalId);
      intervalId = null;
      simulatorRunning = false;
    }
  }
  return getSimulatorStatus();
}

let lastOnDemandTickAt = 0;

/**
 * Runs a single simulated tick on demand when the background interval is not running (e.g. Vercel Serverless).
 */
export async function triggerOnDemandSimTick() {
  if (simulatorRunning || isAwsCloudEnabled() || process.env.SIMULATOR_ENABLED !== 'true') return;
  const now = Date.now();
  if (now - lastOnDemandTickAt < 2500) return;
  lastOnDemandTickAt = now;
  await runSimulationTick();
}

export function getSimulatorStatus() {
  return {
    running: simulatorRunning,
    mode: simulatorRunning ? 'background-loop' : 'on-demand',
    node1FallbackSimulated: simulateNode1TractionFallback,
    tickCounter,
  };
}
