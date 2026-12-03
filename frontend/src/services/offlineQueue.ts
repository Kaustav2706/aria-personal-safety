/**
 * ARIA Offline SOS & Retry Queue Service
 *
 * Ensures that emergency alerts are never falsely reported as delivered.
 * When connectivity fails or the backend is unreachable:
 * 1. Alerts are held in a persistent retry queue (localStorage + IndexedDB for audio blobs).
 * 2. Every SOS carries an idempotent clientEventId and original trigger timestamp so
 *    retries after response timeouts cannot create duplicate incidents or wrong timestamps.
 * 3. Automatic background retry initiates upon network recovery ('online' event,
 *    health check recovery, or recurring backoff timer).
 * 4. User can also manually tap "Retry Now" or call 112 directly.
 */

import { incidentService } from './api';

export interface QueuedAlert {
  id: string;
  clientEventId: string;
  createdAt: number;
  clientCreatedAtIso: string;
  clientHour: number;
  triggerType: string;
  latitude: number | null;
  longitude: number | null;
  locationUnavailable: boolean;
  audioTranscript?: string;
  language?: string | null;
  hasAudioBlob?: boolean;
  audioFileName?: string;
  retryCount: number;
  lastAttemptAt?: number;
  lastError: string;
  status: 'pending' | 'retrying' | 'failed';
}

const STORAGE_KEY = 'aria_offline_sos_queue';
const AUDIO_DB_NAME = 'aria_offline_audio_db';
const AUDIO_STORE_NAME = 'audio_blobs';

let listeners: Array<(queue: QueuedAlert[]) => void> = [];
let successListeners: Array<(incident: any, queuedAlert: QueuedAlert) => void> = [];
let isProcessingQueue = false;
let retryIntervalTimer: ReturnType<typeof setInterval> | null = null;

function openAudioDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(AUDIO_DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(AUDIO_STORE_NAME)) {
          db.createObjectStore(AUDIO_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function saveQueuedAudioBlob(alertId: string, blob: Blob): Promise<boolean> {
  const db = await openAudioDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUDIO_STORE_NAME, 'readwrite');
      tx.objectStore(AUDIO_STORE_NAME).put(blob, alertId);
      tx.oncomplete = () => { db.close(); resolve(true); };
      tx.onerror = () => { db.close(); resolve(false); };
    } catch {
      try { db.close(); } catch {}
      resolve(false);
    }
  });
}

async function loadQueuedAudioBlob(alertId: string): Promise<Blob | null> {
  const db = await openAudioDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(AUDIO_STORE_NAME, 'readonly');
      const req = tx.objectStore(AUDIO_STORE_NAME).get(alertId);
      req.onsuccess = () => { db.close(); resolve((req.result as Blob) || null); };
      req.onerror = () => { db.close(); resolve(null); };
    } catch {
      try { db.close(); } catch {}
      resolve(null);
    }
  });
}

async function deleteQueuedAudioBlob(alertId: string): Promise<void> {
  const db = await openAudioDb();
  if (!db) return;
  try {
    const tx = db.transaction(AUDIO_STORE_NAME, 'readwrite');
    tx.objectStore(AUDIO_STORE_NAME).delete(alertId);
    tx.oncomplete = () => db.close();
    tx.onerror = () => db.close();
  } catch {
    try { db.close(); } catch {}
  }
}

export function formatLocalIsoTimestamp(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const offsetMin = -date.getTimezoneOffset();
  const sign = offsetMin >= 0 ? '+' : '-';
  const absOffset = Math.abs(offsetMin);
  const tz = `${sign}${pad(Math.floor(absOffset / 60))}:${pad(absOffset % 60)}`;
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${tz}`;
}

export function generateClientEventId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `sos_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Load queued alerts from local storage.
 */
export function getQueuedAlerts(): QueuedAlert[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (err) {
    console.error('[OFFLINE_QUEUE] Failed to read from localStorage:', err);
    return [];
  }
}

/**
 * Save queued alerts to local storage and notify listeners.
 */
function saveQueuedAlerts(queue: QueuedAlert[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(queue));
    notifyListeners(queue);
  } catch (err) {
    console.error('[OFFLINE_QUEUE] Failed to save to localStorage:', err);
  }
}

function notifyListeners(queue: QueuedAlert[]): void {
  listeners.forEach((fn) => {
    try {
      fn(queue);
    } catch (e) {
      console.error('[OFFLINE_QUEUE] Error in listener callback:', e);
    }
  });
}

/**
 * Subscribe to changes in the offline retry queue.
 */
export function subscribeToQueue(listener: (queue: QueuedAlert[]) => void): () => void {
  listeners.push(listener);
  listener(getQueuedAlerts());
  return () => {
    listeners = listeners.filter((l) => l !== listener);
  };
}

/**
 * Subscribe to successful delivery events when a queued alert finally lands.
 */
export function onQueuedAlertDelivered(
  listener: (incident: any, queuedAlert: QueuedAlert) => void
): () => void {
  successListeners.push(listener);
  return () => {
    successListeners = successListeners.filter((l) => l !== listener);
  };
}

/**
 * Enqueue a failed emergency SOS alert, preserving idempotency key, original trigger time, and audio evidence.
 */
export function enqueueAlert(params: {
  clientEventId?: string;
  createdAt?: number;
  clientCreatedAtIso?: string;
  clientHour?: number;
  triggerType: string;
  latitude: number | null;
  longitude: number | null;
  locationUnavailable: boolean;
  audioTranscript?: string;
  language?: string | null;
  audioBlob?: Blob | null;
  audioFileName?: string;
  error?: string;
}): QueuedAlert {
  const queue = getQueuedAlerts();
  const createdAtMs = params.createdAt ?? Date.now();
  const createdDate = new Date(createdAtMs);
  const clientEventId = params.clientEventId || generateClientEventId();
  const alertId = 'queued_sos_' + createdAtMs + '_' + Math.random().toString(36).slice(2, 7);
  const audioFileName = params.audioFileName || `voice_evidence_${createdAtMs}.webm`;

  const newAlert: QueuedAlert = {
    id: alertId,
    clientEventId,
    createdAt: createdAtMs,
    clientCreatedAtIso: params.clientCreatedAtIso || formatLocalIsoTimestamp(createdDate),
    clientHour: params.clientHour ?? createdDate.getHours(),
    triggerType: params.triggerType,
    latitude: params.latitude,
    longitude: params.longitude,
    locationUnavailable: params.locationUnavailable,
    audioTranscript: params.audioTranscript,
    language: params.language ?? null,
    hasAudioBlob: Boolean(params.audioBlob),
    audioFileName,
    retryCount: 0,
    lastAttemptAt: Date.now(),
    lastError: params.error || 'Network error or emergency server unreachable',
    status: 'pending',
  };

  if (params.audioBlob) {
    void saveQueuedAudioBlob(alertId, params.audioBlob);
  }

  const updatedQueue = [newAlert, ...queue];
  saveQueuedAlerts(updatedQueue);
  startAutoRetryLoop();
  return newAlert;
}

/**
 * Remove an alert from the queue (e.g. cancelled by user or successfully resolved).
 */
export function removeQueuedAlert(id: string): void {
  const queue = getQueuedAlerts().filter((item) => item.id !== id);
  saveQueuedAlerts(queue);
  void deleteQueuedAudioBlob(id);
}

/**
 * Clear the entire offline queue.
 */
export function clearQueuedAlerts(): void {
  const existing = getQueuedAlerts();
  saveQueuedAlerts([]);
  existing.forEach((item) => { void deleteQueuedAudioBlob(item.id); });
}

/**
 * Update an existing alert in the queue.
 */
export function updateQueuedAlert(id: string, updates: Partial<QueuedAlert>): void {
  const queue = getQueuedAlerts().map((item) => {
    if (item.id === id) {
      return { ...item, ...updates };
    }
    return item;
  });
  saveQueuedAlerts(queue);
}

/**
 * Process the offline retry queue, attempting to resend pending alerts idempotently.
 */
export async function processRetryQueue(): Promise<{
  processed: number;
  succeeded: number;
  failed: number;
}> {
  if (isProcessingQueue) {
    return { processed: 0, succeeded: 0, failed: 0 };
  }

  const currentQueue = getQueuedAlerts();
  if (currentQueue.length === 0) {
    stopAutoRetryLoop();
    return { processed: 0, succeeded: 0, failed: 0 };
  }

  isProcessingQueue = true;
  let succeeded = 0;
  let failed = 0;

  try {
    for (const alertItem of currentQueue) {
      updateQueuedAlert(alertItem.id, {
        status: 'retrying',
        lastAttemptAt: Date.now(),
      });

      const formData = new FormData();
      formData.append('latitude', (alertItem.latitude ?? 0).toString());
      formData.append('longitude', (alertItem.longitude ?? 0).toString());
      formData.append('location_unavailable', String(alertItem.locationUnavailable));
      formData.append('triggerType', alertItem.triggerType);
      formData.append('clientEventId', alertItem.clientEventId || alertItem.id);
      formData.append('clientCreatedAt', alertItem.clientCreatedAtIso || new Date(alertItem.createdAt).toISOString());
      formData.append('timestamp', alertItem.clientCreatedAtIso || new Date(alertItem.createdAt).toISOString());
      formData.append('clientHour', String(alertItem.clientHour ?? new Date(alertItem.createdAt).getHours()));
      if (alertItem.language) {
        formData.append('language', alertItem.language);
      }
      if (alertItem.audioTranscript) {
        formData.append('audioTranscript', alertItem.audioTranscript);
      }

      if (alertItem.hasAudioBlob) {
        const storedBlob = await loadQueuedAudioBlob(alertItem.id);
        if (storedBlob) {
          formData.append('file', storedBlob, alertItem.audioFileName || `voice_evidence_${alertItem.createdAt}.webm`);
        }
      }

      try {
        const res = await incidentService.create(formData);
        if (res.data && res.data.success && res.data.incident) {
          console.log('[OFFLINE_QUEUE] Alert successfully sent to server:', res.data.incident.id);
          succeeded++;
          removeQueuedAlert(alertItem.id);
          successListeners.forEach((fn) => {
            try {
              fn(res.data.incident, alertItem);
            } catch (e) {
              console.error('[OFFLINE_QUEUE] Error in success callback:', e);
            }
          });
        } else {
          throw new Error(res.data?.message || 'Server returned unsuccessful response');
        }
      } catch (err: any) {
        failed++;
        const errorMessage =
          err?.response?.data?.message ||
          (err?.code === 'ERR_NETWORK' || !navigator.onLine
            ? 'No internet connection. Device is offline.'
            : err?.message || 'Failed to deliver incident alert to server');

        console.warn(`[OFFLINE_QUEUE] Retry failed for alert ${alertItem.id}:`, errorMessage);

        updateQueuedAlert(alertItem.id, {
          status: 'failed',
          retryCount: alertItem.retryCount + 1,
          lastError: errorMessage,
          lastAttemptAt: Date.now(),
        });
      }
    }
  } finally {
    isProcessingQueue = false;
  }

  return { processed: currentQueue.length, succeeded, failed };
}

/**
 * Start recurring background retry interval while items exist.
 */
export function startAutoRetryLoop(): void {
  if (retryIntervalTimer) return;
  retryIntervalTimer = setInterval(() => {
    const queue = getQueuedAlerts();
    if (queue.length === 0) {
      stopAutoRetryLoop();
      return;
    }
    if (navigator.onLine) {
      processRetryQueue();
    }
  }, 8000);
}

export function stopAutoRetryLoop(): void {
  if (retryIntervalTimer) {
    clearInterval(retryIntervalTimer);
    retryIntervalTimer = null;
  }
}

// ── Initialize Global Window Event Listeners ─────────────────────────────
if (typeof window !== 'undefined') {
  window.addEventListener('online', () => {
    console.log('[OFFLINE_QUEUE] Network online detected — immediately retrying pending alerts.');
    processRetryQueue();
  });

  if (getQueuedAlerts().length > 0) {
    startAutoRetryLoop();
  }
}
