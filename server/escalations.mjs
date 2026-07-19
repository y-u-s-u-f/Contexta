import crypto from 'crypto'
import { db, verifyPin } from './db.mjs'
import { SUPPORTED } from './languages.mjs'

const TRIGGERS = new Set(['low_confidence', 'pharmacy_terms', 'manual'])
const HEARTBEAT_MS = 25_000

// --- SSE broadcast (shared across all connected translator apps) ---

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

function requireTranslator(req, res, next) {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7) : ''
  const session = token ? db.prepare('SELECT * FROM sessions WHERE token = ?').get(token) : undefined
  if (!session) return res.status(401).json({ error: 'Invalid or missing token.' })
  req.translatorId = session.translator_id
  next()
}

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
    const escalation = toEscalation(getEscalation(info.lastInsertRowid))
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

  app.post('/api/escalations/:id/claim', requireTranslator, (req, res) => {
    if (!getEscalation(req.params.id)) return res.status(404).json({ error: 'Escalation not found.' })
    const info = db
      .prepare("UPDATE escalations SET status = 'claimed', claimed_by = ? WHERE id = ? AND status = 'open'")
      .run(req.translatorId, req.params.id)
    if (info.changes === 0) return res.status(409).json({ error: 'Escalation is not open.' })
    const escalation = toEscalation(getEscalation(req.params.id))
    broadcast('escalation_claimed', escalation)
    res.json(escalation)
  })

  app.post('/api/escalations/:id/release', requireTranslator, (req, res) => {
    if (!getEscalation(req.params.id)) return res.status(404).json({ error: 'Escalation not found.' })
    const info = db
      .prepare("UPDATE escalations SET status = 'open', claimed_by = NULL WHERE id = ? AND status = 'claimed'")
      .run(req.params.id)
    if (info.changes === 0) return res.status(409).json({ error: 'Escalation is not claimed.' })
    const escalation = toEscalation(getEscalation(req.params.id))
    broadcast('escalation_released', escalation)
    res.json(escalation)
  })

  app.post('/api/escalations/:id/resolve', requireTranslator, (req, res) => {
    const { correctedTranslation, editedSpans } = req.body ?? {}
    if (typeof correctedTranslation !== 'string' || !correctedTranslation.trim()) {
      return res.status(400).json({ error: 'correctedTranslation is required.' })
    }
    if (!getEscalation(req.params.id)) return res.status(404).json({ error: 'Escalation not found.' })
    const info = db
      .prepare(
        `UPDATE escalations
         SET status = 'resolved', corrected_translation = ?, edited_spans_json = ?, resolved_at = ?
         WHERE id = ? AND status IN ('open', 'claimed')`,
      )
      .run(correctedTranslation.trim(), editedSpans ? JSON.stringify(editedSpans) : null, Date.now(), req.params.id)
    if (info.changes === 0) return res.status(409).json({ error: 'Escalation is already resolved or cancelled.' })
    const escalation = toEscalation(getEscalation(req.params.id))
    broadcast('escalation_resolved', escalation)
    res.json(escalation)
  })

  app.get('/api/escalations/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream')
    res.setHeader('Cache-Control', 'no-cache')
    res.setHeader('Connection', 'keep-alive')
    res.flushHeaders()
    res.write(': connected\n\n')
    streamClients.add(res)
    res.on('close', () => streamClients.delete(res))
  })
}
