// MOBILE-INBOX.1 — who owns an inbox thread, from the phone.
//
// The web inbox has had "Assigned to …" on all three channels since
// INBOXASSIGN.1 (src/lib/inbox-assignment.js): the WhatsApp webhook, the
// Instagram agent and the mail push page ONLY the owner of an assigned
// thread, so an owner set here changes who is woken up. The phone could
// neither see nor change it.
//
// Three symmetrical routes, one per channel, each judging the THREAD's own
// studio (never the active one) and answering 404 for a thread the caller may
// not have:
//   GET  → { assigned_to, assignee_name, viewer_id, staff: [{ id, full_name }] }
//   POST { assignee: 'me' | null | <profile id> } → { assigned_to, assignee_name }
// The server decides who may be named and writes; last write wins. This file
// only asks, and holds the words the phone shows.
//
// The words mirror the web's (src/lib/inbox-owner.js and
// src/components/inbox/AssignControl.jsx; the phone cannot import src/).
// tests/mobile-inbox-assign-parity.test.js fails when they drift.
//
// Nothing here throws and every call is time-boxed: a sheet can only clear its
// spinner if the promise settles.

import { api } from './api'
import { withTimeout } from './upload-slots'

export const ASSIGN_CHANNELS = Object.freeze(['whatsapp', 'instagram', 'mail'])

const ENDPOINTS = Object.freeze({
  whatsapp: (id) => `/api/whatsapp/conversations/${encodeURIComponent(id)}/assign`,
  instagram: (id) => `/api/instagram/conversations/${encodeURIComponent(id)}/assign`,
  mail: (id) => `/api/email/mail/${encodeURIComponent(id)}/assign`,
})

/** The assign route for a channel's thread, or null for an unknown channel. */
export function assignEndpoint(channel, id) {
  const build = ENDPOINTS[channel]
  return build && id ? build(id) : null
}

// Staff-facing text: the web control's two sentences, word for word.
export const ASSIGN_LOAD_FAILED = 'Could not load who can take this conversation.'
export const ASSIGN_SAVE_FAILED = 'Could not change who owns this conversation. Try again.'
export const UNNAMED_STAFF = 'Unnamed staff member'
// The phone's own sentence for a 403. The routes answer one with the inbox's
// generic "Forbidden" line, which reads as nonsense to someone looking at the
// thread. It is reachable: the Instagram assign route takes the WEB `whatsapp`
// key only, and a person whose inbox access is the phone's key alone can open
// an Instagram thread here but not assign it.
export const ASSIGN_FORBIDDEN = 'You do not have permission to change who owns this conversation.'

const firstName = (fullName) => String(fullName || '').trim().split(/\s+/)[0] || ''

/**
 * The owner in the thread's header: 'Unassigned', 'You', the owner's first
 * name, or 'Assigned' when the name did not resolve.
 */
export function ownerChipLabel({ assignedTo, assigneeName, viewerId } = {}) {
  if (!assignedTo) return 'Unassigned'
  if (viewerId && assignedTo === viewerId) return 'You'
  return firstName(assigneeName) || 'Assigned'
}

/** The sheet's sentence, the web thread header's own. */
export function ownerSentence({ assignedTo, assigneeName, viewerId } = {}) {
  if (!assignedTo) return 'Unassigned'
  if (viewerId && assignedTo === viewerId) return 'Assigned to you'
  return assigneeName ? `Assigned to ${assigneeName}` : 'Assigned'
}

/**
 * What the POST carries for a pick. The viewer's own row is sent as 'me', so
 * a master or organisation admin with no membership row at the studio can
 * still take a thread; null clears the owner.
 */
export function assigneeFor(targetId, viewerId) {
  if (!targetId) return null
  return viewerId && targetId === viewerId ? 'me' : targetId
}

/**
 * The sheet's rows from the picker's answer.
 *   colleagues: everyone who may be named except the viewer, in the route's
 *               order (A to Z), each `{ id, label, current }`.
 *   stranded:   the owner's line when they are no longer assignable here (left
 *               the studio, lost the channel), so the sheet never silently
 *               shows someone else; null otherwise.
 */
export function assignSheetRows({ staff, viewerId, assignedTo, assigneeName } = {}) {
  // A list that has not loaded says nothing about who can work the thread.
  const loaded = Array.isArray(staff)
  const list = loaded ? staff.filter((s) => s?.id) : []
  const owner = assignedTo || null
  const colleagues = list
    .filter((s) => s.id !== viewerId)
    .map((s) => ({ id: s.id, label: s.full_name || UNNAMED_STAFF, current: s.id === owner }))
  const ownerListed = !owner || owner === viewerId || list.some((s) => s.id === owner)
  const stranded = !loaded || ownerListed
    ? null
    : (assigneeName ? `${assigneeName} (cannot work this thread now)` : 'Someone who cannot work this thread now')
  return { colleagues, stranded }
}

// A route's own sentence, never api()'s "HTTP 502" or "Network error: …".
function routeError(res, fallback) {
  if (Number(res?.status) === 403 && res?.transport !== true) return ASSIGN_FORBIDDEN
  const text = typeof res?.error === 'string' ? res.error.trim() : ''
  if (!text || res?.transport === true || /^HTTP \d+$/.test(text)) return fallback
  return text
}

async function call(path, options, label, fallback) {
  try {
    const res = await withTimeout(api(path, options), label)
    if (res?.success === true && res.data && typeof res.data === 'object') return { success: true, data: res.data }
    return { success: false, error: routeError(res, fallback), ...(res?.status ? { status: res.status } : {}) }
  } catch {
    // The timer ran out, or api() broke its own promise never to throw.
    return { success: false, error: fallback }
  }
}

/**
 * The picker: the current owner and who may be named.
 *
 * @param {'whatsapp'|'instagram'|'mail'} channel
 * @param {string} conversationId
 * @param {string} [locationId] sent as the active studio; the route judges the thread's own
 * @returns {Promise<{ success: true, data: { assigned_to: string|null, assignee_name: string|null,
 *   viewer_id: string|null, staff: Array<{ id: string, full_name: string|null }> } } | { success: false, error: string }>}
 */
export async function getAssignPicker(channel, conversationId, locationId) {
  const path = assignEndpoint(channel, conversationId)
  if (!path) return { success: false, error: ASSIGN_LOAD_FAILED }
  const res = await call(path, { locationId }, 'Loading who can take this', ASSIGN_LOAD_FAILED)
  if (!res.success) return res
  return {
    success: true,
    data: {
      assigned_to: res.data.assigned_to || null,
      assignee_name: res.data.assignee_name || null,
      viewer_id: res.data.viewer_id || null,
      staff: Array.isArray(res.data.staff) ? res.data.staff : [],
    },
  }
}

/**
 * Set the owner: 'me', null (unassign) or a colleague's profile id. A failed
 * or unanswered write is a failure, never assumed saved; last write wins on
 * the server, so pressing again is safe.
 *
 * @returns {Promise<{ success: true, data: { assigned_to: string|null, assignee_name: string|null } }
 *   | { success: false, error: string, status?: number }>}
 */
export async function assignConversation(channel, conversationId, assignee, locationId) {
  const path = assignEndpoint(channel, conversationId)
  if (!path) return { success: false, error: ASSIGN_SAVE_FAILED }
  const res = await call(path, {
    method: 'POST',
    locationId,
    body: { assignee: assignee ?? null },
  }, 'Saving who owns this', ASSIGN_SAVE_FAILED)
  if (!res.success) return res
  return {
    success: true,
    data: { assigned_to: res.data.assigned_to || null, assignee_name: res.data.assignee_name || null },
  }
}
