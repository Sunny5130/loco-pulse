import bcrypt from 'bcryptjs';
import {
  ROLES,
  ENGINEER_SPECIALTIES,
  INITIAL_LOCOMOTIVES,
  STATES_AND_DEPOTS,
} from '../config/constants.js';
import { User } from '../models/User.js';
import { Locomotive } from '../models/Locomotive.js';

export async function seedDatabaseIfEmpty() {
  // 1. Ensure all 5 locomotive nodes exist
  for (const locoData of INITIAL_LOCOMOTIVES) {
    const exists = await Locomotive.findOne({ nodeId: locoData.nodeId });
    if (!exists) {
      await Locomotive.create(locoData);
    }
  }

  // 2. Seed demo users only if no users exist yet
  const userCount = await User.countDocuments();
  if (userCount > 0) return;

  const passwordHash = await bcrypt.hash('Loco@123', 10);

  // Single-man Railway Board Management
  await User.create({
    name: 'Rajesh Verma (Railway Board)',
    email: 'board@locopulse.in',
    passwordHash,
    role: ROLES.RAILWAY_BOARD,
    employeeId: 'RB-001',
  });

  const SEED_STATES = ['Maharashtra', 'Gujarat', 'Uttar Pradesh', 'West Bengal', 'Tamil Nadu'];
  const demoZones = STATES_AND_DEPOTS.filter((z) => SEED_STATES.includes(z.state));

  // One Maintenance Supervisor per active demo State
  for (const zone of demoZones) {
    const slug = zone.state.toLowerCase().replace(/\s+/g, '');
    await User.create({
      name: `Supervisor ${zone.state} (${zone.zoneCode})`,
      email: `sup.${slug}@locopulse.in`,
      passwordHash,
      role: ROLES.MAINTENANCE_SUPERVISOR,
      state: zone.state,
      zoneCode: zone.zoneCode,
      employeeId: `MS-${zone.zoneCode}-01`,
    });
  }

  // Assistant Maintenance Supervisors per Workshop Depot + Maintenance Engineers under them
  const specialties = Object.values(ENGINEER_SPECIALTIES);

  for (const zone of demoZones) {
    const slug = zone.state.toLowerCase().replace(/\s+/g, '');

    for (let dIdx = 0; dIdx < zone.depots.length; dIdx++) {
      const depot = zone.depots[dIdx];
      const depotTag = depot.split(' ')[0].toLowerCase().replace(/[^a-z0-9]/g, '');

      const ams = await User.create({
        name: `AMS ${depot.split(' ')[0]} (${zone.zoneCode})`,
        email: `ams.${depotTag}.${slug}@locopulse.in`,
        passwordHash,
        role: ROLES.ASSISTANT_SUPERVISOR,
        state: zone.state,
        zoneCode: zone.zoneCode,
        depot,
        employeeId: `AMS-${zone.zoneCode}-${dIdx + 1}`,
      });

      // Create 1 engineer per specialty for primary depots (dIdx <= 1) so every loco depot has ready engineers
      if (dIdx <= 1) {
        for (const spec of specialties) {
          const specShort = spec.toLowerCase().replace('_', '');
          await User.create({
            name: `${spec.replace('_', ' ')} Eng (${depot.split(' ')[0]})`,
            email: `eng.${specShort}.${depotTag}@locopulse.in`,
            passwordHash,
            role: ROLES.MAINTENANCE_ENGINEER,
            state: zone.state,
            zoneCode: zone.zoneCode,
            depot,
            specialty: spec,
            assistantSupervisorId: ams._id,
            employeeId: `ENG-${zone.zoneCode}-${spec.slice(0, 3)}`,
          });
        }
      }
    }
  }

  console.log('[Seed] Initialized 5 locomotives and role-based demo accounts (password: Loco@123).');
}
