import bcrypt from 'bcryptjs';
import {
  ROLES,
  ENGINEER_SPECIALTIES,
  SPECIALTY_LABELS,
  INITIAL_LOCOMOTIVES,
  STATES_AND_DEPOTS,
} from '../config/constants.js';
import { User } from '../models/User.js';
import { Locomotive } from '../models/Locomotive.js';

/**
 * Every demo account is a named person holding a post, the way the Railway
 * Board account always was — "Sunny Saini (Haryana Supervisor)", not
 * "Supervisor Haryana (NWR)". Zone codes are left out of names: the role badge
 * and the state already appear beside the name everywhere it is shown.
 *
 * This map is the single place to name a particular account. Anyone not listed
 * is given a generated name by personName() below. Only the person's name is
 * stored here — the post it is shown with ("(Kalka AMS)") is built from the
 * account's own state, depot or specialty, so a crew member who moves depot
 * does not keep a stale title.
 */
const PEOPLE_BY_EMAIL = {
  'board@locopulse.in': 'Vinod Pandey',
  // State Maintenance Supervisors
  'sup.haryana@locopulse.in': 'Sunny Saini',
  'sup.punjab@locopulse.in': 'Gopika Nambiar',
  'sup.maharashtra@locopulse.in': 'Sandeep Patil',
  'sup.gujarat@locopulse.in': 'Mehul Desai',
  'sup.uttarpradesh@locopulse.in': 'Alok Mishra',
  'sup.westbengal@locopulse.in': 'Subhash Banerjee',
  'sup.tamilnadu@locopulse.in': 'Karthik Raman',
  // Kalka depot crew, the lead crew on the demo login screen
  'ams.kalka.haryana@locopulse.in': 'Deviprashad',
  'eng.tractionmotor.kalka@locopulse.in': 'Aditya Rathore',
  'eng.gearbox.kalka@locopulse.in': 'Harsha',
};

// Paired by index so each depot officer and engineer gets a distinct, stable
// name: the same seed order always produces the same people.
const FIRST_NAMES = [
  'Amit', 'Priya', 'Vikram', 'Neha', 'Rohit', 'Anjali',
  'Deepak', 'Kavita', 'Manish', 'Pooja', 'Arjun', 'Sneha',
];
const LAST_NAMES = [
  'Kumar', 'Sharma', 'Chauhan', 'Verma', 'Mehra', 'Nair',
  'Rana', 'Joshi', 'Gupta', 'Bisht',
];

function personName(index) {
  // Both halves advance on every step, so people at one depot are not all
  // given the same surname. Still one-to-one: for a fixed first name the
  // surname cycles through every value before repeating.
  const first = FIRST_NAMES[index % FIRST_NAMES.length];
  const block = Math.floor(index / FIRST_NAMES.length);
  const last = LAST_NAMES[(index + block) % LAST_NAMES.length];
  return `${first} ${last}`;
}

export async function seedDatabaseIfEmpty() {
  // 1. Ensure all 5 locomotive nodes exist, and that each one is posted to the
  //    state it is defined under. A node seeded under an older posting keeps
  //    filing its faults with the wrong State Supervisor until it is moved, so
  //    a changed home state is reconciled on boot. Everything else about a live
  //    node (telemetry, operational status) is left untouched.
  for (const locoData of INITIAL_LOCOMOTIVES) {
    const existing = await Locomotive.findOne({ nodeId: locoData.nodeId });
    if (!existing) {
      await Locomotive.create(locoData);
      continue;
    }
    // The display name and model are reconciled too: a node seeded under the
    // old bench wording ("WAP-7 30211 (Node 1 - ESP32 Bench)") keeps showing
    // it on every dashboard and ticket until it is rewritten here.
    if (existing.name !== locoData.name || existing.model !== locoData.model) {
      existing.name = locoData.name;
      existing.model = locoData.model;
      await existing.save();
      console.log(`[Seed] Renamed ${locoData.nodeId} to "${locoData.name}".`);
    }
    if (existing.state !== locoData.state) {
      existing.state = locoData.state;
      existing.zoneCode = locoData.zoneCode;
      existing.nearestDepot = locoData.nearestDepot;
      existing.currentLocation = locoData.currentLocation;
      await existing.save();
      console.log(
        `[Seed] Re-posted ${locoData.nodeId} to ${locoData.state} (${locoData.nearestDepot}).`
      );
    }
  }

  // 2. Seed the demo accounts. Each account is created only if its address is
  //    free, so adding a state to SEED_STATES staffs it on the next boot
  //    without disturbing accounts that already exist (or their passwords).
  const passwordHash = await bcrypt.hash('Loco@123', 10);
  let created = 0;
  let renamed = 0;

  /**
   * Creates a demo account only if that post is genuinely vacant. `where` is
   * the real-world identity of the post (one Supervisor per state, one AMS per
   * depot, one engineer per specialty per depot) rather than the seed email,
   * so an account somebody registered themselves is found and left alone
   * instead of being duplicated — or rejected by a unique index.
   */
  async function ensureUser(where, email, data) {
    const existing = (await User.findOne(where)) || (await User.findOne({ email }));
    if (existing) {
      // Keep the seeded crew's names current when this file renames them. An
      // account somebody registered themselves is theirs, so it is never
      // touched — only addresses in the seed domain are.
      if (existing.email.endsWith('@locopulse.in') && data.name && existing.name !== data.name) {
        existing.name = data.name;
        await existing.save();
        renamed += 1;
      }
      return existing;
    }
    created += 1;
    return User.create({ email, passwordHash, ...data });
  }

  // Single-man Railway Board Management
  await ensureUser({ role: ROLES.RAILWAY_BOARD }, 'board@locopulse.in', {
    name: `${PEOPLE_BY_EMAIL['board@locopulse.in']} (Railway Board)`,
    role: ROLES.RAILWAY_BOARD,
    employeeId: 'RB-001',
  });

  // The states the fleet is actually posted to come first; the rest are kept so
  // older requests filed under them still have a supervisor who can close them.
  const SEED_STATES = [
    'Haryana',
    'Punjab',
    'Maharashtra',
    'Gujarat',
    'Uttar Pradesh',
    'West Bengal',
    'Tamil Nadu',
  ];
  const demoZones = STATES_AND_DEPOTS.filter((z) => SEED_STATES.includes(z.state));

  // One Maintenance Supervisor per active demo State
  for (const zone of demoZones) {
    const slug = zone.state.toLowerCase().replace(/\s+/g, '');
    const email = `sup.${slug}@locopulse.in`;
    const officer = PEOPLE_BY_EMAIL[email] || `Supervisor ${zone.state}`;
    await ensureUser(
      { role: ROLES.MAINTENANCE_SUPERVISOR, state: zone.state },
      email,
      {
        name: `${officer} (${zone.state} Supervisor)`,
        role: ROLES.MAINTENANCE_SUPERVISOR,
        state: zone.state,
        zoneCode: zone.zoneCode,
        employeeId: `MS-${zone.zoneCode}-01`,
      }
    );
  }

  // Assistant Maintenance Supervisors per Workshop Depot + Maintenance Engineers under them
  const specialties = Object.values(ENGINEER_SPECIALTIES);
  let personIdx = 0;

  for (const zone of demoZones) {
    const slug = zone.state.toLowerCase().replace(/\s+/g, '');

    for (let dIdx = 0; dIdx < zone.depots.length; dIdx++) {
      const depot = zone.depots[dIdx];
      const depotTag = depot.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '');
      const depotShort = depot.split(' ')[0];

      const amsEmail = `ams.${depotTag}.${slug}@locopulse.in`;
      // personIdx advances whether or not the name is overridden, so naming one
      // account never renames everybody after it.
      const amsPerson = PEOPLE_BY_EMAIL[amsEmail] || personName(personIdx);
      personIdx += 1;

      const ams = await ensureUser(
        { role: ROLES.ASSISTANT_SUPERVISOR, state: zone.state, depot },
        amsEmail,
        {
          name: `${amsPerson} (${depotShort} AMS)`,
          role: ROLES.ASSISTANT_SUPERVISOR,
          state: zone.state,
          zoneCode: zone.zoneCode,
          depot,
          employeeId: `AMS-${zone.zoneCode}-${dIdx + 1}`,
        }
      );

      // Create 1 engineer per specialty for primary depots (dIdx <= 1) so every loco depot has ready engineers
      if (dIdx <= 1) {
        for (const spec of specialties) {
          const specShort = spec.toLowerCase().replace('_', '');
          const engEmail = `eng.${specShort}.${depotTag}@locopulse.in`;
          const engPerson = PEOPLE_BY_EMAIL[engEmail] || personName(personIdx);
          personIdx += 1;

          await ensureUser(
            { role: ROLES.MAINTENANCE_ENGINEER, state: zone.state, depot, specialty: spec },
            engEmail,
            {
              name: `${engPerson} (${SPECIALTY_LABELS[spec]})`,
              role: ROLES.MAINTENANCE_ENGINEER,
              state: zone.state,
              zoneCode: zone.zoneCode,
              depot,
              specialty: spec,
              assistantSupervisorId: ams._id,
              employeeId: `ENG-${zone.zoneCode}-${spec.slice(0, 3)}`,
            }
          );
        }
      }
    }
  }

  if (created > 0) {
    console.log(`[Seed] Created ${created} demo account(s) (password: Loco@123).`);
  }
  if (renamed > 0) {
    console.log(`[Seed] Renamed ${renamed} existing demo account(s) to their current post names.`);
  }
}
