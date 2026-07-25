import { useEffect, useRef, useState } from 'react'
import type { ConversationListItem, Lang, SaveStatus } from '../lib/types'
import { langName } from '../lib/languages'

interface Props {
  open: boolean
  onClose: () => void
  conversations: ConversationListItem[]
  loading: boolean
  activeId: number | null
  // Current (on-screen) session state, for the save affordance + guards.
  savingEnabled: boolean
  saveStatus: SaveStatus
  currentHasContent: boolean
  // Consent (PHI) — first save per browser shows an inline note before enabling.
  showConsent: boolean
  onRequestSave: () => void
  onConfirmConsent: () => void
  onDismissConsent: () => void
  // List actions.
  onOpenConversation: (id: number) => void
  onNewConversation: () => void
  onRename: (id: number, title: string) => void
  onDelete: (id: number) => void
}

// Compact relative timestamp ("just now", "5m", "3h", "2d", or a date past a week).
function relativeTime(ms: number): string {
  const diff = Date.now() - ms
  const s = Math.round(diff / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h ago`
  const d = Math.round(h / 24)
  if (d < 7) return `${d}d ago`
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function langPair(clinician: Lang, patient: Lang): string {
  return `${clinician.toUpperCase()} ⇄ ${patient.toUpperCase()}`
}

export default function Sidebar({
  open,
  onClose,
  conversations,
  loading,
  activeId,
  savingEnabled,
  saveStatus,
  currentHasContent,
  showConsent,
  onRequestSave,
  onConfirmConsent,
  onDismissConsent,
  onOpenConversation,
  onNewConversation,
  onRename,
  onDelete,
}: Props) {
  const [editingId, setEditingId] = useState<number | null>(null)
  const [editValue, setEditValue] = useState('')
  const [confirmingDelete, setConfirmingDelete] = useState<number | null>(null)
  const editRef = useRef<HTMLInputElement>(null)

  // Close on Escape while the drawer is open.
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingId !== null) setEditingId(null)
        else if (confirmingDelete !== null) setConfirmingDelete(null)
        else onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, editingId, confirmingDelete, onClose])

  useEffect(() => {
    if (editingId !== null) editRef.current?.focus()
  }, [editingId])

  const startRename = (c: ConversationListItem) => {
    setConfirmingDelete(null)
    setEditingId(c.id)
    setEditValue(c.title ?? '')
  }
  const commitRename = () => {
    if (editingId === null) return
    const title = editValue.trim()
    if (title) onRename(editingId, title)
    setEditingId(null)
  }

  return (
    <>
      {/* Backdrop (click to dismiss). */}
      <div
        aria-hidden
        onClick={onClose}
        className={`fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-[1px] transition-opacity dark:bg-black/50 ${
          open ? 'opacity-100' : 'pointer-events-none opacity-0'
        }`}
      />

      <aside
        aria-label="Saved conversations"
        aria-hidden={!open}
        className={`fixed inset-y-0 left-0 z-50 flex w-[86vw] max-w-80 flex-col border-r border-slate-900/10 bg-white shadow-2xl transition-transform duration-200 ease-out dark:border-white/10 dark:bg-slate-900 ${
          open ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        {/* Header */}
        <div className="flex items-center gap-2 border-b border-slate-900/5 px-4 py-3 dark:border-white/10">
          <span className="mr-auto text-[13px] font-semibold tracking-tight text-ink">Conversations</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close sidebar"
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/5 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
          >
            <svg viewBox="0 0 24 24" className="h-4.5 w-4.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        </div>

        {/* Save affordance / consent */}
        <div className="border-b border-slate-900/5 px-3 py-3 dark:border-white/10">
          {showConsent ? (
            <div className="rounded-xl bg-teal-50 p-3 text-[12px] leading-relaxed text-teal-900 ring-1 ring-teal-600/20 dark:bg-teal-500/10 dark:text-teal-100 dark:ring-teal-400/25">
              <p className="mb-2 font-semibold">Save this conversation?</p>
              <p className="mb-3 text-teal-800/90 dark:text-teal-100/80">
                Saving stores this conversation — including both languages&apos; text — on the Contexta
                server so you can reopen it later. Saved conversations auto-delete after 30 days, and you
                can delete any conversation at any time.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={onConfirmConsent}
                  className="rounded-full bg-teal-700 px-3 py-1.5 text-[12px] font-semibold text-white shadow-sm transition hover:bg-teal-800"
                >
                  Save conversation
                </button>
                <button
                  type="button"
                  onClick={onDismissConsent}
                  className="rounded-full px-3 py-1.5 text-[12px] font-semibold text-teal-800 transition hover:bg-teal-600/10 dark:text-teal-200"
                >
                  Not now
                </button>
              </div>
            </div>
          ) : savingEnabled ? (
            <div className="flex items-center gap-2 rounded-xl bg-teal-50 px-3 py-2 text-[12px] font-semibold text-teal-700 ring-1 ring-teal-600/20 dark:bg-teal-500/10 dark:text-teal-300 dark:ring-teal-400/25">
              <span className="relative flex h-2 w-2">
                {saveStatus === 'saving' && (
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-teal-500/60" />
                )}
                <span
                  className={`relative inline-flex h-2 w-2 rounded-full ${
                    saveStatus === 'error' ? 'bg-rose-500' : 'bg-teal-500'
                  }`}
                />
              </span>
              {saveStatus === 'saving'
                ? 'Saving…'
                : saveStatus === 'error'
                  ? 'Save failed — retrying'
                  : 'Saving is on for this conversation'}
            </div>
          ) : (
            <button
              type="button"
              onClick={onRequestSave}
              className="flex w-full items-center justify-center gap-2 rounded-xl bg-teal-700 px-3 py-2 text-[12px] font-semibold text-white shadow-sm transition hover:bg-teal-800"
            >
              <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z" />
                <path d="M17 21v-8H7v8M7 3v5h8" />
              </svg>
              Save this conversation
            </button>
          )}
        </div>

        {/* New conversation */}
        <div className="px-3 pt-3">
          <button
            type="button"
            onClick={onNewConversation}
            className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-[13px] font-semibold text-slate-600 ring-1 ring-slate-900/10 transition hover:bg-slate-900/5 hover:text-slate-800 dark:text-slate-300 dark:ring-white/10 dark:hover:bg-white/5 dark:hover:text-slate-100"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4 text-teal-700 dark:text-teal-400" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M12 5v14M5 12h14" />
            </svg>
            New conversation
          </button>
        </div>

        {/* List */}
        <div className="flex-1 overflow-y-auto px-3 py-3">
          {loading ? (
            <p className="px-1 py-6 text-center text-[12px] text-slate-400">Loading…</p>
          ) : conversations.length === 0 ? (
            <p className="px-2 py-6 text-center text-[12px] leading-relaxed text-slate-400 dark:text-slate-500">
              No saved conversations yet. Turn on saving above to keep this one.
            </p>
          ) : (
            <ul className="flex flex-col gap-1">
              {conversations.map((c) => {
                const isActive = c.id === activeId
                const isEditing = c.id === editingId
                const isConfirming = c.id === confirmingDelete
                const title = c.title?.trim() || c.preview?.trim() || 'Untitled conversation'
                return (
                  <li
                    key={c.id}
                    className={`group rounded-xl px-3 py-2 transition ${
                      isActive
                        ? 'bg-teal-50 ring-1 ring-teal-600/20 dark:bg-teal-500/10 dark:ring-teal-400/25'
                        : 'hover:bg-slate-900/5 dark:hover:bg-white/5'
                    }`}
                  >
                    {isEditing ? (
                      <input
                        ref={editRef}
                        value={editValue}
                        onChange={(e) => setEditValue(e.target.value)}
                        onBlur={commitRename}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename()
                          else if (e.key === 'Escape') setEditingId(null)
                        }}
                        className="w-full rounded-lg border border-teal-500/40 bg-white px-2 py-1 text-[13px] text-ink outline-none focus:border-teal-600 dark:bg-slate-800"
                      />
                    ) : (
                      <button
                        type="button"
                        onClick={() => onOpenConversation(c.id)}
                        className="block w-full text-left"
                      >
                        <span className="block truncate text-[13px] font-semibold text-ink">{title}</span>
                        <span className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-400 dark:text-slate-500">
                          <span title={`${langName(c.clinicianLang)} ⇄ ${langName(c.patientLang)}`}>
                            {langPair(c.clinicianLang, c.patientLang)}
                          </span>
                          <span aria-hidden>·</span>
                          <span>{c.exchangeCount} {c.exchangeCount === 1 ? 'turn' : 'turns'}</span>
                          <span aria-hidden>·</span>
                          <span>{relativeTime(c.updatedAt)}</span>
                        </span>
                        {c.preview && !c.title && (
                          <span className="mt-0.5 block truncate text-[11px] text-slate-400 dark:text-slate-500">
                            {c.preview}
                          </span>
                        )}
                      </button>
                    )}

                    {/* Row actions */}
                    {!isEditing && (
                      <div className="mt-1.5 flex items-center gap-1">
                        {isConfirming ? (
                          <>
                            <span className="mr-auto text-[11px] font-semibold text-rose-600 dark:text-rose-400">Delete permanently?</span>
                            <button
                              type="button"
                              onClick={() => {
                                onDelete(c.id)
                                setConfirmingDelete(null)
                              }}
                              className="rounded-full bg-rose-600 px-2 py-0.5 text-[11px] font-semibold text-white transition hover:bg-rose-700"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmingDelete(null)}
                              className="rounded-full px-2 py-0.5 text-[11px] font-semibold text-slate-500 transition hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
                            >
                              Cancel
                            </button>
                          </>
                        ) : (
                          <div className="ml-auto flex items-center gap-0.5 opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                            <button
                              type="button"
                              onClick={() => startRename(c)}
                              aria-label="Rename conversation"
                              title="Rename"
                              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 transition hover:bg-slate-900/10 hover:text-slate-600 dark:hover:bg-white/10 dark:hover:text-slate-300"
                            >
                              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                <path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" />
                              </svg>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingId(null)
                                setConfirmingDelete(c.id)
                              }}
                              aria-label="Delete conversation"
                              title="Delete"
                              className="flex h-7 w-7 items-center justify-center rounded-full text-slate-400 transition hover:bg-rose-500/10 hover:text-rose-600 dark:hover:text-rose-400"
                            >
                              <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                                <path d="M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m2 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
                              </svg>
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        {currentHasContent && !savingEnabled && (
          <p className="border-t border-slate-900/5 px-4 py-2.5 text-[11px] leading-relaxed text-slate-400 dark:border-white/10 dark:text-slate-500">
            The current conversation is not being saved. Nothing leaves this device until you turn saving on.
          </p>
        )}
      </aside>
    </>
  )
}
