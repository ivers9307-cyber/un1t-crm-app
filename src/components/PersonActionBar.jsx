'use client'

// PERSON-ACTIONS.1 — the reusable per-contact action affordance:
// Message / Task / Sequence behind one consistent control. The audit
// flagged ~10 divergent per-person entry points; this collapses the
// generic ones into a single component so a pipeline card, a contact
// header, etc. all offer the same actions the same way.
//
// Generalised out of DealCard's bespoke 3-dots-menu + centred-modal
// machinery (which only offered "Add to sequence"). Renders a kebab
// trigger → dropdown of actions; Task + Sequence open in a fixed,
// centred overlay (a popover spills past a 256px kanban column and
// gets clipped — the same reason DealCard used a centred modal), and
// Message deep-links to the contact's window-aware composer
// (`/contacts/[id]#message`).
//
// Self-contains stopPropagation on every handler so it's safe to drop
// inside a clickable parent (e.g. a kanban card whose body navigates).

import { useRouter } from 'next/navigation'
import { useState, useRef, useEffect, useTransition } from 'react'
import { MoreVertical, MessageSquare, CheckSquare, Repeat, Snowflake, RotateCcw, FileX, UserCheck, Loader2 } from 'lucide-react'
import dynamic from 'next/dynamic'
import { postActivityWrite } from '@/lib/activity-write-gate'
import { CONTACT_CHANNELS, CONTACT_OUTCOMES } from '@/lib/contact-log'

// SequencePicker is heavy + only needed once the operator opens an
// action — lazy-load it (mirrors the DealCard PERF.3 note).
const SequencePicker = dynamic(() => import('./SequencePicker'), { ssr: false })
// CANCEL-FORM.4 — same reason: only loaded once the operator opens it.
const SendCancellationFormModal = dynamic(() => import('./SendCancellationFormModal'), { ssr: false })

const ACTION_DEFS = {
  message: { label: 'Message', icon: MessageSquare },
  task: { label: 'Task', icon: CheckSquare },
  // CONTACTLOG.1 — a call, WhatsApp or email on the contact's timeline
  // (POST /api/contacts/[id]/contact-log).
  log_contact: { label: 'Log a contact', icon: UserCheck },
  sequence: { label: 'Sequence', icon: Repeat },
  // FUNNEL.4 — label/icon are dynamic (see renderColdItem); this entry just
  // keeps 'cold' a recognised action so callers can opt in via `actions`.
  cold: { label: 'Cold', icon: Snowflake },
  // CANCEL-FORM.4 — staff send the member a single-use pause/cancel form link.
  cancel_form: { label: 'Send cancellation form', icon: FileX },
}

export default function PersonActionBar({
  contactId,
  locationId,
  actions = ['message', 'task', 'sequence'],
  // FUNNEL.4 — when the 'cold' action is enabled, this drives the toggle
  // label: true → "Return to pipeline" (clear), false → "Mark as Cold".
  isCold = false,
  // HATCHCOLD.2 — the studio of the board this bar is drawn on (card or
  // drawer). Cold then applies on THAT board, also for a contact whose home is
  // another studio. Unset (the contact page) = the contact's home studio.
  boardLocationId = null,
  // COLDMOVE.1 — called with the new state (true = now Cold) once a Cold press
  // has been SAVED, never on a refusal. The contact panel closes on it.
  onColdToggled = null,
  align = 'right',
  className = '',
}) {
  const router = useRouter()
  // COLDMOVE.1 — true while the board is being read again after a Cold press
  // (router.refresh() inside a transition stays pending until the fresh page is
  // drawn), so the trigger is busy until the card has actually moved.
  const [refreshing, startRefresh] = useTransition()
  const [menuOpen, setMenuOpen] = useState(false)
  const [overlay, setOverlay] = useState(null) // 'task' | 'sequence' | 'cancel_form' | null
  const [saving, setSaving] = useState(false)
  const [taskError, setTaskError] = useState(null)
  // Two refs — trigger + dropdown — so the outside-click handler skips
  // closing when the click lands in either (the DealCard v1 bug:
  // mousedown closed the menu before the item's click could fire).
  const buttonRef = useRef(null)
  const menuRef = useRef(null)

  useEffect(() => {
    if (!menuOpen) return
    function onClick(e) {
      if (buttonRef.current?.contains(e.target)) return
      if (menuRef.current?.contains(e.target)) return
      setMenuOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [menuOpen])

  function pick(action, e) {
    e?.stopPropagation()
    setMenuOpen(false)
    if (action === 'message') {
      // Deep-link to the contact's composer (anchored #message section).
      if (contactId) router.push(`/contacts/${contactId}#message`)
      return
    }
    if (action === 'cold') { toggleCold() ; return }
    setTaskError(null)
    setOverlay(action)
  }

  // FUNNEL.4 — mark Cold (off the pipeline) / return to the pipeline. The
  // classifier re-places the deal server-side; refresh to reflect it.
  async function toggleCold() {
    if (saving) return
    setSaving(true)
    try {
      const res = await fetch(`/api/contacts/${contactId}/pipeline-status`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cold: !isCold, ...(boardLocationId ? { location_id: boardLocationId } : {}) }),
      })
      if (!res.ok) {
        let msg = 'Could not update pipeline status'
        try { const j = await res.json(); msg = j.error || msg } catch { /* non-JSON */ }
        alert(msg)
        return
      }
      // COLDMOVE.1 — the host first, THEN the redraw. Next's router throws away
      // a refresh that is still out when a navigation starts, and runs a
      // refresh that starts behind a navigation once it has finished
      // (app-router-instance.js, dispatchAction, read in 16.4.6). The contact
      // panel closes by navigating. Today that navigation brings a fresh page
      // by itself (a dynamic page is not kept in the browser's router cache,
      // staleTimes.dynamic = 0), so either order redraws the board; this order
      // does not depend on that setting.
      onColdToggled?.(!isCold)
      startRefresh(() => { router.refresh() })
    } catch {
      alert('Could not update pipeline status')
    } finally {
      setSaving(false)
    }
  }

  // C148 ACTWRITEGATEWEB.1 — POST /api/activities/tasks (web Tasks AND
  // Contacts at the studio, and the contact must be AT that studio). It used
  // to be a browser insert judged by RLS on the phone keys, and it never read
  // the answer: a refused save closed the overlay as if it had worked.
  async function addTask(e) {
    e.preventDefault()
    e.stopPropagation()
    const fd = new FormData(e.target)
    const subject = (fd.get('subject') || '').toString().trim()
    if (!subject) return
    setSaving(true)
    setTaskError(null)
    // The route makes it a task (mig 073: the manual form always does).
    const outcome = await postActivityWrite('/api/activities/tasks', {
      contact_id: contactId,
      subject,
      type: fd.get('type') || 'call',
      due_date: fd.get('due_date') || null,
      due_time: fd.get('due_time') || null,
      note: fd.get('note') || null,
      location_id: locationId,
    })
    setSaving(false)
    if (!outcome.ok) { setTaskError(outcome.message); return }
    setOverlay(null)
    router.refresh()
  }

  // CONTACTLOG.1 — pick the channel, then one click per outcome; the note is
  // optional. A refusal keeps the overlay open with the route's reason, like
  // the task form.
  async function logContact(outcome, e) {
    e?.preventDefault()
    e?.stopPropagation()
    if (saving) return
    const form = e?.currentTarget?.form
    const fd = form ? new FormData(form) : null
    const note = fd ? (fd.get('note') || '').toString().trim() : ''
    const channel = (fd?.get('channel') || 'call').toString()
    setSaving(true)
    setTaskError(null)
    const result = await postActivityWrite(`/api/contacts/${contactId}/contact-log`, {
      location_id: locationId,
      channel,
      outcome,
      note: note || null,
    })
    setSaving(false)
    if (!result.ok) { setTaskError(result.message); return }
    setOverlay(null)
    router.refresh()
  }

  const items = actions.filter((a) => ACTION_DEFS[a])
  if (!contactId || items.length === 0) return null
  // COLDMOVE.1 — a press is answered at once: the menu has closed by the time
  // the request goes out, and at a un1t.online studio the answer takes two to
  // five seconds (the whole board is placed again). With nothing to see for
  // that long, people pressed again (the audit log, Oct to Dec 2026).
  const busy = saving || refreshing

  return (
    <div className={`relative ${className}`} onClick={(e) => e.stopPropagation()}>
      <button
        ref={buttonRef}
        type="button"
        onClick={(e) => { e.stopPropagation(); setMenuOpen((o) => !o) }}
        disabled={busy}
        aria-busy={busy || undefined}
        className="shrink-0 text-un1t-subtle hover:text-un1t-text p-0.5 -m-0.5 rounded disabled:cursor-wait"
        title="Actions"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        {busy ? <Loader2 size={14} className="animate-spin" /> : <MoreVertical size={14} />}
      </button>

      {menuOpen && (
        <div
          ref={menuRef}
          role="menu"
          className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} top-7 z-20 bg-un1t-surface border border-un1t-border rounded-md shadow-lg py-1 min-w-[150px]`}
        >
          {items.map((a) => {
            // FUNNEL.4 — the Cold toggle: dynamic label + icon, and a subtle
            // divider above it since it's a state change, not a compose action.
            if (a === 'cold') {
              const Icon = isCold ? RotateCcw : Snowflake
              const label = isCold ? 'Return to pipeline' : 'Mark as Cold'
              return (
                <button
                  key={a}
                  type="button"
                  role="menuitem"
                  disabled={saving}
                  onClick={(e) => pick(a, e)}
                  className="w-full text-left px-3 py-1.5 text-xs text-un1t-text hover:bg-un1t-border/40 flex items-center gap-2 border-t border-un1t-border/60 disabled:opacity-50"
                >
                  <Icon size={13} className="text-un1t-subtle" /> {label}
                </button>
              )
            }
            const { label, icon: Icon } = ACTION_DEFS[a]
            return (
              <button
                key={a}
                type="button"
                role="menuitem"
                onClick={(e) => pick(a, e)}
                className="w-full text-left px-3 py-1.5 text-xs text-un1t-text hover:bg-un1t-border/40 flex items-center gap-2"
              >
                <Icon size={13} className="text-un1t-subtle" /> {label}
              </button>
            )
          })}
        </div>
      )}

      {/* Task overlay — fixed centred so it never clips inside a narrow
          column. */}
      {overlay === 'task' && (
        <Overlay onClose={() => setOverlay(null)}>
          <form
            onSubmit={addTask}
            onClick={(e) => e.stopPropagation()}
            className="bg-un1t-surface border border-un1t-border rounded-lg p-4 w-80 shadow-lg space-y-2"
          >
            <input
              name="subject"
              placeholder="Follow up with lead"
              required
              autoFocus
              className="w-full bg-un1t-bg border border-un1t-border rounded px-2 py-1.5 text-sm text-un1t-text placeholder:text-un1t-muted focus:outline-none focus:border-un1t-muted"
            />
            <select
              name="type"
              className="w-full bg-un1t-bg border border-un1t-border rounded px-2 py-1.5 text-sm text-un1t-text focus:outline-none focus:border-un1t-muted"
            >
              <option value="call">Call</option>
              <option value="email">Email</option>
              <option value="meeting">Meeting</option>
              <option value="task">Task</option>
            </select>
            <div className="flex gap-2">
              <input
                name="due_date"
                type="date"
                className="flex-1 bg-un1t-bg border border-un1t-border rounded px-2 py-1.5 text-sm text-un1t-text focus:outline-none focus:border-un1t-muted"
              />
              <input
                name="due_time"
                type="time"
                className="w-28 bg-un1t-bg border border-un1t-border rounded px-2 py-1.5 text-sm text-un1t-text focus:outline-none focus:border-un1t-muted"
              />
            </div>
            <textarea
              name="note"
              rows={2}
              placeholder="Optional note..."
              className="w-full bg-un1t-bg border border-un1t-border rounded p-2 text-sm text-un1t-text placeholder:text-un1t-muted resize-none focus:outline-none focus:border-un1t-muted"
            />
            {taskError && <p role="alert" className="text-xs text-red-400">{taskError}</p>}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setOverlay(null)} className="text-xs text-un1t-subtle hover:text-un1t-text">
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="text-xs px-3 py-1 bg-un1t-text text-un1t-bg rounded font-medium hover:bg-un1t-accent disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save task'}
              </button>
            </div>
          </form>
        </Overlay>
      )}

      {/* CONTACTLOG.1 — log a contact: channel, outcome, note optional. */}
      {overlay === 'log_contact' && (
        <Overlay onClose={() => setOverlay(null)}>
          <form
            onSubmit={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
            className="bg-un1t-surface border border-un1t-border rounded-lg p-4 w-80 shadow-lg space-y-2"
            aria-label="Log a contact"
          >
            <p className="text-sm font-medium text-un1t-text">Log a contact</p>
            <fieldset className="flex gap-1">
              <legend className="sr-only">How</legend>
              {Object.entries(CONTACT_CHANNELS).map(([key, label]) => (
                <label key={key} className="flex-1 cursor-pointer">
                  <input type="radio" name="channel" value={key} defaultChecked={key === 'call'} className="peer sr-only" />
                  <span className="block text-center text-xs px-2 py-1.5 rounded border border-un1t-border text-un1t-subtle peer-checked:bg-un1t-text peer-checked:text-un1t-bg peer-checked:border-un1t-text peer-focus-visible:ring-2 peer-focus-visible:ring-un1t-accent">
                    {label}
                  </span>
                </label>
              ))}
            </fieldset>
            <textarea
              name="note"
              rows={2}
              placeholder="Optional note..."
              maxLength={2000}
              className="w-full bg-un1t-bg border border-un1t-border rounded p-2 text-sm text-un1t-text placeholder:text-un1t-muted resize-none focus:outline-none focus:border-un1t-muted"
            />
            {taskError && <p role="alert" className="text-xs text-red-400">{taskError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" onClick={() => setOverlay(null)} className="text-xs text-un1t-subtle hover:text-un1t-text mr-auto">
                Cancel
              </button>
              {Object.entries(CONTACT_OUTCOMES).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  disabled={saving}
                  onClick={(e) => logContact(key, e)}
                  className="text-xs px-3 py-1 bg-un1t-text text-un1t-bg rounded font-medium hover:bg-un1t-accent disabled:opacity-50"
                >
                  {label.charAt(0).toUpperCase() + label.slice(1)}
                </button>
              ))}
            </div>
          </form>
        </Overlay>
      )}

      {/* CANCEL-FORM.4 — send the cancellation form link */}
      {overlay === 'cancel_form' && (
        <Overlay onClose={() => setOverlay(null)}>
          <SendCancellationFormModal
            contactId={contactId}
            onClose={() => setOverlay(null)}
            onSent={() => router.refresh()}
          />
        </Overlay>
      )}

      {/* Sequence overlay */}
      {overlay === 'sequence' && (
        <Overlay onClose={() => setOverlay(null)}>
          <div onClick={(e) => e.stopPropagation()}>
            <SequencePicker
              contactIds={[contactId]}
              locationId={locationId}
              variant="modal"
              onClose={() => setOverlay(null)}
            />
          </div>
        </Overlay>
      )}
    </div>
  )
}

// Fixed, centred overlay floating above everything regardless of the
// host layout's width/clipping. Click outside closes.
function Overlay({ children, onClose }) {
  return (
    <div
      className="fixed inset-0 z-50 bg-black/60 flex items-start justify-center pt-24 px-4"
      onClick={onClose}
    >
      {children}
    </div>
  )
}
