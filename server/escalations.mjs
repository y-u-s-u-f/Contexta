import crypto from 'crypto'
import { db, verifyPin } from './db.mjs'
import { SUPPORTED } from './languages.mjs'

const TRIGGERS = new Set(['low_confidence', 'pharmacy_terms', 'manual'])
const HEARTBEAT_MS = 25_000

// Stale-open escalations older than this are swept to `timed_out`. Configurable
// via env; defaults to 5 minutes.
const ESCALATION_TIMEOUT_MS = Number(process.env.CONTEXTA_ESCALATION_TIMEOUT_MS) || 5 * 60 * 1000
const SWEEP_INTERVAL_MS = 30_000

// --- SSE broadcast (shared across all connected translator + clinician apps) ---

const streamClients = new Set()

setInterval(() => {
  for (const res of streamClients) {
    if (!res.writableEnded) res.write(': heartbeat\n\n')
  }
}, HEARTBEAT_MS).unref()

function broadcast(event, data) {
  for (const res of streamClients) {
    if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
  }
}

// --- presence (derived from authenticated SSE connections) ---

// Count distinct online translators whose declared language pairs cover the
// `${src}-${tgt}` request. Presence is inferred from live SSE connections that
// authenticated with a `?token=` query param (see the /stream route); a dropped
// connection auto-clears via the socket `close` handler, so this stays accurate
// without a separate heartbeat table.
function translatorsOnlineFor(src, tgt) {
  const pair = `${src}-${tgt}`
  const ids = new Set()
  for (const res of streamClients) {
    if (res.translatorId && Array.isArray(res.languagePairs) && res.languagePairs.includes(pair)) {
      ids.add(res.translatorId)
    }
  }
  return ids.size
}

// --- helpers ---

function toEscalation(row) {
  return {
    id: row.id,
    exchange: JSON.parse(row.exchange_json),
    sourceLang: row.source_lang,
    targetLang: row.target_lang,
    trigger: row.trigger,
    status: row.status,
    claimedBy: row.claimed_by,
    correctedTranslation: row.corrected_translation,
    editedSpans: row.edited_spans_json ? JSON.parse(row.edited_spans_json) : null,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
  }
}

const getEscalation = (id) => db.prepare('SELECT * FROM escalations WHERE id = ?').get(id)

const getTranslatorName = (id) => {
  if (id == null) return null
  const t = db.prepare('SELECT name FROM translators WHERE id = ?').get(id)
  return t ? t.name : null
}

// Rank of an open escalation among `open` rows sharing the same language pair
// (1-based, ordered by created_at). Only `open` rows hold a queue position;
// anything else returns null.
function queuePosition(row) {
  if (row.status !== 'open') return null
  const rows = db
    .prepare(
      "SELECT id FROM escalations WHERE status = 'open' AND source_lang = ? AND target_lang = ? ORDER BY created_at ASC, id ASC",
    )
    .all(row.source_lang, row.target_lang)
  const idx = rows.findIndex((r) => r.id === row.id)
  return idx === -1 ? null : idx + 1
}

// Augment the base escalation object with live queue/presence metadata. Additive
// fields only — the original toEscalation() shape is preserved for backward compat.
function withMeta(row) {
  const escalation = toEscalation(row)
  return {
    ...escalation,
    position: queuePosition(row),
    translatorsOnline: translatorsOnlineFor(row.source_lang, row.target_lang),
    claimedByName: getTranslatorName(row.claimed_by),
  }
}

function requireTranslator(req, res, next) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  const session = token ? db.prepare('SELECT * FROM sessions WHERE token = ?').get(token) : undefined
  if (!session) return res.status(401).json({ error: 'Invalid or missing token.' })
  req.translatorId = session.translator_id
  next()
}

// --- stale-open timeout sweep ---

// Every ~30s, release stale `open` escalations to `timed_out` and notify the
// clinician app. The UPDATE is guarded to `status = 'open'` so each row is swept
// (and broadcast) exactly once. A timed-out escalation stays claimable/resolvable
// — timeout is a UX release valve for the patient, not a cancellation.
setInterval(() => {
  const cutoff = Date.now() - ESCALATION_TIMEOUT_MS
  const stale = db.prepare("SELECT id FROM escalations WHERE status = 'open' AND created_at < ?").all(cutoff)
  for (const { id } of stale) {
    const info = db.prepare("UPDATE escalations SET status = 'timed_out' WHERE id = ? AND status = 'open'").run(id)
    if (info.changes > 0) broadcast('escalation_timeout', { id })
  }
}, SWEEP_INTERVAL_MS).unref()

// --- routes ---

export function registerEscalationRoutes(app) {
  app.post('/api/translator/login', (req, res) => {
    const { name, pin } = req.body ?? {}
    if (typeof name !== 'string' || !name || typeof pin !== 'string' || !pin) {
      return res.status(400).json({ error: 'Invalid login request.' })
    }
    const translator = verifyPin(name, pin)
    if (!translator) return res.status(401).json({ error: 'Unknown name or wrong PIN.' })
    const token = crypto.randomUUID()
    db.prepare('INSERT INTO sessions (token, translator_id, created_at) VALUES (?, ?, ?)').run(
      token,
      translator.id,
      Date.now(),
    )
    res.json({
      token,
      translator: {
        id: translator.id,
        name: translator.name,
        languagePairs: JSON.parse(translator.language_pairs),
      },
    })
  })

  // Number of online translators covering a language pair. Unauthenticated —
  // the clinician app polls this before/at escalation time.
  app.get('/api/escalations/presence', (req, res) => {
    const src = String(req.query.src ?? '')
    const tgt = String(req.query.tgt ?? '')
    if (!SUPPORTED.has(src) || !SUPPORTED.has(tgt)) {
      return res.status(400).json({ error: 'Invalid language pair.' })
    }
    res.json({ translatorsOnline: translatorsOnlineFor(src, tgt) })
  })

  // Unauthenticated — created by the clinician app.
  app.post('/api/escalations', (req, res) => {
    const { exchange, trigger } = req.body ?? {}
    const triggers = (Array.isArray(trigger) ? trigger : [trigger]).filter((t) => TRIGGERS.has(t))
    if (
      !exchange ||
      typeof exchange !== 'object' ||
      !SUPPORTED.has(exchange.sourceLang) ||
      !SUPPORTED.has(exchange.targetLang) ||
      triggers.length === 0
    ) {
      return res.status(400).json({ error: 'Invalid escalation request.' })
    }
    const info = db
      .prepare(
        `INSERT INTO escalations (exchange_json, source_lang, target_lang, trigger, status, created_at)
         VALUES (?, ?, ?, ?, 'open', ?)`,
      )
      .run(JSON.stringify(exchange), exchange.sourceLang, exchange.targetLang, triggers.join(','), Date.now())
    const escalation = withMeta(getEscalation(info.lastInsertRowid))
    broadcast('escalation_created', escalation)
    res.status(201).json(escalation)
  })

  app.get('/api/escalations', (req, res) => {
    const { langPair } = req.query
    let rows
    if (langPair) {
      const [sourceLang, targetLang] = String(langPair).split('-')
      rows = db
        .prepare(
          "SELECT * FROM escalations WHERE status IN ('open', 'claimed') AND source_lang = ? AND target_lang = ? ORDER BY created_at ASC",
        )
        .all(sourceLang, targetLang)
    } else {
      rows = db.prepare("SELECT * FROM escalations WHERE status IN ('open', 'claimed') ORDER BY created_at ASC").all()
    }
    res.json(rows.map(toEscalation))
  })

  // Lightweight polling endpoint for the clinician app to track an escalation's
  // live queue position, presence, and reviewer.
  app.get('/api/escalations/:id/status', (req, res) => {
    const row = getEscalation(req.params.id)
    if (!row) return res.status(404).json({ error: 'Escalation not found.' })
    res.json({
      status: row.status,
      position: queuePosition(row),
      translatorsOnline: translatorsOnlineFor(row.source_lang, row.target_lang),
      claimedBy: getTranslatorName(row.claimed_by),
    })
  })

  app.post('/api/escalations/:id/claim', requireTranslator, (req, res) => {
    if (!getEscalation(req.params.id)) return res.status(404).json({ error: 'Escalation not found.' })
    // Both `open` and `timed_out` rows are claimable — a late claim after timeout
    // is still valuable and will re-broadcast on resolve.
    const info = db
      .prepare("UPDATE escalations SET status = 'claimed', claimed_by = ? WHERE id = ? AND status IN ('open', 'timed_out')")
      .run(req.translatorId, req.params.id)
    if (info.changes === 0) return res.status(409).json({ error: 'Escalation is not claimable.' })
    const escalation = withMeta(getEscalation(req.params.id))
    broadcast('escalation_claimed', escalation)
    res.json(escalation)
  })

  app.post('/api/escalations/:id/release', requireTranslator, (req, res) => {
    if (!getEscalation(req.params.id)) return res.status(404).json({ error: 'Escalation not found.' })
    const info = db
      .prepare("UPDATE escalations SET status = 'open', claimed_by = NULL WHERE id = ? AND status = 'claimed'")
      .run(req.params.id)
    if (info.changes === 0) return res.status(409).json({ error: 'Escalation is not claimed.' })
    const escalation = withMeta(getEscalation(req.params.id))
    broadcast('escalation_released', escalation)
    res.json(escalation)
  })

  app.post('/api/escalations/:id/resolve', requireTranslator, (req, res) => {
    const { correctedTranslation, editedSpans } = req.body ?? {}
    if (typeof correctedTranslation !== 'string' || !correctedTranslation.trim()) {
      return res.status(400).json({ error: 'correctedTranslation is required.' })
    }
    if (!getEscalation(req.params.id)) return res.status(404).json({ error: 'Escalation not found.' })
    // `timed_out` rows remain resolvable — a late resolution still delivers the
    // corrected translation to the clinician app via escalation_resolved.
    const info = db
      .prepare(
        `UPDATE escalations
         SET status = 'resolved', corrected_translation = ?, edited_spans_json = ?, resolved_at = ?
         WHERE id = ? AND status IN ('open', 'claimed', 'timed_out')`,
      )
      .run(correctedTranslation.trim(), editedSpans ? JSON.stringify(editedSpans) : null, Date.now(), req.params.id)
    if (info.changes === 0) return res.status(409).json({ error: 'Escalation is already resolved or cancelled.' })
    const escalation = withMeta(getEscalation(req.params.id))
    broadcast('escalation_resolved', escalation)
    res.json(escalation)
  })

  app.get('/api/escalations/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.flushHeaders()
    res.write(': connected\n\n')
    // Optional `?token=` marks this connection as an authenticated translator,
    // feeding presence counts. The clinician app connects without a token.
    const token = typeof req.query.token === 'string' ? req.query.token : ''
    if (token) {
      const session = db.prepare('SELECT * FROM sessions WHERE token = ?').get(token)
      if (session) {
        const t = db.prepare('SELECT * FROM translators WHERE id = ?').get(session.translator_id)
        if (t) {
          res.translatorId = t.id
          res.languagePairs = JSON.parse(t.language_pairs)
        }
      }
    }
    streamClients.add(res)
    res.on('close', () => streamClients.delete(res))
  })
}
