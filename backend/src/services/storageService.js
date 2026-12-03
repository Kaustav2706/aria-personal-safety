import fs from 'fs';
import path from 'path';
import http from 'http';
import https from 'https';
import crypto from 'crypto';
import jwt from 'jsonwebtoken';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Evidence directory on disk (development-only local vault; NEVER used in production)
const EVIDENCE_DIR = path.resolve(__dirname, '../../uploads/evidence');
const EVIDENCE_RETENTION_DAYS = 30;
const EVIDENCE_RETENTION_MS = EVIDENCE_RETENTION_DAYS * 24 * 60 * 60 * 1000;
const DEFAULT_S3_REGION = 'ap-south-1'; // Mumbai (ap-south-1) default for AWS S3
const DEV_ONLY_FALLBACK_EVIDENCE_KEY = 'aria_local_dev_only_evidence_key_not_for_production';

let warnedDevFallbackKey = false;
const ensuredLifecycleBuckets = new Set();

function isDevelopmentMode() {
  return process.env.NODE_ENV === 'development';
}

function getPlaybackTokenSecret() {
  const secret = (process.env.JWT_SECRET || '').trim();
  if (!secret) {
    if (!isDevelopmentMode()) {
      throw new Error('[STORAGE SERVICE] JWT_SECRET is required to sign/verify playback URLs in production.');
    }
    return 'aria_dev_jwt_secret_fallback';
  }
  return secret;
}

function encodeS3Key(key) {
  return String(key || '')
    .split('/')
    .filter((seg, idx, arr) => seg.length > 0 || (idx === arr.length - 1 && arr.length > 1))
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

/**
 * StorageService
 *
 * Secure storage service for safety incident audio evidence clips.
 * - Persists distress audio clips in S3-compatible object storage (Cloudflare R2 or AWS S3,
 *   defaulting AWS S3 region to ap-south-1 Mumbai) with a 30-day bucket lifecycle expiration rule.
 * - Refuses ephemeral local disk storage in production so restarts/deploys never silently lose evidence.
 * - In local development only, falls back to an AES-256-GCM encrypted local vault keyed by
 *   EVIDENCE_KEY (strictly separate from JWT_SECRET) and actively purges expired >30-day files.
 * - Serves audio evidence strictly through short-lived signed links (default 15 minutes TTL).
 */
export class StorageService {
  static RETENTION_DAYS = EVIDENCE_RETENTION_DAYS;

  /**
   * Derives the 32-byte AES-256 encryption key from EVIDENCE_KEY.
   * Strictly decoupled from JWT_SECRET so rotating login secrets never invalidates stored recordings.
   *
   * @returns {Buffer} 32-byte AES-256 key
   */
  static getEvidenceEncryptionKey() {
    const rawKey = (process.env.EVIDENCE_KEY || '').trim();
    if (!rawKey) {
      if (!isDevelopmentMode()) {
        throw new Error(
          '[STORAGE SERVICE] EVIDENCE_KEY environment variable is required and must be separate from JWT_SECRET.'
        );
      }
      if (!warnedDevFallbackKey) {
        warnedDevFallbackKey = true;
        console.warn(
          '⚠️ [STORAGE SERVICE] EVIDENCE_KEY is not set. Using a dev-only fallback key (independent of JWT_SECRET).'
        );
      }
      return crypto.createHash('sha256').update(DEV_ONLY_FALLBACK_EVIDENCE_KEY).digest();
    }
    return crypto.createHash('sha256').update(rawKey).digest();
  }

  /**
   * Check if S3-compatible object storage (Cloudflare R2 or AWS S3) credentials and bucket are configured.
   */
  static isS3Configured() {
    const cfg = this.getS3Config();
    return Boolean(cfg.accessKeyId && cfg.secretAccessKey && cfg.bucket);
  }

  /**
   * Resolves object storage configuration for Cloudflare R2 or AWS S3.
   * - Supports R2_ACCOUNT_ID / R2_ENDPOINT / S3_ENDPOINT / AWS_ENDPOINT_URL.
   * - Defaults region to 'auto' for Cloudflare R2 endpoints, or 'ap-south-1' (Mumbai) for AWS S3.
   */
  static getS3Config() {
    const accessKeyId = (
      process.env.R2_ACCESS_KEY_ID ||
      process.env.S3_ACCESS_KEY_ID ||
      process.env.AWS_ACCESS_KEY_ID ||
      ''
    ).trim();

    const secretAccessKey = (
      process.env.R2_SECRET_ACCESS_KEY ||
      process.env.S3_SECRET_ACCESS_KEY ||
      process.env.AWS_SECRET_ACCESS_KEY ||
      ''
    ).trim();

    const bucket = (
      process.env.R2_BUCKET_NAME ||
      process.env.R2_BUCKET ||
      process.env.S3_BUCKET_NAME ||
      process.env.AWS_S3_BUCKET ||
      ''
    ).trim();

    const r2AccountId = (process.env.R2_ACCOUNT_ID || '').trim();
    const rawEndpoint = (
      process.env.S3_ENDPOINT ||
      process.env.R2_ENDPOINT ||
      process.env.AWS_ENDPOINT_URL ||
      (r2AccountId ? `https://${r2AccountId}.r2.cloudflarestorage.com` : '')
    )
      .trim()
      .replace(/\/+$/, '');

    const endpoint = rawEndpoint
      ? /^https?:\/\//i.test(rawEndpoint)
        ? rawEndpoint
        : `https://${rawEndpoint}`
      : '';

    const isR2 = endpoint.toLowerCase().includes('r2.cloudflarestorage.com');

    const region = (
      process.env.S3_REGION ||
      process.env.AWS_REGION ||
      (isR2 ? 'auto' : DEFAULT_S3_REGION)
    ).trim();

    return {
      accessKeyId,
      secretAccessKey,
      bucket,
      region,
      endpoint,
      isR2
    };
  }

  /**
   * Resolves host, port, protocol, and canonical URI path for either virtual-hosted AWS S3
   * or path-style S3-compatible endpoints (Cloudflare R2, MinIO, etc.).
   */
  static _resolveS3Target({ bucket, key = '', region = DEFAULT_S3_REGION, endpoint = '' }) {
    const encodedKey = encodeS3Key(key);

    if (endpoint) {
      const parsed = new URL(endpoint);
      const basePath = parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/+$/, '');
      const bucketSegment = encodeURIComponent(bucket);
      const pathUrl = encodedKey
        ? `${basePath}/${bucketSegment}/${encodedKey}`
        : `${basePath}/${bucketSegment}`;
      return {
        protocol: parsed.protocol,
        host: parsed.host,
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : parsed.protocol === 'http:' ? 80 : 443,
        pathUrl,
        origin: `${parsed.protocol}//${parsed.host}`
      };
    }

    const host = `${bucket}.s3.${region}.amazonaws.com`;
    const pathUrl = encodedKey ? `/${encodedKey}` : '/';
    return {
      protocol: 'https:',
      host,
      hostname: host,
      port: 443,
      pathUrl,
      origin: `https://${host}`
    };
  }

  /**
   * Upload an evidence audio clip.
   *
   * @param {string} fileName - Destination file name (e.g. uuid.webm)
   * @param {Buffer} fileBuffer - Audio file binary buffer
   * @param {string} mimeType - Audio mime type (e.g. audio/webm)
   * @returns {Promise<string>} Canonical evidence link/reference stored on incident record
   */
  static async uploadEvidence(fileName, fileBuffer, mimeType = 'audio/webm') {
    if (!fileName || !fileBuffer || !fileBuffer.length) {
      throw new Error('Invalid file payload for evidence storage');
    }

    console.log(
      `[STORAGE SERVICE] Storing incident evidence clip: ${fileName} (${mimeType}, ${fileBuffer.length} bytes)`
    );

    // ── 1. Object Storage Upload (Cloudflare R2 or AWS S3) ───────────────────
    if (this.isS3Configured()) {
      const config = this.getS3Config();
      const s3Key = `evidence/${fileName}`;
      const providerLabel = config.isR2
        ? 'Cloudflare R2'
        : config.endpoint
          ? `S3-compatible (${config.endpoint})`
          : `AWS S3 (${config.region})`;

      console.log(`[STORAGE SERVICE] Uploading to ${providerLabel}: s3://${config.bucket}/${s3Key}`);

      // Best-effort idempotent bucket lifecycle rule enforcement (30-day retention on evidence/)
      await this.ensureBucketLifecycleRule(EVIDENCE_RETENTION_DAYS);

      try {
        await this._uploadToS3({
          bucket: config.bucket,
          key: s3Key,
          buffer: fileBuffer,
          mimeType,
          region: config.region,
          endpoint: config.endpoint,
          accessKeyId: config.accessKeyId,
          secretAccessKey: config.secretAccessKey
        });

        const s3Uri = `s3://${config.bucket}/${s3Key}`;
        console.log(`[STORAGE SERVICE] Evidence safely persisted to object storage: ${s3Uri}`);
        return s3Uri;
      } catch (err) {
        if (!isDevelopmentMode()) {
          throw new Error(
            `[STORAGE SERVICE] Object storage upload failed in production (${err.message}). Refusing ephemeral local disk fallback.`
          );
        }
        console.error(
          '[STORAGE SERVICE] Object storage upload failed in development, falling back to local dev vault:',
          err.message
        );
      }
    } else if (!isDevelopmentMode()) {
      throw new Error(
        '[STORAGE SERVICE] Object storage (Cloudflare R2 or AWS S3) is not configured in production. Refusing ephemeral local disk storage that would be lost on restart.'
      );
    }

    // ── 2. Development-Only Encrypted Local Vault Fallback ───────────────────
    // Ephemeral local disks are wiped on Render restarts; this path runs ONLY in NODE_ENV=development.
    if (!fs.existsSync(EVIDENCE_DIR)) {
      fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    }

    // Actively purge expired local recordings (>30 days) instead of leaving an unread metadata file
    this.purgeExpiredLocalEvidence(EVIDENCE_RETENTION_DAYS);

    const encryptionKey = this.getEvidenceEncryptionKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', encryptionKey, iv);
    const encryptedBuffer = Buffer.concat([cipher.update(fileBuffer), cipher.final()]);
    const authTag = cipher.getAuthTag();

    // Store payload: [12-byte IV][16-byte AuthTag][Encrypted data]
    const vaultPayload = Buffer.concat([iv, authTag, encryptedBuffer]);

    const localVaultPath = path.join(EVIDENCE_DIR, `${fileName}.vault`);
    fs.writeFileSync(localVaultPath, vaultPayload);

    const canonicalRef = `evidence://${fileName}`;
    console.log(`[STORAGE SERVICE] Evidence safely stored in development local vault: ${canonicalRef}`);
    return canonicalRef;
  }

  /**
   * Ensures a 30-day object expiration bucket lifecycle rule exists for the `evidence/` prefix
   * via S3 PutBucketLifecycleConfiguration (compatible with both Cloudflare R2 and AWS S3).
   * Runs at most once per bucket per process and degrades gracefully if the API token lacks
   * bucket-admin permissions (e.g., object-only tokens when rule is managed via dashboard/IaC).
   */
  static async ensureBucketLifecycleRule(retentionDays = EVIDENCE_RETENTION_DAYS) {
    if (!this.isS3Configured()) return false;

    const config = this.getS3Config();
    const cacheKey = `${config.endpoint || 'aws'}|${config.bucket}|${retentionDays}`;
    if (ensuredLifecycleBuckets.has(cacheKey)) {
      return true;
    }

    const xmlBody = [
      '<LifecycleConfiguration xmlns="http://s3.amazonaws.com/doc/2006-03-01/">',
      '  <Rule>',
      '    <ID>aria-evidence-30d-retention</ID>',
      '    <Filter>',
      '      <Prefix>evidence/</Prefix>',
      '    </Filter>',
      '    <Status>Enabled</Status>',
      '    <Expiration>',
      `      <Days>${retentionDays}</Days>`,
      '    </Expiration>',
      '  </Rule>',
      '</LifecycleConfiguration>'
    ].join('\n');

    try {
      await this._putBucketLifecycle({
        bucket: config.bucket,
        region: config.region,
        endpoint: config.endpoint,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        xmlBody
      });
      ensuredLifecycleBuckets.add(cacheKey);
      console.log(
        `[STORAGE SERVICE] Confirmed ${retentionDays}-day bucket lifecycle expiration rule on "${config.bucket}" (prefix: evidence/).`
      );
      return true;
    } catch (err) {
      // Cache attempt so we don't spam lifecycle PUTs on every single audio chunk if token is object-scoped
      ensuredLifecycleBuckets.add(cacheKey);
      console.warn(
        `⚠️ [STORAGE SERVICE] Could not auto-apply ${retentionDays}-day bucket lifecycle rule on "${config.bucket}": ${err.message}. Verify the 30-day expiration rule for prefix "evidence/" is active in your R2/S3 bucket settings.`
      );
      return false;
    }
  }

  /**
   * Deletes expired local development vault files (and any legacy .meta.json files)
   * older than retentionDays.
   *
   * @param {number} retentionDays
   * @returns {number} Count of purged files
   */
  static purgeExpiredLocalEvidence(retentionDays = EVIDENCE_RETENTION_DAYS) {
    if (!fs.existsSync(EVIDENCE_DIR)) return 0;

    const cutoffMs = Date.now() - retentionDays * 24 * 60 * 60 * 1000;
    let purgedCount = 0;

    try {
      const entries = fs.readdirSync(EVIDENCE_DIR);
      for (const entry of entries) {
        if (entry === '.gitkeep') continue;
        const fullPath = path.join(EVIDENCE_DIR, entry);
        try {
          const stat = fs.statSync(fullPath);
          if (!stat.isFile()) continue;

          // Remove legacy dead .meta.json files if older or always clean expired files by mtime
          if (stat.mtimeMs < cutoffMs) {
            fs.unlinkSync(fullPath);
            purgedCount++;
          } else if (entry.endsWith('.meta.json')) {
            try {
              const meta = JSON.parse(fs.readFileSync(fullPath, 'utf-8'));
              if (meta?.expiresAt && new Date(meta.expiresAt).getTime() <= Date.now()) {
                fs.unlinkSync(fullPath);
                purgedCount++;
                const companionVault = path.join(EVIDENCE_DIR, `${meta.fileName}.vault`);
                if (meta.fileName && fs.existsSync(companionVault)) {
                  fs.unlinkSync(companionVault);
                  purgedCount++;
                }
              }
            } catch {
              // Ignore malformed legacy metadata files
            }
          }
        } catch {
          // Ignore individual file stat/unlink race errors
        }
      }
    } catch (err) {
      console.warn('[STORAGE SERVICE] Failed during local evidence purge:', err.message);
    }

    if (purgedCount > 0) {
      console.log(`[STORAGE SERVICE] Purged ${purgedCount} expired local evidence file(s) (> ${retentionDays}d).`);
    }
    return purgedCount;
  }

  /**
   * Generates a short-lived signed link for accessing an evidence recording.
   * Never exposes raw public static URLs to the dashboard or clients.
   *
   * @param {string} storedAudioUrl - Canonical reference stored on the incident record
   * @param {number} expiresInSeconds - Link validity TTL (default 15 minutes = 900s)
   * @returns {Promise<string|null>} Signed, time-limited playback URL
   */
  static async getSignedUrl(storedAudioUrl, expiresInSeconds = 900) {
    if (!storedAudioUrl) return null;

    // ── Handle S3 / R2 Canonical Reference (s3://bucket/key) ────────────────
    if (storedAudioUrl.startsWith('s3://') || (this.isS3Configured() && storedAudioUrl.includes('evidence/'))) {
      if (!this.isS3Configured()) {
        console.error(
          `[STORAGE SERVICE] Cannot generate signed URL for ${storedAudioUrl}: object storage credentials are not configured.`
        );
        return null;
      }

      const config = this.getS3Config();
      let targetBucket = config.bucket;
      let key = storedAudioUrl;

      if (key.startsWith(`s3://${config.bucket}/`)) {
        key = key.replace(`s3://${config.bucket}/`, '');
      } else if (key.startsWith('s3://')) {
        const parts = key.replace('s3://', '').split('/');
        targetBucket = parts.shift() || config.bucket;
        key = parts.join('/');
      } else if (key.startsWith('evidence://')) {
        key = `evidence/${key.replace('evidence://', '')}`;
      }

      return this._generateS3PresignedUrl({
        bucket: targetBucket,
        key,
        region: config.region,
        endpoint: config.endpoint,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
        expiresIn: expiresInSeconds
      });
    }

    // ── Handle Local Vault & Legacy Paths ───────────────────────────────────
    let baseFileName = storedAudioUrl;
    if (baseFileName.startsWith('evidence://')) {
      baseFileName = baseFileName.replace('evidence://', '');
    } else if (baseFileName.includes('/')) {
      baseFileName = path.basename(baseFileName);
    }

    const token = jwt.sign(
      {
        file: baseFileName,
        purpose: 'evidence_playback',
        exp: Math.floor(Date.now() / 1000) + expiresInSeconds
      },
      getPlaybackTokenSecret()
    );

    return `/api/evidence/stream?token=${encodeURIComponent(token)}`;
  }

  /**
   * Verifies a signed playback token and returns the decrypted audio stream / buffer.
   *
   * @param {string} token - Signed playback token from query params
   * @returns {{ buffer: Buffer, mimeType: string }} Decrypted audio buffer and mime type
   */
  static verifyAndRetrieveEvidence(token) {
    if (!token) {
      throw new Error('Missing signed evidence token');
    }

    let decoded;
    try {
      decoded = jwt.verify(token, getPlaybackTokenSecret());
    } catch {
      throw new Error('Invalid or expired evidence signed link');
    }

    if (decoded.purpose !== 'evidence_playback' || !decoded.file) {
      throw new Error('Unauthorized evidence access token');
    }

    const fileName = path.basename(decoded.file);
    const vaultPath = path.join(EVIDENCE_DIR, `${fileName}.vault`);
    const plainPath = path.join(EVIDENCE_DIR, fileName);

    let mimeType = 'audio/webm';
    const ext = path.extname(fileName).toLowerCase();
    if (ext === '.wav') mimeType = 'audio/wav';
    else if (ext === '.mp3') mimeType = 'audio/mpeg';
    else if (ext === '.m4a') mimeType = 'audio/mp4';
    else if (ext === '.ogg') mimeType = 'audio/ogg';

    // 1. Try reading from encrypted local vault
    if (fs.existsSync(vaultPath)) {
      const stat = fs.statSync(vaultPath);
      if (Date.now() - stat.mtimeMs > EVIDENCE_RETENTION_MS) {
        try {
          fs.unlinkSync(vaultPath);
        } catch {
          // ignore
        }
        throw new Error('Evidence audio has expired and been purged after 30-day retention');
      }

      const vaultData = fs.readFileSync(vaultPath);
      const iv = vaultData.subarray(0, 12);
      const authTag = vaultData.subarray(12, 28);
      const encrypted = vaultData.subarray(28);

      const encryptionKey = this.getEvidenceEncryptionKey();
      const decipher = crypto.createDecipheriv('aes-256-gcm', encryptionKey, iv);
      decipher.setAuthTag(authTag);
      const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);

      return { buffer: decrypted, mimeType };
    }

    // 2. Fallback to unencrypted local legacy file if exists
    if (fs.existsSync(plainPath)) {
      const stat = fs.statSync(plainPath);
      if (Date.now() - stat.mtimeMs > EVIDENCE_RETENTION_MS) {
        try {
          fs.unlinkSync(plainPath);
        } catch {
          // ignore
        }
        throw new Error('Evidence audio has expired and been purged after 30-day retention');
      }

      const buffer = fs.readFileSync(plainPath);
      return { buffer, mimeType };
    }

    throw new Error('Evidence audio file not found on server');
  }

  /**
   * Permanently deletes an audio evidence object from S3/Cloudflare R2 or local vault.
   * Called when soft-deleted incidents reach their scheduled purge window.
   *
   * @param {string|null} storedAudioUrl
   * @returns {Promise<{ deleted: boolean, provider?: string, skipped?: boolean }>}
   */
  static async deleteEvidence(storedAudioUrl) {
    if (!storedAudioUrl) {
      return { deleted: true, skipped: true };
    }

    if (storedAudioUrl.startsWith('s3://')) {
      if (!this.isS3Configured()) {
        throw new Error(
          `[STORAGE SERVICE] Cannot delete object storage evidence (${storedAudioUrl}): credentials are not configured.`
        );
      }

      const config = this.getS3Config();
      const withoutScheme = storedAudioUrl.slice('s3://'.length);
      const slashIdx = withoutScheme.indexOf('/');
      const targetBucket = slashIdx !== -1 ? withoutScheme.slice(0, slashIdx) : config.bucket;
      const key = slashIdx !== -1 ? withoutScheme.slice(slashIdx + 1) : '';

      if (!key) {
        return { deleted: true, skipped: true };
      }

      await this._deleteFromS3({
        bucket: targetBucket || config.bucket,
        key,
        region: config.region,
        endpoint: config.endpoint,
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey
      });

      console.log(`[STORAGE SERVICE] Permanently deleted object storage evidence: ${storedAudioUrl}`);
      return { deleted: true, provider: config.isR2 ? 'cloudflare-r2' : 's3' };
    }

    let baseFileName = storedAudioUrl;
    if (baseFileName.startsWith('evidence://')) {
      baseFileName = baseFileName.slice('evidence://'.length);
    }
    baseFileName = path.basename(baseFileName);

    const candidates = [
      path.join(EVIDENCE_DIR, `${baseFileName}.vault`),
      path.join(EVIDENCE_DIR, baseFileName),
      path.join(EVIDENCE_DIR, `${baseFileName}.meta.json`)
    ];

    for (const filePath of candidates) {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    }

    console.log(`[STORAGE SERVICE] Permanently deleted local evidence: ${storedAudioUrl}`);
    return { deleted: true, provider: 'local' };
  }

  // ── AWS SigV4 Presigner & S3 / Cloudflare R2 Helpers ─────────────────────

  static _deriveSigningKey(secretAccessKey, dateStamp, region) {
    const kDate = crypto.createHmac('sha256', 'AWS4' + secretAccessKey).update(dateStamp).digest();
    const kRegion = crypto.createHmac('sha256', kDate).update(region).digest();
    const kService = crypto.createHmac('sha256', kRegion).update('s3').digest();
    return crypto.createHmac('sha256', kService).update('aws4_request').digest();
  }

  static _generateS3PresignedUrl({
    bucket,
    key,
    region = DEFAULT_S3_REGION,
    endpoint = '',
    accessKeyId,
    secretAccessKey,
    expiresIn = 900
  }) {
    const target = this._resolveS3Target({ bucket, key, region, endpoint });
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
    const dateStamp = amzDate.substring(0, 8);

    const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
    const canonicalQuerystring = [
      'X-Amz-Algorithm=AWS4-HMAC-SHA256',
      `X-Amz-Credential=${encodeURIComponent(`${accessKeyId}/${credentialScope}`)}`,
      `X-Amz-Date=${amzDate}`,
      `X-Amz-Expires=${expiresIn}`,
      'X-Amz-SignedHeaders=host'
    ]
      .sort()
      .join('&');

    const canonicalRequest = [
      'GET',
      target.pathUrl,
      canonicalQuerystring,
      `host:${target.host}\n`,
      'host',
      'UNSIGNED-PAYLOAD'
    ].join('\n');

    const stringToSign = [
      'AWS4-HMAC-SHA256',
      amzDate,
      credentialScope,
      crypto.createHash('sha256').update(canonicalRequest).digest('hex')
    ].join('\n');

    const signingKey = this._deriveSigningKey(secretAccessKey, dateStamp, region);
    const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

    return `${target.origin}${target.pathUrl}?${canonicalQuerystring}&X-Amz-Signature=${signature}`;
  }

  static _executeSignedRequest({
    method = 'PUT',
    target,
    queryString = '',
    canonicalQueryString = '',
    headers = {},
    bodyBuffer = Buffer.alloc(0),
    region,
    accessKeyId,
    secretAccessKey,
    errorPrefix = 'S3 request',
    allowNotFound = false
  }) {
    return new Promise((resolve, reject) => {
      const now = new Date();
      const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
      const dateStamp = amzDate.substring(0, 8);

      const payloadHash = crypto.createHash('sha256').update(bodyBuffer).digest('hex');
      const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;

      const fullHeaders = {
        Host: target.host,
        'x-amz-content-sha256': payloadHash,
        'x-amz-date': amzDate,
        ...headers
      };
      if (bodyBuffer.length > 0 || method === 'PUT') {
        fullHeaders['Content-Length'] = bodyBuffer.length;
      }

      const signedHeaders = Object.keys(fullHeaders)
        .map((h) => h.toLowerCase())
        .sort()
        .join(';');

      const canonicalHeaders = Object.keys(fullHeaders)
        .sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
        .map((h) => `${h.toLowerCase()}:${String(fullHeaders[h]).trim()}\n`)
        .join('');

      const canonicalRequest = [
        method,
        target.pathUrl,
        canonicalQueryString,
        canonicalHeaders,
        signedHeaders,
        payloadHash
      ].join('\n');

      const stringToSign = [
        'AWS4-HMAC-SHA256',
        amzDate,
        credentialScope,
        crypto.createHash('sha256').update(canonicalRequest).digest('hex')
      ].join('\n');

      const signingKey = this._deriveSigningKey(secretAccessKey, dateStamp, region);
      const signature = crypto.createHmac('sha256', signingKey).update(stringToSign).digest('hex');

      const authorization = `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${credentialScope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
      const transport = target.protocol === 'http:' ? http : https;
      const requestPath = queryString ? `${target.pathUrl}?${queryString}` : target.pathUrl;

      const req = transport.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: requestPath,
          method,
          headers: {
            ...fullHeaders,
            Authorization: authorization
          }
        },
        (res) => {
          if ((res.statusCode >= 200 && res.statusCode < 300) || (allowNotFound && res.statusCode === 404)) {
            res.resume();
            resolve();
          } else {
            let errorBody = '';
            res.on('data', (chunk) => {
              errorBody += chunk;
            });
            res.on('end', () => {
              reject(new Error(`${errorPrefix} failed with status ${res.statusCode}: ${errorBody}`));
            });
          }
        }
      );

      req.on('error', reject);
      if (bodyBuffer.length > 0) {
        req.write(bodyBuffer);
      }
      req.end();
    });
  }

  static _uploadToS3({
    bucket,
    key,
    buffer,
    mimeType,
    region = DEFAULT_S3_REGION,
    endpoint = '',
    accessKeyId,
    secretAccessKey
  }) {
    const target = this._resolveS3Target({ bucket, key, region, endpoint });
    const headers = {
      'Content-Type': mimeType
    };

    // Standard AWS S3 uses SSE-S3 header; Cloudflare R2 encrypts at rest automatically
    if (!endpoint) {
      headers['x-amz-server-side-encryption'] = 'AES256';
    }

    return this._executeSignedRequest({
      method: 'PUT',
      target,
      headers,
      bodyBuffer: buffer,
      region,
      accessKeyId,
      secretAccessKey,
      errorPrefix: 'S3 PUT'
    });
  }

  static _deleteFromS3({
    bucket,
    key,
    region = DEFAULT_S3_REGION,
    endpoint = '',
    accessKeyId,
    secretAccessKey
  }) {
    const target = this._resolveS3Target({ bucket, key, region, endpoint });
    return this._executeSignedRequest({
      method: 'DELETE',
      target,
      region,
      accessKeyId,
      secretAccessKey,
      errorPrefix: 'S3 DELETE',
      allowNotFound: true
    });
  }

  static _putBucketLifecycle({
    bucket,
    region = DEFAULT_S3_REGION,
    endpoint = '',
    accessKeyId,
    secretAccessKey,
    xmlBody
  }) {
    const target = this._resolveS3Target({ bucket, key: '', region, endpoint });
    const bodyBuffer = Buffer.from(xmlBody, 'utf-8');
    const contentMd5 = crypto.createHash('md5').update(bodyBuffer).digest('base64');

    return this._executeSignedRequest({
      method: 'PUT',
      target,
      queryString: 'lifecycle',
      canonicalQueryString: 'lifecycle=',
      headers: {
        'Content-Type': 'application/xml',
        'Content-MD5': contentMd5
      },
      bodyBuffer,
      region,
      accessKeyId,
      secretAccessKey,
      errorPrefix: 'PutBucketLifecycleConfiguration'
    });
  }
}

export default StorageService;
