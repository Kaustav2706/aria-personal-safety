import React, { useState, useRef, useEffect } from 'react';
import axios from 'axios';
import { Play, RefreshCw, AlertCircle, Loader2 } from 'lucide-react';
import { policeConfig, API_BASE } from '../api.js';

const URL_REFRESH_THRESHOLD_MS = 12 * 60 * 1000; // Refresh proactively before the 15-minute TTL expires

function resolveAudioUrl(url) {
  if (!url) return null;
  if (url.startsWith('http://') || url.startsWith('https://')) return url;
  if (url.startsWith('/')) {
    const serverOrigin = new URL(API_BASE, window.location.origin).origin;
    return `${serverOrigin}${url}`;
  }
  return url;
}

/**
 * Fetches a fresh short-lived signed audio URL on demand when Play is pressed,
 * preventing 15-minute signed links from silently expiring while a dispatcher stays on the page.
 */
export default function EvidenceAudioPlayer({ incidentId, compact = false }) {
  const [audioUrl, setAudioUrl] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const audioRef = useRef(null);
  const fetchedAtRef = useRef(0);
  const retriedErrorRef = useRef(false);
  const refreshingRef = useRef(false);

  useEffect(() => {
    setAudioUrl(null);
    setLoading(false);
    setError('');
    fetchedAtRef.current = 0;
    retriedErrorRef.current = false;
    refreshingRef.current = false;
  }, [incidentId]);

  const fetchFreshUrlAndPlay = async ({ preserveTime = false } = {}) => {
    if (!incidentId || refreshingRef.current) return;
    refreshingRef.current = true;
    setLoading(true);
    setError('');

    const resumeTime = preserveTime && audioRef.current ? audioRef.current.currentTime : 0;

    try {
      const res = await axios.get(`${API_BASE}/police/incidents/${incidentId}/evidence-url`, policeConfig());
      const resolved = resolveAudioUrl(res.data?.audioUrl);
      if (!resolved) {
        throw new Error('No playable audio URL returned by server.');
      }

      fetchedAtRef.current = Date.now();
      retriedErrorRef.current = false;
      setAudioUrl(resolved);

      // Wait a tick for React to mount/update <audio> src, then load and play
      setTimeout(async () => {
        const el = audioRef.current;
        if (!el) return;
        try {
          if (el.src !== resolved) {
            el.src = resolved;
          }
          el.load();
          if (resumeTime > 0) {
            el.currentTime = resumeTime;
          }
          await el.play();
        } catch (playErr) {
          if (playErr?.name !== 'AbortError') {
            setError('Unable to start audio playback. Click Retry to fetch a fresh link.');
          }
        }
      }, 0);
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Failed to load audio evidence.';
      setError(msg);
    } finally {
      setLoading(false);
      refreshingRef.current = false;
    }
  };

  const handleNativePlay = async () => {
    const isStale = !fetchedAtRef.current || Date.now() - fetchedAtRef.current > URL_REFRESH_THRESHOLD_MS;
    if (isStale && !refreshingRef.current) {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      await fetchFreshUrlAndPlay({ preserveTime: true });
    }
  };

  const handleNativeError = async () => {
    if (retriedErrorRef.current) {
      setError('Audio playback failed. The recording may have expired or been removed.');
      return;
    }
    retriedErrorRef.current = true;
    await fetchFreshUrlAndPlay({ preserveTime: true });
  };

  if (!audioUrl) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <button
          type="button"
          onClick={() => fetchFreshUrlAndPlay()}
          disabled={loading}
          className="btn btn-ghost"
          style={{
            width: '100%',
            justifyContent: 'center',
            gap: '8px',
            borderRadius: '8px',
            padding: compact ? '7px 12px' : '11px 16px',
            fontSize: compact ? '0.76rem' : '0.84rem',
            fontWeight: 700,
            border: '1px solid rgba(34, 211, 238, 0.3)',
            background: 'rgba(34, 211, 238, 0.08)',
            color: 'var(--color-cyan)'
          }}
        >
          {loading ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
          {loading ? 'Fetching Secure Audio Link...' : 'Play Audio Evidence'}
        </button>

        {error && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            fontSize: '0.75rem',
            color: 'var(--color-danger)',
            background: 'rgba(239, 68, 68, 0.08)',
            border: '1px solid rgba(239, 68, 68, 0.25)',
            padding: '8px 10px',
            borderRadius: '8px'
          }}>
            <AlertCircle size={14} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
        )}
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <audio
        ref={audioRef}
        controls
        preload="none"
        src={audioUrl}
        onPlay={handleNativePlay}
        onError={handleNativeError}
        style={{
          width: '100%',
          height: compact ? '36px' : undefined,
          borderRadius: '8px',
          outline: 'none'
        }}
      >
        Your browser does not support audio playback.
      </audio>

      {error && (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '8px',
          fontSize: '0.75rem',
          color: 'var(--color-danger)',
          background: 'rgba(239, 68, 68, 0.08)',
          border: '1px solid rgba(239, 68, 68, 0.25)',
          padding: '8px 10px',
          borderRadius: '8px'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <AlertCircle size={14} style={{ flexShrink: 0 }} />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => fetchFreshUrlAndPlay({ preserveTime: true })}
            disabled={loading}
            className="btn btn-ghost"
            style={{ padding: '4px 8px', fontSize: '0.72rem', gap: '4px' }}
          >
            <RefreshCw size={12} /> Retry
          </button>
        </div>
      )}
    </div>
  );
}

