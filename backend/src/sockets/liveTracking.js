import { Incident } from '../models/Incident.model.js';
import { User } from '../models/User.model.js';
import { AuthSession } from '../models/AuthSession.model.js';
import { TwilioService } from '../services/twilioService.js';
import { validateAndRecordLocationUpdate } from '../utils/locationUtils.js';
import jwt from 'jsonwebtoken';

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    throw new Error('JWT_SECRET environment variable is required');
  }
  return secret;
}

/**
 * Broadcasts incident creation strictly to verified police dispatchers and the victim's own user room.
 * Never broadcasts globally via io.emit.
 */
export function announceIncidentCreated(io, payload) {
  if (!io || !payload || typeof io.to !== 'function') return;
  io.to('dispatchers').emit('incidentCreated', payload);
  if (payload.userId) {
    io.to(`user:${payload.userId}`).emit('incidentCreated', payload);
  }
}

/**
 * Broadcasts incident resolution strictly to verified police dispatchers, the incident room, and the victim's own user room.
 * Never broadcasts globally via io.emit.
 */
export function announceIncidentResolved(io, incidentId, userId = null) {
  if (!io || !incidentId || typeof io.to !== 'function') return;
  const eventPayload = { incidentId };
  io.to('dispatchers').emit('incidentResolved', eventPayload);
  io.to(incidentId).emit('incidentResolved', eventPayload);
  if (userId) {
    io.to(`user:${userId}`).emit('incidentResolved', eventPayload);
  }
}

export function setupLiveTracking(io) {
  console.log('[SOCKET.IO] Live Tracking system initialized with full acknowledgements.');

  // ── JWT Handshake Middleware ──────────────────────────────────────────────
  // Clients must pass their JWT as: socket.auth = { token: '<jwt>' }
  // or as the Authorization header: authorization: 'Bearer <jwt>'
  // Connection is rejected before any events fire if the token is missing/invalid or session is revoked.
  io.use(async (socket, next) => {
    const token =
      socket.handshake.auth?.token ||
      socket.handshake.headers?.authorization?.split(' ')[1] ||
      socket.handshake.query?.token;

    if (!token) {
      return next(new Error('Authentication required: no token provided'));
    }

    try {
      const decoded = jwt.verify(token, getJwtSecret());

      // Verify session is still active and not revoked, matching HTTP middleware
      if (decoded.sessionId) {
        const session = await AuthSession.findActiveById(decoded.sessionId);
        if (!session || session.userId !== decoded.userId) {
          return next(new Error('Authentication failed: session revoked or expired'));
        }
      }

      // Attach verified identity to socket — available in all event handlers
      socket.user = {
        id: decoded.userId,
        sessionId: decoded.sessionId,
        // role is 'user' for regular app users or 'police' for dispatchers
        role: decoded.role || 'user'
      };
      next();
    } catch (err) {
      return next(new Error('Authentication failed: invalid or expired token'));
    }
  });

  io.on('connection', (socket) => {
    console.log(`[SOCKET.IO] Client connected: Socket ID = ${socket.id}, User ID = ${socket.user.id}, Role = ${socket.user.role}`);
    socket.join(`user:${socket.user.id}`);

    // ── Dispatcher Room Registration ─────────────────────────────────────────
    // Police dispatchers call this once after connecting to join the 'dispatchers'
    // broadcast room. The role is verified from the JWT — never from the client.
    socket.on('registerDispatcher', (_, callback) => {
      if (!socket.user || socket.user.role !== 'police') {
        if (callback) callback({ success: false, message: 'Unauthorized: police role required' });
        return;
      }
      socket.join('dispatchers');
      console.log(`[SOCKET.IO] Dispatcher registered: Socket ID = ${socket.id}, User ID = ${socket.user.id}`);
      if (callback) callback({ success: true });
    });

    // ── Join Incident Room ───────────────────────────────────────────────────
    // A user may only join the room for an incident they own.
    // A police dispatcher may join any incident room.
    // The incident field is 'userId' (not 'reporterId').
    socket.on('joinIncidentRoom', async ({ incidentId }, callback) => {
      if (!incidentId) {
        if (callback) callback({ success: false, message: 'Missing incidentId' });
        return;
      }

      try {
        const incident = await Incident.findById(incidentId);

        // Authorised if: incident exists AND (caller owns it OR caller is a dispatcher)
        const isAuthorized =
          incident &&
          (incident.userId === socket.user?.id || socket.user?.role === 'police');

        if (!isAuthorized) {
          // Don't reveal whether the incident ID exists — same message either way
          if (callback) callback({ success: false, message: 'Unauthorized' });
          return;
        }

        socket.join(incidentId);
        console.log(`[SOCKET.IO] Client ${socket.id} joined room for incident ID: ${incidentId}`);

        if (callback) {
          callback({
            success: true,
            message: `Successfully joined tracking room: ${incidentId}`,
            roomId: incidentId
          });
        }

        socket.to(incidentId).emit('participantJoined', { socketId: socket.id });
      } catch (err) {
        console.error('[SOCKET.IO] joinIncidentRoom error:', err.message);
        if (callback) callback({ success: false, message: 'Server error' });
      }
    });

    // ── Leave Incident Room ──────────────────────────────────────────────────
    socket.on('leaveIncidentRoom', ({ incidentId }, callback) => {
      if (!incidentId) {
        if (callback) callback({ success: false, message: 'Missing incidentId' });
        return;
      }
      socket.leave(incidentId);
      console.log(`[SOCKET.IO] Client ${socket.id} left room for incident ID: ${incidentId}`);
      if (callback) callback({ success: true, message: `Successfully left room: ${incidentId}` });
      socket.to(incidentId).emit('participantLeft', { socketId: socket.id });
    });

    // ── Live GPS Stream ──────────────────────────────────────────────────────
    // Delegates to shared validateAndRecordLocationUpdate helper (single source of truth).
    socket.on('locationUpdate', async (data, callback) => {
      const { incidentId, latitude, longitude, accuracy } = data || {};
      try {
        const result = await validateAndRecordLocationUpdate({
          incidentId,
          userId: socket.user?.id,
          latitude,
          longitude,
          accuracy,
          io,
          twilioService: TwilioService,
        });

        if (!result.ok) {
          console.warn(`[SOCKET.IO] Rejected locationUpdate for incident ${incidentId}: ${result.message}`);
          if (callback) callback({ success: false, message: result.message });
          return;
        }

        if (callback) callback({ success: true, message: 'Coordinates logged and broadcasted successfully.' });
      } catch (err) {
        console.error('[SOCKET.IO] Error processing GPS socket update:', err.message);
        if (callback) callback({ success: false, message: 'Failed to record location updates.', error: err.message });
      }
    });

    // ── New Incident Created ─────────────────────────────────────────────────
    // Only the incident owner may trigger this notification.
    // Payload is re-fetched from DB — never relayed from the client.
    socket.on('incidentCreated', async ({ incidentId }, callback) => {
      try {
        const incident = await Incident.findById(incidentId);
        if (!incident) {
          if (callback) callback({ success: false, message: 'Incident not found' });
          return;
        }

        // Only the owner of this incident should announce its creation
        if (incident.userId !== socket.user?.id) {
          if (callback) callback({ success: false, message: 'Unauthorized' });
          return;
        }

        console.log(`[SOCKET.IO] New threat logged globally: ${incident.id}`);
        io.to('dispatchers').emit('incidentCreated', incident);
        if (callback) callback({ success: true, message: 'Creation broadcast dispatched' });
      } catch (err) {
        console.error('[SOCKET.IO] incidentCreated error:', err.message);
        if (callback) callback({ success: false, message: 'Server error' });
      }
    });

    // ── Incident Resolved ────────────────────────────────────────────────────
    // Only police dispatchers may broadcast a resolution via the socket.
    // (HTTP PUT /api/police/incidents/:id/resolve is the authoritative path;
    //  that handler calls io.emit directly. This event handles the case where
    //  a dispatcher wants to signal resolution through the socket channel.)
    socket.on('incidentResolved', ({ incidentId }, callback) => {
      if (!incidentId) {
        if (callback) callback({ success: false, message: 'Missing incidentId' });
        return;
      }

      if (socket.user?.role !== 'police') {
        if (callback) callback({ success: false, message: 'Unauthorized: police role required' });
        return;
      }

      console.log(`[SOCKET.IO] Incident resolved by dispatcher ${socket.user.id}: ${incidentId}`);
      io.to('dispatchers').emit('incidentResolved', { incidentId });
      io.to(incidentId).emit('incidentResolved', { incidentId });
      if (callback) callback({ success: true, message: 'Resolution broadcast dispatched' });
    });

    socket.on('disconnect', () => {
      console.log(`[SOCKET.IO] Client disconnected: Socket ID = ${socket.id}`);
    });
  });
}
export default setupLiveTracking;