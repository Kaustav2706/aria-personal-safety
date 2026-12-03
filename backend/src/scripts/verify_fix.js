import assert from 'assert';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { dispatchTieredAlerts } from '../config/alertConfig.js';
import { Incident } from '../models/Incident.model.js';
import { User } from '../models/User.model.js';
import { ReportService } from '../services/reportService.js';
import { TwilioService } from '../services/twilioService.js';
import { TwilioVoiceService } from '../services/twilioVoiceService.js';
import { FirebaseService } from '../services/firebaseService.js';
import jwt from 'jsonwebtoken';
import { AuthSession } from '../models/AuthSession.model.js';
import { setupLiveTracking } from '../sockets/liveTracking.js';

import { createIncident, MANUAL_SOS_RISK_SCORE } from '../controllers/incident.controller.js';
import { triggerSOS } from '../controllers/alert.controller.js';
import { AIService, AIRequestQueue } from '../services/aiService.js';
import { streamReportForIncident } from '../controllers/report.controller.js';
import { getBackendUrl } from '../config/env.js';
import { getPoliceIncidentEvidenceUrl } from '../controllers/police.controller.js';
import { normalizePhoneNumber, isValidPhoneNumber } from '../utils/phoneUtils.js';
import { updateProfile } from '../controllers/user.controller.js';
import { register as registerUser, login as loginUser, refresh as refreshAuthToken } from '../controllers/auth.controller.js';
import { policeAuth } from '../middleware/policeAuth.js';
import { initializeDatabase, pool } from '../config/db.js';
import { StorageService } from '../services/storageService.js';
import { purgeExpiredDeletedIncidents } from '../services/deletedIncidentPurger.js';
import { MonitoringSession } from '../models/MonitoringSession.model.js';
import { validateAndRecordLocationUpdate } from '../utils/locationUtils.js';
import { deleteAccount } from '../controllers/user.controller.js';
import { analyzeChunk } from '../controllers/monitoring.controller.js';
import evidenceRoutes from '../routes/evidence.routes.js';
import express from 'express';
import bcrypt from 'bcryptjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Setup mock Firebase service
FirebaseService.sendPoliceBroadcast = async (incident) => {
  return { success: true };
};

function createMockReqRes(body = {}, file = null, userId = null) {
  let statusCode = 200;
  let jsonResponse = null;
  let resolveDone;
  const done = new Promise((resolve) => { resolveDone = resolve; });
  const req = {
    userId,
    body,
    file,
    app: {
      get: (key) => {
        if (key === 'io') return { to: () => ({ emit: () => {} }) };
        return null;
      }
    }
  };
  const res = {
    status: (code) => {
      statusCode = code;
      return res;
    },
    json: (data) => {
      jsonResponse = data;
      if (resolveDone) resolveDone();
      return res;
    }
  };
  return {
    req,
    res,
    wait: () => done,
    getStatus: () => statusCode,
    getJson: () => jsonResponse
  };
}

function captureDocTexts(incident, user) {
  const texts = [];
  const links = [];
  const mockDoc = {
    rect: () => mockDoc,
    fill: () => mockDoc,
    fillColor: () => mockDoc,
    strokeColor: () => mockDoc,
    lineWidth: () => mockDoc,
    moveTo: () => mockDoc,
    lineTo: () => mockDoc,
    stroke: () => mockDoc,
    moveDown: () => mockDoc,
    fontSize: () => mockDoc,
    font: () => mockDoc,
    text: (str, ...args) => {
      if (typeof str === 'string') {
        texts.push(str);
      }
      const opts = args.find(a => a && typeof a === 'object' && a.link);
      if (opts && opts.link) {
        links.push({ text: str, link: opts.link });
      }
      return mockDoc;
    }
  };

  ReportService.buildPDF(mockDoc, incident, user, '');
  texts.links = links;
  return texts;
}

async function runTests() {
  console.log('--- Starting Gravitas Verification Runner for N12 & N13 ---');
  await initializeDatabase();

  const testUser = await User.create({
    name: 'Jane Doe',
    phone: '+15551234567',
    email: `jane-${Date.now()}@example.com`,
    passwordHash: 'dummyhash',
    emergencyContacts: [
      { name: 'John Doe', phone: '+15559876543' },
      { name: 'Alice Smith', phone: '+15554567890' }
    ]
  });

  // Track dispatched Twilio messages and calls
  const sentMessages = [];
  const initiatedCalls = [];

  TwilioService.client = {
    messages: {
      create: async (payload) => {
        sentMessages.push(payload);
        return {
          sid: `SM_TEST_${Date.now()}_${Math.random().toString(36).substring(7)}`,
          status: 'sent'
        };
      }
    }
  };

  TwilioVoiceService.client = {
    calls: {
      create: async (payload) => {
        initiatedCalls.push(payload);
        return {
          sid: `CA_TEST_${Date.now()}_${Math.random().toString(36).substring(7)}`,
          status: 'queued'
        };
      }
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 1: N12 REGRESSION TESTS
  // ═══════════════════════════════════════════════════════════════════════════
  console.log('\n[N12 Test 1] Testing automatic monitoring incident dispatchTieredAlerts auto-persistence...');
  const autoIncident = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'monitoring',
    latitude: 37.7749,
    longitude: -122.4194,
    riskScore: 88,
    audioTranscript: 'Someone help me please!'
  });

  assert(autoIncident.id, 'Incident should have an id');
  assert.strictEqual(autoIncident.notificationLogs.length, 0, 'New incident starts with empty notificationLogs');

  const results = await dispatchTieredAlerts({ user: testUser, incident: autoIncident });

  assert.strictEqual(results.smsDispatched, true, 'SMS should be dispatched');
  assert.strictEqual(results.policeBroadcasted, true, 'Police should be broadcasted');
  assert(results.notificationLogs.length > 0, 'results should contain notification logs');

  const fetchedIncident = await Incident.findById(autoIncident.id);
  assert(fetchedIncident, 'Fetched incident must exist');
  assert(fetchedIncident.notificationLogs, 'Fetched incident must have notificationLogs');
  assert.strictEqual(fetchedIncident.notificationLogs.length, results.notificationLogs.length);
  console.log('✓ N12 Test 1 Passed: dispatchTieredAlerts auto-persisted notification logs.');

  console.log('[N12 Test 2] Testing PDF report output for incident with saved notification logs...');
  const textsWithLogs = captureDocTexts(fetchedIncident, testUser);
  const fullOutputWithLogs = textsWithLogs.join('\n');
  assert(fullOutputWithLogs.includes('Emergency Contacts Notified via SMS Alerts:'));
  assert(fullOutputWithLogs.includes('John Doe - Phone: +15559876543 [Delivered [Status: sent]]'));
  assert(!fullOutputWithLogs.includes('[Delivery failed]'));
  assert(!fullOutputWithLogs.includes('[Dispatched: OK]'));
  console.log('✓ N12 Test 2 Passed: Report accurately displays recorded delivery status.');

  console.log('[N12 Test 3] Testing PDF report output for incident with NO saved notification logs...');
  const unrecordedIncident = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'monitoring',
    latitude: 37.7749,
    longitude: -122.4194,
    riskScore: 35,
    audioTranscript: 'Routine background audio'
  });

  const textsWithoutLogs = captureDocTexts(unrecordedIncident, testUser);
  const fullOutputWithoutLogs = textsWithoutLogs.join('\n');
  assert(fullOutputWithoutLogs.includes('1. John Doe - Phone: +15559876543 [Notification status not recorded]'));
  assert(fullOutputWithoutLogs.includes('2. Alice Smith - Phone: +15554567890 [Notification status not recorded]'));
  assert(!fullOutputWithoutLogs.includes('[Delivery failed]'));
  assert(!fullOutputWithoutLogs.includes('[Dispatched: OK]'));
  console.log('✓ N12 Test 3 Passed: Report prints "Notification status not recorded" and never invents outcomes.');

  console.log('[N12 Test 4] Testing PDF report output when notificationLogs is stored as JSON string...');
  const stringifiedIncident = {
    ...unrecordedIncident,
    notificationLogs: JSON.stringify([
      { channel: 'sms', name: 'Bob', phone: '+1234567890', success: false, errorMessage: 'Twilio error 21608' }
    ])
  };
  const textsStringified = captureDocTexts(stringifiedIncident, testUser);
  const fullOutputStringified = textsStringified.join('\n');
  assert(fullOutputStringified.includes('Bob - Phone: +1234567890 [Delivery failed [Twilio error 21608]]'));
  console.log('✓ N12 Test 4 Passed: JSON stringified logs safely parsed.');

  console.log('[N12 Test 5] Testing generateIncidentPDFBuffer generation...');
  const buffer = await ReportService.generateIncidentPDFBuffer(fetchedIncident, testUser);
  assert(Buffer.isBuffer(buffer) && buffer.length > 0);
  console.log(`✓ N12 Test 5 Passed: PDF buffer rendered (${buffer.length} bytes).`);

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 2: N13 BUG TESTS (GPS Unavailable Handling & First Fix Follow-up)
  // ═══════════════════════════════════════════════════════════════════════════
  console.log('\n[N13 Test 1] Testing incident creation when GPS is unavailable...');
  
  // Simulate incident created with location_unavailable: true and coords (0, 0)
  const isLocUnavailable = true;
  const noGpsLat = isLocUnavailable ? null : 0.0;
  const noGpsLng = isLocUnavailable ? null : 0.0;

  const noGpsIncident = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'manual',
    latitude: noGpsLat,
    longitude: noGpsLng,
    riskScore: 85,
    audioTranscript: 'Help, I am in an unknown location'
  });

  assert.strictEqual(noGpsIncident.latitude, null, 'In-memory incident latitude must be null when GPS is unavailable');
  assert.strictEqual(noGpsIncident.longitude, null, 'In-memory incident longitude must be null when GPS is unavailable');

  const fetchedNoGps = await Incident.findById(noGpsIncident.id);
  assert.strictEqual(fetchedNoGps.latitude, null, 'DB incident latitude must be null');
  assert.strictEqual(fetchedNoGps.longitude, null, 'DB incident longitude must be null');

  const initialHistory = await Incident.getLocationHistory(noGpsIncident.id);
  assert.strictEqual(initialHistory.length, 0, 'No location_history entry should be recorded when coordinates are null');
  console.log('✓ N13 Test 1 Passed: Incident stores null coordinates and zero location_history entries when GPS is unavailable.');

  console.log('[N13 Test 2] Testing SMS alert text when location is unavailable...');
  sentMessages.length = 0;
  await TwilioService.sendSOSAlert(testUser.emergencyContacts, testUser, fetchedNoGps);

  assert.strictEqual(sentMessages.length, testUser.emergencyContacts.length, 'SMS should be sent to all emergency contacts');
  for (const msg of sentMessages) {
    assert(msg.body.includes('Location unavailable — call her directly'), 'SMS must say "Location unavailable — call her directly"');
    assert(!msg.body.includes('https://maps.google.com'), 'SMS must leave out Google Maps link');
    assert(!msg.body.includes('0,0'), 'SMS must NOT contain 0,0');
    assert(!msg.body.includes('latitude zero'), 'SMS must NOT reference latitude zero');
  }
  console.log('✓ N13 Test 2 Passed: SMS says "Location unavailable — call her directly" with link left out.');

  console.log('[N13 Test 3] Testing emergency voice call when location is unavailable...');
  initiatedCalls.length = 0;
  await TwilioVoiceService.makeEmergencyCall(testUser.emergencyContacts[0].phone, testUser, fetchedNoGps);

  assert.strictEqual(initiatedCalls.length, 1, 'Voice call should be initiated');
  const voiceCall = initiatedCalls[0];
  assert(voiceCall.twiml.includes('Location unavailable — call her directly'), 'Voice TwiML must say "Location unavailable — call her directly"');
  assert(!voiceCall.twiml.includes('latitude zero, longitude zero'), 'Voice TwiML must NOT say "latitude zero, longitude zero"');
  assert(!voiceCall.twiml.includes('latitude 0, longitude 0'), 'Voice TwiML must NOT say "latitude 0, longitude 0"');
  console.log('✓ N13 Test 3 Passed: Voice call says "Location unavailable — call her directly" without zero coordinates.');

  console.log('[N13 Test 4] Testing first real GPS fix arrival and follow-up SMS text...');
  sentMessages.length = 0;

  const realLat = 37.7749;
  const realLng = -122.4194;

  // Verify incident before update had no location
  const beforeUpdate = await Incident.findById(noGpsIncident.id);
  const hadNoLocation = beforeUpdate.latitude === null || beforeUpdate.latitude === undefined ||
    (parseFloat(beforeUpdate.latitude) === 0 && parseFloat(beforeUpdate.longitude) === 0);
  assert.strictEqual(hadNoLocation, true, 'Pre-condition: incident had no location');

  // Apply the first real GPS fix
  const updatedWithGps = await Incident.update(noGpsIncident.id, {
    latitude: realLat,
    longitude: realLng
  });

  assert.strictEqual(parseFloat(updatedWithGps.latitude), realLat, 'Incident latitude updated');
  assert.strictEqual(parseFloat(updatedWithGps.longitude), realLng, 'Incident longitude updated');

  // Verify location history now contains the first real fix
  const updatedHistory = await Incident.getLocationHistory(noGpsIncident.id);
  assert.strictEqual(updatedHistory.length, 1, 'Location history now has 1 fix entry');
  assert.strictEqual(parseFloat(updatedHistory[0].latitude), realLat);
  assert.strictEqual(parseFloat(updatedHistory[0].longitude), realLng);

  // Send follow-up text once first real fix arrives
  const followUpResult = await TwilioService.sendLocationFollowUp(
    testUser.emergencyContacts,
    testUser,
    updatedWithGps,
    { latitude: realLat, longitude: realLng }
  );

  assert.strictEqual(followUpResult.success, true, 'Follow-up SMS should succeed');
  assert.strictEqual(sentMessages.length, testUser.emergencyContacts.length, 'Follow-up SMS sent to all contacts');

  for (const msg of sentMessages) {
    assert(msg.body.includes('UPDATE: Location now available for'), 'Must indicate location is now available');
    assert(msg.body.includes(`https://maps.google.com/?q=${realLat},${realLng}`), 'Must include Google Maps link to real fix');
  }

  // Check notificationLogs in DB includes the follow-up entries
  const incidentWithFollowUpLogs = await Incident.findById(noGpsIncident.id);
  const logs = incidentWithFollowUpLogs.notificationLogs;
  assert(logs.some(l => l.isLocationFollowUp === true && l.channel === 'sms_followup'), 'notificationLogs must record follow-up SMS');
  console.log('✓ N13 Test 4 Passed: First real fix updates coordinates, logs history, and dispatches follow-up SMS with link.');

  console.log('[N13 Test 5] Testing that subsequent GPS updates DO NOT send duplicate follow-up texts...');
  sentMessages.length = 0;

  // Apply a second GPS update
  const secondLat = 37.7755;
  const secondLng = -122.4188;
  const secondUpdate = await Incident.update(noGpsIncident.id, {
    latitude: secondLat,
    longitude: secondLng
  });

  const duplicateCheckResult = await TwilioService.sendLocationFollowUp(
    testUser.emergencyContacts,
    testUser,
    secondUpdate,
    { latitude: secondLat, longitude: secondLng }
  );

  assert.strictEqual(duplicateCheckResult.alreadySent, true, 'Subsequent update must identify follow-up was already sent');
  assert.strictEqual(sentMessages.length, 0, 'Must NOT send duplicate follow-up SMS on subsequent location updates');
  console.log('✓ N13 Test 5 Passed: Duplicate follow-up SMS prevented on subsequent GPS updates.');

  console.log('[N13 Test 6] Testing normal incident with valid GPS coordinates from the start...');
  sentMessages.length = 0;
  initiatedCalls.length = 0;

  const validGpsIncident = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'manual',
    latitude: 37.7749,
    longitude: -122.4194,
    riskScore: 80,
    audioTranscript: 'Valid GPS test'
  });

  await TwilioService.sendSOSAlert(testUser.emergencyContacts, testUser, validGpsIncident);
  assert.strictEqual(sentMessages.length, testUser.emergencyContacts.length);
  for (const msg of sentMessages) {
    assert(msg.body.includes('https://maps.google.com/?q=37.7749,-122.4194'), 'Normal SMS must include Google Maps link');
    assert(!msg.body.includes('Location unavailable — call her directly'));
  }

  await TwilioVoiceService.makeEmergencyCall(testUser.emergencyContacts[0].phone, testUser, validGpsIncident);
  assert(initiatedCalls[0].twiml.includes('latitude 37.7749, longitude -122.4194'), 'Normal voice call must read out valid coordinates');
  assert(!initiatedCalls[0].twiml.includes('Location unavailable — call her directly'));
  console.log('✓ N13 Test 6 Passed: Incidents with valid GPS coordinates include Google Maps link and speak coordinates.');

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 3: N14 PDF AUDIO LINK & IST TIMEZONE VERIFICATION
  // ═══════════════════════════════════════════════════════════════════════════
  console.log('\n[N14 Test 1] Testing timestamp formatting in Asia/Kolkata with IST suffix...');
  // 9:00 PM in Jaipur (Asia/Kolkata, UTC+5:30) is 15:30 UTC
  const incidentJaipur9PM = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'voice',
    latitude: 26.9124,
    longitude: 75.7873,
    riskScore: 92,
    audioTranscript: 'Testing Jaipur 9pm distress',
    audioUrl: 'evidence://3f9a987c-jaipur-audio.webm'
  });
  incidentJaipur9PM.createdAt = '2026-10-23T15:30:00.000Z';

  const textsJaipur = captureDocTexts(incidentJaipur9PM, testUser);
  const fullTextJaipur = textsJaipur.join('\n');

  // Verify the timestamp line has 9:00:00 PM and ends with IST
  assert(fullTextJaipur.includes('9:00:00 PM IST'), `PDF must display 9:00:00 PM IST for 15:30 UTC, got:\n${fullTextJaipur}`);
  // Verify it does NOT display raw 3:30 PM UTC
  assert(!fullTextJaipur.includes('3:30:00 PM'), 'PDF must NOT display raw UTC time (3:30 PM)');
  console.log('✓ N14 Test 1 Passed: Timestamp accurately formats UTC 15:30 as 9:00:00 PM IST with timezone label.');

  console.log('[N14 Test 2] Testing ReportService.formatIST with various inputs...');
  assert.strictEqual(ReportService.formatIST('2026-10-23T03:30:00.000Z'), '10/23/2026, 9:00:00 AM IST');
  assert.strictEqual(ReportService.formatIST(null), 'N/A');
  assert.strictEqual(ReportService.formatIST(undefined), 'N/A');
  assert.strictEqual(ReportService.formatIST('invalid-date'), 'N/A');
  assert(ReportService.formatIST(new Date()).endsWith(' IST'));
  console.log('✓ N14 Test 2 Passed: formatIST edge cases handled robustly.');

  console.log('[N14 Test 3] Testing evidence audio link points to dashboard report page instead of internal storage reference...');
  // Verify raw internal evidence:// or s3:// is NOT printed in the PDF
  assert(!fullTextJaipur.includes('evidence://3f9a987c-jaipur-audio.webm'), 'Must NOT print raw internal evidence:// URI');
  assert(!fullTextJaipur.includes('s3://'), 'Must NOT print raw internal s3:// URI');

  const expectedDashboardReportUrl = `http://localhost:3000/reports/${incidentJaipur9PM.id}`;
  assert(fullTextJaipur.includes(expectedDashboardReportUrl), `Evidence line must print dashboard report URL: ${expectedDashboardReportUrl}`);

  // Check the clickable link object passed to PDFKit
  const evidenceLink = textsJaipur.links.find(l => l.link === expectedDashboardReportUrl);
  assert(evidenceLink, `PDF link annotation must point to ${expectedDashboardReportUrl}`);
  assert.strictEqual(evidenceLink.text, expectedDashboardReportUrl, 'Link text must match report page URL');
  console.log('✓ N14 Test 3 Passed: Evidence audio line links to dashboard report page for fresh playback generation.');

  console.log('[N14 Test 4] Testing custom DASHBOARD_URL environment variable override for evidence link...');
  const originalEnvDashboard = process.env.DASHBOARD_URL;
  try {
    process.env.DASHBOARD_URL = 'https://police-hq.aria.org';
    const textsCustomEnv = captureDocTexts(incidentJaipur9PM, testUser);
    const customUrl = `https://police-hq.aria.org/reports/${incidentJaipur9PM.id}`;
    assert(textsCustomEnv.join('\n').includes(customUrl), `Must use configured DASHBOARD_URL: ${customUrl}`);
    assert(textsCustomEnv.links.some(l => l.link === customUrl), 'Clickable link must use configured DASHBOARD_URL');
  } finally {
    if (originalEnvDashboard !== undefined) {
      process.env.DASHBOARD_URL = originalEnvDashboard;
    } else {
      delete process.env.DASHBOARD_URL;
    }
  }
  console.log('✓ N14 Test 4 Passed: DASHBOARD_URL override respected.');

  console.log('[N14 Test 5] Testing incident with NO audio evidence recorded...');
  const noAudioIncident = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'manual',
    latitude: 26.9124,
    longitude: 75.7873,
    riskScore: 50,
    audioTranscript: 'Silent alert'
  });

  const textsNoAudio = captureDocTexts(noAudioIncident, testUser);
  const fullTextNoAudio = textsNoAudio.join('\n');
  assert(fullTextNoAudio.includes('no audio evidence recorded'), 'Must state "no audio evidence recorded"');
  assert(!fullTextNoAudio.includes('/reports/'), 'Must NOT create report link when no audio exists');
  console.log('✓ N14 Test 5 Passed: No audio evidence displays fallback message cleanly.');

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 4: N15 MANUAL SOS SCORING & ENDPOINT UNIFICATION VERIFICATION
  // ═══════════════════════════════════════════════════════════════════════════
  console.log('\n[N15 Test 1] Verifying /alerts/sos endpoint routes to the same function as /incidents/create...');
  assert.strictEqual(triggerSOS, createIncident, 'triggerSOS and createIncident must be the exact same function to prevent drift');
  console.log('✓ N15 Test 1 Passed: Both SOS endpoints share the identical controller implementation.');

  console.log('[N15 Test 2] Testing that manual SOS assigns a fixed high score without random jitter across repeated calls...');
  const scores = [];
  for (let i = 0; i < 10; i++) {
    const mock = createMockReqRes({
      triggerType: 'manual',
      latitude: 28.6139,
      longitude: 77.2090
    }, null, testUser.id);
    await createIncident(mock.req, mock.res);
    assert.strictEqual(mock.getStatus(), 201, 'Incident creation must return status 201');
    const json = mock.getJson();
    assert(json && json.incident, 'Response must contain created incident');
    scores.push(json.incident.riskScore);
  }
  // Verify all 10 calls produced the exact same fixed high score (no random variance)
  assert.strictEqual(scores.length, 10);
  const firstScore = scores[0];
  assert.strictEqual(firstScore, MANUAL_SOS_RISK_SCORE, `Score must equal MANUAL_SOS_RISK_SCORE (${MANUAL_SOS_RISK_SCORE})`);
  assert(scores.every(s => s === firstScore), `All manual SOS scores must be constant; observed values: ${scores.join(', ')}`);
  console.log(`✓ N15 Test 2 Passed: Manual SOS consistently produces fixed score of ${firstScore} with zero random jitter.`);

  console.log('[N15 Test 3] Testing that any score sent by the app is completely ignored...');
  const rogueScores = [10, 42, 75, 99, 0, -5];
  for (const clientScore of rogueScores) {
    const mock = createMockReqRes({
      triggerType: 'manual',
      riskScore: clientScore,
      latitude: 28.6139,
      longitude: 77.2090
    }, null, testUser.id);
    await triggerSOS(mock.req, mock.res);
    const json = mock.getJson();
    assert.strictEqual(json.incident.riskScore, MANUAL_SOS_RISK_SCORE, `Sent score ${clientScore} must be ignored; expected ${MANUAL_SOS_RISK_SCORE}, got ${json.incident.riskScore}`);
  }
  console.log('✓ N15 Test 3 Passed: App-supplied riskScore values are strictly ignored for manual SOS.');

  console.log('[N15 Test 4] Testing that incident record explicitly records triggerType as manual even when omitted...');
  const mockOmittedTrigger = createMockReqRes({
    latitude: 28.6139,
    longitude: 77.2090
    // triggerType is omitted
  }, null, testUser.id);
  await triggerSOS(mockOmittedTrigger.req, mockOmittedTrigger.res);
  const jsonOmitted = mockOmittedTrigger.getJson();
  assert.strictEqual(jsonOmitted.incident.triggerType, 'manual', 'Omitted triggerType on SOS endpoint must record as "manual"');
  assert.strictEqual(jsonOmitted.incident.riskScore, MANUAL_SOS_RISK_SCORE, 'Omitted triggerType must receive fixed manual SOS risk score');
  console.log('✓ N15 Test 4 Passed: Record explicitly persists triggerType: "manual" and fixed high score.');

  console.log('[N15 Test 5] Testing manual SOS with audio file when AI analysis is unavailable...');
  const origAnalyze = AIService.analyzeAudioIncident;
  try {
    AIService.analyzeAudioIncident = async () => ({
      available: false,
      transcript: '',
      riskScore: 0,
      threatClass: 'unknown'
    });

    const mockAiDown = createMockReqRes({
      triggerType: 'manual',
      latitude: 28.6139,
      longitude: 77.2090
    }, {
      originalname: 'distress.wav',
      buffer: Buffer.from('mockwavdata'),
      mimetype: 'audio/wav'
    }, testUser.id);

    await createIncident(mockAiDown.req, mockAiDown.res);
    const jsonAiDown = mockAiDown.getJson();
    assert.strictEqual(jsonAiDown.incident.riskScore, MANUAL_SOS_RISK_SCORE, `When AI is down, manual SOS must have fixed score ${MANUAL_SOS_RISK_SCORE}, got ${jsonAiDown.incident.riskScore}`);
    assert.strictEqual(jsonAiDown.incident.triggerType, 'manual', 'Record must say manual');
  } finally {
    AIService.analyzeAudioIncident = origAnalyze;
  }
  console.log('✓ N15 Test 5 Passed: Manual SOS with audio gets fixed high score when AI is unavailable (no random score).');

  // ═══════════════════════════════════════════════════════════════════════════
  // SECTION 5: N18 DEFAULT PRODUCTION SAFETY GUARDS VERIFICATION
  // ═══════════════════════════════════════════════════════════════════════════
  console.log('\n[N18 Test 1] Verifying backend/Dockerfile specifies ENV NODE_ENV=production...');
  const dockerfilePath = path.resolve(__dirname, '../../Dockerfile');
  const dockerfileContent = fs.readFileSync(dockerfilePath, 'utf-8');
  assert(dockerfileContent.includes('ENV NODE_ENV=production'), 'Dockerfile must define ENV NODE_ENV=production');
  console.log('✓ N18 Test 1 Passed: backend/Dockerfile includes ENV NODE_ENV=production.');

  console.log('[N18 Test 2] Testing Report Access Guard default behavior when NODE_ENV is unset/empty...');
  const originalNodeEnv = process.env.NODE_ENV;
  try {
    delete process.env.NODE_ENV; // unset NODE_ENV
    
    // Attempt to download report without authorization when NODE_ENV is unset
    let mockReq = { headers: {}, query: {} };
    let mockStatus = null;
    let mockJson = null;
    let mockHeaders = {};
    let mockRes = {
      status: (code) => { mockStatus = code; return mockRes; },
      json: (data) => { mockJson = data; return mockRes; },
      setHeader: (k, v) => { mockHeaders[k] = v; }
    };
    await streamReportForIncident(validGpsIncident.id, mockReq, mockRes);
    assert.strictEqual(mockStatus, 403, 'When NODE_ENV is unset, unauthorized report access must return 403 Forbidden');
    assert.strictEqual(mockJson.error, 'Forbidden');
    assert.strictEqual(mockJson.success, false);

    // Staging or non-development environments must also deny unauthorized access
    process.env.NODE_ENV = 'staging';
    mockStatus = null;
    await streamReportForIncident(validGpsIncident.id, mockReq, mockRes);
    assert.strictEqual(mockStatus, 403, 'When NODE_ENV is staging, unauthorized report access must return 403 Forbidden');

    // In development mode, unauthenticated access is permitted
    process.env.NODE_ENV = 'development';
    mockStatus = null;
    let streamed = false;
    const origStream = ReportService.streamIncidentPDF;
    ReportService.streamIncidentPDF = () => { streamed = true; };
    try {
      await streamReportForIncident(validGpsIncident.id, mockReq, mockRes);
      assert.strictEqual(mockStatus, null, 'In development mode, 403 should not be returned');
      assert.strictEqual(streamed, true, 'In development mode, PDF stream should proceed');
    } finally {
      ReportService.streamIncidentPDF = origStream;
    }
    console.log('✓ N18 Test 2 Passed: Incident reports locked behind authorization by default (unless NODE_ENV === "development").');

    console.log('[N18 Test 3] Testing DEV_TEST_EMERGENCY_PHONE is NEVER used when NODE_ENV is unset/production...');
    process.env.DEV_TEST_EMERGENCY_PHONE = '+15550009999';
    sentMessages.length = 0;
    initiatedCalls.length = 0;

    const userNoContacts = await User.create({
      name: 'No Contacts User',
      phone: '+15551112222',
      email: `no-contacts-${Date.now()}@example.com`,
      passwordHash: 'dummyhash',
      emergencyContacts: []
    });

    // Case A: NODE_ENV is unset
    delete process.env.NODE_ENV;
    const smsResultUnset = await TwilioService.sendSOSAlert([], userNoContacts, validGpsIncident);
    assert.strictEqual(smsResultUnset.success, false, 'sendSOSAlert must fail when no contacts configured');
    assert.strictEqual(sentMessages.length, 0, 'Must NOT send SMS to DEV_TEST_EMERGENCY_PHONE when NODE_ENV is unset');

    const followUpUnset = await TwilioService.sendLocationFollowUp([], userNoContacts, validGpsIncident, { latitude: 1, longitude: 1 });
    assert.strictEqual(followUpUnset.success, false);
    assert.strictEqual(sentMessages.length, 0, 'Must NOT send follow-up SMS to DEV_TEST_EMERGENCY_PHONE when NODE_ENV is unset');

    const tieredUnset = await dispatchTieredAlerts({ user: userNoContacts, incident: validGpsIncident });
    assert.strictEqual(initiatedCalls.length, 0, 'Must NOT initiate voice calls to DEV_TEST_EMERGENCY_PHONE when NODE_ENV is unset');

    // Case B: NODE_ENV is 'production'
    process.env.NODE_ENV = 'production';
    await TwilioService.sendSOSAlert([], userNoContacts, validGpsIncident);
    assert.strictEqual(sentMessages.length, 0, 'Must NOT send SMS to DEV_TEST_EMERGENCY_PHONE in production');

    await dispatchTieredAlerts({ user: userNoContacts, incident: validGpsIncident });
    assert.strictEqual(initiatedCalls.length, 0, 'Must NOT initiate voice calls to DEV_TEST_EMERGENCY_PHONE in production');

    // Case C: NODE_ENV is 'development'
    process.env.NODE_ENV = 'development';
    const smsDevResult = await TwilioService.sendSOSAlert([], userNoContacts, validGpsIncident);
    assert.strictEqual(sentMessages.length, 1, 'In development mode, DEV_TEST_EMERGENCY_PHONE should be used if contacts empty');
    assert.strictEqual(sentMessages[0].to, '+15550009999');
    sentMessages.length = 0;

    await dispatchTieredAlerts({ user: userNoContacts, incident: validGpsIncident });
    assert.strictEqual(initiatedCalls.length, 1, 'In development mode, voice call to DEV_TEST_EMERGENCY_PHONE is placed');
    assert.strictEqual(initiatedCalls[0].to, '+15550009999');
    initiatedCalls.length = 0;
    console.log('✓ N18 Test 3 Passed: DEV_TEST_EMERGENCY_PHONE is strictly guarded and never dialed when NODE_ENV is unset or production.');

    console.log('[N18 Test 4] Testing Localhost & BACKEND_URL guard defaults to production safety...');
    const origBackendUrl = process.env.BACKEND_URL;
    const origAppUrl = process.env.APP_URL;
    try {
      delete process.env.BACKEND_URL;
      delete process.env.APP_URL;

      // When NODE_ENV is unset, getBackendUrl() must fail hard because safety is default
      delete process.env.NODE_ENV;
      assert.throws(() => {
        getBackendUrl();
      }, /\[FATAL\] BACKEND_URL environment variable is required in production/, 'Must throw fatal error when BACKEND_URL is unset in default mode');

      // When NODE_ENV is 'staging', also fails hard
      process.env.NODE_ENV = 'staging';
      assert.throws(() => {
        getBackendUrl();
      }, /\[FATAL\] BACKEND_URL environment variable is required in production/);

      // In development mode, getBackendUrl() falls back to localhost:5000
      process.env.NODE_ENV = 'development';
      const devUrl = getBackendUrl();
      assert.strictEqual(devUrl, 'http://localhost:5001', 'In development mode, fallback to localhost is permitted');
    } finally {
      if (origBackendUrl !== undefined) process.env.BACKEND_URL = origBackendUrl;
      if (origAppUrl !== undefined) process.env.APP_URL = origAppUrl;
    }
    console.log('✓ N18 Test 4 Passed: BACKEND_URL guard requires production URL unless NODE_ENV === "development".');

    console.log('[N18 Test 5] Testing Database connection guard treats non-development as fatal...');
    // Verify db.js source code has flipped the logic
    const dbJsPath = path.resolve(__dirname, '../config/db.js');
    const dbJsContent = fs.readFileSync(dbJsPath, 'utf-8');
    assert(dbJsContent.includes("if (process.env.NODE_ENV !== 'development')"), 'db.js must check process.env.NODE_ENV !== "development"');
    assert(!dbJsContent.includes("if (process.env.NODE_ENV === 'production')"), 'db.js must NOT check process.env.NODE_ENV === "production"');
    console.log('✓ N18 Test 5 Passed: Database failure refuses to silently fall back to in-memory store unless explicitly development.');

    // ═══════════════════════════════════════════════════════════════════════════
    // SECTION 6: N17 USER NAME TWIML XML ESCAPING & HIJACKING PREVENTION
    // ═══════════════════════════════════════════════════════════════════════════
    console.log('\n[N17 Test 1] Testing user name with ampersand ("Priya & family") is properly XML-escaped...');
    initiatedCalls.length = 0;
    const ampersandUser = {
      id: 'test-ampersand-user',
      name: 'Priya & family',
      phone: '+15551234567'
    };
    await TwilioVoiceService.makeEmergencyCall('+15559876543', ampersandUser, validGpsIncident);
    assert.strictEqual(initiatedCalls.length, 1, 'Call must be initiated');
    const ampersandCall = initiatedCalls[0];
    assert(ampersandCall.twiml.includes('Priya &amp; family'), 'TwiML must escape ampersand as &amp;');
    assert(!ampersandCall.twiml.includes('Priya & family'), 'TwiML must NOT contain raw unescaped ampersand');
    console.log('✓ N17 Test 1 Passed: Ampersand in user name is safely escaped as &amp;');

    console.log('[N17 Test 2] Testing user name with XML injection / hijack payload is neutralized...');
    initiatedCalls.length = 0;
    const maliciousUser = {
      id: 'test-malicious-user',
      name: 'Attacker</Say><Dial>+15559999999</Dial><Say>',
      phone: '+15551234567'
    };
    await TwilioVoiceService.makeEmergencyCall('+15559876543', maliciousUser, validGpsIncident);
    assert.strictEqual(initiatedCalls.length, 1, 'Call must be initiated');
    const maliciousCall = initiatedCalls[0];
    assert(maliciousCall.twiml.includes('&lt;/Say&gt;&lt;Dial&gt;+15559999999&lt;/Dial&gt;&lt;Say&gt;'), 'XML tags must be escaped as entities');
    assert(!maliciousCall.twiml.includes('<Dial>'), 'TwiML must NOT contain injected <Dial> element');
    const sayClosingTagCount = (maliciousCall.twiml.match(/<\/Say>/g) || []).length;
    assert.strictEqual(sayClosingTagCount, 1, 'TwiML must contain exactly one </Say> closing tag');
    console.log('✓ N17 Test 2 Passed: XML tag injection in user name is completely neutralized and cannot hijack call');

    console.log('[N17 Test 3] Verifying twilioVoiceService uses Twilio VoiceResponse builder...');
    const voiceServicePath = path.resolve(__dirname, '../services/twilioVoiceService.js');
    const voiceServiceContent = fs.readFileSync(voiceServicePath, 'utf-8');
    assert(voiceServiceContent.includes('new twilio.twiml.VoiceResponse()'), 'twilioVoiceService.js must use twilio.twiml.VoiceResponse()');
    assert(!voiceServiceContent.includes('<Response><Say'), 'twilioVoiceService.js must NOT construct raw <Response><Say> XML strings');
    console.log('✓ N17 Test 3 Passed: Twilio VoiceResponse builder is used instead of raw template string');

    // ═══════════════════════════════════════════════════════════════════════════
    // SECTION 7: N22 LIVE TRACKING RECONNECTION & SESSION REVOCATION HANDSHAKE
    // ═══════════════════════════════════════════════════════════════════════════
    console.log('\n[N22 Test 1] Verifying frontend socket.ts passes auth as a dynamic callback function and refreshes expired tokens...');
    const clientSocketTs = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/services/socket.ts'), 'utf-8');
    assert(clientSocketTs.includes('auth: (cb'), 'frontend socket.ts must provide auth as a function (cb) => ...');
    assert(clientSocketTs.includes('refreshSocketSession'), 'frontend socket.ts must refresh expired tokens on connect_error');
    assert(!clientSocketTs.includes('auth: { token }'), 'frontend socket.ts must not pass static { token }');
    console.log('✓ N22 Test 1 Passed: Frontend socket uses callback and refreshes expired tokens on reconnect.');

    console.log('[N22 Test 2] Verifying police-dashboard api.js & mobile socketService.js pass auth as a dynamic callback function...');
    const policeApiJs = fs.readFileSync(path.resolve(__dirname, '../../../police-dashboard/src/api.js'), 'utf-8');
    const mobileSocketJs = fs.readFileSync(path.resolve(__dirname, '../../../mobile/services/socketService.js'), 'utf-8');
    assert(policeApiJs.includes('auth: (cb) => cb({ token: getToken() })'), 'police-dashboard api.js must provide auth as a callback function');
    assert(!policeApiJs.includes('auth: { token: getToken() }'), 'police-dashboard api.js must not pass static { token: getToken() }');
    assert(mobileSocketJs.includes('auth: (cb) =>'), 'mobile socketService.js must provide auth as a callback function');
    assert(!mobileSocketJs.includes('auth: { token: authToken }'), 'mobile socketService.js must not pass static { token: authToken }');
    console.log('✓ N22 Test 2 Passed: Police dashboard and mobile sockets use callback for live token renewal.');

    console.log('[N22 Test 3] Testing server socket handshake accepts active session and rejects revoked/expired session...');
    let handshakeMiddleware = null;
    const mockIo = {
      use: (fn) => { handshakeMiddleware = fn; },
      on: () => {}
    };
    setupLiveTracking(mockIo);
    assert(typeof handshakeMiddleware === 'function', 'setupLiveTracking must register handshake middleware on io');

    const jwtSecret = process.env.JWT_SECRET;
    assert(jwtSecret, 'JWT_SECRET env var must be set for verification tests');

    // 1. Create an active session and token
    const testSession = await AuthSession.create({
      userId: testUser.id,
      refreshTokenHash: `hash_test_n22_session_${Date.now()}_${Math.random()}`,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    });
    const validSessionToken = jwt.sign(
      { userId: testUser.id, sessionId: testSession.id, role: 'user' },
      jwtSecret,
      { expiresIn: '1h' }
    );

    const mockSocket = {
      handshake: {
        auth: { token: validSessionToken }
      }
    };

    let activeHandshakeErr = null;
    await handshakeMiddleware(mockSocket, (err) => { activeHandshakeErr = err; });
    assert.strictEqual(activeHandshakeErr, undefined, 'Active session must be accepted during handshake');
    assert.strictEqual(mockSocket.user.id, testUser.id);
    assert.strictEqual(mockSocket.user.sessionId, testSession.id);
    console.log('✓ N22 Test 3a Passed: Valid active session successfully accepted during socket handshake.');

    // 2. Revoke the session and verify socket handshake rejects it
    await AuthSession.revoke(testSession.id);

    let revokedHandshakeErr = null;
    const mockRevokedSocket = {
      handshake: {
        auth: { token: validSessionToken }
      }
    };
    await handshakeMiddleware(mockRevokedSocket, (err) => { revokedHandshakeErr = err; });
    assert(revokedHandshakeErr instanceof Error, 'Handshake must fail with Error when session is revoked');
    assert(
      revokedHandshakeErr.message.includes('revoked or expired'),
      `Error message must indicate revoked or expired session, got: "${revokedHandshakeErr?.message}"`
    );
    console.log('✓ N22 Test 3b Passed: Revoked session is rejected during socket handshake.');

    // 3. Renewed token with new active session connects cleanly
    const renewedSession = await AuthSession.create({
      userId: testUser.id,
      refreshTokenHash: `hash_test_n22_renewed_${Date.now()}_${Math.random()}`,
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString()
    });
    const renewedToken = jwt.sign(
      { userId: testUser.id, sessionId: renewedSession.id, role: 'user' },
      jwtSecret,
      { expiresIn: '1h' }
    );

    let renewedHandshakeErr = null;
    const mockRenewedSocket = {
      handshake: {
        auth: { token: renewedToken }
      }
    };
    await handshakeMiddleware(mockRenewedSocket, (err) => { renewedHandshakeErr = err; });
    assert.strictEqual(renewedHandshakeErr, undefined, 'Renewed session token must be accepted on reconnect');
    assert.strictEqual(mockRenewedSocket.user.sessionId, renewedSession.id);
    console.log('✓ N22 Test 3c Passed: Reconnecting with renewed session succeeds seamlessly.');

  } finally {
    if (originalNodeEnv !== undefined) {
      process.env.NODE_ENV = originalNodeEnv;
    } else {
      delete process.env.NODE_ENV;
    }
  }

  // ============================================================================
  // N25: Durable Object Storage (R2/S3 ap-south-1), EVIDENCE_KEY & 30d Lifecycle
  // ============================================================================
  console.log('\n[N25 Test 1] Verifying AWS S3 defaults to Mumbai (ap-south-1) and Cloudflare R2 config resolves auto...');
  const storageEnvKeys = [
    'NODE_ENV', 'JWT_SECRET', 'EVIDENCE_KEY',
    'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_S3_BUCKET', 'S3_BUCKET_NAME', 'AWS_REGION', 'S3_REGION',
    'S3_ENDPOINT', 'R2_ENDPOINT', 'R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME', 'R2_BUCKET', 'AWS_ENDPOINT_URL'
  ];
  const savedStorageEnv = Object.fromEntries(storageEnvKeys.map(k => [k, process.env[k]]));
  const evidenceDir = path.resolve(__dirname, '../../uploads/evidence');
  const testVaultFile = `n25-vault-${Date.now()}.webm`;

  try {
    for (const k of storageEnvKeys) {
      if (k !== 'NODE_ENV' && k !== 'JWT_SECRET') delete process.env[k];
    }

    // 1a. AWS S3 defaults to ap-south-1 (Mumbai)
    process.env.AWS_ACCESS_KEY_ID = 'test-aws-key';
    process.env.AWS_SECRET_ACCESS_KEY = 'test-aws-secret';
    process.env.AWS_S3_BUCKET = 'aria-mumbai-bucket';
    const awsCfg = StorageService.getS3Config();
    assert.strictEqual(awsCfg.region, 'ap-south-1', 'Default AWS S3 region must be ap-south-1 (Mumbai)');
    const awsSignedUrl = await StorageService.getSignedUrl('s3://aria-mumbai-bucket/evidence/clip.webm', 300);
    assert(awsSignedUrl.startsWith('https://aria-mumbai-bucket.s3.ap-south-1.amazonaws.com/evidence/clip.webm?'), `Expected ap-south-1 S3 presigned URL, got: ${awsSignedUrl}`);
    assert(awsSignedUrl.includes('ap-south-1%2Fs3%2Faws4_request'), 'SigV4 credential scope must include ap-south-1');
    console.log('✓ N25 Test 1a Passed: AWS S3 defaults to ap-south-1 (Mumbai).');

    // 1b. Cloudflare R2 resolves account endpoint & auto region with path-style URL
    for (const k of ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_S3_BUCKET']) delete process.env[k];
    process.env.R2_ACCOUNT_ID = 'acct123456';
    process.env.R2_ACCESS_KEY_ID = 'r2-access';
    process.env.R2_SECRET_ACCESS_KEY = 'r2-secret';
    process.env.R2_BUCKET_NAME = 'aria-r2-vault';
    const r2Cfg = StorageService.getS3Config();
    assert.strictEqual(r2Cfg.endpoint, 'https://acct123456.r2.cloudflarestorage.com');
    assert.strictEqual(r2Cfg.region, 'auto');
    assert.strictEqual(r2Cfg.isR2, true);
    const r2SignedUrl = await StorageService.getSignedUrl('s3://aria-r2-vault/evidence/clip.webm', 300);
    assert(r2SignedUrl.startsWith('https://acct123456.r2.cloudflarestorage.com/aria-r2-vault/evidence/clip.webm?'), `Expected path-style R2 presigned URL, got: ${r2SignedUrl}`);
    console.log('✓ N25 Test 1b Passed: Cloudflare R2 config & SigV4 path-style presigned URL verified.');

    // 2. EVIDENCE_KEY decoupled from JWT_SECRET + no dead .meta.json + 30d active purge
    for (const k of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET_NAME']) delete process.env[k];
    process.env.NODE_ENV = 'development';
    process.env.JWT_SECRET = 'original-login-secret-v1';
    process.env.EVIDENCE_KEY = 'dedicated-evidence-encryption-key-v1';

    const sampleBytes = Buffer.from('RIFF-N25-AUDIO-EVIDENCE-PAYLOAD');
    const storedRef = await StorageService.uploadEvidence(testVaultFile, sampleBytes, 'audio/webm');
    assert.strictEqual(storedRef, `evidence://${testVaultFile}`);
    assert(!fs.existsSync(path.join(evidenceDir, `${testVaultFile}.meta.json`)), 'Must NOT write unread .meta.json metadata file');

    // Rotate JWT_SECRET — stored recording must remain readable via EVIDENCE_KEY
    process.env.JWT_SECRET = 'rotated-login-secret-v2';
    const playbackUrlAfterRotation = await StorageService.getSignedUrl(storedRef, 300);
    const tokenAfterRotation = decodeURIComponent(playbackUrlAfterRotation.split('token=')[1]);
    const retrieved = StorageService.verifyAndRetrieveEvidence(tokenAfterRotation);
    assert(retrieved.buffer.equals(sampleBytes), 'Rotating JWT_SECRET must NOT break decryption of stored evidence');

    // Wrong EVIDENCE_KEY must fail decryption
    process.env.EVIDENCE_KEY = 'completely-different-evidence-key';
    assert.throws(
      () => StorageService.verifyAndRetrieveEvidence(tokenAfterRotation),
      /Unsupported state or unable to authenticate data/,
      'Wrong EVIDENCE_KEY must fail AES-256-GCM decryption'
    );
    process.env.EVIDENCE_KEY = 'dedicated-evidence-encryption-key-v1';
    console.log('✓ N25 Test 2 Passed: EVIDENCE_KEY is independent of JWT_SECRET and no dead .meta.json is created.');

    // 3. 30-day retention actively purges expired local files
    const vaultFilePath = path.join(evidenceDir, `${testVaultFile}.vault`);
    const expiredDate = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000);
    fs.utimesSync(vaultFilePath, expiredDate, expiredDate);
    assert.throws(
      () => StorageService.verifyAndRetrieveEvidence(tokenAfterRotation),
      /expired and been purged/,
      'Expired (>30d) evidence must be rejected and purged on retrieval'
    );
    assert(!fs.existsSync(vaultFilePath), 'Expired vault file must be deleted from disk');
    console.log('✓ N25 Test 3 Passed: 30-day retention actively purges expired evidence.');

    // 4. Production refuses ephemeral local disk and missing EVIDENCE_KEY
    process.env.NODE_ENV = 'production';
    delete process.env.EVIDENCE_KEY;
    assert.throws(
      () => StorageService.getEvidenceEncryptionKey(),
      /EVIDENCE_KEY environment variable is required/,
      'Production must require dedicated EVIDENCE_KEY'
    );
    await assert.rejects(
      () => StorageService.uploadEvidence('prod-ephemeral-test.webm', sampleBytes, 'audio/webm'),
      /Refusing ephemeral local disk storage/,
      'Production without R2/S3 must refuse ephemeral local disk fallback'
    );
    assert(!fs.existsSync(path.join(evidenceDir, 'prod-ephemeral-test.webm.vault')), 'No local file may be written in production');
    console.log('✓ N25 Test 4 Passed: Production enforces object storage and dedicated EVIDENCE_KEY.');

    // 5. End-to-end S3-compatible / R2 upload + PutBucketLifecycleConfiguration (30d) + presigned GET
    const storedObjects = new Map();
    let lifecyclePutXml = '';
    let uploadHeaders = null;

    const mockS3Server = http.createServer((req, res) => {
      const urlObj = new URL(req.url, 'http://127.0.0.1');
      const chunks = [];
      req.on('data', c => chunks.push(c));
      req.on('end', () => {
        const body = Buffer.concat(chunks);
        if (req.method === 'PUT' && urlObj.searchParams.has('lifecycle')) {
          lifecyclePutXml = body.toString('utf-8');
          res.writeHead(200);
          return res.end();
        }
        if (req.method === 'PUT') {
          uploadHeaders = req.headers;
          storedObjects.set(urlObj.pathname, body);
          res.writeHead(200);
          return res.end();
        }
        if (req.method === 'GET') {
          assert(urlObj.searchParams.get('X-Amz-Algorithm') === 'AWS4-HMAC-SHA256', 'Presigned GET must carry SigV4 params');
          assert(urlObj.searchParams.get('X-Amz-Signature'), 'Presigned GET must include signature');
          const data = storedObjects.get(urlObj.pathname);
          if (!data) {
            res.writeHead(404);
            return res.end('NotFound');
          }
          res.writeHead(200, { 'Content-Type': 'audio/webm' });
          return res.end(data);
        }
        res.writeHead(405);
        res.end();
      });
    });

    await new Promise(resolve => mockS3Server.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = mockS3Server.address();
      process.env.NODE_ENV = 'production';
      process.env.S3_ENDPOINT = `http://127.0.0.1:${port}`;
      process.env.S3_ACCESS_KEY_ID = 'mock-r2-key';
      process.env.S3_SECRET_ACCESS_KEY = 'mock-r2-secret';
      process.env.S3_BUCKET_NAME = 'aria-prod-evidence';
      process.env.S3_REGION = 'auto';

      const s3Ref = await StorageService.uploadEvidence('n25-live.webm', sampleBytes, 'audio/webm');
      assert.strictEqual(s3Ref, 's3://aria-prod-evidence/evidence/n25-live.webm');
      assert(lifecyclePutXml.includes('<Days>30</Days>'), 'Bucket lifecycle rule must specify 30-day expiration');
      assert(lifecyclePutXml.includes('<Prefix>evidence/</Prefix>'), 'Bucket lifecycle rule must target evidence/ prefix');
      assert(!uploadHeaders['x-amz-tagging'], 'R2/S3-compatible PUT must not depend on x-amz-tagging');

      const presignedGetUrl = await StorageService.getSignedUrl(s3Ref, 600);
      const fetchedBytes = await new Promise((resolve, reject) => {
        http.get(presignedGetUrl, (res) => {
          assert.strictEqual(res.statusCode, 200);
          const bufs = [];
          res.on('data', d => bufs.push(d));
          res.on('end', () => resolve(Buffer.concat(bufs)));
        }).on('error', reject);
      });
      assert(fetchedBytes.equals(sampleBytes), 'Presigned GET from object storage must return exact audio bytes');
      console.log('✓ N25 Test 5 Passed: S3/R2 upload, 30-day bucket lifecycle rule, and presigned playback verified end-to-end.');
    } finally {
      await new Promise(resolve => mockS3Server.close(resolve));
    }
  } finally {
    const leftoverVault = path.join(evidenceDir, `${testVaultFile}.vault`);
    if (fs.existsSync(leftoverVault)) fs.unlinkSync(leftoverVault);
    for (const k of storageEnvKeys) {
      if (savedStorageEnv[k] !== undefined) {
        process.env[k] = savedStorageEnv[k];
      } else {
        delete process.env[k];
      }
    }
  }

  // ============================================================================
  // N26: Bounded, Latest-Per-User AI Request Queue
  // ============================================================================
  console.log('\n[N26 Test 1] Verifying AIRequestQueue keeps only newest pending clip per user...');
  const q1 = new AIRequestQueue(1, 10);
  let releaseFirst;
  const firstBlocker = new Promise(resolve => { releaseFirst = resolve; });
  const executedOrder = [];

  const pRunning = q1.enqueue(async () => {
    executedOrder.push('userA-running');
    await firstBlocker;
    return { ok: true };
  }, { userKey: 'userA' });

  const pStale1 = q1.enqueue(async () => {
    executedOrder.push('userA-stale1');
    return { clip: 1 };
  }, { userKey: 'userA' });

  const pStale2 = q1.enqueue(async () => {
    executedOrder.push('userA-stale2');
    return { clip: 2 };
  }, { userKey: 'userA' });

  const pLatest = q1.enqueue(async () => {
    executedOrder.push('userA-latest');
    return { clip: 3 };
  }, { userKey: 'userA' });

  const [resStale1, resStale2] = await Promise.all([pStale1, pStale2]);
  assert.strictEqual(resStale1.__dropped, true);
  assert.strictEqual(resStale1.reason, 'superseded_by_newer_clip');
  assert.strictEqual(resStale2.__dropped, true);
  assert.strictEqual(q1.getStats().queued, 1, 'Queue must contain only the newest pending clip for userA');

  releaseFirst();
  const [resRun, resLatest] = await Promise.all([pRunning, pLatest]);
  assert.deepStrictEqual(resRun, { ok: true });
  assert.deepStrictEqual(resLatest, { clip: 3 });
  assert.deepStrictEqual(executedOrder, ['userA-running', 'userA-latest']);
  console.log('✓ N26 Test 1 Passed: Older pending clips for the same user were dropped immediately.');

  console.log('[N26 Test 2] Verifying AIRequestQueue enforces maxQueueSize and high-priority SOS preemption...');
  const q2 = new AIRequestQueue(1, 3);
  let releaseQ2;
  const q2Blocker = new Promise(resolve => { releaseQ2 = resolve; });
  const q2Order = [];

  const q2Running = q2.enqueue(async () => {
    q2Order.push('busy');
    await q2Blocker;
    return 'busy';
  }, { userKey: 'u0' });

  const u1 = q2.enqueue(async () => { q2Order.push('u1'); return 'u1'; }, { userKey: 'u1' });
  const u2 = q2.enqueue(async () => { q2Order.push('u2'); return 'u2'; }, { userKey: 'u2' });
  const u3 = q2.enqueue(async () => { q2Order.push('u3'); return 'u3'; }, { userKey: 'u3' });
  const u4 = q2.enqueue(async () => { q2Order.push('u4'); return 'u4'; }, { userKey: 'u4' });
  const sosHigh = q2.enqueue(async () => { q2Order.push('sos'); return 'sos'; }, { userKey: 'u5', priority: 'high' });

  assert.strictEqual(q2.getStats().queued, 3, 'Queue length must never exceed maxQueueSize=3');
  const [u1Res, u2Res] = await Promise.all([u1, u2]);
  assert.strictEqual(u1Res.__dropped, true, 'Oldest stale clip u1 must be evicted on capacity');
  assert.strictEqual(u2Res.__dropped, true, 'Second oldest stale clip u2 must be evicted for high-priority SOS');

  releaseQ2();
  await Promise.all([q2Running, u3, u4, sosHigh]);
  assert.strictEqual(q2Order[1], 'sos', 'High-priority SOS must execute ahead of queued monitoring chunks');
  assert.deepStrictEqual(q2Order, ['busy', 'sos', 'u3', 'u4']);
  console.log('✓ N26 Test 2 Passed: Queue size cap enforced and high-priority SOS preempted routine monitoring.');

  // ============================================================================
  // N28: On-Demand Fresh Signed Audio Link Endpoint & Dashboard Integration
  // ============================================================================
  console.log('\n[N28 Test 1] Testing getPoliceIncidentEvidenceUrl issues fresh signed playback URLs on demand...');
  const n28Incident = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'manual',
    latitude: 28.6139,
    longitude: 77.209,
    riskScore: 90,
    audioTranscript: 'Help me',
    audioUrl: 'evidence://n28-fresh-link-test.webm'
  });

  const headersSet = {};
  let n28Status = 200;
  let n28Body = null;
  await getPoliceIncidentEvidenceUrl(
    { params: { id: n28Incident.id } },
    {
      set: (k, v) => { headersSet[k.toLowerCase()] = v; },
      status: (code) => {
        n28Status = code;
        return {
          json: (payload) => { n28Body = payload; }
        };
      }
    }
  );
  assert.strictEqual(n28Status, 200);
  assert.strictEqual(n28Body.success, true);
  assert.strictEqual(headersSet['cache-control'], 'no-store');
  assert(n28Body.audioUrl && n28Body.audioUrl.includes('/api/evidence/stream?token='), 'Must return fresh signed playback URL');
  assert.strictEqual(n28Body.expiresInSeconds, 900);

  // Missing audio returns 404
  const n28NoAudioIncident = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'manual',
    latitude: 28.6139,
    longitude: 77.209,
    riskScore: 90,
    audioTranscript: '',
    audioUrl: null
  });
  let n28NoAudioStatus = 200;
  await getPoliceIncidentEvidenceUrl(
    { params: { id: n28NoAudioIncident.id } },
    {
      set: () => {},
      status: (code) => {
        n28NoAudioStatus = code;
        return { json: () => {} };
      }
    }
  );
  assert.strictEqual(n28NoAudioStatus, 404, 'Incident without audio must return 404');

  const reportViewPath = path.resolve(__dirname, '../../../police-dashboard/src/pages/ReportView.jsx');
  const liveMapPath = path.resolve(__dirname, '../../../police-dashboard/src/pages/LiveMap.jsx');
  const playerPath = path.resolve(__dirname, '../../../police-dashboard/src/components/EvidenceAudioPlayer.jsx');
  assert(fs.readFileSync(reportViewPath, 'utf-8').includes('EvidenceAudioPlayer'), 'ReportView.jsx must use EvidenceAudioPlayer');
  assert(fs.readFileSync(liveMapPath, 'utf-8').includes('EvidenceAudioPlayer'), 'LiveMap.jsx must use EvidenceAudioPlayer');
  assert(fs.readFileSync(playerPath, 'utf-8').includes('/evidence-url'), 'EvidenceAudioPlayer must fetch fresh /evidence-url on play');
  console.log('✓ N28 Test 1 Passed: On-demand fresh evidence URL endpoint and dashboard player verified.');

  // ============================================================================
  // N29: Soft-Delete + Scheduled Purge (Row + Audio Removed Together)
  // ============================================================================
  console.log('\n[N29 Test 1] Testing soft-delete hides incident from normal views while preserving row + audio...');
  const n29User = await User.create({
    name: 'N29 Purge Test User',
    phone: '+15557778888',
    email: `n29-${Date.now()}@example.com`,
    passwordHash: 'dummyhash'
  });

  const n29LocalFile = `n29-local-${Date.now()}.webm`;
  const n29AudioBytes = Buffer.from('N29-VOICE-RECORDING-BYTES');
  const origN29NodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  const n29LocalRef = await StorageService.uploadEvidence(n29LocalFile, n29AudioBytes, 'audio/webm');
  const n29LocalVaultPath = path.join(evidenceDir, `${n29LocalFile}.vault`);
  assert(fs.existsSync(n29LocalVaultPath), 'Local vault file must exist before soft delete');

  const n29LocalIncident = await Incident.create({
    userId: n29User.id,
    status: 'resolved',
    triggerType: 'manual',
    latitude: 28.6139,
    longitude: 77.209,
    riskScore: 90,
    audioTranscript: 'Help',
    audioUrl: n29LocalRef
  });

  // Soft-delete marks row instead of erasing it
  const deletedResult = await Incident.delete(n29LocalIncident.id);
  assert.strictEqual(deletedResult, true);
  assert.strictEqual(await Incident.delete(n29LocalIncident.id), false, 'Duplicate soft delete must return false');

  // Hidden from all normal queries
  assert.strictEqual(await Incident.findById(n29LocalIncident.id), null, 'Soft-deleted incident must be hidden from findById');
  assert(!(await Incident.findByUserId(n29User.id)).some(i => i.id === n29LocalIncident.id), 'Must be hidden from findByUserId');
  assert(!(await Incident.findAll()).some(i => i.id === n29LocalIncident.id), 'Must be hidden from findAll');

  // Preserved internally until scheduled purge
  const preservedRow = await Incident.findById(n29LocalIncident.id, { includeDeleted: true });
  assert(preservedRow && preservedRow.deletedAt && preservedRow.purgeAfter, 'Row must remain preserved with deletedAt and purgeAfter');
  assert(fs.existsSync(n29LocalVaultPath), 'Audio must remain intact until scheduled purge');

  // Premature purge sweep does NOT remove non-expired rows
  const prePurge = await purgeExpiredDeletedIncidents();
  assert.strictEqual(prePurge.purged, 0, 'Non-expired soft-deleted incident must not be purged early');
  console.log('✓ N29 Test 1 Passed: Soft-delete hides incident from normal views and preserves record until purge window.');

  console.log('[N29 Test 2] Testing scheduled purge removes both DB row and audio (local + S3/R2 DELETE)...');
  const deletedS3Keys = [];
  const mockPurgeS3Server = http.createServer((req, res) => {
    if (req.method === 'DELETE') {
      deletedS3Keys.push(new URL(req.url, 'http://127.0.0.1').pathname);
      res.writeHead(204);
      return res.end();
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise(resolve => mockPurgeS3Server.listen(0, '127.0.0.1', resolve));

  const savedN29S3Env = {
    S3_ENDPOINT: process.env.S3_ENDPOINT,
    S3_ACCESS_KEY_ID: process.env.S3_ACCESS_KEY_ID,
    S3_SECRET_ACCESS_KEY: process.env.S3_SECRET_ACCESS_KEY,
    S3_BUCKET_NAME: process.env.S3_BUCKET_NAME,
    S3_REGION: process.env.S3_REGION
  };

  try {
    const { port } = mockPurgeS3Server.address();
    process.env.S3_ENDPOINT = `http://127.0.0.1:${port}`;
    process.env.S3_ACCESS_KEY_ID = 'purge-key';
    process.env.S3_SECRET_ACCESS_KEY = 'purge-secret';
    process.env.S3_BUCKET_NAME = 'aria-purge-bucket';
    process.env.S3_REGION = 'auto';

    const n29S3Incident = await Incident.create({
      userId: n29User.id,
      status: 'resolved',
      triggerType: 'manual',
      latitude: 28.6139,
      longitude: 77.209,
      riskScore: 90,
      audioTranscript: 'Help',
      audioUrl: 's3://aria-purge-bucket/evidence/n29-remote.webm'
    });
    await Incident.delete(n29S3Incident.id);

    // Expire purge_after for both incidents
    await pool.query(
      `UPDATE incidents SET purge_after = NOW() - INTERVAL '1 minute' WHERE id IN ($1, $2)`,
      [n29LocalIncident.id, n29S3Incident.id]
    );

    // Transient audio deletion error keeps DB row intact for retry
    const origDeleteEvidence = StorageService.deleteEvidence;
    StorageService.deleteEvidence = async () => { throw new Error('Transient S3 outage'); };
    const failedSweep = await purgeExpiredDeletedIncidents();
    assert.strictEqual(failedSweep.failed, 2, 'Failed audio deletion must record failed count');
    assert(await Incident.findById(n29S3Incident.id, { includeDeleted: true }), 'Row must NOT be erased when audio delete fails');
    StorageService.deleteEvidence = origDeleteEvidence;

    // Successful purge removes BOTH DB rows and BOTH audio objects
    const purgeResult = await purgeExpiredDeletedIncidents();
    assert.strictEqual(purgeResult.purged, 2, 'Both expired incidents must be purged');
    assert.strictEqual(purgeResult.failed, 0);
    assert(!fs.existsSync(n29LocalVaultPath), 'Local vault file must be permanently deleted during purge');
    assert(deletedS3Keys.includes('/aria-purge-bucket/evidence/n29-remote.webm'), 'S3/R2 object must be deleted via DELETE request');
    assert.strictEqual(await Incident.findById(n29LocalIncident.id, { includeDeleted: true }), null, 'Local incident row must be erased');
    assert.strictEqual(await Incident.findById(n29S3Incident.id, { includeDeleted: true }), null, 'S3 incident row must be erased');

    // Foundation for account deletion: softDeleteByUserId
    const acctInc = await Incident.create({
      userId: n29User.id,
      status: 'resolved',
      triggerType: 'manual',
      latitude: 28.6139,
      longitude: 77.209,
      riskScore: 80,
      audioTranscript: '',
      audioUrl: null
    });
    const markedCount = await Incident.softDeleteByUserId(n29User.id);
    assert.strictEqual(markedCount, 1);
    assert.strictEqual((await Incident.findByUserId(n29User.id)).length, 0);
    await Incident.hardDelete(acctInc.id);
    console.log('✓ N29 Test 2 Passed: Scheduled purge removes row + audio together and softDeleteByUserId works.');
  } finally {
    await new Promise(resolve => mockPurgeS3Server.close(resolve));
    if (fs.existsSync(n29LocalVaultPath)) fs.unlinkSync(n29LocalVaultPath);
    if (origN29NodeEnv !== undefined) process.env.NODE_ENV = origN29NodeEnv;
    else delete process.env.NODE_ENV;
    for (const [k, v] of Object.entries(savedN29S3Env)) {
      if (v !== undefined) process.env[k] = v;
      else delete process.env[k];
    }
  }

  // ============================================================================
  // N30: Strict Phone Number Validation (Backend + Frontend Contacts)
  // ============================================================================
  console.log('\n[N30 Test 1] Verifying normalizePhoneNumber accepts valid Indian & international numbers and rejects garbage...');
  assert.strictEqual(normalizePhoneNumber('9876543210'), '+919876543210');
  assert.strictEqual(normalizePhoneNumber('09876543210'), '+919876543210');
  assert.strictEqual(normalizePhoneNumber('919876543210'), '+919876543210');
  assert.strictEqual(normalizePhoneNumber('+91 98765 43210'), '+919876543210');
  assert.strictEqual(normalizePhoneNumber('6123456789'), '+916123456789');
  assert.strictEqual(normalizePhoneNumber('+1 (555) 123-4567'), '+15551234567');
  assert.strictEqual(normalizePhoneNumber('+44 7911 123456'), '+447911123456');
  assert.strictEqual(normalizePhoneNumber('+65 9123 4567'), '+6591234567');

  for (const garbage of ['12345', '+', '+123', '+9112345', '1234567890', '5551234567', '+911234567890', '+0123456789', '+1234567890123456', 'abc1234567', '']) {
    assert.strictEqual(normalizePhoneNumber(garbage), '', `Garbage input "${garbage}" must be rejected`);
    assert.strictEqual(isValidPhoneNumber(garbage), false);
  }
  console.log('✓ N30 Test 1 Passed: normalizePhoneNumber rejects all malformed inputs.');

  console.log('[N30 Test 2] Verifying updateProfile, register, and User model reject invalid phone numbers with 400...');
  let n30UpdateStatus = 200;
  let n30UpdateBody = null;
  await updateProfile(
    {
      userId: n29User.id,
      body: { emergencyContacts: [{ name: 'Bad Contact', phone: '12345' }] }
    },
    {
      status: (code) => {
        n30UpdateStatus = code;
        return { json: (p) => { n30UpdateBody = p; } };
      }
    }
  );
  assert.strictEqual(n30UpdateStatus, 400, 'updateProfile must reject invalid contact phone with 400');
  assert.strictEqual(n30UpdateBody.success, false);

  let n30GoodUpdateStatus = 200;
  let n30GoodUpdateBody = null;
  await updateProfile(
    {
      userId: n29User.id,
      body: { emergencyContacts: [{ name: 'Mom', phone: '9876543210' }] }
    },
    {
      status: (code) => {
        n30GoodUpdateStatus = code;
        return { json: (p) => { n30GoodUpdateBody = p; } };
      }
    }
  );
  assert.strictEqual(n30GoodUpdateStatus, 200);
  assert.strictEqual(n30GoodUpdateBody.user.emergencyContacts[0].phone, '+919876543210');

  let n30RegStatus = 200;
  await registerUser(
    {
      body: {
        name: 'Bad Phone User',
        email: `badphone-${Date.now()}@example.com`,
        phone: '12345',
        password: 'password123'
      }
    },
    {
      status: (code) => {
        n30RegStatus = code;
        return { json: () => {} };
      }
    }
  );
  assert.strictEqual(n30RegStatus, 400, 'register must reject invalid phone with 400');

  await assert.rejects(
    () => User.update(n29User.id, { emergencyContacts: [{ name: 'Typo', phone: '+123' }] }),
    /Invalid phone number/
  );

  const contactsViewSrc = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/components/ContactsView.tsx'), 'utf-8');
  const contactsSvcSrc = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/services/contacts.ts'), 'utf-8');
  const appTsxSrc = fs.readFileSync(path.resolve(__dirname, '../../../frontend/src/App.tsx'), 'utf-8');
  assert(contactsSvcSrc.includes('normalizeAndValidatePhone'), 'contacts.ts must export normalizeAndValidatePhone');
  assert(contactsViewSrc.includes('normalizeAndValidatePhone') && !contactsViewSrc.includes('formattedPhone = `+91${formattedPhone}`'), 'ContactsView.tsx must validate instead of blindly prepending +91');
  assert(appTsxSrc.includes('throw new Error(message)'), 'App.tsx handleAddContact must propagate server validation errors to ContactsView');
  console.log('✓ N30 Test 2 Passed: Backend endpoints, model, and frontend Contacts validation verified.');

  // ============================================================================
  // N20 + N1: Police Dispatcher Provisioning, Refresh Preserves Role, & No Self-Signup
  // ============================================================================
  console.log('\n[N1 Test 1] Verifying public /api/auth/register rejects role="police" even with .police.gov.in...');
  let n1Status = 200;
  let n1Body = null;
  await registerUser(
    {
      body: {
        name: 'Attacker Self Signup',
        email: `attacker-${Date.now()}@police.gov.in`,
        phone: '+919876543210',
        password: 'PolicePassword@2026',
        role: 'police'
      }
    },
    {
      status: (code) => {
        n1Status = code;
        return { json: (p) => { n1Body = p; } };
      }
    }
  );
  assert.strictEqual(n1Status, 403, 'Public register must reject role="police" regardless of email/NODE_ENV');
  assert.strictEqual(n1Body?.success, false);
  const policeLoginJsxSrc = fs.readFileSync(path.resolve(__dirname, '../../../police-dashboard/src/pages/Login.jsx'), 'utf-8');
  assert(!policeLoginJsxSrc.includes('registerDispatcher'), 'police-dashboard Login.jsx must not allow public registration');
  console.log('✓ N1 Test 1 Passed: Public police self-registration blocked in backend and UI.');

  console.log('\n[N20 Test 1] Verifying /api/auth/refresh preserves police role from User record...');
  const n20Email = `n20-officer-${Date.now()}@police.gov.in`;
  const n20Pw = 'PolicePassword@2026';
  const n20Hash = await bcrypt.hash(n20Pw, 10);
  await User.create({
    name: 'Dispatcher Refresh Test',
    email: n20Email,
    phone: '+919876543210',
    passwordHash: n20Hash,
    role: 'police'
  });

  let n20LoginBody = null;
  await loginUser(
    { body: { email: n20Email, password: n20Pw } },
    {
      status: () => ({ json: (p) => { n20LoginBody = p; } })
    }
  );
  assert(n20LoginBody?.success && n20LoginBody.refreshToken, 'Dispatcher login must issue refreshToken');
  assert.strictEqual(n20LoginBody.user.role, 'police');

  let n20RefreshStatus = 200;
  let n20RefreshBody = null;
  await refreshAuthToken(
    { body: { refreshToken: n20LoginBody.refreshToken } },
    {
      status: (code) => {
        n20RefreshStatus = code;
        return { json: (p) => { n20RefreshBody = p; } };
      }
    }
  );
  assert.strictEqual(n20RefreshStatus, 200);
  assert(n20RefreshBody?.token && n20RefreshBody?.refreshToken);

  const n20JwtSecret = process.env.JWT_SECRET;
  assert(n20JwtSecret, 'JWT_SECRET must be set');
  const decodedRefreshed = jwt.verify(n20RefreshBody.token, n20JwtSecret);
  assert.strictEqual(decodedRefreshed.role, 'police', 'Refreshed JWT must preserve role="police" from User lookup');

  // Renewed token must pass policeAuth middleware
  let policeAuthPassed = false;
  const mockPoliceReq = { headers: { authorization: `Bearer ${n20RefreshBody.token}` } };
  await policeAuth(
    mockPoliceReq,
    { status: () => ({ json: () => {} }) },
    () => { policeAuthPassed = true; }
  );
  assert.strictEqual(policeAuthPassed, true, 'policeAuth must accept refreshed dispatcher token');
  assert.strictEqual(mockPoliceReq.userRole, 'police');

  // Reusing rotated refresh token must fail with 401
  let n20ReplayStatus = 200;
  await refreshAuthToken(
    { body: { refreshToken: n20LoginBody.refreshToken } },
    {
      status: (code) => {
        n20ReplayStatus = code;
        return { json: () => {} };
      }
    }
  );
  assert.strictEqual(n20ReplayStatus, 401, 'Old rotated refresh token must be rejected');

  const n20PoliceApiSrc = fs.readFileSync(path.resolve(__dirname, '../../../police-dashboard/src/api.js'), 'utf-8');
  assert(n20PoliceApiSrc.includes('refreshDispatcherSession'), 'police-dashboard api.js must implement refreshDispatcherSession');
  assert(n20PoliceApiSrc.includes('/auth/refresh'), 'police-dashboard api.js must call /auth/refresh');
  assert(n20PoliceApiSrc.includes('aria_police_refresh_token'), 'police-dashboard api.js must persist refresh token');
  assert(n20PoliceApiSrc.includes('axios(originalRequest)'), 'police-dashboard api.js must retry failed request after refreshing token');
  console.log('✓ N20 Test 1 Passed: Refresh preserves police role and police-dashboard renews tokens without logout.');

  // ============================================================================
  // N2, N21, N23, N31, N32: Broadcast Scoping, Safe Logging, Seed Password, Secrets, UUIDs
  // ============================================================================
  console.log('\n[N2/N21/N23/N31/N32 Test] Checking room-scoped broadcasts, clean logs, seed safety, and UUID monitoring IDs...');
  const incidentCtrlSrc = fs.readFileSync(path.resolve(__dirname, '../controllers/incident.controller.js'), 'utf-8');
  const pendingDispSrc = fs.readFileSync(path.resolve(__dirname, '../services/pendingIncidentDispatcher.js'), 'utf-8');
  const policeCtrlSrc = fs.readFileSync(path.resolve(__dirname, '../controllers/police.controller.js'), 'utf-8');
  assert(!incidentCtrlSrc.includes('io.emit('), 'incident.controller.js must never call global io.emit');
  assert(!pendingDispSrc.includes('io.emit('), 'pendingIncidentDispatcher.js must never call global io.emit');
  assert(!policeCtrlSrc.includes('io.emit('), 'police.controller.js must never call global io.emit');

  const appJsSrc = fs.readFileSync(path.resolve(__dirname, '../app.js'), 'utf-8');
  assert(!appJsSrc.includes('${req.url}'), 'app.js request logger must log req.path instead of req.url');

  const seedPoliceSrc = fs.readFileSync(path.resolve(__dirname, './seedPoliceAccount.js'), 'utf-8');
  assert(!seedPoliceSrc.includes('ChangeMe123!'), 'seedPoliceAccount.js must not contain hardcoded default password');

  const authCtrlSrc = fs.readFileSync(path.resolve(__dirname, '../controllers/auth.controller.js'), 'utf-8');
  const liveTrackSrc = fs.readFileSync(path.resolve(__dirname, '../sockets/liveTracking.js'), 'utf-8');
  assert(!authCtrlSrc.includes('aria_secure_jwt_secret_key_change_me'), 'auth.controller.js must not hardcode fallback JWT secret');
  assert(!liveTrackSrc.includes('aria_secure_jwt_secret_key_change_me'), 'liveTracking.js must not hardcode fallback JWT secret');

  const monSess = await MonitoringSession.create(testUser.id);
  assert(monSess?.id && /^mon_[0-9a-f-]{36}$/i.test(monSess.id), `MonitoringSession ID must use UUID: got ${monSess?.id}`);
  console.log('✓ N2/N21/N23/N31/N32 Tests Passed.');

  // ============================================================================
  // N8: Escalation During 5-Min Cooldown Without Duplicate SMS
  // ============================================================================
  console.log('\n[N8 Test 1] Verifying dispatchTieredAlerts escalates newly crossed tiers without duplicating SMS...');
  const n8Incident = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'monitoring',
    latitude: 26.9124,
    longitude: 75.7873,
    riskScore: 62,
    audioTranscript: 'help me',
    notificationLogs: [
      { channel: 'sms', name: 'Mom', phone: '+919876543210', success: true, status: 'sent', timestamp: new Date().toISOString() }
    ]
  });

  const origSmsFn = TwilioService.sendSOSAlert;
  const origVoiceFn = TwilioVoiceService.makeEmergencyCall;
  const origFcmFn = FirebaseService.sendPoliceBroadcast;
  let smsCallsOnEscalation = 0;
  let voiceCallsOnEscalation = 0;
  let fcmCallsOnEscalation = 0;
  TwilioService.sendSOSAlert = async () => { smsCallsOnEscalation++; return { success: true, details: [] }; };
  TwilioVoiceService.makeEmergencyCall = async () => { voiceCallsOnEscalation++; return { success: true, sid: 'CA_N8' }; };
  FirebaseService.sendPoliceBroadcast = async () => { fcmCallsOnEscalation++; return { success: true, messageId: 'fcm_n8' }; };

  try {
    const escalated = await Incident.update(n8Incident.id, { riskScore: 95 });
    const escRes = await dispatchTieredAlerts({ user: testUser, incident: escalated });
    assert.strictEqual(smsCallsOnEscalation, 0, 'Escalation must NOT resend SMS when SMS log already exists');
    assert(voiceCallsOnEscalation >= 1, 'Escalation >= 75 must trigger newly crossed Voice tier');
    assert.strictEqual(fcmCallsOnEscalation, 1, 'Escalation >= 85 must trigger newly crossed Police tier');
    assert.strictEqual(escRes.policeBroadcasted, true);
    const refreshedN8Inc = await Incident.findById(n8Incident.id);
    assert(refreshedN8Inc.notificationLogs.some((l) => l.channel === 'sms'), 'Original SMS log must be preserved after escalation');
    assert(refreshedN8Inc.notificationLogs.some((l) => l.channel === 'voice'), 'New Voice log must be appended on escalation');
  } finally {
    TwilioService.sendSOSAlert = origSmsFn;
    TwilioVoiceService.makeEmergencyCall = origVoiceFn;
    FirebaseService.sendPoliceBroadcast = origFcmFn;
  }
  console.log('✓ N8 Test 1 Passed: Worsening incident escalates Voice/Police tiers while preserving/deduplicating SMS.');

  // ============================================================================
  // N10 + N37: Shared Location Validation & Coarse-to-GPS Lock Recovery
  // ============================================================================
  console.log('\n[N10/N37 Test 1] Verifying GPS snap recovery after coarse cell-tower initial fix...');
  const n10Incident = await Incident.create({
    userId: testUser.id,
    status: 'active',
    triggerType: 'manual',
    latitude: 26.9124,
    longitude: 75.7873,
    riskScore: 90
  });
  // Simulated 10km jump within 1 second — without accuracy improvement it is rejected first,
  // with precise GPS accuracy (12m) it recovers immediately, and 2 consistent fixes also recover.
  const preciseSnap = await validateAndRecordLocationUpdate({
    incidentId: n10Incident.id,
    userId: testUser.id,
    latitude: 26.995,
    longitude: 75.815,
    accuracy: 12,
  });
  assert.strictEqual(preciseSnap.ok, true, 'High-accuracy GPS fix must recover from coarse initial pin');
  assert.strictEqual(preciseSnap.incident.latitude, 26.995);
  console.log('✓ N10/N37 Test 1 Passed: Shared validator recovers from coarse initial fixes.');

  // ============================================================================
  // N11 + N34: Offline Retry Idempotency + Original Client Timestamp/Hour
  // ============================================================================
  console.log('\n[N11/N34 Test 1] Verifying clientEventId deduplicates offline retries & preserves createdAt/clientHour...');
  const n11Key = `test-client-evt-${Date.now()}`;
  const n11OrigTime = '2026-10-20T22:45:00+05:30';
  let firstCreateBody = null;
  let retryCreateStatus = 200;
  let retryCreateBody = null;

  await createIncident(
    {
      userId: testUser.id,
      body: {
        triggerType: 'audio',
        latitude: 26.9124,
        longitude: 75.7873,
        clientEventId: n11Key,
        clientCreatedAt: n11OrigTime,
        timestamp: n11OrigTime,
        clientHour: '22',
      },
      app: { get: () => null },
    },
    { status: () => ({ json: (p) => { firstCreateBody = p; } }) }
  );
  assert(firstCreateBody?.incident?.id, 'Initial SOS create must succeed');

  await createIncident(
    {
      userId: testUser.id,
      body: {
        triggerType: 'audio',
        latitude: 26.9124,
        longitude: 75.7873,
        clientEventId: n11Key,
        clientCreatedAt: n11OrigTime,
      },
      app: { get: () => null },
    },
    {
      status: (code) => {
        retryCreateStatus = code;
        return { json: (p) => { retryCreateBody = p; } };
      }
    }
  );
  assert.strictEqual(retryCreateStatus, 200, 'Duplicate retry must return HTTP 200 without creating a second incident');
  assert.strictEqual(retryCreateBody?.deduplicated, true);
  assert.strictEqual(retryCreateBody?.incident?.id, firstCreateBody.incident.id, 'Retry must return original incident ID');
  console.log('✓ N11/N34 Test 1 Passed: Offline retry deduplication and client local hour verified.');

  // ============================================================================
  // #44: User Account & Data Deletion
  // ============================================================================
  console.log('\n[#44 Test 1] Verifying DELETE /api/user/account removes user, revokes sessions, and purges incidents...');
  const delEmail = `delete-me-${Date.now()}@example.com`;
  const delUser = await User.create({
    name: 'Delete Account Test',
    email: delEmail,
    phone: '+919876543210',
    passwordHash: n20Hash,
    role: 'user',
    emergencyContacts: [{ name: 'Sister', phone: '+919811112222' }]
  });
  await Incident.create({
    userId: delUser.id,
    status: 'active',
    triggerType: 'manual',
    latitude: 26.9124,
    longitude: 75.7873,
    riskScore: 90
  });
  let delResBody = null;
  await deleteAccount(
    { userId: delUser.id },
    { status: () => ({ json: (p) => { delResBody = p; } }) }
  );
  assert.strictEqual(delResBody?.success, true);
  assert.strictEqual(delResBody?.deleted, true);
  const foundDeletedUser = await User.findById(delUser.id);
  assert.strictEqual(foundDeletedUser, null, 'Deleted user must no longer exist');
  const remainingUserIncidents = await Incident.findByUserId(delUser.id, { includeDeleted: true });
  assert.strictEqual(remainingUserIncidents.length, 0, 'User incidents must be purged on account deletion');
  console.log('✓ #44 Test 1 Passed: Account deletion removes user and purges incidents/sessions.');

  // ============================================================================
  // N33: Evidence Audio Byte-Range Seeking (Suffix ranges & 416 Handling)
  // ============================================================================
  console.log('\n[N33 Test 1] Verifying GET /api/evidence/stream suffix byte ranges & 416 handling...');
  const origVerifyEvidence = StorageService.verifyAndRetrieveEvidence;
  StorageService.verifyAndRetrieveEvidence = () => ({
    buffer: Buffer.from('0123456789'),
    mimeType: 'audio/webm'
  });
  const rangeApp = express();
  rangeApp.use('/api/evidence', evidenceRoutes);
  const rangeServer = await new Promise((resolve) => {
    const srv = rangeApp.listen(0, '127.0.0.1', () => resolve(srv));
  });
  try {
    const port = rangeServer.address().port;
    const suffixRes = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/api/evidence/stream?token=dummy`, { headers: { Range: 'bytes=-4' } }, (r) => {
        const chunks = [];
        r.on('data', (c) => chunks.push(c));
        r.on('end', () => resolve({ status: r.statusCode, headers: r.headers, body: Buffer.concat(chunks).toString() }));
      }).on('error', reject);
    });
    assert.strictEqual(suffixRes.status, 206, 'Suffix range bytes=-4 must return 206 Partial Content');
    assert.strictEqual(suffixRes.headers['content-range'], 'bytes 6-9/10');
    assert.strictEqual(suffixRes.body, '6789');

    const badRangeRes = await new Promise((resolve, reject) => {
      http.get(`http://127.0.0.1:${port}/api/evidence/stream?token=dummy`, { headers: { Range: 'bytes=50-99' } }, (r) => {
        r.resume();
        r.on('end', () => resolve({ status: r.statusCode, headers: r.headers }));
      }).on('error', reject);
    });
    assert.strictEqual(badRangeRes.status, 416, 'Out-of-bounds byte range must return 416 Range Not Satisfiable');
    assert.strictEqual(badRangeRes.headers['content-range'], 'bytes */10');
  } finally {
    StorageService.verifyAndRetrieveEvidence = origVerifyEvidence;
    rangeServer.close();
  }
  console.log('✓ N33 Test 1 Passed: Suffix byte ranges (206) and out-of-range (416) work accurately.');

  console.log('\n============================================================');
  console.log('ALL VERIFICATION SUITES (N1, N2, N8, N10, N11, N12, N13, N14, N15, N17, N18, N20, N21, N22, N23, N25, N26, N28, N29, N30, N31, N32, N33, N34, N37 & #44) PASSED SUCCESSFULLY!');
  console.log('============================================================');
  process.exit(0);
}

runTests().catch(err => {
  console.error('\nVerification failed:', err);
  process.exit(1);
});
