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
