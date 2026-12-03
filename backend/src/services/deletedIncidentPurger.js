import { Incident } from '../models/Incident.model.js';
import { AuditLog } from '../models/AuditLog.model.js';
import { StorageService } from './storageService.js';

const DEFAULT_PURGE_INTERVAL_MS = 60 * 60 * 1000; // Hourly purge sweep
let purgeRunning = false;

/**
 * Permanently purges soft-deleted incidents whose purge_after timestamp has passed.
 * Removes the stored audio evidence (S3/R2 or local vault) BEFORE erasing the DB row
 * so transient storage failures never leave orphaned voice recordings behind.
 *
 * @param {{ batchSize?: number }} options
 * @returns {Promise<{ processed: number, purged: number, failed: number }>}
 */
export async function purgeExpiredDeletedIncidents({ batchSize = 50 } = {}) {
  if (purgeRunning) {
    return { processed: 0, purged: 0, failed: 0 };
  }

  purgeRunning = true;
  let processed = 0;
  let purged = 0;
  let failed = 0;

  try {
    const dueIncidents = await Incident.findDueForPurge(batchSize);
    for (const incident of dueIncidents) {
      processed++;
      try {
        if (incident.audioUrl) {
          await StorageService.deleteEvidence(incident.audioUrl);
        }

        const removed = await Incident.hardDelete(incident.id);
        if (removed) {
          purged++;
          try {
            await AuditLog.record({
              userId: incident.userId || null,
              action: 'purged',
              incidentId: incident.id,
              details: {
                deletedAt: incident.deletedAt,
                purgeAfter: incident.purgeAfter,
                hadAudio: Boolean(incident.audioUrl)
              }
            });
          } catch {
            // Audit log write failure must not fail purge completion
          }
        }
      } catch (err) {
        failed++;
        console.error(
          `[INCIDENT PURGER] Failed to purge deleted incident ${incident.id} (will retry):`,
          err.message
        );
      }
    }

    if (purged > 0) {
      console.log(`[INCIDENT PURGER] Permanently purged ${purged} expired soft-deleted incident(s) and audio.`);
    }
  } catch (err) {
    console.error('[INCIDENT PURGER] Purge sweep failed:', err.message);
  } finally {
    purgeRunning = false;
  }

  return { processed, purged, failed };
}

/**
 * Starts the periodic scheduled purge worker for soft-deleted incidents.
 */
export function startDeletedIncidentPurger() {
  const intervalMs = Math.max(
    1000,
    parseInt(process.env.INCIDENT_PURGE_INTERVAL_MS, 10) || DEFAULT_PURGE_INTERVAL_MS
  );
  const timer = setInterval(() => purgeExpiredDeletedIncidents(), intervalMs);
  timer.unref?.();

  // Run an initial sweep at startup so overdue records are cleaned up after restarts.
  purgeExpiredDeletedIncidents().catch(() => {});
  return () => clearInterval(timer);
}

