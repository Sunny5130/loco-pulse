/** Shared formatting for locomotive identity and where it currently is. */

/**
 * Rig-bench wording is for the lab, not the operator. A locomotive is shown by
 * its class and running number only, so "WAP-7 30211 (Node 1 - ESP32 Bench)"
 * reads "WAP-7 30211" and "WAP-7 Electric (12V DC Traction Bench)" reads
 * "WAP-7 Electric". Any parenthetical naming a node number, the ESP32 or the
 * bench is dropped; everything else in the name is left alone.
 */
const RIG_LABEL = /\s*\([^()]*(?:Node\s*\d+|ESP32|Bench)[^()]*\)/gi;

export function cleanLocoName(value) {
  if (typeof value !== 'string' || !value.includes('(')) return value;
  return value.replace(RIG_LABEL, '').replace(/\s{2,}/g, ' ').trim();
}

/**
 * A station is a place, not a working. Scheduling used to stamp the train
 * number into the location ("Kalka (Assigned 12436)"); it no longer does, but
 * locomotives stamped before that stay in the database, so the tail is dropped
 * on the way in too.
 */
const ASSIGNED_TRAIN = /\s*\(\s*Assigned\s+[^)]*\)/gi;

export function cleanLocation(value) {
  if (typeof value !== 'string' || !value.includes('(')) return value;
  return value.replace(ASSIGNED_TRAIN, '').replace(/\s{2,}/g, ' ').trim();
}

/**
 * Walk an API payload and clean every locomotive label in it, so the rig
 * wording is gone everywhere at once — fleet rows, tickets, schedules, chat
 * headers — instead of each screen having to remember to strip it.
 */
const LABEL_KEYS = new Set(['name', 'locomotiveName', 'model', 'trainName']);
const LOCATION_KEYS = new Set(['currentLocation', 'trainLocation']);

export function scrubLocoLabels(data) {
  if (Array.isArray(data)) {
    for (const item of data) scrubLocoLabels(item);
    return data;
  }
  if (!data || typeof data !== 'object') return data;
  for (const [key, value] of Object.entries(data)) {
    if (typeof value === 'string') {
      if (LABEL_KEYS.has(key)) data[key] = cleanLocoName(value);
      else if (LOCATION_KEYS.has(key)) data[key] = cleanLocation(value);
    } else if (value && typeof value === 'object') {
      scrubLocoLabels(value);
    }
  }
  return data;
}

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
 * One line placing a node in the organisation rather than on the map:
 * "Haryana • Kalka Loco Shed" — the state it is posted to and the shed that
 * maintains it. The yard it happens to be standing in changes with every
 * movement and tells nobody who is responsible for the machine, so the posting
 * is what the dashboards carry.
 */
export function locoPostingLabel(loco) {
  if (!loco) return '';
  return [loco.state, loco.nearestDepot].filter(Boolean).join(' • ');
}
