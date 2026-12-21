/**
 * Fixed working for each node in the fleet: the train it runs, the pair of
 * stations it runs between, and the junction it is routed through. The Board
 * still edits any of it before sending a train for scheduling — this is only
 * what the form opens with, so a dispatcher is not retyping the same route on
 * every ticket.
 *
 * A node with no entry here falls back to the depot it was repaired at.
 *
 * `path` is the alignment the train actually takes, as [longitude, latitude]
 * through the junctions on the corridor. A straight line between two stations
 * would cut across the Arabian Sea on the Konkan run and across the hills
 * everywhere else, so the route is followed station by station instead.
 */
export const TRAIN_ROUTES = {
  // Jammu & Kashmir → Uttarakhand
  'LOCO-01': {
    trainNumber: '12471',
    trainName: 'Jammu–Dehradun Express',
    originStation: 'Jammu Tawi',
    destinationStation: 'Dehradun',
    viaStations: 'Ambala Cantt',
    // Jammu – Pathankot – Jalandhar – Ludhiana – Ambala – Saharanpur –
    // Roorkee – Haridwar – Dehradun.
    path: [
      [74.87, 32.7],
      [75.65, 32.27],
      [75.58, 31.33],
      [75.85, 30.91],
      [76.78, 30.38],
      [77.55, 29.96],
      [77.89, 29.87],
      [78.16, 29.95],
      [78.03, 30.32],
    ],
  },
  // Rajasthan → Gujarat
  'LOCO-02': {
    trainNumber: '12489',
    trainName: 'Jodhpur–Ahmedabad Express',
    originStation: 'Jodhpur Junction',
    destinationStation: 'Ahmedabad Junction',
    viaStations: 'Abu Road',
    // Jodhpur – Pali Marwar – Falna – Abu Road – Palanpur – Mehsana –
    // Ahmedabad.
    path: [
      [73.03, 26.29],
      [73.33, 25.77],
      [73.23, 25.24],
      [72.78, 24.48],
      [72.43, 24.17],
      [72.37, 23.59],
      [72.58, 23.03],
    ],
  },
  // Rajasthan → Himachal Pradesh
  'LOCO-03': {
    trainNumber: '12985',
    trainName: 'Jaipur–Shimla Express',
    originStation: 'Jaipur Junction',
    destinationStation: 'Shimla',
    viaStations: 'Kalka',
    // Jaipur – Alwar – Rewari – Delhi Cantt – Panipat – Kurukshetra – Ambala
    // – Chandigarh – Kalka, then the narrow gauge hill section to Shimla.
    path: [
      [75.79, 26.92],
      [76.63, 27.55],
      [76.62, 28.19],
      [77.14, 28.6],
      [76.97, 29.39],
      [76.88, 29.97],
      [76.78, 30.38],
      [76.78, 30.73],
      [76.94, 30.84],
      [77.17, 31.1],
    ],
  },
  // Kerala → Telangana
  'LOCO-04': {
    trainNumber: '17229',
    trainName: 'Kerala–Hyderabad Express',
    originStation: 'Thiruvananthapuram Central',
    destinationStation: 'Secunderabad Junction',
    viaStations: 'Coimbatore Junction',
    // Up the Kerala main line to Palakkad, across Tamil Nadu through Erode,
    // Salem, Katpadi and Renigunta, then north through Guntakal and Kurnool
    // to Secunderabad. Inland the whole way.
    path: [
      [76.952, 8.487], // Thiruvananthapuram Central
      [76.592, 8.886], // Kollam
      [76.646, 9.07], // Sasthamkotta — keeps the line east of the backwaters
      [76.615, 9.315], // Chengannur
      [76.542, 9.443], // Changanassery
      [76.522, 9.591], // Kottayam
      [76.289, 9.97], // Ernakulam
      [76.213, 10.522], // Thrissur
      [76.274, 10.761], // Shoranur
      [76.627, 10.783], // Palakkad
      [76.966, 11.002], // Coimbatore
      [77.717, 11.341], // Erode
      [78.158, 11.664], // Salem
      [78.577, 12.573], // Jolarpettai
      [79.137, 12.969], // Katpadi
      [79.512, 13.634], // Renigunta
      [78.824, 14.467], // Kadapa
      [77.633, 15.118], // Gooty
      [77.371, 15.166], // Guntakal
      [78.045, 15.818], // Kurnool City
      [77.985, 16.748], // Mahbubnagar
      [78.502, 17.434], // Secunderabad
    ],
  },
  // Delhi → Bihar
  'LOCO-05': {
    trainNumber: '12309',
    trainName: 'Delhi–Patna Express',
    originStation: 'New Delhi',
    destinationStation: 'Patna Junction',
    viaStations: 'Kanpur Central',
    // The Grand Chord: Delhi – Aligarh – Tundla – Etawah – Kanpur – Fatehpur
    // – Prayagraj – Mirzapur – DDU (Mughalsarai) – Buxar – Ara – Patna.
    path: [
      [77.22, 28.64],
      [78.08, 27.88],
      [78.24, 27.21],
      [79.02, 26.78],
      [80.35, 26.45],
      [80.81, 25.93],
      [81.84, 25.44],
      [82.57, 25.15],
      [83.12, 25.28],
      [83.98, 25.56],
      [84.66, 25.56],
      [85.14, 25.59],
    ],
  },
};

/**
 * Where each station on the working timetable actually is, as [longitude,
 * latitude]. The route map projects these, so a station only has to be added
 * here once for every route through it to be drawn in the right place.
 */
export const STATION_COORDS = {
  'Jammu Tawi': [74.87, 32.7],
  'Ambala Cantt': [76.78, 30.38],
  Dehradun: [78.03, 30.32],
  'Jodhpur Junction': [73.03, 26.29],
  'Abu Road': [72.78, 24.48],
  'Ahmedabad Junction': [72.58, 23.03],
  'Jaipur Junction': [75.79, 26.92],
  Kalka: [76.94, 30.84],
  Shimla: [77.17, 31.1],
  'Thiruvananthapuram Central': [76.952, 8.487],
  'Coimbatore Junction': [76.966, 11.002],
  'Secunderabad Junction': [78.502, 17.434],
  'New Delhi': [77.22, 28.64],
  'Kanpur Central': [80.35, 26.45],
  'Patna Junction': [85.14, 25.59],
};

/**
 * The alignment to draw: the corridor the train runs over when one is on
 * record, otherwise a straight line between the stations it calls at.
 */
export function routePath(route) {
  if (Array.isArray(route?.path) && route.path.length >= 2) return route.path;
  return routeStops(route).map((s) => s.coords);
}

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
