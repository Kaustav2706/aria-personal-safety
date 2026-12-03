import { Incident } from '../models/Incident.model.js';
import { User } from '../models/User.model.js';
import { TwilioService } from '../services/twilioService.js';

const MAX_SPEED_KMH = 250;
const JITTER_THRESHOLD_KM = 0.05; // Ignore sub-50m GPS drift regardless of elapsed time
const COARSE_ACCURACY_M = 250; // Cell-tower / IP / Wi-Fi coarse fix threshold
const PRECISE_ACCURACY_M = 100; // Genuine GPS fix accuracy threshold
const CONSISTENT_RECOVERY_COUNT = 2; // Consecutive consistent fixes within recovery distance override stale lock
const CONSISTENT_RECOVERY_DISTANCE_KM = 0.5;
const CONSISTENT_RECOVERY_WINDOW_MS = 2 * 60 * 1000;

// In-memory trackers for accuracy & consecutive-fix lock recovery per incident
const lastAccuracyByIncident = new Map();
const rejectedCandidatesByIncident = new Map();

function haversineDistanceKm(lat1, lng1, lat2, lng2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function parseFiniteAccuracy(rawAccuracy) {
  if (rawAccuracy === undefined || rawAccuracy === null || rawAccuracy === '') return null;
  const num = Number(rawAccuracy);
  if (!Number.isFinite(num) || num < 0) return null;
  return num;
}

/**
 * Shared validator and recorder for live location updates (HTTP PUT /alerts/location and Socket locationUpdate).
 * Prevents permanently freezing a victim's position after a coarse initial cell/Wi-Fi fix.
 *
 * @returns {Promise<{ ok: boolean, statusCode: number, message: string, incident?: object }>}
 */
export async function validateAndRecordLocationUpdate({
  incidentId,
  userId,
  latitude,
  longitude,
  accuracy = null,
  io = null,
  twilioService = TwilioService,
}) {
  if (!incidentId || latitude === undefined || longitude === undefined) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Missing required location fields (incidentId, latitude, longitude)',
    };
  }

  const lat = parseFloat(latitude);
  const lng = parseFloat(longitude);
  const parsedAccuracy = parseFiniteAccuracy(accuracy);

  if (isNaN(lat) || isNaN(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return {
      ok: false,
      statusCode: 400,
      message: 'Invalid coordinates provided',
    };
  }

  const incident = await Incident.findById(incidentId);
  if (!incident) {
    return {
      ok: false,
      statusCode: 404,
      message: 'Incident record not found',
    };
  }

  if (!userId || String(incident.userId) !== String(userId)) {
    return {
      ok: false,
      statusCode: 403,
      message: 'Access denied. You do not own this incident.',
    };
  }

  if (incident.status === 'resolved') {
    return {
      ok: false,
      statusCode: 400,
      message: 'Incident is already resolved',
    };
  }

  let prevLat = parseFloat(incident.latitude);
  let prevLng = parseFloat(incident.longitude);
  let lastUpdated = incident.createdAt ? new Date(incident.createdAt) : null;

  const history = await Incident.getLocationHistory(incidentId);
  if (history && history.length > 0) {
    const lastFix = history[history.length - 1];
    if (lastFix.latitude !== undefined && lastFix.longitude !== undefined) {
      prevLat = parseFloat(lastFix.latitude);
      prevLng = parseFloat(lastFix.longitude);
    }
    if (lastFix.timestamp) {
      lastUpdated = new Date(lastFix.timestamp);
    }
  }

  if (
    lastUpdated &&
    !isNaN(prevLat) &&
    !isNaN(prevLng) &&
    !(prevLat === 0 && prevLng === 0) &&
    !(lat === 0 && lng === 0)
  ) {
    const distanceKm = haversineDistanceKm(prevLat, prevLng, lat, lng);

    if (distanceKm >= JITTER_THRESHOLD_KM) {
      const elapsedMs = Date.now() - lastUpdated.getTime();
      const elapsedHours = elapsedMs > 0 ? elapsedMs / 3_600_000 : 0;
      const impliedSpeedKmh = elapsedHours > 0 ? distanceKm / elapsedHours : Infinity;

      if (impliedSpeedKmh > MAX_SPEED_KMH) {
        const prevAccuracy = lastAccuracyByIncident.get(incidentId) ?? null;

        // Recovery 1: Allow snapping from a coarse/unknown cell/Wi-Fi fix to a high-accuracy GPS fix.
        const isAccuracyImprovement =
          parsedAccuracy !== null &&
          parsedAccuracy <= PRECISE_ACCURACY_M &&
          (prevAccuracy === null ||
            prevAccuracy > COARSE_ACCURACY_M ||
            parsedAccuracy <= prevAccuracy * 0.4);

        // Recovery 2: Track consecutive rejected fixes; if multiple recent candidates agree on a location,
        // the previous anchor was likely a spurious first fix — recover automatically.
        let isConsistentRecovery = false;
        if (!isAccuracyImprovement) {
          const now = Date.now();
          const prevRejections = (rejectedCandidatesByIncident.get(incidentId) || []).filter(
            (r) => now - r.at <= CONSISTENT_RECOVERY_WINDOW_MS
          );
          const matchingPrior = prevRejections.filter(
            (r) => haversineDistanceKm(r.lat, r.lng, lat, lng) <= CONSISTENT_RECOVERY_DISTANCE_KM
          );

          if (matchingPrior.length + 1 >= CONSISTENT_RECOVERY_COUNT) {
            isConsistentRecovery = true;
          } else {
            prevRejections.push({ lat, lng, accuracy: parsedAccuracy, at: now });
            rejectedCandidatesByIncident.set(incidentId, prevRejections.slice(-5));
          }
        }

        if (!isAccuracyImprovement && !isConsistentRecovery) {
          return {
            ok: false,
            statusCode: 400,
            message: 'Position rejected: movement speed is not physically plausible',
          };
        }
      }
    }
  }

  // Accepted: clear pending rejection candidates and record latest fix accuracy
  rejectedCandidatesByIncident.delete(incidentId);
  if (parsedAccuracy !== null) {
    lastAccuracyByIncident.set(incidentId, parsedAccuracy);
  }

  const hadNoLocation =
    incident.latitude === null ||
    incident.latitude === undefined ||
    (parseFloat(incident.latitude) === 0 && parseFloat(incident.longitude) === 0);
  const isRealFix = !isNaN(lat) && !isNaN(lng) && !(lat === 0 && lng === 0);

  const updated = await Incident.update(incidentId, {
    latitude: lat,
    longitude: lng,
  });

  if (hadNoLocation && isRealFix) {
    try {
      const user = await User.findById(incident.userId);
      const contacts = user?.emergencyContacts || [];
      await twilioService.sendLocationFollowUp(contacts, user, updated, { latitude: lat, longitude: lng });
    } catch (followUpErr) {
      console.error('[LOCATION UTILS] Failed to send location follow-up SMS:', followUpErr.message);
    }
  }

  if (io) {
    const timestamp = new Date().toISOString();
    io.to(incidentId).emit('locationUpdate', {
      incidentId,
      latitude: lat,
      longitude: lng,
      accuracy: parsedAccuracy,
      riskScore: updated?.riskScore ?? incident.riskScore,
      timestamp,
    });

    io.to('dispatchers').emit('globalLocationUpdate', {
      incidentId,
      latitude: lat,
      longitude: lng,
      accuracy: parsedAccuracy,
      riskScore: updated?.riskScore ?? incident.riskScore,
    });
  }

  return {
    ok: true,
    statusCode: 200,
    message: 'GPS location coordinates updated',
    incident: updated,
  };
}

