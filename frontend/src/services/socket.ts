/**
 * ARIA Socket.IO Client Service
 * Manages a singleton socket connection to the backend for real-time events.
 * JWT token is sent in the socket handshake so the server can authenticate
 * the connection before any events are processed.
 */

import { io, type Socket } from 'socket.io-client';
import { getRefreshToken, getToken, logout, setRefreshToken, setToken } from './auth';
import { authService } from './api';

const SOCKET_URL = import.meta.env.VITE_API_URL || 'http://localhost:5001';

let socket: Socket | null = null;
let refreshingPromise: Promise<boolean> | null = null;

async function refreshSocketSession(): Promise<boolean> {
  const refreshToken = getRefreshToken();
  if (!refreshToken) return false;
  if (refreshingPromise) return refreshingPromise;

  refreshingPromise = authService
    .refresh(refreshToken)
    .then((res) => {
      if (res.data?.token) {
        setToken(res.data.token);
        if (res.data.refreshToken) {
          setRefreshToken(res.data.refreshToken);
        }
        return true;
      }
      return false;
    })
    .catch(() => {
      logout();
      window.dispatchEvent(new CustomEvent('aria:unauthorized'));
      return false;
    })
    .finally(() => {
      refreshingPromise = null;
    });

  return refreshingPromise;
}

/** Connect to the Socket.IO server (requires a valid JWT in localStorage) */
export function connectSocket(): Socket {
  if (socket?.connected) return socket;

  socket = io(SOCKET_URL, {
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 2000,
    reconnectionDelayMax: 5000,
    // Pass the token as a function so every reconnect reads the current renewed token
    auth: (cb: (data: { token: string | null }) => void) => {
      cb({ token: getToken() });
    },
  });

  socket.on('connect', () => {
    console.log('[SOCKET.IO] Connected:', socket?.id);
  });

  socket.on('disconnect', (reason) => {
    console.log('[SOCKET.IO] Disconnected:', reason);
  });

  socket.on('connect_error', async (err) => {
    console.warn('[SOCKET.IO] Connection error:', err.message);
    const msg = err?.message || '';
    if (msg.includes('expired') || msg.includes('invalid') || msg.includes('Authentication')) {
      const refreshed = await refreshSocketSession();
      if (refreshed && socket && !socket.connected) {
        socket.connect();
      }
    }
  });

  return socket;
}

/** Disconnect from the Socket.IO server */
export function disconnectSocket(): void {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
    console.log('[SOCKET.IO] Disconnected and cleaned up.');
  }
}

/** Get the current socket instance (may be null) */
export function getSocket(): Socket | null {
  return socket;
}

/** Subscribe to incidentCreated events */
export function onIncidentCreated(callback: (data: any) => void): () => void {
  const s = socket || connectSocket();
  s.on('incidentCreated', callback);
  return () => { s.off('incidentCreated', callback); };
}

/** Subscribe to incidentResolved events */
export function onIncidentResolved(callback: (data: { incidentId: string }) => void): () => void {
  const s = socket || connectSocket();
  s.on('incidentResolved', callback);
  return () => { s.off('incidentResolved', callback); };
}
