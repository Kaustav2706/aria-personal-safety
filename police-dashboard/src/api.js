/**
 * Police Dashboard API helper
 *
 * Centralises auth state management and axios configuration.
 * The JWT token and refresh token are stored in localStorage (session-scoped, never in env vars).
 * All police API calls automatically include the Bearer token and silently renew expired 1h JWTs.
 */
import axios from 'axios';
import io from 'socket.io-client';

// Clean base URL: strip trailing slashes and guarantee /api suffix for REST
const rawApiUrl = (import.meta.env.VITE_API_URL || 'http://localhost:5000').replace(/\/+$/, '');
export const API_BASE = rawApiUrl.endsWith('/api') ? rawApiUrl : `${rawApiUrl}/api`;

// Extract server root without /api for Socket.io connection
export const SOCKET_URL = (
  import.meta.env.VITE_SOCKET_URL ||
  rawApiUrl.replace(/\/api$/, '') ||
  'http://localhost:5000'
).replace(/\/+$/, '');

const TOKEN_KEY = 'aria_police_token';
const REFRESH_TOKEN_KEY = 'aria_police_refresh_token';
const USER_KEY = 'aria_police_user';

let inFlightRefreshPromise = null;

function redirectToLogin() {
  clearSession();
  if (window.location.pathname !== '/login') {
    window.location.href = '/login';
  }
}

/**
 * Renews the dispatcher's short-lived JWT using the stored refresh token.
 * Shares a single in-flight promise so concurrent 401/403 responses never double-rotate
 * the single-use refresh token.
 */
export async function refreshDispatcherSession() {
  const refreshToken = getRefreshToken();
  if (!refreshToken) {
    return null;
  }

  if (inFlightRefreshPromise) {
    return inFlightRefreshPromise;
  }

  inFlightRefreshPromise = axios
    .post(`${API_BASE}/auth/refresh`, { refreshToken })
    .then((res) => {
      const nextToken = res.data?.token;
      const nextRefreshToken = res.data?.refreshToken;
      if (!nextToken) {
        throw new Error('Missing access token in refresh response');
      }
      setToken(nextToken);
      if (nextRefreshToken) {
        setRefreshToken(nextRefreshToken);
      }
      return nextToken;
    })
    .finally(() => {
      inFlightRefreshPromise = null;
    });

  return inFlightRefreshPromise;
}

// Intercept 401/403 responses to silently refresh expired tokens before falling back to /login
axios.interceptors.response.use(
  (response) => response,
  async (error) => {
    const originalRequest = error.config;
    const status = error.response?.status;
    const isAuthRequest = originalRequest?.url?.includes('/auth/');
    const canRefresh =
      (status === 401 || status === 403) &&
      !!getRefreshToken() &&
      !!originalRequest &&
      !isAuthRequest &&
      !originalRequest._retry;

    if (canRefresh) {
      originalRequest._retry = true;
      try {
        const nextToken = await refreshDispatcherSession();
        if (nextToken) {
          originalRequest.headers = {
            ...(originalRequest.headers || {}),
            Authorization: `Bearer ${nextToken}`
          };
          return axios(originalRequest);
        }
      } catch (refreshErr) {
        redirectToLogin();
        return Promise.reject(refreshErr);
      }
    }

    if (status === 401 || status === 403) {
      if (!isAuthRequest) {
        redirectToLogin();
      }
    }
    return Promise.reject(error);
  }
);

/**
 * Creates a pre-configured Socket.IO connection with automatic reconnection,
 * dual transports (websocket + polling), and dispatcher JWT handshake.
 */
export function createPoliceSocket() {
  const socket = io(SOCKET_URL, {
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 20000,
    transports: ['websocket', 'polling'],
    auth: (cb) => cb({ token: getToken() })
  });

  socket.on('connect_error', async (err) => {
    if (err.message && (err.message.includes('Authentication') || err.message.includes('token') || err.message.includes('Unauthorized'))) {
      try {
        const nextToken = await refreshDispatcherSession();
        if (nextToken) {
          if (!socket.connected) {
            socket.connect();
          }
          return;
        }
      } catch {
        // Refresh failed or revoked — fall through to login redirect
      }
      redirectToLogin();
    }
  });

  return socket;
}

export function getToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function setToken(token) {
  localStorage.setItem(TOKEN_KEY, token);
}

export function getRefreshToken() {
  return localStorage.getItem(REFRESH_TOKEN_KEY);
}

export function setRefreshToken(refreshToken) {
  if (refreshToken) {
    localStorage.setItem(REFRESH_TOKEN_KEY, refreshToken);
  }
}

export function getUser() {
  try {
    return JSON.parse(localStorage.getItem(USER_KEY));
  } catch {
    return null;
  }
}

export function setSession(token, user, refreshToken = null) {
  setToken(token);
  if (refreshToken) {
    setRefreshToken(refreshToken);
  }
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(REFRESH_TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function isAuthenticated() {
  return !!getToken();
}

/**
 * Returns axios request config with Authorization header.
 * Pass this to every police API call: axios.get(url, policeConfig())
 */
export function policeConfig(extra = {}) {
  return {
    ...extra,
    headers: {
      ...(extra.headers || {}),
      Authorization: `Bearer ${getToken()}`
    }
  };
}

/**
 * Login a police dispatcher.
 * @returns {{ token, refreshToken, user }} on success
 * @throws axios error on failure
 */
export async function loginDispatcher(email, password) {
  const res = await axios.post(`${API_BASE}/auth/login`, { email, password });
  const { token, refreshToken, user } = res.data;

  if (user.role !== 'police') {
    throw new Error('This account does not have police dispatcher access.');
  }

  setSession(token, user, refreshToken);
  return { token, refreshToken, user };
}
