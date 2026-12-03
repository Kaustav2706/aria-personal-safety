/**
 * ARIA Contacts Service — Local Persistence Layer
 * Stores emergency contacts in localStorage.
 * Architecture supports seamless migration to backend API when available.
 */

import { EmergencyContact } from '../types';
import { profileService } from './api';

const CONTACTS_KEY = 'aria_emergency_contacts';

export const INVALID_PHONE_ERROR =
  'Enter a valid 10-digit Indian mobile number (starting 6–9) or international number with country code (e.g. +1 555 123 4567).';

/**
 * Validates and normalizes a phone number to E.164 format.
 * Returns null if the input is malformed, too short, non-numeric, or invalid.
 */
export function normalizeAndValidatePhone(rawPhone: string): string | null {
  if (!rawPhone || typeof rawPhone !== 'string') return null;

  let cleaned = rawPhone.trim().replace(/[\s\-\(\)\.]/g, '');
  if (!cleaned || !/^\+?\d+$/.test(cleaned)) {
    return null;
  }

  if (cleaned.startsWith('+')) {
    if (cleaned.startsWith('+91')) {
      return /^\+91[6-9]\d{9}$/.test(cleaned) ? cleaned : null;
    }
    return /^\+[1-9]\d{7,14}$/.test(cleaned) ? cleaned : null;
  }

  if (cleaned.startsWith('0') && cleaned.length === 11) {
    cleaned = cleaned.substring(1);
  }

  if (cleaned.startsWith('91') && cleaned.length === 12) {
    return /^91[6-9]\d{9}$/.test(cleaned) ? `+${cleaned}` : null;
  }

  if (cleaned.length === 10) {
    return /^[6-9]\d{9}$/.test(cleaned) ? `+91${cleaned}` : null;
  }

  return null;
}

/** Sync local contacts up to the backend database */
export async function syncContactsToBackend(contacts: EmergencyContact[]): Promise<boolean> {
  try {
    const formatted = contacts.map((c) => ({ name: c.name, phone: c.phone }));
    await profileService.updateProfile({ emergencyContacts: formatted });
    return true;
  } catch (err) {
    console.warn('[CONTACTS] Failed to sync contacts to server:', err);
    return false;
  }
}

/** Retrieve all stored contacts */
export function getContacts(): EmergencyContact[] {
  const raw = localStorage.getItem(CONTACTS_KEY);
  if (!raw) return [];
  try {
    return JSON.parse(raw);
  } catch {
    return [];
  }
}

/** Overwrite all contacts */
export function saveContacts(contacts: EmergencyContact[]): void {
  localStorage.setItem(CONTACTS_KEY, JSON.stringify(contacts));
}

/** Add a single contact */
export function addContact(contact: Omit<EmergencyContact, 'id'>): EmergencyContact {
  const contacts = getContacts();
  const created: EmergencyContact = {
    ...contact,
    id: `c-${Date.now()}`,
  };
  contacts.push(created);
  saveContacts(contacts);
  return created;
}

/** Remove a contact by ID */
export function removeContact(id: string): void {
  const contacts = getContacts().filter((c) => c.id !== id);
  saveContacts(contacts);
}

/** Seed default contacts only if none exist */
export function seedDefaultContacts(defaults: EmergencyContact[]): void {
  const existing = getContacts();
  if (existing.length === 0) {
    saveContacts(defaults);
  }
}
