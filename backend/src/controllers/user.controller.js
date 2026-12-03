import { User } from '../models/User.model.js';
import { Incident } from '../models/Incident.model.js';
import { AuthSession } from '../models/AuthSession.model.js';
import { purgeExpiredDeletedIncidents } from '../services/deletedIncidentPurger.js';
import { normalizePhoneNumber, INVALID_PHONE_MESSAGE } from '../utils/phoneUtils.js';
import { asyncHandler } from '../middleware/asyncHandler.js';

export const getProfile = asyncHandler(async (req, res) => {
  const userId = req.userId;
  const user = await User.findById(userId);

  if (!user) {
    return res.status(404).json({
      success: false,
      message: 'User profile not found',
      error: 'Not Found'
    });
  }

  const { passwordHash: _, ...userWithoutPassword } = user;
  return res.status(200).json({
    success: true,
    user: userWithoutPassword
  });
});

export const updateProfile = asyncHandler(async (req, res) => {
  const userId = req.userId;
  const { name, phone, emergencyContacts, language } = req.body;

  const user = await User.findById(userId);
  if (!user) {
    return res.status(404).json({
      success: false,
      message: 'User profile not found',
      error: 'Not Found'
    });
  }

  const updates = {};
  if (name) updates.name = name;
  if (phone !== undefined && phone !== null && String(phone).trim() !== '') {
    const normalizedPhone = normalizePhoneNumber(String(phone));
    if (!normalizedPhone) {
      return res.status(400).json({
        success: false,
        message: INVALID_PHONE_MESSAGE,
        error: 'Invalid Phone Number'
      });
    }
    updates.phone = normalizedPhone;
  }
  if (emergencyContacts !== undefined) {
    if (!Array.isArray(emergencyContacts)) {
      return res.status(400).json({
        success: false,
        message: 'emergencyContacts must be an array.',
        error: 'Invalid Request Payload'
      });
    }

    const validatedContacts = [];
    for (const c of emergencyContacts) {
      const contactName = typeof c?.name === 'string' ? c.name.trim() : '';
      const normPhone = normalizePhoneNumber(c?.phone);
      if (!contactName) {
        return res.status(400).json({
          success: false,
          message: 'Every emergency contact must include a name.',
          error: 'Invalid Request Payload'
        });
      }
      if (!normPhone) {
        return res.status(400).json({
          success: false,
          message: `Invalid phone number for "${contactName}". Enter a valid 10-digit Indian mobile (starting 6–9) or international number (e.g. +15551234567).`,
          error: 'Invalid Phone Number'
        });
      }
      validatedContacts.push({ name: contactName, phone: normPhone });
    }
    updates.emergencyContacts = validatedContacts;
  }
  if (language !== undefined) {
    // Accept a BCP-47 code (e.g. 'hi', 'en', 'bn') or null to let Whisper auto-detect.
    const lang = language === null || language === '' || language === 'auto' ? null : String(language).trim().toLowerCase().slice(0, 10);
    updates.language = lang;
  }

  const updatedUser = await User.update(userId, updates);
  const { passwordHash: _, ...userWithoutPassword } = updatedUser;

  return res.status(200).json({
    success: true,
    message: 'Profile updated successfully',
    user: userWithoutPassword
  });
});

export const getUserDataSummary = asyncHandler(async (req, res) => {
  const userId = req.userId;
  const user = await User.findById(userId);
  if (!user) {
    return res.status(404).json({
      success: false,
      message: 'User profile not found',
      error: 'Not Found'
    });
  }

  const incidents = await Incident.findByUserId(userId, { includeDeleted: false });
  const recordedAudioCount = incidents.filter((inc) => Boolean(inc.audioUrl)).length;

  return res.status(200).json({
    success: true,
    summary: {
      profile: {
        name: user.name,
        email: user.email,
        phone: user.phone,
        language: user.language || null,
        createdAt: user.createdAt
      },
      emergencyContactsCount: Array.isArray(user.emergencyContacts) ? user.emergencyContacts.length : 0,
      incidentsCount: incidents.length,
      recordedAudioCount
    }
  });
});

export const deleteAccount = asyncHandler(async (req, res) => {
  const userId = req.userId;
  const user = await User.findById(userId);
  if (!user) {
    return res.status(404).json({
      success: false,
      message: 'User account not found',
      error: 'Not Found'
    });
  }

  // 1. Revoke all active refresh/access sessions
  await AuthSession.revokeAllForUser(userId);

  // 2. Mark all incidents + audio evidence owned by this user for immediate purge,
  //    then execute purge synchronously (any storage retry stays safely marked deleted_at/purge_after).
  await Incident.softDeleteByUserId(userId, { retentionDays: 0 });
  const purgeResult = await purgeExpiredDeletedIncidents();

  // 3. Delete user profile, contacts, sessions, and clear Redis cooldown if present
  try {
    const { del: redisDel } = await import('../config/redis.js');
    await redisDel(`incident:cooldown:${userId}`);
  } catch {}

  const deletedUser = await User.delete(userId);

  return res.status(200).json({
    success: true,
    message: 'Your account, contacts, and incident data have been permanently deleted.',
    deleted: deletedUser,
    purgedIncidents: purgeResult.purged
  });
});
