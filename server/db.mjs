import fs from 'fs'
import path from 'path'
import crypto from 'crypto'
import { fileURLToPath } from 'url'
import Database from 'better-sqlite3'

const DATA_DIR = path.join(fileURLToPath(new URL('.', import.meta.url)), 'data')
fs.mkdirSync(DATA_DIR, { recursive: true })

export const db = new Database(path.join(DATA_DIR, 'contexta.db'))
db.pragma('journal_mode = WAL')

db.exec(`
  CREATE TABLE IF NOT EXISTS translators (
    id INTEGER PRIMARY KEY,
    name TEXT UNIQUE,
    pin_hash TEXT,
    language_pairs TEXT
  );
  CREATE TABLE IF NOT EXISTS escalations (
    id INTEGER PRIMARY KEY,
    exchange_json TEXT,
    source_lang TEXT,
    target_lang TEXT,
    trigger TEXT,
    status TEXT,
    claimed_by INTEGER,
    corrected_translation TEXT,
    edited_spans_json TEXT,
    created_at INTEGER,
    resolved_at INTEGER
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    translator_id INTEGER,
    created_at INTEGER
  );
`)

function hashPin(pin) {
  const salt = crypto.randomBytes(16).toString('hex')
  const hash = crypto.scryptSync(pin, salt, 32).toString('hex')
  return `${salt}:${hash}`
}

// Returns the translator row on success, null on unknown name or wrong pin.
export function verifyPin(name, pin) {
  const row = db.prepare('SELECT * FROM translators WHERE name = ?').get(name)
  if (!row) return null
  const [salt, expected] = row.pin_hash.split(':')
  const actual = crypto.scryptSync(pin, salt, 32).toString('hex')
  if (!crypto.timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'))) return null
  return row
}

// Idempotent demo seed — INSERT OR IGNORE keys on the unique name.
const SEED_TRANSLATORS = [
  { name: 'Marie Tremblay', pin: '1234', pairs: ['en-fr', 'fr-en'] },
  { name: 'Omar Haddad', pin: '1234', pairs: ['en-ar', 'ar-en'] },
  { name: 'Priya Sharma', pin: '1234', pairs: ['en-hi', 'hi-en', 'en-ur', 'ur-en', 'en-fr', 'fr-en'] },
]
const seedInsert = db.prepare('INSERT OR IGNORE INTO translators (name, pin_hash, language_pairs) VALUES (?, ?, ?)')
for (const t of SEED_TRANSLATORS) {
  seedInsert.run(t.name, hashPin(t.pin), JSON.stringify(t.pairs))
}
