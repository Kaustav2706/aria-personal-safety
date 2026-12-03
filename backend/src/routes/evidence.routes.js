import { Router } from 'express';
import { StorageService } from '../services/storageService.js';

const router = Router();

/**
 * GET /api/evidence/stream?token=<signedToken>
 *
 * Secure streaming endpoint for audio evidence recordings.
 * Verifies short-lived signed link tokens to protect victim privacy.
 * Direct unauthenticated static file downloads are forbidden.
 */
router.get('/stream', (req, res) => {
  const { token } = req.query;

  if (!token) {
    return res.status(401).json({
      success: false,
      message: 'Access denied: signed evidence token required',
      error: 'Unauthorized'
    });
  }

  try {
    const { buffer, mimeType } = StorageService.verifyAndRetrieveEvidence(token);

    // Support HTTP Range requests for audio scrubbing in dashboard player
    const range = req.headers.range;
    const totalLength = buffer.length;

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
      if (!match || (!match[1] && !match[2])) {
        res.set('Content-Range', `bytes */${totalLength}`);
        return res.status(416).json({ success: false, message: 'Invalid byte range' });
      }

      let start;
      let end;
      if (!match[1] && match[2]) {
        // Suffix byte range (e.g. bytes=-500 -> last 500 bytes, sent by Safari/iOS)
        const suffixLength = parseInt(match[2], 10);
        if (isNaN(suffixLength) || suffixLength <= 0 || totalLength === 0) {
          res.set('Content-Range', `bytes */${totalLength}`);
          return res.status(416).json({ success: false, message: 'Range not satisfiable' });
        }
        start = Math.max(0, totalLength - suffixLength);
        end = totalLength - 1;
      } else {
        start = parseInt(match[1], 10);
        end = match[2] ? parseInt(match[2], 10) : totalLength - 1;
        end = Math.min(end, totalLength - 1);
      }

      if (isNaN(start) || isNaN(end) || start < 0 || start > end || start >= totalLength) {
        res.set('Content-Range', `bytes */${totalLength}`);
        return res.status(416).json({ success: false, message: 'Range not satisfiable' });
      }

      const chunkSize = (end - start) + 1;
      const subBuffer = buffer.subarray(start, end + 1);

      res.writeHead(206, {
        'Content-Range': `bytes ${start}-${end}/${totalLength}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': chunkSize,
        'Content-Type': mimeType,
        'Cache-Control': 'private, no-cache, no-store, must-revalidate'
      });
      return res.end(subBuffer);
    }

    res.writeHead(200, {
      'Content-Length': totalLength,
      'Content-Type': mimeType,
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'private, no-cache, no-store, must-revalidate'
    });

    return res.end(buffer);
  } catch (err) {
    console.warn(`[EVIDENCE ROUTE] Rejected stream request:`, err.message);
    return res.status(403).json({
      success: false,
      message: err.message || 'Evidence link expired or unauthorized',
      error: 'Forbidden'
    });
  }
});

export default router;
