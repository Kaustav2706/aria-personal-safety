import React, { useState, useEffect, useCallback } from 'react';
import { defaultProfile, seedContacts } from './data';
import { UserProfile, EmergencyContact, IncidentItem, Screen, BackendIncident } from './types';

// Services
import { isAuthenticated, logout as authLogout, getUser, setToken, setUser, getToken } from './services/auth';
import { authService, profileService, incidentService, healthService, alertService } from './services/api';
import { connectSocket, disconnectSocket, getSocket, onIncidentCreated, onIncidentResolved } from './services/socket';
import { getContacts, saveContacts, seedDefaultContacts, addContact as addContactLocal, removeContact as removeContactLocal } from './services/contacts';

// Views
import SplashView from './components/SplashView';
import Onboarding1View from './components/Onboarding1View';
import Onboarding2View from './components/Onboarding2View';
import PermissionSetupView from './components/PermissionSetupView';
import LoginView from './components/LoginView';
import SignupView from './components/SignupView';
import DashboardView from './components/DashboardView';
import MonitoringView from './components/MonitoringView';
import SafeRideView from './components/SafeRideView';
import ActiveSOSView from './components/ActiveSOSView';
import PendingSOSView from './components/PendingSOSView';
import SOSFailureView from './components/SOSFailureView';
import HistoryView from './components/HistoryView';
import IncidentDetailsView from './components/IncidentDetailsView';
import ProfileView from './components/ProfileView';
import ContactsView from './components/ContactsView';
import ErrorBoundary from './components/ErrorBoundary';

// Offline retry queue
import {
  enqueueAlert,
  processRetryQueue,
  removeQueuedAlert,
  clearQueuedAlerts,
  subscribeToQueue,
  onQueuedAlertDelivered,
  generateClientEventId,
  formatLocalIsoTimestamp,
  type QueuedAlert,
} from './services/offlineQueue';

// Nav and layout helpers
import { Home, Eye, Car, History, Users, User, Bell, Shield, Settings, AlertTriangle, Radio, X } from 'lucide-react';

// ── Helper: Convert BackendIncident to frontend IncidentItem ────────────────
function backendToIncidentItem(inc: BackendIncident): IncidentItem {
  const d = new Date(inc.createdAt);
  const validId = inc.id || (inc as any).incidentId || `inc_${Date.now()}`;
  return {
    id: validId,
    date: d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }),
    time: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    title: `Incident #${validId.slice(-6).toUpperCase()}`,
    riskScore: inc.riskScore,
    location: `${(inc.latitude ?? 0).toFixed(4)}°, ${(inc.longitude ?? 0).toFixed(4)}°`,
    coordinates: `${(inc.latitude ?? 0).toFixed(4)}° N, ${(inc.longitude ?? 0).toFixed(4)}° W`,
    mapImage: 'https://images.unsplash.com/photo-1524661135-423995f22d0b?auto=format&fit=crop&q=80&w=500',
    status: inc.status === 'active' ? 'Active' : 'Resolved',
    audioSnippet: inc.audioTranscript || 'No audio transcript available.',
    timeline: [
      {
        id: 't-created',
        time: d.toLocaleTimeString(),
        title: 'Incident Created',
        description: `Trigger: ${inc.triggerType}. Risk score: ${inc.riskScore}%.`,
        type: 'critical' as const,
      },
    ],
  };
}

function getUserInitials(name: string): string {
  if (!name) return 'U';
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
  return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
}

export default function App() {
  const [currentScreen, setCurrentScreen] = useState<Screen>('SPLASH');

  // Core state collections
  const [profile, setProfile] = useState<UserProfile>(() => {
    const local = localStorage.getItem('aria_user_profile_overrides');
    if (local) {
      try {
        return JSON.parse(local);
      } catch (e) {}
    }
    return defaultProfile;
  });
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [incidents, setIncidents] = useState<IncidentItem[]>([]);
  const [incidentsLoading, setIncidentsLoading] = useState(false);
  const [selectedIncident, setSelectedIncident] = useState<IncidentItem | null>(null);

  // Live state
  const [riskScore, setRiskScore] = useState(0);
  const [monitoringActive, setMonitoringActive] = useState(false);
  const [backendOnline, setBackendOnline] = useState(false);
  const [activeNotifications, setActiveNotifications] = useState<string[]>([]);
  const [showNotifications, setShowNotifications] = useState(false);
  const [showSimPanel, setShowSimPanel] = useState(false);

  // SOS state
  const [sosIncidentId, setSosIncidentId] = useState<string | null>(null);
  const [sosRiskScore, setSosRiskScore] = useState(0);
  const [sosTranscript, setSosTranscript] = useState('');
  const [pendingDispatchAt, setPendingDispatchAt] = useState<string | null>(null);

  const handlePendingDispatchComplete = useCallback((incident: BackendIncident) => {
    const newItem = backendToIncidentItem(incident);
    setIncidents((prev) => prev.some((item) => item.id === newItem.id) ? prev : [newItem, ...prev]);
    setSosIncidentId(incident.id);
    setSosRiskScore(incident.riskScore);
    setSosTranscript(incident.audioTranscript || '');
    setRiskScore(incident.riskScore);
    setPendingDispatchAt(null);
    setCurrentScreen('SOS_ACTIVE');
  }, []);

  const handlePendingDispatchCancelled = useCallback(() => {
    setPendingDispatchAt(null);
    setSosIncidentId(null);
    setSosRiskScore(0);
    setSosTranscript('');
    setCurrentScreen('DASHBOARD');
  }, []);

  // Offline SOS & retry queue state
  const [queuedAlerts, setQueuedAlerts] = useState<QueuedAlert[]>([]);
  const [activeFailedAlert, setActiveFailedAlert] = useState<QueuedAlert | null>(null);
  const [isRetryingAlert, setIsRetryingAlert] = useState(false);

  // ── Auth state check on mount ───────────────────────────────────────────
  useEffect(() => {
    // Listen for 401 unauthorized events from the API interceptor
    const handleUnauthorized = () => {
      authLogout();
      setProfile(defaultProfile);
      setCurrentScreen('SECURE_LOGIN');
    };
    window.addEventListener('aria:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('aria:unauthorized', handleUnauthorized);
  }, []);

  // ── Load user data after authentication ─────────────────────────────────
  const loadUserData = useCallback(async () => {
    setIncidentsLoading(true);
    let serverUserContacts: EmergencyContact[] | null = null;
    try {
      // Load profile from backend
      const profileRes = await profileService.getProfile();
      if (profileRes.data.success && profileRes.data.user) {
        const u = profileRes.data.user;
        const base = {
          id: u.id,
          name: u.name || 'User',
          email: u.email || '',
          avatar: defaultProfile.avatar,
          phone: u.phone || '',
          emergencyPhone: u.phone || '',
          language: u.language || null,
        };
        const local = localStorage.getItem('aria_user_profile_overrides');
        if (local) {
          try {
            const parsed = JSON.parse(local);
            setProfile({
              ...base,
              ...parsed,
              name: parsed.name || base.name,
              email: parsed.email || base.email,
              phone: parsed.phone || base.phone,
              language: parsed.language !== undefined ? parsed.language : base.language,
            });
          } catch {}
        } else {
          setProfile(base);
        }

        // If backend already has emergency contacts, parse them
        if (Array.isArray(u.emergencyContacts) && u.emergencyContacts.length > 0) {
          serverUserContacts = u.emergencyContacts.map((c: any, idx: number) => ({
            id: `c-server-${idx}-${Date.now()}`,
            name: c.name,
            phone: c.phone,
            priority: 'High' as const,
            avatar: `https://ui-avatars.com/api/?name=${encodeURIComponent(c.name)}&background=2c1b1a&color=fadcd8&size=200`,
          }));
        }
      }
    } catch (err: any) {
      console.warn('[APP] Failed to load profile:', err);
      const status = err.response?.status;
      if (status === 401 || status === 403 || status === 404) {
        authLogout();
        disconnectSocket();
        setProfile(defaultProfile);
        setCurrentScreen('SECURE_LOGIN');
        setIncidentsLoading(false);
        return;
      }
      const local = localStorage.getItem('aria_user_profile_overrides');
      if (local) {
        try {
          setProfile(JSON.parse(local));
        } catch {}
      }
    }

    try {
      // Load incidents from backend
      const incidentsRes = await incidentService.getAll();
      if (incidentsRes.data.success && incidentsRes.data.incidents) {
        const mapped = incidentsRes.data.incidents.map(backendToIncidentItem);
        setIncidents(mapped);
      }
    } catch (err: any) {
      console.warn('[APP] Failed to load incidents:', err);
      const status = err.response?.status;
      if (status === 401 || status === 403) {
        authLogout();
        disconnectSocket();
        setCurrentScreen('SECURE_LOGIN');
        return;
      }
    } finally {
      setIncidentsLoading(false);
    }

    // ── Emergency contacts synchronization ──
    const storedContacts = getContacts().filter(c => c.id !== '1' && c.id !== '2' && c.id !== '3');

    if (serverUserContacts && serverUserContacts.length > 0) {
      // Server already has verified contacts for this user — populate local storage & state
      saveContacts(serverUserContacts);
      setContacts(serverUserContacts);
    } else if (storedContacts.length > 0) {
      // Server has no contacts, but browser storage has them (existing user or onboarding).
      // Push anything already sitting in browser storage up to the server!
      saveContacts(storedContacts);
      setContacts(storedContacts);
      try {
        await profileService.updateProfile({
          emergencyContacts: storedContacts.map(c => ({ name: c.name, phone: c.phone })),
        });
        console.log('[APP] Synchronized local contacts to backend on login');
      } catch (syncErr) {
        console.warn('[APP] Failed to sync local contacts to backend on login:', syncErr);
      }
    } else {
      setContacts([]);
    }

    // Connect Socket.IO
    connectSocket();
  }, []);

  // ── Socket event listeners ──────────────────────────────────────────────
  useEffect(() => {
    if (!isAuthenticated()) return;

    const unsubCreated = onIncidentCreated((data: any) => {
      console.log('[SOCKET] Incident created:', data);
      const newItem = backendToIncidentItem(data);
      setIncidents((prev) => {
        const exists = prev.some(i => i.id === newItem.id);
        if (exists) return prev;
        return [newItem, ...prev];
      });
      setActiveNotifications((prev) => [
        `🚨 New incident detected: ${data.id}`,
        ...prev,
      ]);

      // If an active incident was created for this user while in monitoring or dashboard, redirect to SOS_ACTIVE
      const currentUserId = profile.id || getUser()?.id;
      const isMyIncident = !data.userId || !currentUserId || data.userId === currentUserId;
      if (isMyIncident && data.status === 'active') {
        console.log('[APP] Redirecting to SOS_ACTIVE screen for incident:', data.id);
        setSosIncidentId(data.id);
        setSosRiskScore(data.riskScore || 85);
        setSosTranscript(data.audioTranscript || '');
        setRiskScore(data.riskScore || 85);
        setPendingDispatchAt(null);
        setMonitoringActive(false);
        setActiveFailedAlert(null);
        setCurrentScreen('SOS_ACTIVE');
      }
    });

    const unsubResolved = onIncidentResolved((data: { incidentId: string }) => {
      console.log('[SOCKET] Incident resolved:', data);
      setIncidents((prev) =>
        prev.map((inc) =>
          inc.id === data.incidentId ? { ...inc, status: 'Resolved' as const } : inc
        )
      );

      // Auto-redirect to dashboard if currently active SOS incident is resolved
      if (sosIncidentId && data.incidentId === sosIncidentId) {
        setRiskScore(0);
        setSosIncidentId(null);
        setCurrentScreen('DASHBOARD');
      }

      setActiveNotifications((prev) => [
        `✅ Incident ${data.incidentId} resolved.`,
        ...prev,
      ]);
    });

    return () => {
      unsubCreated();
      unsubResolved();
    };
  }, [currentScreen, sosIncidentId]);

  // ── Live GPS streaming during active/pending SOS (N10) ──────────────────
  useEffect(() => {
    if (!sosIncidentId || !['SOS_ACTIVE', 'SOS_PENDING'].includes(currentScreen)) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) return;

    const pushPosition = (pos: GeolocationPosition) => {
      const payload = {
        incidentId: sosIncidentId,
        latitude: pos.coords.latitude,
        longitude: pos.coords.longitude,
        accuracy: Number.isFinite(pos.coords.accuracy) ? pos.coords.accuracy : undefined,
      };
      const socket = getSocket();
      if (socket && socket.connected) {
        socket.emit('locationUpdate', payload);
      } else {
        alertService.updateLocation(payload).catch(() => {});
      }
    };

    const watchId = navigator.geolocation.watchPosition(
      pushPosition,
      (err) => {
        console.warn('[LIVE GPS] watchPosition warning:', err.message);
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 10000 }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [sosIncidentId, currentScreen]);

  // ── Backend health check ────────────────────────────────────────────────
  useEffect(() => {
    let interval: ReturnType<typeof setInterval>;
    
    const checkHealth = async () => {
      try {
        const res = await healthService.check();
        const isOnline = res.data.success === true;
        setBackendOnline(isOnline);
        if (isOnline) {
          // If connectivity recovered, immediately attempt sending any queued alerts
          processRetryQueue();
        }
      } catch {
        setBackendOnline(false);
      }
    };

    if (isAuthenticated()) {
      checkHealth();
      interval = setInterval(checkHealth, 30000);
    }

    return () => { if (interval) clearInterval(interval); };
  }, [currentScreen]);

  // ── Offline SOS Queue listeners ─────────────────────────────────────────
  useEffect(() => {
    const unsubQueue = subscribeToQueue((queue) => {
      setQueuedAlerts(queue);
      if (activeFailedAlert) {
        const found = queue.find((q) => q.id === activeFailedAlert.id);
        if (found) {
          setActiveFailedAlert(found);
        }
      }
    });

    const unsubDelivered = onQueuedAlertDelivered((inc: any, alertItem: QueuedAlert) => {
      console.log('[APP] Queued SOS alert landed on backend:', inc.id);
      const newItem = backendToIncidentItem(inc);
      setIncidents((prev) => {
        const exists = prev.some((i) => i.id === newItem.id);
        if (exists) return prev;
        return [newItem, ...prev];
      });

      setSosIncidentId(inc.id);
      setSosRiskScore(inc.riskScore);
      setSosTranscript(inc.audioTranscript || alertItem.audioTranscript || '');
      setRiskScore(inc.riskScore);
      setActiveFailedAlert(null);

      // Auto-transition user to SOS_ACTIVE if they were waiting on SOS_FAILED
      setCurrentScreen((prev) => (prev === 'SOS_FAILED' ? 'SOS_ACTIVE' : prev));

      setActiveNotifications((prev) => [
        `🚨 Queued SOS delivered to dispatch! ID: ${inc.id}`,
        ...prev,
      ]);
    });

    return () => {
      unsubQueue();
      unsubDelivered();
    };
  }, [activeFailedAlert]);

  // ── Profile updates ─────────────────────────────────────────────────────
  const handleUpdateProfile = async (updated: UserProfile) => {
    setProfile(updated);
    localStorage.setItem('aria_user_profile_overrides', JSON.stringify(updated));
    try {
      await profileService.updateProfile({
        name: updated.name,
        phone: updated.phone || updated.emergencyPhone,
        language: updated.language === undefined ? undefined : (updated.language || null),
      });
    } catch (err) {
      console.warn('[APP] Failed to sync profile updates to backend:', err);
    }
  };

  // ── Contacts mutations ──────────────────────────────────────────────────
  const handleAddContact = async (newContact: Omit<EmergencyContact, 'id'>) => {
    const existing = getContacts();
    const candidatePayload = [...existing, newContact].map(c => ({ name: c.name, phone: c.phone }));

    if (getToken()) {
      try {
        await profileService.updateProfile({
          emergencyContacts: candidatePayload,
        });
      } catch (err: any) {
        const message =
          err?.response?.data?.message ||
          'Could not save emergency contact to server. Please check the phone number and try again.';
        throw new Error(message);
      }
    }

    addContactLocal(newContact);
    const updated = getContacts();
    setContacts(updated);
    console.log('[APP] Successfully synced added contact to backend');
  };

  const handleDeleteContact = async (id: string) => {
    removeContactLocal(id);
    const updated = getContacts();
    setContacts(updated);
    try {
      await profileService.updateProfile({
        emergencyContacts: updated.map(c => ({ name: c.name, phone: c.phone })),
      });
      console.log('[APP] Successfully synced deleted contact to backend');
    } catch (err) {
      console.warn('[APP] Failed to sync deleted contact to backend:', err);
    }
  };

  // ── Authentication handlers ─────────────────────────────────────────────
  const handleLoginSuccess = async () => {
    await loadUserData();
    setCurrentScreen('DASHBOARD');
  };

  const handleRegisterComplete = async () => {
    await loadUserData();
    setCurrentScreen('DASHBOARD');
  };

  // ── SOS trigger ─────────────────────────────────────────────────────────
  const handleTriggerSOS = async (
    triggerType: string = 'manual', 
    extraInfo?: string, 
    coords?: { lat: number; lng: number } | null,
    audioBlob?: Blob | null
  ) => {
    let latitude: number | null = null;
    let longitude: number | null = null;
    let locationUnavailable: boolean = false;
    const clientEventId = generateClientEventId();
    const triggerAtMs = Date.now();
    const triggerAtDate = new Date(triggerAtMs);
    const localIsoTimestamp = formatLocalIsoTimestamp(triggerAtDate);
    const clientHour = triggerAtDate.getHours();
    const audioFileName = audioBlob ? `voice_evidence_${triggerAtMs}.webm` : undefined;

    try {
      // Get current GPS — attempt a fresh fix, but never invent coordinates.
      // If GPS is unavailable, we send location_unavailable=true so the backend
      // and police dashboard show "location unknown" rather than a wrong pin.
      if (coords) {
        latitude = coords.lat;
        longitude = coords.lng;
      } else {
        try {
          const pos = await new Promise<GeolocationPosition>((resolve, reject) =>
            navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 5000 })
          );
          latitude = pos.coords.latitude;
          longitude = pos.coords.longitude;
        } catch {
          console.warn('[SOS] GPS unavailable — incident will be filed without coordinates.');
        }
      }

      locationUnavailable = latitude === null || longitude === null;

      const formData = new FormData();
      formData.append('latitude', (latitude ?? 0).toString());
      formData.append('longitude', (longitude ?? 0).toString());
      formData.append('location_unavailable', String(locationUnavailable));
      formData.append('triggerType', triggerType);
      formData.append('clientEventId', clientEventId);
      formData.append('clientCreatedAt', localIsoTimestamp);
      formData.append('timestamp', localIsoTimestamp);
      formData.append('clientHour', String(clientHour));
      if (profile.language) {
          formData.append("language", profile.language);
      }
      if (extraInfo) {
        formData.append('audioTranscript', extraInfo);
      }
      if (audioBlob) {
        formData.append('file', audioBlob, audioFileName || `voice_evidence_${triggerAtMs}.webm`);
      }

      const res = await incidentService.create(formData);

      if (res.data && res.data.success && res.data.incident) {
        const inc = res.data.incident;
        setSosIncidentId(inc.id);
        setSosRiskScore(inc.riskScore);
        setSosTranscript(inc.audioTranscript || '');
        setRiskScore(inc.riskScore);
        setPendingDispatchAt(null);

        // Add to local incidents list if not already present (prevents duplicates from socket events)
        const newItem = backendToIncidentItem(inc);
        setIncidents((prev) => {
          const exists = prev.some(i => i.id === newItem.id);
          if (exists) return prev;
          return [newItem, ...prev];
        });

        setActiveFailedAlert(null);
        setCurrentScreen('SOS_ACTIVE');
      } else {
        throw new Error(res.data?.message || 'Emergency server rejected incident creation');
      }
    } catch (err: any) {
      console.error('[SOS] Failed to create incident:', err);
      // Delete the fallback: do NOT show fake active SOS with mock ID and score.
      // Hold in persistent retry queue with idempotency key, original trigger time, and audio blob.
      const errorMsg =
        err?.response?.data?.message ||
        (!navigator.onLine
          ? 'Network offline — no internet connection available.'
          : err?.message || 'Emergency dispatch server unreachable.');

      const queued = enqueueAlert({
        clientEventId,
        createdAt: triggerAtMs,
        clientCreatedAtIso: localIsoTimestamp,
        clientHour,
        triggerType,
        latitude,
        longitude,
        locationUnavailable,
        audioTranscript: extraInfo,
        language: profile.language ?? null,
        audioBlob: audioBlob || null,
        audioFileName,
        error: errorMsg,
      });

      setActiveFailedAlert(queued);
      setCurrentScreen('SOS_FAILED');
      setActiveNotifications((prev) => [
        `⚠️ Emergency alert failed to send — queued for retry. Call 112 directly.`,
        ...prev,
      ]);
    }
  };

  const handleRetryFailedSOS = async () => {
    setIsRetryingAlert(true);
    try {
      await processRetryQueue();
    } finally {
      setIsRetryingAlert(false);
    }
  };

  const handleCancelQueuedAlert = () => {
    if (activeFailedAlert) {
      removeQueuedAlert(activeFailedAlert.id);
      setActiveFailedAlert(null);
    }
    setCurrentScreen('DASHBOARD');
  };

  const handleDeleteIncident = async (id: string) => {
    console.log('[APP] handleDeleteIncident called for ID:', id);
    const confirmDelete = window.confirm('Are you sure you want to permanently delete this incident record?');
    if (!confirmDelete) return;
    try {
      const res = await incidentService.delete(id);
      console.log('[APP] Delete API response:', res.data);
      setIncidents((prev) => {
        const filtered = prev.filter((inc) => inc.id !== id);
        console.log('[APP] Incidents after deletion filter:', filtered.map(i => i.id));
        return filtered;
      });
    } catch (err: any) {
      console.error('[APP] Failed to delete incident:', err);
      if (err.response?.status === 404) {
        console.log('[APP] Incident already deleted on backend (404), removing from local state.');
        setIncidents((prev) => prev.filter((inc) => inc.id !== id));
      } else {
        alert('Failed to delete incident. Please try again.');
      }
    }
  };

  const handleResolveIncident = async (id: string) => {
    try {
      const res = await incidentService.resolve(id);
      if (res.data.success) {
        setIncidents((prev) =>
          prev.map((inc) =>
            inc.id === id ? { ...inc, status: 'Resolved' as const } : inc
          )
        );
      }
    } catch (err) {
      console.error('[APP] Failed to resolve incident:', err);
      alert('Failed to resolve incident. Please try again.');
    }
  };

  const handleCancelSOS = async () => {
    if (sosIncidentId) {
      try {
        await incidentService.resolve(sosIncidentId);
      } catch (err) {
        console.warn('[SOS] Failed to resolve cancelled incident on backend:', err);
      }
    }
    setRiskScore(0);
    setSosIncidentId(null);
    setCurrentScreen('DASHBOARD');
  };

  // ── Logout handler ──────────────────────────────────────────────────────
  const clearLocalSession = () => {
    authLogout();
    disconnectSocket();
    setProfile(defaultProfile);
    setIncidents([]);
    setRiskScore(0);
    setCurrentScreen('SECURE_LOGIN');
  };

  const handleLogout = async () => {
    const out = window.confirm('Logout of safe session?');
    if (out) {
      try {
        await authService.logout();
      } finally {
        clearLocalSession();
      }
    }
  };

  const handleLogoutAll = async () => {
    const out = window.confirm('Sign out of all devices and sessions?');
    if (out) {
      try {
        await authService.logoutAll();
      } finally {
        clearLocalSession();
      }
    }
  };

  const handleDeleteAccount = async () => {
    const confirmed = window.confirm(
      'Permanently delete your ARIA account, emergency contacts, and all stored incident/audio data? This cannot be undone.'
    );
    if (!confirmed) return;
    await profileService.deleteAccount();
    clearQueuedAlerts();
    localStorage.removeItem('aria_user_profile_overrides');
    localStorage.removeItem('aria_emergency_contacts');
    clearLocalSession();
  };

  // ── Navigation helpers ──────────────────────────────────────────────────
  const hasBottomNav = [
    'DASHBOARD',
    'MONITORING',
    'SAFE_RIDE',
    'HISTORY',
    'PROFILE',
    'CONTACTS'
  ].includes(currentScreen);

  return (
    <div className="min-h-screen bg-[#1e0f0e] text-[#fadcd8] select-none flex flex-col justify-between">
      
      {/* Dynamic Screen View routing frame */}
      <div className="flex-1 w-full max-w-md mx-auto relative">
        
        <ErrorBoundary onReset={() => setCurrentScreen('DASHBOARD')}>
        {/* Core Screen Layout Handlers */}
        {currentScreen === 'SPLASH' && (
          <SplashView onComplete={async () => {
            if (isAuthenticated()) {
              try {
                await loadUserData();
                if (isAuthenticated()) {
                  setCurrentScreen('DASHBOARD');
                } else {
                  setCurrentScreen('SECURE_LOGIN');
                }
              } catch {
                setCurrentScreen('SECURE_LOGIN');
              }
            } else {
              setCurrentScreen('ONBOARDING_1');
            }
          }} />
        )}
        
        {currentScreen === 'ONBOARDING_1' && (
          <Onboarding1View 
            onNext={() => setCurrentScreen('ONBOARDING_2')} 
            onSkip={() => setCurrentScreen('PERMISSION_SETUP')}
          />
        )}
        
        {currentScreen === 'ONBOARDING_2' && (
          <Onboarding2View 
            onNext={() => setCurrentScreen('PERMISSION_SETUP')} 
            onSkip={() => setCurrentScreen('PERMISSION_SETUP')}
          />
        )}
        
        {currentScreen === 'PERMISSION_SETUP' && (
          <PermissionSetupView 
            onNext={() => setCurrentScreen('SECURE_LOGIN')} 
            onBack={() => setCurrentScreen('ONBOARDING_2')}
          />
        )}
        
        {currentScreen === 'SECURE_LOGIN' && (
          <LoginView 
            onLogin={handleLoginSuccess}
            onGoToSignup={() => setCurrentScreen('SECURE_SIGNUP')}
          />
        )}
        
        {currentScreen === 'SECURE_SIGNUP' && (
          <SignupView 
            onRegisterComplete={handleRegisterComplete}
            onGoToLogin={() => setCurrentScreen('SECURE_LOGIN')}
          />
        )}

        {/* Outer Header Wrapper for Dashboards */}
        {hasBottomNav && (
          <header className="fixed top-0 w-full z-50 flex justify-between items-center max-w-md mx-auto px-6 h-16 bg-[#1e0f0e]/85 backdrop-blur-2xl border-b border-white/[0.06] shadow-[0_1px_12px_rgba(0,0,0,0.3)]">
            <div className="flex items-center gap-3">
              {/* Avatar with gradient ring */}
              <div 
                onClick={() => setCurrentScreen('PROFILE')}
                className="relative w-10 h-10 rounded-full cursor-pointer group shrink-0"
                title="View Profile"
              >
                <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-primary/60 via-tertiary/40 to-secondary/50 p-[1.5px] group-hover:from-primary group-hover:to-secondary transition-all duration-300">
                  <div className="w-full h-full rounded-full bg-gradient-to-br from-surface-container-high to-surface-container-lowest flex items-center justify-center border border-white/[0.04] shadow-inner">
                    <span className="text-[11px] font-black tracking-tight text-gradient bg-gradient-to-r from-primary to-[#ffcec8] drop-shadow-[0_0_4px_rgba(255,180,172,0.3)] select-none">
                      {getUserInitials(profile.name)}
                    </span>
                  </div>
                </div>
                <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-[#34d399] border-2 border-[#1e0f0e]" />
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-[0.15em] font-bold text-on-surface-variant/70 leading-none">
                  Hello, {profile.name.split(' ')[0]}
                </p>
                <h1 
                  onClick={() => setCurrentScreen('DASHBOARD')}
                  className="text-xl font-black tracking-tighter cursor-pointer text-gradient bg-gradient-to-r from-primary via-[#ffcec8] to-primary"
                >
                  ARIA
                </h1>
              </div>
            </div>

            {/* Notification triggers */}
            <div className="relative">
              <button 
                onClick={() => setShowNotifications(!showNotifications)}
                className="w-10 h-10 rounded-full bg-surface-container-highest/20 hover:bg-surface-container-highest/50 flex items-center justify-center text-on-surface-variant hover:text-primary active:scale-95 transition-all duration-200 cursor-pointer relative"
              >
                <Bell className="w-[18px] h-[18px]" />
                {activeNotifications.length > 0 && (
                  <span className="absolute top-2 right-2 w-2.5 h-2.5 rounded-full bg-primary-container shadow-[0_0_6px_rgba(255,84,76,0.6)]" />
                )}
              </button>

              {/* Toast Panel Dropdown */}
              {showNotifications && (
                <div className="absolute right-0 mt-3 w-72 rounded-2xl bg-[#261615] border border-white/10 shadow-[0_10px_30px_rgba(0,0,0,0.85)] p-5 space-y-3 z-50 animate-fade-in-scale">
                  <div className="flex justify-between items-center pb-3 border-b border-white/[0.06]">
                    <span className="text-[10px] font-black uppercase tracking-[0.15em] text-primary">Alert Center</span>
                    <div className="flex items-center gap-3">
                      <button 
                        onClick={() => setActiveNotifications([])}
                        className="text-[9px] uppercase font-bold text-on-surface-variant/65 hover:text-primary transition-colors cursor-pointer"
                      >
                        Clear All
                      </button>
                      <button 
                        onClick={() => setShowNotifications(false)}
                        className="w-5 h-5 rounded-full hover:bg-white/10 flex items-center justify-center text-on-surface-variant/60 hover:text-primary transition-colors cursor-pointer"
                        title="Close Alerts"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  <div className="space-y-2.5 max-h-48 overflow-y-auto no-scrollbar">
                    {activeNotifications.map((note, index) => (
                      <div key={index} className="flex items-start gap-2 animate-slide-up" style={{ animationDelay: `${index * 50}ms` }}>
                        <span className="w-1 h-1 rounded-full bg-primary/60 mt-1.5 shrink-0" />
                        <p className="text-xs text-on-surface-variant/80 leading-relaxed">{note}</p>
                      </div>
                    ))}
                    {activeNotifications.length === 0 && (
                      <p className="text-xs text-on-surface-variant/30 italic text-center py-3">
                        All safety systems nominal.
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </header>
        )}

        {/* Offline SOS Retry Queue Persistent Warning Banner */}
        {queuedAlerts.length > 0 && currentScreen !== 'SOS_FAILED' && currentScreen !== 'SOS_ACTIVE' && (
          <div 
            onClick={() => {
              setActiveFailedAlert(queuedAlerts[0]);
              setCurrentScreen('SOS_FAILED');
            }}
            className="mx-4 mb-3 p-3.5 rounded-2xl bg-gradient-to-r from-red-950/80 to-red-900/60 border border-red-500/50 flex items-center justify-between cursor-pointer hover:border-red-400 transition-all shadow-[0_0_20px_rgba(239,68,68,0.25)] animate-pulse"
          >
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-red-600/30 flex items-center justify-center text-red-400 shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="text-left">
                <p className="text-xs font-black text-white uppercase tracking-wide">
                  ⚠️ {queuedAlerts.length} SOS Alert NOT Sent
                </p>
                <p className="text-[11px] text-red-200/90 font-medium">
                  Dispatch unreached. Tap to call 112 directly.
                </p>
              </div>
            </div>
            <span className="text-[10px] uppercase font-black px-2.5 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg shadow-sm">
              Call 112
            </span>
          </div>
        )}

        {/* Dashboard View Routing Content */}
        {currentScreen === 'DASHBOARD' && (
          <DashboardView 
            onTriggerSOS={handleTriggerSOS}
            onGoToScreen={(scr) => setCurrentScreen(scr)}
            userName={profile.name}
            userAvatar={profile.avatar}
            riskScore={riskScore}
            backendOnline={backendOnline}
            monitoringActive={monitoringActive}
          />
        )}

        {currentScreen === 'MONITORING' && (
          <MonitoringView 
            contacts={contacts}
            onNavigateToContacts={() => setCurrentScreen('CONTACTS')}
            onMonitoringChange={setMonitoringActive}
            onRiskScoreChange={setRiskScore}
            onIncidentCreated={(inc) => {
              if (inc.status === 'active') {
                const newItem = backendToIncidentItem(inc);
                setIncidents((prev) => prev.some((item) => item.id === newItem.id) ? prev : [newItem, ...prev]);
                setSosIncidentId(inc.id);
                setSosRiskScore(inc.riskScore || 85);
                setSosTranscript(inc.audioTranscript || '');
                setRiskScore(inc.riskScore || 85);
                setMonitoringActive(false);
                setActiveFailedAlert(null);
                setCurrentScreen('SOS_ACTIVE');
                return;
              }

              setSosIncidentId(inc.id);
              setSosRiskScore(inc.riskScore || 85);
              setSosTranscript(inc.audioTranscript || '');
              setRiskScore(inc.riskScore || 85);
              setPendingDispatchAt(inc.dispatchAfter || new Date(Date.now() + 15000).toISOString());
              setMonitoringActive(false);
              setActiveFailedAlert(null);
              setCurrentScreen('SOS_PENDING');
            }}
            onTriggerSOS={handleTriggerSOS}
            language={profile.language || null}
          />
        )}

        {currentScreen === 'SAFE_RIDE' && (
          <SafeRideView onTriggerSOS={handleTriggerSOS} />
        )}

        {currentScreen === 'SOS_ACTIVE' && (
          <ActiveSOSView 
            onCancelSOS={handleCancelSOS}
            primaryContactName={contacts[0]?.name || 'Emergency Contact'}
            primaryContactPhone={contacts[0]?.phone}
            incidentId={sosIncidentId}
            riskScore={sosRiskScore}
            transcript={sosTranscript}
          />
        )}

        {currentScreen === 'SOS_PENDING' && sosIncidentId && pendingDispatchAt && (
          <PendingSOSView
            incidentId={sosIncidentId}
            dispatchAfter={pendingDispatchAt}
            onDispatched={handlePendingDispatchComplete}
            onCancelled={handlePendingDispatchCancelled}
          />
        )}

        {currentScreen === 'SOS_FAILED' && (
          <SOSFailureView 
            queuedAlert={activeFailedAlert || queuedAlerts[0] || null}
            primaryContactName={contacts[0]?.name || 'Emergency Contact'}
            primaryContactPhone={contacts[0]?.phone}
            isRetrying={isRetryingAlert}
            onRetryNow={handleRetryFailedSOS}
            onCancelAlert={handleCancelQueuedAlert}
            onReturnDashboard={() => setCurrentScreen('DASHBOARD')}
          />
        )}

        {currentScreen === 'HISTORY' && (
          <HistoryView 
            incidents={incidents}
            isLoading={incidentsLoading}
            userAvatar={profile.avatar}
            onSelectIncident={(inc) => {
              setSelectedIncident(inc);
              setCurrentScreen('INCIDENT_DETAILS');
            }}
            onRefresh={async () => {
              try {
                const res = await incidentService.getAll();
                if (res.data.success && res.data.incidents) {
                  setIncidents(res.data.incidents.map(backendToIncidentItem));
                }
              } catch (err) {
                console.warn('[APP] Failed to refresh incidents:', err);
              }
            }}
            onDeleteIncident={handleDeleteIncident}
            onResolveIncident={handleResolveIncident}
          />
        )}

        {currentScreen === 'INCIDENT_DETAILS' && selectedIncident && (
          <IncidentDetailsView 
            incident={selectedIncident} 
            onBack={() => setCurrentScreen('HISTORY')} 
          />
        )}

        {currentScreen === 'PROFILE' && (
          <ProfileView 
            profile={profile}
            onUpdateProfile={handleUpdateProfile}
            onLogout={handleLogout}
            onLogoutAll={handleLogoutAll}
            onDeleteAccount={handleDeleteAccount}
          />
        )}

        {currentScreen === 'CONTACTS' && (
          <ContactsView 
            contacts={contacts}
            userAvatar={profile.avatar}
            onAddContact={handleAddContact}
            onDeleteContact={handleDeleteContact}
          />
        )}
        </ErrorBoundary>

        {/* Bottom Nav Bar Render */}
        {hasBottomNav && (
          <nav className="fixed bottom-0 w-full max-w-md mx-auto z-40 rounded-t-[22px] bg-[#2c1b1a]/90 backdrop-blur-2xl border-t border-white/[0.06] flex justify-around items-center h-[72px] px-3 pb-safe-area-bottom shadow-[0_-4px_24px_rgba(0,0,0,0.3)]">
            {/* Subtle gradient glow on top edge */}
            <div className="absolute top-0 left-8 right-8 h-[1px] bg-gradient-to-r from-transparent via-primary/20 to-transparent" />

            {[{
              key: 'DASHBOARD', icon: Home, label: 'Home'
            }, {
              key: 'MONITORING', icon: Eye, label: 'Monitor'
            }, {
              key: 'SAFE_RIDE', icon: Car, label: 'Ride'
            }, {
              key: 'HISTORY', icon: History, label: 'Logs', match: ['HISTORY', 'INCIDENT_DETAILS']
            }, {
              key: 'CONTACTS', icon: Users, label: 'Contacts'
            }, {
              key: 'PROFILE', icon: User, label: 'Profile'
            }].map(({ key, icon: Icon, label, match }) => {
              const isActive = match ? match.includes(currentScreen) : currentScreen === key;
              return (
                <button
                  key={key}
                  onClick={() => setCurrentScreen(key as Screen)}
                  className={`relative flex flex-col items-center justify-center py-1.5 px-2 transition-all duration-250 active:scale-90 cursor-pointer group ${
                    isActive ? 'text-primary' : 'text-on-surface-variant/60 hover:text-on-surface-variant'
                  }`}
                >
                  <Icon className="w-[20px] h-[20px]" strokeWidth={isActive ? 2.5 : 1.8} />
                  <span className={`text-[9px] tracking-[0.08em] uppercase mt-1 leading-none ${
                    isActive ? 'font-extrabold' : 'font-semibold'
                  }`}>{label}</span>
                  {/* Active indicator pill */}
                  {isActive && (
                    <span className="absolute -bottom-1 w-5 h-[3px] rounded-full bg-primary shadow-[0_0_8px_rgba(255,180,172,0.5)]" />
                  )}
                </button>
              );
            })}
          </nav>
        )}

      </div>

      {/* Persistent Elegant Screen Switcher / Simulation Controller widget */}
      <div className="fixed top-20 right-4 z-[999] flex flex-col items-end">
        <button 
          onClick={() => setShowSimPanel(!showSimPanel)}
          className="w-10 h-10 rounded-full bg-surface-container-highest border border-white/20 text-[#fadcd8] hover:text-white flex items-center justify-center shadow-lg active:scale-95 duration-200 cursor-pointer"
          title="Interactive Simulator Panel"
        >
          <Settings className={`w-5 h-5 ${showSimPanel ? 'rotate-90' : ''} transition-transform`} />
        </button>

        {showSimPanel && (
          <div className="mt-2 w-72 max-h-[480px] overflow-y-auto glass-card rounded-2xl p-4 border border-white/10 space-y-4 shadow-2xl animate-in slide-in-from-right duration-350 no-scrollbar select-none">
            <div className="pb-2 border-b border-white/5 flex items-center justify-between">
              <span className="text-[10px] font-black tracking-widest text-[#72d4ef] uppercase">
                Interactive simulator
              </span>
              <span className="text-[9px] font-bold text-on-surface-variant font-mono">
                Active testbed
              </span>
            </div>

            {/* Backend Status */}
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-surface-container/60">
              <span className={`w-2 h-2 rounded-full ${backendOnline ? 'bg-secondary animate-pulse' : 'bg-red-500'}`} />
              <span className="text-[10px] font-bold text-on-surface-variant uppercase tracking-wider">
                Backend: {backendOnline ? 'Online' : 'Offline'}
              </span>
            </div>

            {/* Simulator Triggers */}
            <div className="space-y-2">
              <h4 className="text-[10px] font-black text-on-surface-variant uppercase tracking-widest pl-1">
                Telemetry Scenarios
              </h4>
              <button 
                onClick={() => {
                  handleTriggerSOS();
                }}
                className="w-full text-left p-2.5 rounded-xl bg-primary/10 hover:bg-primary/15 text-primary text-xs font-semibold leading-relaxed border border-primary/20 cursor-pointer flex items-center gap-2"
              >
                <AlertTriangle className="w-4 h-4" />
                Trigger SOS (Live Backend)
              </button>

              <button 
                onClick={() => {
                  setCurrentScreen('SAFE_RIDE');
                }}
                className="w-full text-left p-2.5 rounded-xl bg-yellow-500/10 hover:bg-yellow-500/15 text-yellow-300 text-xs font-semibold leading-relaxed border border-yellow-500/20 cursor-pointer flex items-center gap-2"
              >
                <Radio className="w-4 h-4 animate-ping" />
                Trigger SafeRide Tour Deviation
              </button>
            </div>

            {/* Fast Nav Screen Jumpers */}
            <div className="space-y-1.5 pt-2 border-t border-white/5">
              <h4 className="text-[10px] font-black text-on-surface-variant uppercase tracking-widest pl-1">
                Direct view jumper
              </h4>
              <div className="grid grid-cols-2 gap-1.5">
                {([
                  'SPLASH', 'ONBOARDING_1', 'ONBOARDING_2', 'PERMISSION_SETUP', 
                  'SECURE_LOGIN', 'SECURE_SIGNUP', 'DASHBOARD', 'CONTACTS',
                  'MONITORING', 'SAFE_RIDE', 'SOS_ACTIVE', 'SOS_FAILED', 'HISTORY', 'PROFILE'
                ] as Screen[]).map((scKey) => (
                  <button
                    key={scKey}
                    onClick={() => {
                      setCurrentScreen(scKey);
                      setShowSimPanel(false);
                    }}
                    className={`py-1.5 px-2 rounded-lg text-left text-[9px] uppercase tracking-wider font-bold truncate transition-colors duration-150 cursor-pointer ${
                      currentScreen === scKey 
                        ? 'bg-primary text-on-primary' 
                        : 'bg-surface-container-highest/60 hover:bg-surface-container-highest/90 text-on-surface-variant'
                    }`}
                  >
                    {scKey.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>

    </div>
  );
}
