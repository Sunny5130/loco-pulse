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
import { ensureBoardConversation } from '../services/chatService.js';
import {
  destroyChatAttachment,
  fetchChatAttachmentBuffer,
  isCloudinaryEnabled,
  uploadAvatar,
} from '../services/cloudinaryService.js';

const router = express.Router();

const AVATAR_MAX_BYTES = 4 * 1024 * 1024; // 4 MB before transformation
const AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp'];

// Photo arrives base64-encoded, so this route needs more than the 1mb default
const avatarJson = express.json({ limit: '8mb' });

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

    // A new State Supervisor gets their permanent line to the Railway Board
    // straight away, before any ticket exists.
    await ensureBoardConversation(user).catch(() => {});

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
 * Upload or replace your own profile photo.
 */
router.post('/avatar', requireAuth, avatarJson, async (req, res) => {
  try {
    if (!isCloudinaryEnabled()) {
      return res
        .status(503)
        .json({ error: 'Image storage is not configured on this server.' });
    }

    const { filename, mimeType, dataBase64 } = req.body || {};
    if (!mimeType || !dataBase64) {
      return res.status(400).json({ error: 'An image file is required.' });
    }
    if (!AVATAR_MIME_TYPES.includes(mimeType)) {
      return res
        .status(400)
        .json({ error: 'Profile photo must be a PNG, JPEG or WebP image.' });
    }

    let buffer;
    try {
      buffer = Buffer.from(String(dataBase64), 'base64');
    } catch {
      return res.status(400).json({ error: 'Could not decode the image.' });
    }
    if (buffer.length === 0) {
      return res.status(400).json({ error: 'The image file is empty.' });
    }
    if (buffer.length > AVATAR_MAX_BYTES) {
      return res.status(400).json({
        error: `Profile photo must be ${AVATAR_MAX_BYTES / (1024 * 1024)} MB or smaller.`,
      });
    }

    const up = await uploadAvatar({
      buffer,
      filename: filename || 'avatar',
      userId: req.user._id,
    });

    // Cloudinary may re-encode on upload, so trust its reported format over the
    // browser's declared type — the GET route sends this back with `nosniff`.
    const FORMAT_MIME = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      webp: 'image/webp',
    };

    req.user.avatar = {
      publicId: up.publicId,
      resourceType: up.resourceType,
      format: up.format,
      mimeType: FORMAT_MIME[String(up.format).toLowerCase()] || mimeType,
      updatedAt: new Date(),
    };
    await req.user.save();

    return res.json({ user: req.user.toSafeJSON() });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Remove your own profile photo.
 */
router.delete('/avatar', requireAuth, async (req, res) => {
  try {
    const existing = req.user.avatar?.publicId;
    if (existing) {
      await destroyChatAttachment(existing, req.user.avatar.resourceType || 'image');
    }
    req.user.avatar = {
      publicId: '',
      resourceType: '',
      format: '',
      mimeType: '',
      updatedAt: null,
    };
    await req.user.save();
    return res.json({ user: req.user.toSafeJSON() });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
});

/**
 * Serve any colleague's profile photo.
 *
 * Proxied through the API for the same reason chat attachments are: the stored
 * asset is authenticated, so its Cloudinary URL never reaches the browser.
 */
router.get('/avatar/:userId', requireAuth, async (req, res) => {
  try {
    const target = await User.findById(req.params.userId).select('avatar');
    if (!target?.avatar?.publicId) {
      return res.status(404).json({ error: 'No profile photo set.' });
    }

    const bytes = await fetchChatAttachmentBuffer({
      publicId: target.avatar.publicId,
      resourceType: target.avatar.resourceType || 'image',
      format: target.avatar.format,
    });

    res.setHeader('Content-Type', target.avatar.mimeType || 'image/jpeg');
    res.setHeader('Content-Length', bytes.length);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(bytes);
  } catch (err) {
    return res.status(502).json({ error: `Could not load profile photo: ${err.message}` });
  }
});

/**
 * NOTE: There is intentionally no self-service profile update endpoint.
 * Name, employee ID, role, state, zone, depot and specialty are all identity
 * and hierarchy fields fixed at registration. Password is the only credential
 * a user may change about themselves.
 */

/**
 * Change own password. Requires the current password for confirmation.
 * Issues a fresh token so the session stays valid after the change.
 */
router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const { currentPassword, newPassword, confirmPassword } = req.body;

    if (!currentPassword || !newPassword) {
      return res
        .status(400)
        .json({ error: 'Current password and new password are required.' });
    }

    if (confirmPassword !== undefined && newPassword !== confirmPassword) {
      return res.status(400).json({ error: 'New password and confirmation do not match.' });
    }

    if (String(newPassword).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters.' });
    }

    const valid = await req.user.comparePassword(currentPassword);
    if (!valid) {
      return res.status(401).json({ error: 'Current password is incorrect.' });
    }

    if (currentPassword === newPassword) {
      return res
        .status(400)
        .json({ error: 'New password must be different from the current password.' });
    }

    req.user.passwordHash = await bcrypt.hash(newPassword, 10);
    await req.user.save();

    const token = signToken(req.user);
    return res.json({
      message: 'Password updated successfully.',
      token,
      user: req.user.toSafeJSON(),
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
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
