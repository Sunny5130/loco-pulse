import express from 'express';
import {
  ROLES,
  ROLE_LABELS,
  ENGINEER_SPECIALTIES,
  SPECIALTY_LABELS,
  STATES_AND_DEPOTS,
  PARAMETER_REGISTER,
  WORKFLOW_STATUS,
} from '../config/constants.js';
import { User } from '../models/User.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

router.get('/config', (_req, res) => {
  res.json({
    roles: ROLES,
    roleLabels: ROLE_LABELS,
    specialties: ENGINEER_SPECIALTIES,
    specialtyLabels: SPECIALTY_LABELS,
    statesAndDepots: STATES_AND_DEPOTS,
    parameterRegister: PARAMETER_REGISTER,
    workflowStatus: WORKFLOW_STATUS,
  });
});

/**
 * Directory lookup for assigning Assistant Maintenance Supervisors or Specialty Engineers
 */
router.get('/personnel', requireAuth, async (req, res) => {
  try {
    const { role, state, depot, specialty } = req.query;
    const filter = {};
    if (role) filter.role = role;
    if (state) filter.state = state;
    if (depot) filter.depot = depot;
    if (specialty) filter.specialty = specialty;

    const users = await User.find(filter)
      .select('name email role state zoneCode depot specialty employeeId')
      .sort({ name: 1 });

    res.json({ users });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
