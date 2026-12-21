/**
 * Fixed working for each node in the fleet: the train it runs, the pair of
 * stations it runs between, and the junction it is routed through. The Board
 * still edits any of it before sending a train for scheduling — this is only
 * what the form opens with, so a dispatcher is not retyping the same route on
 * every ticket.
 *
 * A node with no entry here falls back to the depot it was repaired at.
 */
export const TRAIN_ROUTES = {
  'LOCO-01': {
    trainNumber: '12981',
    trainName: 'Rewari–Jaipur Express',
    originStation: 'Rewari Junction',
    destinationStation: 'Jaipur Junction',
    viaStations: 'Narnaul',
  },
  'LOCO-02': {
    trainNumber: '12984',
    trainName: 'Gurugram–Ajmer Express',
    originStation: 'Gurugram',
    destinationStation: 'Ajmer Junction',
    viaStations: 'Alwar',
  },
  'LOCO-03': {
    trainNumber: '12497',
    trainName: 'Amritsar–Lucknow Express',
    originStation: 'Amritsar Junction',
    destinationStation: 'Lucknow Charbagh',
    viaStations: '',
  },
  'LOCO-04': {
    trainNumber: '12312',
    trainName: 'Chandigarh–Patna Express',
    originStation: 'Chandigarh Junction',
    destinationStation: 'Patna Junction',
    viaStations: '',
  },
  'LOCO-05': {
    trainNumber: '12403',
    trainName: 'Narnaul–Agra Express',
    originStation: 'Narnaul',
    destinationStation: 'Agra Cantt',
    viaStations: 'Meerut',
  },
};

/**
 * Where each station on the working timetable actually is, as [longitude,
 * latitude]. The route map projects these, so a station only has to be added
 * here once for every route through it to be drawn in the right place.
 */
export const STATION_COORDS = {
  'Rewari Junction': [76.62, 28.19],
  Narnaul: [76.11, 28.04],
  'Jaipur Junction': [75.79, 26.92],
  Gurugram: [77.03, 28.46],
  Alwar: [76.63, 27.55],
  'Ajmer Junction': [74.64, 26.45],
  'Amritsar Junction': [74.87, 31.63],
  'Lucknow Charbagh': [80.95, 26.85],
  'Chandigarh Junction': [76.78, 30.73],
  'Patna Junction': [85.14, 25.59],
  'Agra Cantt': [78.01, 27.18],
  Meerut: [77.71, 28.98],
};

/** Origin → via → destination as a list of placed stations, for drawing. */
export function routeStops(route) {
  if (!route) return [];
  const names = [route.originStation, ...(route.viaStations ? route.viaStations.split(',').map((s) => s.trim()) : []), route.destinationStation];
  return names
    .filter(Boolean)
    .map((name) => ({ name, coords: STATION_COORDS[name] }))
    .filter((stop) => Array.isArray(stop.coords));
}

export function routeForNode(nodeId) {
  return TRAIN_ROUTES[nodeId] || null;
}

/**
 * What a scheduling form opens with for a given ticket: the node's standing
 * working when it has one, the old depot-derived guess when it does not.
 */
export function defaultScheduleForm(ticket, extra = {}) {
  const route = routeForNode(ticket?.nodeId);
  return {
    trainNumber: route?.trainNumber || `12${Math.floor(100 + (ticket?.nodeId?.charCodeAt(5) || 1) * 7)}`,
    trainName: route?.trainName || 'LocoPulse Express',
    originStation: route?.originStation || ticket?.workshopDepot?.split(' ')[0] || 'Origin',
    destinationStation: route?.destinationStation || 'New Delhi',
    viaStations: route?.viaStations || '',
    departureTime: new Date(Date.now() + 2 * 3600 * 1000).toISOString().slice(0, 16),
    priority: 'EXPRESS',
    remarks: 'Post-maintenance verified clearance',
    ...extra,
  };
}

/** "Rewari Junction → Jaipur Junction (via Narnaul)" for read-only rows. */
export function routeLabel(schedule) {
  if (!schedule) return '';
  const base = `${schedule.originStation} → ${schedule.destinationStation}`;
  return schedule.viaStations ? `${base} (via ${schedule.viaStations})` : base;
}
