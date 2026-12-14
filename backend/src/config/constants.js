export const ROLES = {
  RAILWAY_BOARD: 'RAILWAY_BOARD',
  MAINTENANCE_SUPERVISOR: 'MAINTENANCE_SUPERVISOR',
  ASSISTANT_SUPERVISOR: 'ASSISTANT_SUPERVISOR',
  MAINTENANCE_ENGINEER: 'MAINTENANCE_ENGINEER',
};

export const ROLE_LABELS = {
  RAILWAY_BOARD: 'Railway Board Management',
  MAINTENANCE_SUPERVISOR: 'Maintenance Supervisor',
  ASSISTANT_SUPERVISOR: 'Assistant Maintenance Supervisor',
  MAINTENANCE_ENGINEER: 'Maintenance Engineer',
};

/**
 * Ticket chat follows a strict chain of command: a user may only talk to the
 * hierarchy level directly above or below them. Each ticket therefore carries
 * three independent channels.
 */
export const CHAT_CHANNELS = {
  BOARD_SUPERVISOR: 'BOARD_SUPERVISOR',
  SUPERVISOR_AMS: 'SUPERVISOR_AMS',
  AMS_ENGINEER: 'AMS_ENGINEER',
};

export const CHAT_CHANNEL_LABELS = {
  BOARD_SUPERVISOR: 'Railway Board ↔ State Supervisor',
  SUPERVISOR_AMS: 'State Supervisor ↔ Depot AMS',
  AMS_ENGINEER: 'Depot AMS ↔ Specialty Engineer',
};

/**
 * Channel names written from the viewer's own point of view, so a tab reads
 * "Request From Railway Board" instead of an abstract "A ↔ B" pair.
 * Shape: VIEWER_ROLE -> CHANNEL -> { label, direction, counterpart }
 *
 * A role is only listed against the channels it may actually talk in: a
 * conversation nobody can reply to is never shown.
 */
export const CHAT_CHANNEL_VIEW = {
  RAILWAY_BOARD: {
    BOARD_SUPERVISOR: { label: 'State Supervisor', direction: 'DOWNWARD', counterpart: 'State Maintenance Supervisor' },
  },
  MAINTENANCE_SUPERVISOR: {
    BOARD_SUPERVISOR: { label: 'Railway Board', direction: 'UPWARD', counterpart: 'Railway Board' },
    SUPERVISOR_AMS: { label: 'Depot AMS', direction: 'DOWNWARD', counterpart: 'Depot Assistant Supervisor' },
  },
  ASSISTANT_SUPERVISOR: {
    SUPERVISOR_AMS: { label: 'State Supervisor', direction: 'UPWARD', counterpart: 'State Maintenance Supervisor' },
    AMS_ENGINEER: { label: 'Specialty Engineer', direction: 'DOWNWARD', counterpart: 'Maintenance Engineer' },
  },
  MAINTENANCE_ENGINEER: {
    AMS_ENGINEER: { label: 'Depot AMS', direction: 'UPWARD', counterpart: 'Depot Assistant Supervisor' },
  },
};

/**
 * The workflow in order. Comparing positions is how the chat works out whether
 * a conversation has started yet, since a rejection moves a ticket backwards.
 */
export const WORKFLOW_SEQUENCE = [
  'DETECTED',
  'RESERVED_BY_SUPERVISOR',
  'ASSIGNED_TO_AMS',
  'ASSIGNED_TO_ENGINEER',
  'IN_REPAIR',
  'REPAIR_COMPLETED',
  'AMS_APPROVED',
  'SUPERVISOR_ACCEPTED',
  'SCHEDULED',
];

/**
 * A ticket conversation is not a standing room: it opens the moment work is
 * handed to the level below, and closes when that work has come back up and
 * been accepted. Until then nobody below is in the conversation at all.
 *
 *   opensAt   — first status at which the two sides may talk
 *   closesAt  — status at which the job is back with the sender and the thread
 *               becomes a read-only record
 *
 * `participant` is the ticket field holding the person the work went to; a
 * rejection sends the status backwards but the assignment stands, so the
 * thread reopens rather than disappearing.
 */
export const CHAT_CHANNEL_LIFECYCLE = {
  BOARD_SUPERVISOR: {
    opensAt: 'RESERVED_BY_SUPERVISOR',
    closesAt: 'SCHEDULED',
    participant: 'supervisorId',
  },
  SUPERVISOR_AMS: {
    opensAt: 'ASSIGNED_TO_AMS',
    closesAt: 'SUPERVISOR_ACCEPTED',
    participant: 'assistantSupervisorId',
  },
  AMS_ENGINEER: {
    opensAt: 'ASSIGNED_TO_ENGINEER',
    closesAt: 'AMS_APPROVED',
    participant: 'engineerId',
  },
};

/**
 * Once a ticket reaches one of these states every repair conversation on it is
 * signed off and kept read-only as a record.
 */
export const CHAT_CLOSED_TICKET_STATUSES = [
  'SUPERVISOR_ACCEPTED',
  'SCHEDULED',
];

/** Roles allowed to READ and POST in each channel. */
export const CHAT_CHANNEL_MEMBERS = {
  BOARD_SUPERVISOR: [ROLES.RAILWAY_BOARD, ROLES.MAINTENANCE_SUPERVISOR],
  SUPERVISOR_AMS: [ROLES.MAINTENANCE_SUPERVISOR, ROLES.ASSISTANT_SUPERVISOR],
  AMS_ENGINEER: [ROLES.ASSISTANT_SUPERVISOR, ROLES.MAINTENANCE_ENGINEER],
};

export const CHAT_MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB per attachment
export const CHAT_MAX_FILES_PER_MESSAGE = 3;
export const CHAT_ALLOWED_MIME_TYPES = [
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
];

export const ENGINEER_SPECIALTIES = {
  TRACTION_MOTOR: 'TRACTION_MOTOR',
  TRANSFORMER: 'TRANSFORMER',
  GEARBOX: 'GEARBOX',
  COOLING_SYSTEM: 'COOLING_SYSTEM',
  BRAKING_SYSTEM: 'BRAKING_SYSTEM',
};

export const SPECIALTY_LABELS = {
  TRACTION_MOTOR: 'Traction Motor Engineer',
  TRANSFORMER: 'Transformer Engineer',
  GEARBOX: 'Gearbox Engineer',
  COOLING_SYSTEM: 'Cooling System Engineer',
  BRAKING_SYSTEM: 'Braking System Engineer',
};

export const SUBSYSTEMS = {
  TRACTION_MOTOR: 'traction_motor',
  GEARBOX: 'gearbox',
  TRANSFORMER: 'transformer',
  COOLING_SYSTEM: 'cooling_system',
  BRAKING_SYSTEM: 'braking_system',
};

export const SUBSYSTEM_TO_SPECIALTY = {
  traction_motor: ENGINEER_SPECIALTIES.TRACTION_MOTOR,
  gearbox: ENGINEER_SPECIALTIES.GEARBOX,
  transformer: ENGINEER_SPECIALTIES.TRANSFORMER,
  cooling_system: ENGINEER_SPECIALTIES.COOLING_SYSTEM,
  braking_system: ENGINEER_SPECIALTIES.BRAKING_SYSTEM,
};

export const STATES_AND_DEPOTS = [
  {
    state: 'Andhra Pradesh',
    zoneCode: 'SCR',
    zoneName: 'South Central Railway (AP Zone)',
    depots: ['Vijayawada Electric Loco Shed', 'Guntakal Diesel/Electric Shed', 'Visakhapatnam Electric Loco Shed'],
  },
  {
    state: 'Arunachal Pradesh',
    zoneCode: 'NFR',
    zoneName: 'Northeast Frontier Railway (Arunachal Zone)',
    depots: ['Naharlagun Maintenance Depot', 'Bhalukpong Traction Depot'],
  },
  {
    state: 'Assam',
    zoneCode: 'NFR',
    zoneName: 'Northeast Frontier Railway (Assam Zone)',
    depots: ['New Guwahati Loco Shed', 'Lumding Loco Shed', 'Siliguri/New Bongaigaon Depot'],
  },
  {
    state: 'Bihar',
    zoneCode: 'ECR',
    zoneName: 'East Central Railway (Bihar Zone)',
    depots: ['Pt. Deen Dayal Upadhyaya (Mughalsarai) Loco Shed', 'Barauni Electric Loco Shed', 'Samastipur Loco Shed'],
  },
  {
    state: 'Chhattisgarh',
    zoneCode: 'SECR',
    zoneName: 'South East Central Railway (Chhattisgarh Zone)',
    depots: ['Bhilai Electric Loco Shed', 'Bilaspur Electric Loco Shed', 'Raipur Loco Shed'],
  },
  {
    state: 'Delhi',
    zoneCode: 'NR',
    zoneName: 'Northern Railway (Delhi NCR Zone)',
    depots: ['Tughlakabad Electric Loco Shed', 'Shakurbasti Loco Shed', 'New Delhi Coaching Depot'],
  },
  {
    state: 'Goa',
    zoneCode: 'KR',
    zoneName: 'Konkan Railway / SWR (Goa Zone)',
    depots: ['Madgaon (Margao) Loco Shed', 'Vasco-da-Gama Maintenance Depot'],
  },
  {
    state: 'Gujarat',
    zoneCode: 'WR',
    zoneName: 'Western Railway (Gujarat Zone)',
    depots: ['Vadodara Electric Loco Shed', 'Valsad Electric Loco Shed', 'Sabarmati Loco Shed'],
  },
  {
    state: 'Haryana',
    zoneCode: 'NWR',
    zoneName: 'North Western / Northern Railway (Haryana Zone)',
    depots: ['Ambala Cantt Maintenance Depot', 'Kalka Loco Shed', 'Rewari Maintenance Depot'],
  },
  {
    state: 'Himachal Pradesh',
    zoneCode: 'NR',
    zoneName: 'Northern Railway (HP Zone)',
    depots: ['Una Himachal Maintenance Depot', 'Shimla Narrow Gauge Shed'],
  },
  {
    state: 'Jammu & Kashmir',
    zoneCode: 'NR',
    zoneName: 'Northern Railway (J&K Zone)',
    depots: ['Jammu Tawi Maintenance Depot', 'Katra Electric Traction Depot', 'Budgam Loco Depot'],
  },
  {
    state: 'Jharkhand',
    zoneCode: 'SER',
    zoneName: 'South Eastern / East Central Railway (Jharkhand Zone)',
    depots: ['Tatanagar Electric Loco Shed', 'Gomoh Electric Loco Shed', 'Bokaro Steel City Loco Shed'],
  },
  {
    state: 'Karnataka',
    zoneCode: 'SWR',
    zoneName: 'South Western Railway (Karnataka Zone)',
    depots: ['Krishnarajapuram (Bengaluru) Loco Shed', 'Hubballi Loco Shed', 'Mysuru Maintenance Depot'],
  },
  {
    state: 'Kerala',
    zoneCode: 'SR',
    zoneName: 'Southern Railway (Kerala Zone)',
    depots: ['Ernakulam Loco Shed', 'Shoranur Maintenance Depot', 'Thiruvananthapuram Coaching Depot'],
  },
  {
    state: 'Madhya Pradesh',
    zoneCode: 'WCR',
    zoneName: 'West Central Railway (MP Zone)',
    depots: ['Itarsi Electric Loco Shed', 'Katni Electric Loco Shed', 'Ratlam Maintenance Depot'],
  },
  {
    state: 'Maharashtra',
    zoneCode: 'CR',
    zoneName: 'Central Railway (Maharashtra Zone)',
    depots: ['Kalyan Electric Loco Shed', 'Bhusawal Electric Loco Shed', 'Ajni (Nagpur) Electric Loco Shed'],
  },
  {
    state: 'Manipur',
    zoneCode: 'NFR',
    zoneName: 'Northeast Frontier Railway (Manipur Zone)',
    depots: ['Jiribam Maintenance Depot', 'Imphal Rail Depot'],
  },
  {
    state: 'Meghalaya',
    zoneCode: 'NFR',
    zoneName: 'Northeast Frontier Railway (Meghalaya Zone)',
    depots: ['Mendipathar Maintenance Depot'],
  },
  {
    state: 'Mizoram',
    zoneCode: 'NFR',
    zoneName: 'Northeast Frontier Railway (Mizoram Zone)',
    depots: ['Bairabi Maintenance Depot'],
  },
  {
    state: 'Nagaland',
    zoneCode: 'NFR',
    zoneName: 'Northeast Frontier Railway (Nagaland Zone)',
    depots: ['Dimapur Maintenance Depot'],
  },
  {
    state: 'Odisha',
    zoneCode: 'ECoR',
    zoneName: 'East Coast Railway (Odisha Zone)',
    depots: ['Angul Electric Loco Shed', 'Bondamunda Electric Loco Shed', 'Khurda Road Maintenance Depot'],
  },
  {
    state: 'Punjab',
    zoneCode: 'NR',
    zoneName: 'Northern Railway (Punjab Zone)',
    depots: ['Ludhiana Electric Loco Shed', 'Amritsar Maintenance Workshop', 'Firozpur Loco Depot'],
  },
  {
    state: 'Rajasthan',
    zoneCode: 'NWR',
    zoneName: 'North Western Railway (Rajasthan Zone)',
    depots: ['Bhagat Ki Kothi (Jodhpur) Loco Shed', 'Abu Road Loco Shed', 'Jaipur Maintenance Depot'],
  },
  {
    state: 'Sikkim',
    zoneCode: 'NFR',
    zoneName: 'Northeast Frontier Railway (Sikkim Zone)',
    depots: ['Rangpo Maintenance Depot'],
  },
  {
    state: 'Tamil Nadu',
    zoneCode: 'SR',
    zoneName: 'Southern Railway (Tamil Nadu Zone)',
    depots: ['Royapuram (Chennai) Loco Shed', 'Erode Electric Loco Shed', 'Arakkonam Electric Loco Shed'],
  },
  {
    state: 'Telangana',
    zoneCode: 'SCR',
    zoneName: 'South Central Railway (Telangana Zone)',
    depots: ['Lallaguda (Secunderabad) Electric Loco Shed', 'Kazipet Electric Loco Shed', 'Moula Ali Loco Shed'],
  },
  {
    state: 'Tripura',
    zoneCode: 'NFR',
    zoneName: 'Northeast Frontier Railway (Tripura Zone)',
    depots: ['Agartala Maintenance Depot', 'Dharmanagar Rail Depot'],
  },
  {
    state: 'Uttar Pradesh',
    zoneCode: 'NCR',
    zoneName: 'North Central Railway (UP Zone)',
    depots: ['Kanpur Electric Loco Shed', 'Jhansi Electric Loco Shed', 'Ghaziabad Electric Loco Shed'],
  },
  {
    state: 'Uttarakhand',
    zoneCode: 'NR',
    zoneName: 'Northern / NER Railway (Uttarakhand Zone)',
    depots: ['Haridwar Maintenance Depot', 'Kathgodam Loco Depot'],
  },
  {
    state: 'West Bengal',
    zoneCode: 'ER',
    zoneName: 'Eastern Railway (West Bengal Zone)',
    depots: ['Howrah Electric Loco Shed', 'Asansol Electric Loco Shed', 'Sealdah Loco Shed'],
  },
  {
    state: 'Chandigarh',
    zoneCode: 'NR',
    zoneName: 'Northern Railway (Chandigarh UT)',
    depots: ['Chandigarh Coaching & Traction Depot'],
  },
  {
    state: 'Puducherry',
    zoneCode: 'SR',
    zoneName: 'Southern Railway (Puducherry UT)',
    depots: ['Puducherry Maintenance Depot'],
  },
];

export const WORKFLOW_STATUS = {
  DETECTED: 'DETECTED',
  RESERVED_BY_SUPERVISOR: 'RESERVED_BY_SUPERVISOR',
  ASSIGNED_TO_AMS: 'ASSIGNED_TO_AMS',
  ASSIGNED_TO_ENGINEER: 'ASSIGNED_TO_ENGINEER',
  IN_REPAIR: 'IN_REPAIR',
  REPAIR_COMPLETED: 'REPAIR_COMPLETED',
  AMS_APPROVED: 'AMS_APPROVED',
  SUPERVISOR_ACCEPTED: 'SUPERVISOR_ACCEPTED',
  SCHEDULED: 'SCHEDULED',
};

/**
 * Exact 5 subsystems & 19 parameters from LocoPulse_Subsystem_Parameters_and_Sampling.pdf
 * Intervals are in seconds (0 = event-based).
 */
export const PARAMETER_REGISTER = {
  traction_motor: {
    label: 'Traction Motor',
    physicalOnNode1: true,
    sensorsNode1: ['LM35 (Temperature)', 'SW-420 (Vibration)', 'ACS712 (Current)', 'Voltage Sensor Module'],
    parameters: [
      {
        key: 'temperature',
        label: 'Temperature',
        unit: '°C',
        intervalSec: 10,
        samplesPerHour: 360,
        normalRange: [25, 65],
        warningThreshold: 68,
        criticalThreshold: 80,
      },
      {
        // Reported as window RMS acceleration in g, the same metric and
        // thresholds the cloud rule engine judges it by (WAG9_REFERENCE).
        // The Node 1 bench sensor (SW-420) is a digital trip, so it posts 0
        // when quiet and 1 when it fires, which reads as a critical event here.
        key: 'vibration',
        label: 'Vibration',
        unit: 'g',
        intervalSec: 1,
        samplesPerHour: 3600,
        normalRange: [0.02, 0.25],
        warningThreshold: 0.3,
        criticalThreshold: 0.6,
      },
      {
        key: 'current',
        label: 'Current',
        unit: 'A',
        intervalSec: 1,
        samplesPerHour: 3600,
        normalRange: [0.4, 2.5], // 12V DC bench motor on Node 1
        warningThreshold: 2.8,
        criticalThreshold: 3.5,
      },
      {
        key: 'voltage',
        label: 'Voltage',
        unit: 'V',
        intervalSec: 1,
        samplesPerHour: 3600,
        normalRange: [11.0, 12.8], // 12V DC bench motor
        lowWarningThreshold: 10.5,
        lowCriticalThreshold: 9.5,
        warningThreshold: 13.5,
        criticalThreshold: 14.5,
      },
    ],
  },
  gearbox: {
    label: 'Gearbox',
    physicalOnNode1: false,
    parameters: [
      {
        key: 'rotational_speed',
        label: 'Rotational Speed',
        unit: 'RPM',
        intervalSec: 5,
        samplesPerHour: 720,
        normalRange: [800, 1800],
        warningThreshold: 1950,
        criticalThreshold: 2200,
      },
      {
        key: 'oil_level',
        label: 'Oil Level',
        unit: '%',
        intervalSec: 30,
        samplesPerHour: 120,
        normalRange: [65, 95],
        lowWarningThreshold: 55,
        lowCriticalThreshold: 40,
      },
      {
        key: 'vibration',
        label: 'Vibration',
        unit: 'mm/s',
        intervalSec: 1,
        samplesPerHour: 3600,
        normalRange: [0.5, 3.8],
        warningThreshold: 4.5,
        criticalThreshold: 7.1,
      },
      {
        key: 'oil_temperature',
        label: 'Oil Temperature',
        unit: '°C',
        intervalSec: 10,
        samplesPerHour: 360,
        normalRange: [45, 78],
        warningThreshold: 85,
        criticalThreshold: 98,
      },
    ],
  },
  transformer: {
    label: 'Transformer',
    physicalOnNode1: false,
    parameters: [
      {
        key: 'oil_temperature',
        label: 'Oil Temperature',
        unit: '°C',
        intervalSec: 10,
        samplesPerHour: 360,
        normalRange: [40, 75],
        warningThreshold: 82,
        criticalThreshold: 95,
      },
      {
        key: 'oil_moisture',
        label: 'Oil Moisture',
        unit: 'ppm',
        intervalSec: 60,
        samplesPerHour: 60,
        normalRange: [5, 18],
        warningThreshold: 25,
        criticalThreshold: 35,
      },
      {
        key: 'current',
        label: 'Current',
        unit: 'A',
        intervalSec: 5,
        samplesPerHour: 720,
        normalRange: [120, 260],
        warningThreshold: 290,
        criticalThreshold: 330,
      },
      {
        key: 'voltage',
        label: 'Voltage',
        unit: 'V',
        intervalSec: 5,
        samplesPerHour: 720,
        normalRange: [23500, 25500],
        lowWarningThreshold: 22000,
        lowCriticalThreshold: 20500,
        warningThreshold: 26500,
        criticalThreshold: 27500,
      },
      {
        key: 'dissolved_gases',
        label: 'Dissolved Gases',
        unit: 'ppm',
        intervalSec: 300,
        samplesPerHour: 12,
        normalRange: [20, 120],
        warningThreshold: 200,
        criticalThreshold: 350,
      },
    ],
  },
  cooling_system: {
    label: 'Cooling System',
    physicalOnNode1: false,
    parameters: [
      {
        key: 'fan_rpm',
        label: 'Fan RPM',
        unit: 'RPM',
        intervalSec: 10,
        samplesPerHour: 360,
        normalRange: [1100, 2100],
        lowWarningThreshold: 900,
        lowCriticalThreshold: 650,
      },
      {
        key: 'coolant_inlet_temperature',
        label: 'Coolant Inlet Temperature',
        unit: '°C',
        intervalSec: 10,
        samplesPerHour: 360,
        normalRange: [32, 62],
        warningThreshold: 70,
        criticalThreshold: 82,
      },
      {
        key: 'coolant_pressure',
        label: 'Coolant Pressure',
        unit: 'bar',
        intervalSec: 10,
        samplesPerHour: 360,
        normalRange: [1.4, 2.4],
        lowWarningThreshold: 1.0,
        lowCriticalThreshold: 0.7,
        warningThreshold: 2.8,
        criticalThreshold: 3.2,
      },
    ],
  },
  braking_system: {
    label: 'Braking System',
    physicalOnNode1: false,
    parameters: [
      {
        key: 'brake_pipe_pressure',
        label: 'Brake Pipe Pressure',
        unit: 'bar',
        intervalSec: 1,
        samplesPerHour: 3600,
        normalRange: [4.8, 5.2],
        lowWarningThreshold: 4.3,
        lowCriticalThreshold: 3.8,
      },
      {
        key: 'brake_cylinder_pressure',
        label: 'Brake Cylinder Pressure',
        unit: 'bar',
        intervalSec: 1,
        samplesPerHour: 3600,
        normalRange: [0.0, 3.8],
        warningThreshold: 4.2,
        criticalThreshold: 4.8,
      },
      {
        key: 'brake_response_time',
        label: 'Brake Response Time',
        unit: 's',
        intervalSec: 0, // Event-based
        samplesPerHour: null,
        normalRange: [0.6, 1.8],
        warningThreshold: 2.4,
        criticalThreshold: 3.2,
      },
    ],
  },
};

/**
 * The 5 demo nodes are posted across two active zones only: 3 in Haryana
 * (NWR) and 2 in Punjab (NR). A fault raised on a node is filed against its
 * home state, so this posting decides which State Maintenance Supervisor is
 * alerted — no other state's supervisor ever sees the request.
 *
 * Each node's nearestDepot must be a depot of its own state (see
 * STATES_AND_DEPOTS) and one of that state's first two depots, because the
 * seeder only staffs those with specialty engineers.
 */
export const INITIAL_LOCOMOTIVES = [
  {
    nodeId: 'LOCO-01',
    nodeNumber: 1,
    name: 'WAP-7 30211 (Node 1 - ESP32 Bench)',
    model: 'WAP-7 Electric (12V DC Traction Bench)',
    state: 'Haryana',
    zoneCode: 'NWR',
    currentLocation: 'Ambala Cantt Junction Yard',
    nearestDepot: 'Ambala Cantt Maintenance Depot',
    isPhysicalTractionNode: true,
    operationalStatus: 'ACTIVE',
  },
  {
    nodeId: 'LOCO-02',
    nodeNumber: 2,
    name: 'WAG-9 31405 (Node 2)',
    model: 'WAG-9H Freight Electric',
    state: 'Haryana',
    zoneCode: 'NWR',
    currentLocation: 'Kalka Hill Section',
    nearestDepot: 'Kalka Loco Shed',
    isPhysicalTractionNode: false,
    operationalStatus: 'ACTIVE',
  },
  {
    nodeId: 'LOCO-03',
    nodeNumber: 3,
    name: 'WAP-5 30088 (Node 3)',
    model: 'WAP-5 High-Speed Passenger',
    state: 'Punjab',
    zoneCode: 'NR',
    currentLocation: 'Ludhiana Freight Corridor',
    nearestDepot: 'Ludhiana Electric Loco Shed',
    isPhysicalTractionNode: false,
    operationalStatus: 'ACTIVE',
  },
  {
    nodeId: 'LOCO-04',
    nodeNumber: 4,
    name: 'WAG-12B 60042 (Node 4)',
    model: 'WAG-12B Twin-Section Electric',
    state: 'Punjab',
    zoneCode: 'NR',
    currentLocation: 'Amritsar Goods Yard',
    nearestDepot: 'Amritsar Maintenance Workshop',
    isPhysicalTractionNode: false,
    operationalStatus: 'ACTIVE',
  },
  {
    nodeId: 'LOCO-05',
    nodeNumber: 5,
    name: 'WAP-7 37119 (Node 5)',
    model: 'WAP-7 Passenger Electric',
    state: 'Haryana',
    zoneCode: 'NWR',
    currentLocation: 'Panipat Junction Yard',
    nearestDepot: 'Ambala Cantt Maintenance Depot',
    isPhysicalTractionNode: false,
    operationalStatus: 'ACTIVE',
  },
];

/**
 * The states the fleet is actually posted to, with the depots it is homed at,
 * in fleet order. Derived from INITIAL_LOCOMOTIVES so that moving a node to a
 * new state carries the rest of the product with it — the login screen's demo
 * accounts included — instead of leaving hard-coded state names behind.
 */
export const FLEET_POSTINGS = (() => {
  const byState = new Map();
  for (const loco of INITIAL_LOCOMOTIVES) {
    if (!byState.has(loco.state)) {
      byState.set(loco.state, { state: loco.state, zoneCode: loco.zoneCode, depots: [] });
    }
    const posting = byState.get(loco.state);
    if (!posting.depots.includes(loco.nearestDepot)) posting.depots.push(loco.nearestDepot);
  }
  return [...byState.values()];
})();
