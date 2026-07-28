// Server-side conversation persistence for the clinician<->patient translation app.
//
// SECURITY NOTE: This API is UNAUTHENTICATED, single-tenant MVP storage. There is
// no per-user scoping — any caller can list, read, mutate, or delete every stored
// conversation. Because conversations contain PHI (patient health information),
// per-user auth + row-level ownership scoping is REQUIRED before any multi-user
// deployment. Do not ship this to production as-is. (Matches the rest of the app,
// which is also currently unauthenticated for the clinician-facing routes.)
//
// Saving is opt-in from the client: this API just does what it is told. It
// supports hard delete (cascade) and a time-based retention sweep.

import express from 'express'
import { db } from './db.mjs'
import { SUPPORTED } from './languages.mjs'

// --- validation caps ---
const MAX_EXCHANGES = 500
const MAX_EXCHANGE_BYTES = 200 * 1024 // 200KB per serialized exchange
const MAX_TITLE_LEN = 200
const MAX_SPECIALTY_LEN = 100

// --- retention config ---
// CONTEXTA_CONVERSATION_RETENTION_DAYS controls the daily purge of stale
// conversations (by updated_at). Convention:
//   unset            -> 30 days (default)
//   'off' | '0' | <=0 -> disabled (no purge ever)
//   positive number  -> that many days (fractional allowed, chiefly for testing)
const RETENTION_RAW = process.env.CONTEXTA_CONVERSATION_RETENTION_DAYS
const RETENTION_DAYS = (() => {
  if (RETENTION_RAW === undefined) return 30
  if (String(RETENTION_RAW).trim().toLowerCase() === 'off') return 0
  const n = Number(RETENTION_RAW)
  return Number.isFinite(n) && n > 0 ? n : 0
})()
// Sweep cadence (daily by default). Overridable via env purely for testing.
const SWEEP_INTERVAL_MS = Number(process.env.CONTEXTA_CONVERSATION_SWEEP_INTERVAL_MS) || 24 * 60 * 60 * 1000

// --- helpers ---

const getConversation = (id) => db.prepare('SELECT * FROM conversations WHERE id = ?').get(id)

function toConversation(row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    title: row.title,
    clinicianLang: row.clinician_lang,
    patientLang: row.patient_lang,
    specialty: row.specialty,
    mode: row.mode,
    // NULL means the row predates the title_source column (see db.mjs). Report it
    // as 'manual' — the conservative reading: an unknown provenance must never be
    // treated as auto-generated, or the auto-titler would happily overwrite a
    // title the clinician chose before this feature existed.
    titleSource: row.title_source ?? 'manual',
  }
}

// Full conversation incl. ordered, parsed exchanges.
function toConversationWithExchanges(row) {
  const rows = db
    .prepare('SELECT exchange_json FROM conversation_exchanges WHERE conversation_id = ? ORDER BY position ASC, id ASC')
    .all(row.id)
  return { ...toConversation(row), exchanges: rows.map((r) => JSON.parse(r.exchange_json)) }
}

const normMode = (m) => (m === 'refined' || m === 'direct' ? m : null)
const normStr = (s, max) => (typeof s === 'string' && s.trim() ? s.trim().slice(0, max) : null)
// Anything unrecognised collapses to 'manual', the write-protected value — an
// unknown source must never buy the caller the right to be overwritten later.
const normTitleSource = (s) => (s === 'auto' ? 'auto' : 'manual')

// --- retention sweep ---

function sweepExpired() {
  if (!(RETENTION_DAYS > 0)) return
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000
  // Cascade removes the associated conversation_exchanges (foreign_keys pragma ON).
  const info = db.prepare('DELETE FROM conversations WHERE updated_at < ?').run(cutoff)
  if (info.changes > 0) {
    console.log(`[conversations] retention sweep purged ${info.changes} conversation(s) older than ${RETENTION_DAYS}d`)
  }
}

if (RETENTION_DAYS > 0) {
  setInterval(sweepExpired, SWEEP_INTERVAL_MS).unref()
  // Run once shortly after boot so long-lived processes don't wait a full cycle.
  setTimeout(sweepExpired, 5_000).unref()
}

// --- routes ---

export function registerConversationRoutes(app) {
  const router = express.Router()

  // Route-scoped JSON parser with a higher limit than the global 1mb: a full
  // conversation autosave (up to 500 exchanges) can plausibly exceed 1mb. This
  // router is registered before the global express.json in index.mjs, so
  // conversation requests are parsed here and never hit the smaller global limit.
  router.use(express.json({ limit: '5mb' }))

  // POST /api/conversations -> create
  router.post('/', (req, res) => {
    const { title, clinicianLang, patientLang, specialty, mode, titleSource } = req.body ?? {}
    if (!SUPPORTED.has(clinicianLang) || !SUPPORTED.has(patientLang)) {
      return res.status(400).json({ error: 'clinicianLang and patientLang must be supported languages.' })
    }
    if (title !== undefined && title !== null && typeof title !== 'string') {
      return res.status(400).json({ error: 'title must be a string.' })
    }
    const now = Date.now()
    const info = db
      .prepare(
        `INSERT INTO conversations (created_at, updated_at, title, clinician_lang, patient_lang, specialty, mode, title_source)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        now,
        now,
        normStr(title, MAX_TITLE_LEN),
        clinicianLang,
        patientLang,
        normStr(specialty, MAX_SPECIALTY_LEN),
        normMode(mode),
        // Default 'auto': the title supplied at creation comes from the client's
        // defaultTitle() placeholder, which exists precisely to be replaced once
        // the auto-titler has enough conversation to work with.
        titleSource === undefined ? 'auto' : normTitleSource(titleSource),
      )
    res.status(201).json(toConversation(getConversation(info.lastInsertRowid)))
  })

  // GET /api/conversations -> list, newest-updated first, WITHOUT exchange bodies.
  // Includes exchange_count and an ~80-char preview of the first exchange's
  // original text, both computed cheaply in SQL.
  router.get('/', (_req, res) => {
    const rows = db
      .prepare(
        `SELECT c.*,
                (SELECT COUNT(*) FROM conversation_exchanges e WHERE e.conversation_id = c.id) AS exchange_count,
                (SELECT substr(json_extract(e.exchange_json, '$.original'), 1, 80)
                   FROM conversation_exchanges e
                   WHERE e.conversation_id = c.id
                   ORDER BY e.position ASC, e.id ASC
                   LIMIT 1) AS preview
         FROM conversations c
         ORDER BY c.updated_at DESC, c.id DESC`,
      )
      .all()
    res.json(
      rows.map((row) => ({
        ...toConversation(row),
        exchangeCount: row.exchange_count,
        preview: row.preview ?? null,
      })),
    )
  })

  // GET /api/conversations/:id -> full conversation incl. ordered exchanges.
  router.get('/:id', (req, res) => {
    const conv = getConversation(req.params.id)
    if (!conv) return res.status(404).json({ error: 'Conversation not found.' })
    res.json(toConversationWithExchanges(conv))
  })

  // PUT /api/conversations/:id/exchanges -> bulk upsert (replace-all in one tx).
  // body: { exchanges: [{ id|key, position, data }], title?, updatedLangs? }
  router.put('/:id/exchanges', (req, res) => {
    const conv = getConversation(req.params.id)
    if (!conv) return res.status(404).json({ error: 'Conversation not found.' })

    const { exchanges, title, updatedLangs } = req.body ?? {}
    if (!Array.isArray(exchanges)) {
      return res.status(400).json({ error: 'exchanges must be an array.' })
    }
    if (exchanges.length > MAX_EXCHANGES) {
      return res.status(413).json({ error: `Too many exchanges (max ${MAX_EXCHANGES}).` })
    }
    if (title !== undefined && title !== null && typeof title !== 'string') {
      return res.status(400).json({ error: 'title must be a string.' })
    }

    // Validate + serialize each exchange up front (before opening the tx).
    const prepared = []
    const seenKeys = new Set()
    for (let i = 0; i < exchanges.length; i++) {
      const item = exchanges[i]
      if (!item || typeof item !== 'object') {
        return res.status(400).json({ error: `Invalid exchange at index ${i}.` })
      }
      const data = item.data
      if (!data || typeof data !== 'object') {
        return res.status(400).json({ error: `Exchange at index ${i} is missing 'data'.` })
      }
      const key = String(item.id ?? item.key ?? data.id ?? '')
      if (!key) {
        return res.status(400).json({ error: `Exchange at index ${i} is missing a stable id/key.` })
      }
      if (seenKeys.has(key)) {
        return res.status(409).json({ error: `Duplicate exchange key '${key}' in payload.` })
      }
      seenKeys.add(key)
      const position = Number.isInteger(item.position) ? item.position : i
      const json = JSON.stringify(data)
      if (Buffer.byteLength(json, 'utf8') > MAX_EXCHANGE_BYTES) {
        return res.status(413).json({ error: `Exchange at index ${i} exceeds ${MAX_EXCHANGE_BYTES} bytes.` })
      }
      prepared.push({ key, position, json })
    }

    // Resolve optional language updates before the tx so we can 400 cleanly.
    let clinicianLang = conv.clinician_lang
    let patientLang = conv.patient_lang
    if (updatedLangs !== undefined && updatedLangs !== null) {
      if (typeof updatedLangs !== 'object') {
        return res.status(400).json({ error: 'updatedLangs must be an object.' })
      }
      if (updatedLangs.clinicianLang !== undefined) {
        if (!SUPPORTED.has(updatedLangs.clinicianLang)) {
          return res.status(400).json({ error: 'updatedLangs.clinicianLang must be a supported language.' })
        }
        clinicianLang = updatedLangs.clinicianLang
      }
      if (updatedLangs.patientLang !== undefined) {
        if (!SUPPORTED.has(updatedLangs.patientLang)) {
          return res.status(400).json({ error: 'updatedLangs.patientLang must be a supported language.' })
        }
        patientLang = updatedLangs.patientLang
      }
    }

    const now = Date.now()
    const newTitle = typeof title === 'string' ? normStr(title, MAX_TITLE_LEN) : conv.title

    const replaceAll = db.transaction(() => {
      // Preserve original created_at for exchange keys that persist across saves.
      const existing = db
        .prepare('SELECT exchange_key, created_at FROM conversation_exchanges WHERE conversation_id = ?')
        .all(conv.id)
      const createdMap = new Map(existing.map((r) => [r.exchange_key, r.created_at]))

      db.prepare('DELETE FROM conversation_exchanges WHERE conversation_id = ?').run(conv.id)
      const ins = db.prepare(
        `INSERT INTO conversation_exchanges (conversation_id, exchange_key, position, exchange_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      for (const p of prepared) {
        ins.run(conv.id, p.key, p.position, p.json, createdMap.get(p.key) ?? now, now)
      }
      db.prepare(
        'UPDATE conversations SET updated_at = ?, title = ?, clinician_lang = ?, patient_lang = ? WHERE id = ?',
      ).run(now, newTitle, clinicianLang, patientLang, conv.id)
    })
    replaceAll()

    res.json(toConversationWithExchanges(getConversation(conv.id)))
  })

  // PATCH /api/conversations/:id -> rename / update metadata.
  router.patch('/:id', (req, res) => {
    const conv = getConversation(req.params.id)
    if (!conv) return res.status(404).json({ error: 'Conversation not found.' })

    const { title, specialty, mode, clinicianLang, patientLang, titleSource } = req.body ?? {}
    const fields = []
    const vals = []
    // Set when the title-provenance guard below silently drops an incoming title.
    // Distinguishes "we deliberately ignored your title" from "you sent nothing",
    // which get different status codes at the end of the handler.
    let titleRejected = false

    if (title !== undefined) {
      if (title !== null && typeof title !== 'string') {
        return res.status(400).json({ error: 'title must be a string or null.' })
      }
      // Provenance guard — the whole point of the title_source column.
      //
      // The auto-titler regenerates a title as the visit develops, and it runs on a
      // debounce the clinician cannot see. Without this check, a clinician who
      // renames a conversation would watch that name silently revert a few turns
      // later. So: a title claiming source 'auto' may never overwrite a row whose
      // title is already manual and non-empty. Manual always wins, and it wins in
      // the database rather than in client state, because the client that renamed
      // is not necessarily the client that regenerates (another tab, a reload).
      //
      // An absent `titleSource` means 'manual': the existing rename path sends only
      // { title }, and treating an unlabelled write as manual keeps a human edit
      // authoritative by default.
      const incomingSource = titleSource === undefined ? 'manual' : normTitleSource(titleSource)
      const currentSource = conv.title_source ?? 'manual'
      const currentHasTitle = typeof conv.title === 'string' && conv.title.trim() !== ''
      if (incomingSource === 'auto' && currentSource === 'manual' && currentHasTitle) {
        titleRejected = true
      } else {
        fields.push('title = ?')
        vals.push(title === null ? null : normStr(title, MAX_TITLE_LEN))
        fields.push('title_source = ?')
        vals.push(incomingSource)
      }
    }
    if (specialty !== undefined) {
      if (specialty !== null && typeof specialty !== 'string') {
        return res.status(400).json({ error: 'specialty must be a string or null.' })
      }
      fields.push('specialty = ?')
      vals.push(specialty === null ? null : normStr(specialty, MAX_SPECIALTY_LEN))
    }
    if (mode !== undefined) {
      fields.push('mode = ?')
      vals.push(normMode(mode))
    }
    if (clinicianLang !== undefined) {
      if (!SUPPORTED.has(clinicianLang)) {
        return res.status(400).json({ error: 'clinicianLang must be a supported language.' })
      }
      fields.push('clinician_lang = ?')
      vals.push(clinicianLang)
    }
    if (patientLang !== undefined) {
      if (!SUPPORTED.has(patientLang)) {
        return res.status(400).json({ error: 'patientLang must be a supported language.' })
      }
      fields.push('patient_lang = ?')
      vals.push(patientLang)
    }

    if (fields.length === 0) {
      // The guard ate the only field supplied. This is a normal, expected outcome —
      // the auto-titler is fire-and-forget and a 400 here would make the client log
      // an error for correct behaviour. Return the unchanged row with 200 instead;
      // the response body already tells the caller its title did not stick. A
      // genuinely empty PATCH (nothing supplied at all) still 400s below.
      if (titleRejected) return res.json(toConversation(conv))
      return res.status(400).json({ error: 'No updatable fields provided.' })
    }
    fields.push('updated_at = ?')
    vals.push(Date.now())
    vals.push(conv.id)
    db.prepare(`UPDATE conversations SET ${fields.join(', ')} WHERE id = ?`).run(...vals)
    res.json(toConversation(getConversation(conv.id)))
  })

  // DELETE /api/conversations/:id -> hard delete (cascade). 204.
  router.delete('/:id', (req, res) => {
    const info = db.prepare('DELETE FROM conversations WHERE id = ?').run(req.params.id)
    if (info.changes === 0) return res.status(404).json({ error: 'Conversation not found.' })
    res.status(204).end()
  })

  // Router-scoped error handler: JSON body parse / size errors and any DB error
  // are returned as JSON, matching the app's { error } style.
  router.use((err, _req, res, _next) => {
    if (err?.type === 'entity.too.large') {
      return res.status(413).json({ error: 'Conversation payload too large.' })
    }
    if (err?.type === 'entity.parse.failed' || err instanceof SyntaxError) {
      return res.status(400).json({ error: 'Malformed JSON body.' })
    }
    console.error('[conversations]', err)
    res.status(500).json({ error: 'Conversation storage error.' })
  })

  app.use('/api/conversations', router)
}
