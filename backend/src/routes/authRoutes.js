import express from 'express';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import {
  ROLES,
  ENGINEER_SPECIALTIES,
  STATES_AND_DEPOTS,
} from '../config/constants.js';
import { User } from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

function signToken(user) {
  return jwt.sign(
    {
      userId: user._id.toString(),
      role: user.role,
      state: user.state,
      depot: user.depot,
      specialty: user.specialty,
    },
    process.env.JWT_SECRET || 'locopulse-dev-secret',
    { expiresIn: '7d' }
  );
}

router.post('/signup', async (req, res) => {
  try {
    const { name, email, password, role, state, depot, specialty, employeeId } = req.body;

    if (!name || !email || !password || !role) {
      return res.status(400).json({ error: 'Name, email, password, and role are required.' });
    }

    if (!Object.values(ROLES).includes(role)) {
      return res.status(400).json({ error: 'Invalid role selected.' });
    }

    const existingEmail = await User.findOne({ email: email.toLowerCase().trim() });
    if (existingEmail) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    // Rule 1: Railway Board Management = single-man access
    if (role === ROLES.RAILWAY_BOARD) {
      const boardExists = await User.findOne({ role: ROLES.RAILWAY_BOARD });
      if (boardExists) {
        return res.status(409).json({
          error: 'Railway Board Management is restricted to single-man access. An account already exists.',
        });
      }
    }

    let zoneObj = null;
    if (role !== ROLES.RAILWAY_BOARD) {
      if (!state) {
        return res.status(400).json({ error: 'State / Zone is required for this role.' });
      }
      zoneObj = STATES_AND_DEPOTS.find((z) => z.state === state);
      if (!zoneObj) {
        return res.status(400).json({ error: 'Invalid State / Zone selected.' });
      }
    }

    // Rule 2: Maintenance Supervisor = strictly 1 per State/Zone
    if (role === ROLES.MAINTENANCE_SUPERVISOR) {
      const supExists = await User.findOne({ role: ROLES.MAINTENANCE_SUPERVISOR, state });
      if (supExists) {
        return res.status(409).json({
          error: `A Maintenance Supervisor already exists for ${state}. Only one Maintenance Supervisor is allowed per state.`,
        });
      }
    }

    // Rule 3: Assistant Maintenance Supervisor & Maintenance Engineer require a Workshop Depot in that State
    if (role === ROLES.ASSISTANT_SUPERVISOR || role === ROLES.MAINTENANCE_ENGINEER) {
      if (!depot || !zoneObj.depots.includes(depot)) {
        return res.status(400).json({
          error: `Valid Workshop Depot in ${state} is required for this role.`,
        });
      }
    }

    // Rule 4: Maintenance Engineer requires a subsystem specialty & links to Depot AMS if present
    let assistantSupervisorId = null;
    if (role === ROLES.MAINTENANCE_ENGINEER) {
      if (!specialty || !Object.values(ENGINEER_SPECIALTIES).includes(specialty)) {
        return res.status(400).json({
          error: 'Valid subsystem specialty is required for Maintenance Engineer.',
        });
      }
      const depotAms = await User.findOne({
        role: ROLES.ASSISTANT_SUPERVISOR,
        state,
        depot,
      });
      if (depotAms) {
        assistantSupervisorId = depotAms._id;
      }
    }

    const passwordHash = await bcrypt.hash(password, 10);

    const user = await User.create({
      name: name.trim(),
      email: email.toLowerCase().trim(),
      passwordHash,
      role,
      state: zoneObj ? zoneObj.state : null,
      zoneCode: zoneObj ? zoneObj.zoneCode : null,
      depot: role === ROLES.ASSISTANT_SUPERVISOR || role === ROLES.MAINTENANCE_ENGINEER ? depot : null,
      specialty: role === ROLES.MAINTENANCE_ENGINEER ? specialty : null,
      assistantSupervisorId,
      employeeId: employeeId ? employeeId.trim() : '',
    });

    const token = signToken(user);
    return res.status(201).json({
      token,
      user: user.toSafeJSON(),
    });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({
        error: 'Role uniqueness constraint violated (Railway Board single-man or State Supervisor limit).',
      });
    }
    return res.status(500).json({ error: err.message });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const user = await User.findOne({ email: email.toLowerCase().trim() });
    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const valid = await user.comparePassword(password);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const token = signToken(user);
    return res.json({
      token,
      user: user.toSafeJSON(),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

router.get('/me', requireAuth, async (req, res) => {
  return res.json({ user: req.user.toSafeJSON() });
});

/**
 * Public availability check so signup form can show whether Railway Board or a State Supervisor slot is already taken.
 */
router.get('/slot-availability', async (_req, res) => {
  try {
    const boardUser = await User.findOne({ role: ROLES.RAILWAY_BOARD }).select('name email');
    const supervisors = await User.find({ role: ROLES.MAINTENANCE_SUPERVISOR }).select('state name email');
    const takenStates = supervisors.map((s) => s.state);

    return res.json({
      railwayBoardTaken: Boolean(boardUser),
      takenSupervisorStates: takenStates,
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * List demo users (safe fields only, for quick demo testing login dropdown on UI).
 */
router.get('/demo-accounts', async (_req, res) => {
  try {
    const users = await User.find()
      .select('name email role state zoneCode depot specialty employeeId')
      .sort({ role: 1, state: 1, depot: 1 });
    return res.json({ users });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

export default router;
