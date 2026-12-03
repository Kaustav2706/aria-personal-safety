/**
 * Seed Police Dispatcher Account
 *
 * Creates an initial police dispatcher account with role='police'.
 * Run once to bootstrap the first dispatcher, then share credentials securely.
 *
 * Usage:
 *   cd backend
 *   node src/scripts/seedPoliceAccount.js
 *
 * Override defaults with environment variables:
 *   DISPATCHER_EMAIL=dispatch@police.gov \
 *   DISPATCHER_PASSWORD=Str0ngP@ssw0rd! \
 *   DISPATCHER_NAME="Dispatch Command" \
 *   node src/scripts/seedPoliceAccount.js
 */

import bcrypt from 'bcryptjs';
import { initializeDatabase, memoryStore, dbMode, pool } from '../config/db.js';
import { User } from '../models/User.model.js';
import dotenv from 'dotenv';

dotenv.config();

const EMAIL    = process.env.DISPATCHER_EMAIL    || 'dispatch@police.gov.in';
const PASSWORD = process.env.DISPATCHER_PASSWORD;
const NAME     = process.env.DISPATCHER_NAME     || 'Dispatch Command';
const PHONE    = process.env.DISPATCHER_PHONE    || '+919999999999';

async function seed() {
  if (!PASSWORD || PASSWORD.length < 8) {
    console.error('❌ DISPATCHER_PASSWORD environment variable (min 8 characters) is required. Refusing to seed with a default password.');
    process.exit(1);
  }

  await initializeDatabase();

  const existing = await User.findByEmail(EMAIL);
  if (existing) {
    if (existing.role === 'police') {
      console.log(`✅ Police dispatcher account already exists: ${EMAIL}`);
    } else {
      console.warn(`⚠️  Account ${EMAIL} exists but has role='${existing.role}'. Update role manually.`);
    }
    process.exit(0);
  }

  const passwordHash = await bcrypt.hash(PASSWORD, 12);
  const dispatcher = await User.create({
    name: NAME,
    email: EMAIL,
    phone: PHONE,
    passwordHash,
    role: 'police',
  });

  console.log('\n✅ Police dispatcher account created successfully!');
  console.log('   Email   :', dispatcher.email);
  console.log('   Role    :', dispatcher.role);
  console.log('   ID      :', dispatcher.id);
  console.log('\n⚠️  Store the configured DISPATCHER_PASSWORD securely and rotate periodically.\n');

  if (dbMode === 'postgres') {
    await pool.end();
  }
  process.exit(0);
}

seed().catch(err => {
  console.error('❌ Failed to seed police account:', err.message);
  process.exit(1);
});
