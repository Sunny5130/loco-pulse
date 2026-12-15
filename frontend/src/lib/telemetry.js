/** Shared telemetry helpers used by the diagnostics panels. */

/** Rule-based status for one parameter value, used when the feed sends no verdict. */
export function getParamStatus(param, rawVal) {
  if (rawVal === undefined || rawVal === null || Number.isNaN(Number(rawVal))) {
    return 'NORMAL';
  }
  const num = Number(rawVal);
  if (param.isBinary) return num >= 1 ? 'CRITICAL' : 'NORMAL';

  if (param.criticalThreshold !== undefined && num >= param.criticalThreshold) return 'CRITICAL';
  if (param.lowCriticalThreshold !== undefined && num <= param.lowCriticalThreshold) return 'CRITICAL';
  if (param.warningThreshold !== undefined && num >= param.warningThreshold) return 'WARNING';
  if (param.lowWarningThreshold !== undefined && num <= param.lowWarningThreshold) return 'WARNING';
  return 'NORMAL';
}

/**
 * Status for one parameter, preferring the verdict the feed sent for it.
 * AWS Cloud reports per-parameter states; the local simulator does not, so
 * thresholds are applied to the value instead.
 */
export function resolveParamStatus(param, value, subState = {}) {
  const fromFeed = subState.parameterStatuses?.[param.key];
  if (fromFeed) return fromFeed;

  const subsystemStatus = subState.status || 'NORMAL';
  if (value === undefined || value === null) {
    return subsystemStatus === 'UNKNOWN' || subState.dataStatus === 'NO_DATA' ? 'UNKNOWN' : subsystemStatus;
  }
  if (subState.source === 'AWS_CLOUD' || subState.equipmentProfile === 'WAG9_REFERENCE') {
    return subsystemStatus === 'UNKNOWN' ? 'NORMAL' : subsystemStatus;
  }
  return getParamStatus(param, value);
}

const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);

/**
 * Health score (0-100) for ONE parameter reading.
 *
 * The score is banded so it always matches the verdict the rest of the UI
 * shows: 80-100 inside the normal envelope, 45-75 once a warning threshold is
 * crossed, 5-40 past a critical threshold. Inside each band the score slides
 * with how far the value has travelled toward the next threshold, so an
 * operator can see a subsystem degrading before the badge flips.
 */
export function parameterHealth(param, rawValue) {
  const num = Number(rawValue);
  if (rawValue === undefined || rawValue === null || rawValue === '' || Number.isNaN(num)) return null;
  if (param.isBinary) return num >= 1 ? 10 : 100;

  const [lo, hi] = Array.isArray(param.normalRange) ? param.normalRange : [undefined, undefined];
  const warnHi = param.warningThreshold;
  const critHi = param.criticalThreshold;
  const warnLo = param.lowWarningThreshold;
  const critLo = param.lowCriticalThreshold;

  // --- critical bands (5 - 40) ---
  if (critHi !== undefined && num >= critHi) {
    const span = Math.max(critHi - (warnHi ?? critHi * 0.9), 1e-6);
    return Math.round(40 - 35 * clamp01((num - critHi) / span));
  }
  if (critLo !== undefined && num <= critLo) {
    const span = Math.max((warnLo ?? critLo * 1.1) - critLo, 1e-6);
    return Math.round(40 - 35 * clamp01((critLo - num) / span));
  }

  // --- warning bands (45 - 75) ---
  if (warnHi !== undefined && num >= warnHi) {
    const span = Math.max((critHi ?? warnHi * 1.25) - warnHi, 1e-6);
    return Math.round(75 - 30 * clamp01((num - warnHi) / span));
  }
  if (warnLo !== undefined && num <= warnLo) {
    const span = Math.max(warnLo - (critLo ?? warnLo * 0.75), 1e-6);
    return Math.round(75 - 30 * clamp01((warnLo - num) / span));
  }

  // --- normal band (80 - 100): how much headroom is left ---
  if (hi !== undefined && num > hi) {
    const span = Math.max((warnHi ?? hi * 1.1) - hi, 1e-6);
    return Math.round(92 - 12 * clamp01((num - hi) / span));
  }
  if (lo !== undefined && num < lo) {
    const span = Math.max(lo - (warnLo ?? lo * 0.9), 1e-6);
    return Math.round(92 - 12 * clamp01((lo - num) / span));
  }
  if (lo !== undefined && hi !== undefined && hi > lo) {
    // inside the envelope — a small penalty for sitting near either edge
    const mid = (lo + hi) / 2;
    const edge = clamp01(Math.abs(num - mid) / ((hi - lo) / 2));
    return Math.round(100 - 6 * edge);
  }
  return 96;
}

/**
 * Fold a set of health scores into one, with the worst carrying most of the
 * weight — one failing part makes the whole machine unfit, however calm the
 * rest of it looks. Returns null when there is nothing to score.
 */
export function rollUpHealth(scores) {
  const list = (scores || []).filter((s) => typeof s === 'number' && !Number.isNaN(s));
  if (!list.length) return null;
  const worst = Math.min(...list);
  const avg = list.reduce((sum, s) => sum + s, 0) / list.length;
  return Math.max(1, Math.min(100, Math.round(worst * 0.6 + avg * 0.4)));
}

/**
 * Overall health percentage (0-100) for one subsystem of a locomotive, or
 * null when nothing has been reported yet. The worst parameter carries most of
 * the weight — one overheating winding means an unhealthy motor, however calm
 * the other three sensors look.
 */
export function subsystemHealth(spec, subState = {}) {
  const status = subState?.status || 'UNKNOWN';
  const scores = [];

  for (const param of spec?.parameters || []) {
    const value = subState?.latestValues?.[param.key];
    const paramStatus = resolveParamStatus(param, value, subState);
    if (paramStatus === 'UNKNOWN') continue;

    let score = parameterHealth(param, value);
    if (score === null) {
      // The feed sent a verdict but no usable number.
      if (paramStatus === 'CRITICAL') score = 25;
      else if (paramStatus === 'WARNING') score = 60;
      else continue;
    }
    // Keep the score inside the band of the verdict the feed gave, so the
    // number can never contradict the badge next to it. (The cloud rule engine
    // judges some parameters by its own reference profile, not by the local
    // thresholds, so the two can disagree on the raw value.)
    if (paramStatus === 'CRITICAL') score = Math.min(score, 40);
    else if (paramStatus === 'WARNING') score = Math.min(score, 75);
    else score = Math.max(score, 80);
    scores.push(score);
  }

  let health;
  if (scores.length) {
    const worst = Math.min(...scores);
    const avg = scores.reduce((sum, s) => sum + s, 0) / scores.length;
    health = worst * 0.6 + avg * 0.4;
  } else if (status === 'CRITICAL') health = 25;
  else if (status === 'WARNING') health = 62;
  else if (status === 'NORMAL') health = 96;
  else return null;

  if (status === 'CRITICAL') health = Math.min(health, 40);
  else if (status === 'WARNING') health = Math.min(health, 78);

  return Math.max(1, Math.min(100, Math.round(health)));
}
