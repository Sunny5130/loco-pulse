/** Shared formatting for where a locomotive currently is. */

/**
 * A node that is simply in service has not been sent anywhere: no fault has
 * been raised on it and no train has been assigned to it, so naming a depot
 * would be guesswork. For those we show the state it is posted to, and nothing
 * more.
 *
 * The moment it stops being ACTIVE — a fault opens a request
 * (MAINTENANCE_REQUIRED), the Supervisor dispatches it (IN_WORKSHOP), it is
 * cleared (READY_FOR_SCHEDULING) or the Board assigns it a train (SCHEDULED) —
 * it is somewhere specific, so the line switches to its working location and
 * the depot handling it. Nothing has to be refreshed by hand: operationalStatus
 * is updated server-side on each of those steps and the dashboards poll it.
 */
export function isAwaitingAssignment(loco) {
  return !loco?.operationalStatus || loco.operationalStatus === 'ACTIVE';
}

/**
 * One line describing where a node is: "Haryana" while it is in service, or
 * "Panipat Junction Yard • Ambala Cantt Maintenance Depot" once it is working
 * a fault or a train.
 */
export function locoPostingLabel(loco) {
  if (!loco) return '';
  if (isAwaitingAssignment(loco)) return loco.state || '';
  return [loco.currentLocation, loco.nearestDepot].filter(Boolean).join(' • ');
}
