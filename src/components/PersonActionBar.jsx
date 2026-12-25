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
import { ChevronDown, MoreVertical, MessageSquare, CheckSquare, Repeat, Snowflake, RotateCcw, FileX, UserCheck, Loader2 } from 'lucide-react'
import dynamic from 'next/dynamic'
import { Button, Modal } from '@/components/ui'
import { buttonClasses } from '@/components/ui/styles'
import { INPUT } from '@/components/field-classes'
import { FIELD, TOUCH } from '@/components/contact/profile-ui'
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
  // The contact page: a button that says "Actions" instead of the small dots.
  large = false,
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
  const [coldError, setColdError] = useState(null)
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
        setColdError(msg)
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
      setColdError('Could not update pipeline status')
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
        className={large
          ? buttonClasses({ variant: 'secondary', className: `disabled:cursor-wait ${TOUCH}` })
          : "relative max-md:after:absolute max-md:after:-inset-x-3 max-md:after:-inset-y-3.5 max-md:after:content-[''] shrink-0 rounded p-0.5 -m-0.5 text-un1t-subtle hover:text-un1t-text disabled:cursor-wait"}
        title="Actions"
        aria-label={large ? undefined : 'Actions'}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
      >
        {large && 'Actions'}
        {busy
          ? <Loader2 size={large ? 16 : 14} className="animate-spin" aria-hidden="true" />
          : large ? <ChevronDown size={16} aria-hidden="true" /> : <MoreVertical size={14} aria-hidden="true" />}
      </button>

      {menuOpen && (
        <div
          ref={menuRef}
          role="menu"
          className={`absolute ${align === 'right' ? 'right-0' : 'left-0'} ${large ? 'top-full mt-1' : 'top-7'} z-20 min-w-[180px] rounded-xl border border-un1t-border bg-un1t-bg py-1 shadow-lg`}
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
                  className="flex min-h-[44px] w-full items-center gap-2 border-t border-un1t-border px-3 text-left text-sm text-un1t-text hover:bg-un1t-control-hover disabled:opacity-50 md:min-h-[36px]"
                >
                  <Icon size={16} className="text-un1t-subtle" aria-hidden="true" /> {label}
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
                className="flex min-h-[44px] w-full items-center gap-2 whitespace-nowrap px-3 text-left text-sm text-un1t-text hover:bg-un1t-control-hover md:min-h-[36px]"
              >
                <Icon size={16} className="text-un1t-subtle" aria-hidden="true" /> {label}
              </button>
            )
          })}
        </div>
      )}

      {/* A refused Cold press, in place of a browser alert. A dialog and not a
          toast: this bar is drawn on every pipeline card. */}
      <Modal
        open={Boolean(coldError)}
        onClose={() => setColdError(null)}
        title="Pipeline not changed"
        size="sm"
        footer={<Button type="button" onClick={() => setColdError(null)}>Close</Button>}
      >
        <p role="alert" className="text-sm text-un1t-text">{coldError}</p>
      </Modal>

      {/* Task overlay — fixed centred so it never clips inside a narrow
          column. */}
      {overlay === 'task' && (
        <Overlay onClose={() => setOverlay(null)}>
          <form
            onSubmit={addTask}
            onClick={(e) => e.stopPropagation()}
            className="w-80 max-w-full space-y-3 rounded-xl border border-un1t-border bg-un1t-bg p-4 shadow-lg"
          >
            <input
              name="subject"
              placeholder="Follow up with lead"
              required
              autoFocus
              className={FIELD}
            />
            <select
              name="type"
              className={FIELD}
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
                className={`flex-1 ${INPUT}`}
              />
              <input
                name="due_time"
                type="time"
                className={`w-28 ${INPUT}`}
              />
            </div>
            <textarea
              name="note"
              rows={2}
              placeholder="Optional note..."
              className={`${FIELD} resize-none`}
            />
            {taskError && <p role="alert" className="text-sm text-un1t-danger">{taskError}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" className={TOUCH} onClick={() => setOverlay(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className={TOUCH} disabled={saving}>
                {saving ? 'Saving...' : 'Save task'}
              </Button>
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
            className="w-80 max-w-full space-y-3 rounded-xl border border-un1t-border bg-un1t-bg p-4 shadow-lg"
            aria-label="Log a contact"
          >
            <p className="text-base font-semibold text-un1t-text">Log a contact</p>
            <fieldset className="flex gap-1.5">
              <legend className="sr-only">How</legend>
              {Object.entries(CONTACT_CHANNELS).map(([key, label]) => (
                <label key={key} className="flex-1 cursor-pointer">
                  <input type="radio" name="channel" value={key} defaultChecked={key === 'call'} className="peer sr-only" />
                  <span className="flex items-center justify-center rounded-lg border border-un1t-border px-2 py-2 text-sm text-un1t-subtle max-md:min-h-[44px] peer-checked:border-un1t-accent peer-checked:bg-un1t-accent peer-checked:text-white green:peer-checked:bg-un1t-selected green:peer-checked:text-un1t-text peer-focus-visible:ring-2 peer-focus-visible:ring-un1t-accent">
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
              className={`${FIELD} resize-none`}
            />
            {taskError && <p role="alert" className="text-sm text-un1t-danger">{taskError}</p>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button type="button" variant="ghost" size="sm" className={`mr-auto ${TOUCH}`} onClick={() => setOverlay(null)}>
                Cancel
              </Button>
              {Object.entries(CONTACT_OUTCOMES).map(([key, label]) => (
                <Button
                  key={key}
                  type="button"
                  variant="secondary"
                  size="sm"
                  className={TOUCH}
                  disabled={saving}
                  onClick={(e) => logContact(key, e)}
                >
                  {label.charAt(0).toUpperCase() + label.slice(1)}
                </Button>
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
