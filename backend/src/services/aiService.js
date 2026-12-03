import axios from "axios";

const getAIEngineUrl = () => {
    if (process.env.AI_ENGINE_URL && process.env.AI_ENGINE_URL.trim()) {
        return process.env.AI_ENGINE_URL.trim().replace(/\/$/, "");
    }
    return "http://localhost:8000";
};

const AI_ENGINE_URL = getAIEngineUrl();
const DEFAULT_AI_TIMEOUT_MS = 30000;
const DEFAULT_CONCURRENCY_LIMIT = parseInt(process.env.AI_CONCURRENCY_LIMIT, 10) || 3;
const DEFAULT_MAX_QUEUE_SIZE = parseInt(process.env.AI_QUEUE_MAX_SIZE, 10) || 10;

// ── Bounded, Latest-Per-User Request Queue ──────────────────────────────────
export class AIRequestQueue {
    constructor(concurrency = DEFAULT_CONCURRENCY_LIMIT, maxQueueSize = DEFAULT_MAX_QUEUE_SIZE) {
        this.concurrency = Math.max(1, Number(concurrency) || 3);
        this.maxQueueSize = Math.max(1, Number(maxQueueSize) || 10);
        this.running = 0;
        this.queue = [];
        this.droppedCount = 0;
    }

    getStats() {
        return {
            concurrency: this.concurrency,
            maxQueueSize: this.maxQueueSize,
            running: this.running,
            queued: this.queue.length,
            droppedCount: this.droppedCount,
        };
    }

    enqueue(task, options = {}) {
        const userKey = options.userKey !== undefined && options.userKey !== null && options.userKey !== ""
            ? String(options.userKey)
            : null;
        const priority = options.priority === "high" ? "high" : "normal";

        return new Promise((resolve, reject) => {
            // 1. Keep only the newest pending clip per user: drop older pending clips for the same userKey
            if (userKey) {
                for (let i = this.queue.length - 1; i >= 0; i--) {
                    const existing = this.queue[i];
                    if (existing.userKey !== userKey) continue;

                    // Do not let a routine monitoring clip supersede a high-priority explicit SOS
                    if (existing.priority === "high" && priority !== "high") {
                        this.droppedCount++;
                        resolve({ __dropped: true, reason: "superseded_by_high_priority" });
                        return;
                    }

                    this.queue.splice(i, 1);
                    this.droppedCount++;
                    existing.resolve({ __dropped: true, reason: "superseded_by_newer_clip" });
                }
            }

            // 2. Enforce strict queue size cap so stale silence never builds up an unbounded backlog
            while (this.queue.length >= this.maxQueueSize) {
                const evictIdx = this.queue.findIndex((item) => item.priority !== "high");
                if (evictIdx !== -1) {
                    const [evicted] = this.queue.splice(evictIdx, 1);
                    this.droppedCount++;
                    evicted.resolve({ __dropped: true, reason: "queue_capacity_evicted" });
                } else if (priority !== "high") {
                    this.droppedCount++;
                    resolve({ __dropped: true, reason: "queue_full" });
                    return;
                } else {
                    const evicted = this.queue.shift();
                    this.droppedCount++;
                    evicted.resolve({ __dropped: true, reason: "queue_capacity_evicted" });
                }
            }

            const entry = { task, resolve, reject, userKey, priority };

            if (priority === "high") {
                let insertAt = 0;
                while (insertAt < this.queue.length && this.queue[insertAt].priority === "high") {
                    insertAt++;
                }
                this.queue.splice(insertAt, 0, entry);
            } else {
                this.queue.push(entry);
            }

            this.processNext();
        });
    }

    processNext() {
        while (this.running < this.concurrency && this.queue.length > 0) {
            const { task, resolve, reject } = this.queue.shift();
            this.running++;

            Promise.resolve()
                .then(() => task())
                .then(resolve)
                .catch(reject)
                .finally(() => {
                    this.running--;
                    this.processNext();
                });
        }
    }
}

const aiRequestQueue = new AIRequestQueue(DEFAULT_CONCURRENCY_LIMIT, DEFAULT_MAX_QUEUE_SIZE);

export class AIService {
    static getQueueStats() {
        return aiRequestQueue.getStats();
    }

    static async analyzeAudioIncident({
        fileBuffer,
        fileName,
        latitude,
        longitude,
        isIsolated = false,
        motionAnomaly = false,
        timestamp = null,
        language = null,
        sessionId = null,
        userId = null,
        priority = "normal",
        timeoutMs = DEFAULT_AI_TIMEOUT_MS,
    }) {
        console.log(`[AI SERVICE INTEGRATOR] Dispatching audio to AI Engine: ${fileName}`);

        try {
            const formData = new FormData();

            const audioBlob = new Blob([fileBuffer], {
                type: "audio/wav",
            });

            formData.append("file", audioBlob, fileName);
            formData.append("latitude", String(latitude || 0.0));
            formData.append("longitude", String(longitude || 0.0));
            formData.append("is_isolated", String(isIsolated));
            formData.append("motion_anomaly", String(motionAnomaly));
            formData.append("timestamp", timestamp || new Date().toISOString());

            if (language) {
                formData.append("language", language);
            }

            console.log("[N6] Language sent to AI engine:", language || "AUTO-DETECT");

            if (sessionId) {
                formData.append("session_id", sessionId);
            }

            const userKey = userId ? String(userId) : (sessionId ? String(sessionId) : null);

            const res = await aiRequestQueue.enqueue(
                () =>
                    axios.post(`${AI_ENGINE_URL}/analyze`, formData, {
                        headers: {
                            "Content-Type": "multipart/form-data",
                            "X-Internal-Secret": process.env.AI_ENGINE_SECRET,
                        },
                        timeout: timeoutMs,
                    }),
                { userKey, priority }
            );

            if (res && res.__dropped) {
                console.log(`[AI SERVICE INTEGRATOR] Dropped queued clip (${fileName}): ${res.reason}`);
                return {
                    available: false,
                    audioStatus: res.reason,
                    superseded: true,
                    distress: false,
                    confidence: 0,
                    transcript: "",
                    detectedLanguage: null,
                    languageConfidence: null,
                    riskScore: null,
                    message: "Audio chunk superseded or dropped due to queue capacity.",
                };
            }

            console.log("[N6] Detected language:", res.data.detected_language ?? "Unavailable");

            console.log("[N6] Language detection confidence:", res.data.language_confidence ?? "Unavailable");

            return {
                available: true,
                status: res.data.status || "OK",
                audioStatus: res.data.audio_status || res.data.status || "OK",
                distress: res.data.distress,
                confidence: res.data.confidence,
                transcript: res.data.transcript,

                // Automatic language detection information
                detectedLanguage: res.data.detected_language ?? null,
                languageConfidence: res.data.language_confidence ?? null,

                riskScore: res.data.risk_score ?? res.data.riskScore ?? 0,
                threatLevel: res.data.threat_level || res.data.threatLevel || "SAFE",
                baseline: res.data.baseline ?? null,
                calibrationStatus: res.data.calibration_status || "unavailable",
            };
        } catch (err) {
            console.warn(`[AI SERVICE INTEGRATOR] AI analysis unavailable: ${err.message}`);

            return {
                available: false,
                distress: false,
                confidence: 0,
                transcript: "",
                detectedLanguage: null,
                languageConfidence: null,
                riskScore: null,
                message: "AI analysis unavailable. Automatic audio detection is not running.",
            };
        }
    }

    static async resetSession(sessionId) {
        try {
            const formData = new FormData();

            if (sessionId) {
                formData.append("session_id", sessionId);
            }

            await axios.post(`${AI_ENGINE_URL}/session/reset`, formData, {
                headers: {
                    "X-Internal-Secret": process.env.AI_ENGINE_SECRET,
                },
                timeout: 5000,
            });

            console.log(`[AI SERVICE INTEGRATOR] Calibration reset for session: ${sessionId || "all"}`);
        } catch (err) {
            console.warn(`[AI SERVICE INTEGRATOR] Could not reset session calibration: ${err.message}`);
        }
    }

    static async checkHealth() {
        try {
            const response = await axios.get(`${AI_ENGINE_URL}/health`, {timeout: 5000});

            return {
                status: response.data?.status === "ONLINE" ? "ONLINE" : "DEGRADED",
            };
        } catch (err) {
            return {status: "OFFLINE"};
        }
    }
}

export default AIService;
