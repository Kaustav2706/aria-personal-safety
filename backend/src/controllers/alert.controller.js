import { Incident } from '../models/Incident.model.js';
import { User } from '../models/User.model.js';
import { TwilioService } from '../services/twilioService.js';
import { TwilioVoiceService } from '../services/twilioVoiceService.js';
import { normalizePhoneNumber } from '../utils/phoneUtils.js';
import { validateAndRecordLocationUpdate } from '../utils/locationUtils.js';
import { asyncHandler } from '../middleware/asyncHandler.js';
import { createIncident } from './incident.controller.js';

// Route through the primary incident creation handler so the two SOS endpoints cannot drift apart
export const triggerSOS = createIncident;

export const updateLocation = asyncHandler(async (req, res) => {
  const { incidentId, latitude, longitude, accuracy } = req.body;

  const result = await validateAndRecordLocationUpdate({
    incidentId,
    userId: req.userId,
    latitude,
    longitude,
    accuracy,
    io: req.app.get('io'),
    twilioService: TwilioService,
  });

  if (!result.ok) {
    const errorLabel =
      result.statusCode === 404
        ? 'Not Found'
        : result.statusCode === 403
        ? 'Forbidden'
        : 'Bad Request';
    return res.status(result.statusCode).json({
      success: false,
      message: result.message,
      error: errorLabel,
    });
  }

  return res.status(200).json({
    success: true,
    message: result.message,
    incident: result.incident,
  });
});

export const callEmergencyContact = asyncHandler(async (req, res) => {
  const userId = req.userId;
  const { incidentId, contactPhone } = req.body;
  // Restrict dialling strictly to the caller's saved emergency contacts.

  const user = await User.findById(userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User profile not found' });
  }

  let incident = null;
  if (incidentId) {
    try {
      incident = await Incident.findById(incidentId);
    } catch {}

    // Verify the incident belongs to the caller before reading its data
    if (incident && String(incident.userId) !== String(userId)) {
      return res.status(403).json({
        success: false,
        message: 'Access denied. You do not own this incident.',
        error: 'Forbidden',
      });
    }
  }
  if (!incident) {
    incident = { id: incidentId || 'priority-call', riskScore: 90, triggerType: 'manual_call' };
  }

  // Only dial contacts that are already saved on the user's own profile
  const phoneSet = new Set();
  const contactsToDial = [];

  if (Array.isArray(user.emergencyContacts) && user.emergencyContacts.length > 0) {
    for (const c of user.emergencyContacts) {
      const norm = normalizePhoneNumber(c.phone);
      if (norm && !phoneSet.has(norm)) {
        phoneSet.add(norm);
        contactsToDial.push({ name: c.name || 'Emergency Contact', phone: norm });
      }
    }
  }

  if (contactsToDial.length === 0) {
    return res.status(400).json({
      success: false,
      message: 'No saved emergency contacts found on your profile. Add contacts before triggering a call.',
    });
  }

  // If a specific contact was targeted, verify it exists in saved contacts and dial ONLY that contact
  if (contactPhone) {
    const normTarget = normalizePhoneNumber(contactPhone);
    const matchingContact = contactsToDial.find((c) => c.phone === normTarget);
    if (!matchingContact) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Target phone number is not registered in your emergency contacts.',
        error: 'Forbidden',
      });
    }
    contactsToDial.length = 0;
    contactsToDial.push(matchingContact);
  }

  console.log(`[ALERT CONTROLLER] Placing priority voice call(s) to ${contactsToDial.length} contact(s) for user ${user.name}`);
  const callResults = [];
  for (const contact of contactsToDial) {
    const result = await TwilioVoiceService.makeEmergencyCall(contact.phone, user, incident);
    callResults.push({
      name: contact.name,
      phone: contact.phone,
      ...result,
    });
  }

  const anySuccess = callResults.some((r) => r.success);
  return res.status(200).json({
    success: anySuccess,
    message: anySuccess
      ? `Priority voice call placed to ${callResults.filter((r) => r.success).length} contact(s)`
      : (callResults[0]?.error || 'Failed to initiate voice call'),
    results: callResults,
    sid: callResults[0]?.sid,
    error: anySuccess ? undefined : callResults[0]?.error,
  });
});

export default { triggerSOS, updateLocation, callEmergencyContact };
