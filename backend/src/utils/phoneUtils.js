/**
 * Phone Number Utilities
 * Provides strict validation and E.164 normalization for Twilio Voice and SMS delivery.
 */

export const INVALID_PHONE_MESSAGE =
  'Invalid phone number. Enter a valid 10-digit Indian mobile number (starting 6–9) or a properly formed international number (e.g. +15551234567).';

/**
 * Validates and normalizes a phone number to E.164 format.
 * - Accepts 10-digit Indian mobile numbers starting with 6–9 (with optional 0 or 91/+91 prefix).
 * - Accepts properly formed international numbers starting with '+' (8–15 digits after '+', non-zero country code).
 * - Rejects malformed, short, non-numeric, or garbage inputs by returning ''.
 *
 * @param {string} rawPhone
 * @param {string} defaultCountryCode
 * @returns {string} Normalized E.164 phone number, or '' if invalid
 */
export function normalizePhoneNumber(rawPhone, defaultCountryCode = '+91') {
  if (!rawPhone || typeof rawPhone !== 'string') return '';

  // Remove whitespace, hyphens, parentheses, and dots
  let cleaned = rawPhone.trim().replace(/[\s\-\(\)\.]/g, '');
  if (!cleaned) return '';

  // Reject anything containing non-digit characters (other than a single leading '+')
  if (!/^\+?\d+$/.test(cleaned)) {
    return '';
  }

  // Explicit international E.164 format
  if (cleaned.startsWith('+')) {
    if (cleaned.startsWith('+91')) {
      return /^\+91[6-9]\d{9}$/.test(cleaned) ? cleaned : '';
    }
    return /^\+[1-9]\d{7,14}$/.test(cleaned) ? cleaned : '';
  }

  // Strip a single leading 0 on 11-digit domestic numbers (e.g. 09876543210 -> 9876543210)
  if (cleaned.startsWith('0') && cleaned.length === 11) {
    cleaned = cleaned.substring(1);
  }

  // 12-digit Indian number with 91 prefix (e.g. 919876543210 -> +919876543210)
  if (cleaned.startsWith('91') && cleaned.length === 12) {
    return /^91[6-9]\d{9}$/.test(cleaned) ? `+${cleaned}` : '';
  }

  // Standard 10-digit domestic mobile number
  if (cleaned.length === 10) {
    const prefix = defaultCountryCode.startsWith('+') ? defaultCountryCode : `+${defaultCountryCode}`;
    if (prefix === '+91') {
      return /^[6-9]\d{9}$/.test(cleaned) ? `+91${cleaned}` : '';
    }
    return /^\d{10}$/.test(cleaned) ? `${prefix}${cleaned}` : '';
  }

  // Reject all other malformed lengths/inputs instead of blindly prepending +91
  return '';
}

export function isValidPhoneNumber(rawPhone, defaultCountryCode = '+91') {
  return Boolean(normalizePhoneNumber(rawPhone, defaultCountryCode));
}

export function maskPhoneNumber(phone) {
  try {
    if (!phone) return '******';
    const cleaned = String(phone).trim();
    if (cleaned.length <= 4) return '******';
    return `***${cleaned.slice(-4)}`;
  } catch {
    return '******';
  }
}

export default { normalizePhoneNumber, isValidPhoneNumber, maskPhoneNumber, INVALID_PHONE_MESSAGE };
