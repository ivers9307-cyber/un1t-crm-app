// Contact view helpers shared by /contacts/[id] and the pipeline
// contact drawer. Pure functions — no DB access; callers pass todayStr
// (from dublinTodayStr()) when they want overdue-task detection, so
// this module never computes "today" itself.

import { noteLeftByPerson } from './note-author'

const FUNNEL_SLUGS = new Set(['new_lead', 'rebook', 'first_class', 'second_class', 'trial_done'])
// CONTACTLOG.1 — a logged contact (call, WhatsApp, email) reads as a message.
const MESSAGE_TYPES = new Set(['whatsapp_sent', 'whatsapp_received', 'sms_sent', 'email', 'contact_log'])

// Unified timeline: notes + activities, newest first. Extracted from
// the contact page (the shape feeds its activityIcons map). The spread
// order is deliberate and behaviour-preserving: the raw row spreads
// LAST, so an activity's own `type` column wins the `type` key —
// `activityType` is the reliable discriminator, not `type`.
//
// NOTEAUTHOR.1 — `leftByPerson` is stamped AFTER the spread, here where the
// table each row came from is known: a `notes` row by the one rule
// (noteLeftByPerson), an activity never. The timeline's orange highlight reads
// the stamp, so no column on a row can set it.
export function mergeTimeline(notes, activities) {
  return [
    ...(notes || []).map((n) => ({ type: 'note', activityType: 'note', date: n.created_at, ...n, leftByPerson: noteLeftByPerson(n) })),
    ...(activities || []).map((a) => ({ type: 'activity', activityType: a.type || 'task', date: a.created_at, ...a, leftByPerson: false })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date))
}

// TIMELINEZONE.1 — the studios whose clocks a contact's Timeline is written
// on: the studio each note and activity was filed at, and each merged row of a
// grouped person (aggregatePerson's `locationId`). The contact page and the
// drawer's route both read zones for exactly this list, so the two surfaces
// cannot drift. A row with no studio adds nothing: the Timeline writes it on
// the contact's home studio clock.
export function timelineStudioIds({ notes = [], activities = [], person = null } = {}) {
  const ids = new Set()
  for (const row of [...(notes || []), ...(activities || [])]) {
    if (row?.location_id) ids.add(row.location_id)
  }
  for (const item of person?.timeline || []) {
    if (item?.locationId) ids.add(item.locationId)
  }
  return [...ids]
}

// CONTACTDATES.1 — the studios whose clocks the contact page's cards date a
// record on: each WhatsApp conversation, each studio the person has a
// relationship with (the Studios and membership cards, the lens's "Last
// attended"), each un1t.online payments studio, the cancellation form link,
// each linked account (aggregatePerson's `locationId`), and each consultation,
// goal, photo and InBody scan (`consultRows`, one array per read). The page
// adds them to its one batched zone read. A record with no studio adds nothing:
// it is written on the contact's home studio clock.
export function cardStudioIds({ conversations = [], studioRows = [], un1tStudios = [], cancellationLink = null, person = null, consultRows = [] } = {}) {
  const ids = new Set()
  const add = (id) => { if (id) ids.add(id) }
  for (const row of conversations || []) add(row?.location_id)
  for (const row of studioRows || []) add(row?.location_id)
  for (const s of un1tStudios || []) add(s?.locationId)
  add(cancellationLink?.location_id)
  for (const a of person?.accounts || []) add(a?.locationId)
  for (const rows of consultRows || []) for (const row of rows || []) add(row?.location_id)
  return [...ids]
}

// Filter-pill grouping for the timeline: classes / messages / notes /
// system. Anything unrecognised lands in "system" so new activity
// types never vanish behind the filters.
export function timelineFilterGroup(item) {
  const t = item.activityType
  if (t === 'booking') return 'classes'
  if (MESSAGE_TYPES.has(t)) return 'messages'
  if (t === 'note') return 'notes'
  return 'system'
}

// Needs-attention derivation for the drawer + the contact page's right
// rail. Returns [{ key, label, detail, tone }]; tone maps to the
// light-theme chip ramp (danger → red, warn → amber).
//
// `arrearsCents` is the total the viewer sees (Glofox plus un1t.online's EUR);
// `glofoxArrearsCents` is the Glofox part alone (default: all of it), which
// decides whether the person is on Glofox's Overdue chase-list. `overdue` is
// un1t.online's flag.
export function deriveNeedsAttention({ contact, arrearsCents = 0, glofoxArrearsCents = arrearsCents, openTasks = [], todayStr = null, overdue = false }) {
  const items = []
  // A NULL count is "no count" (C145): still flag the missing class, with no
  // number. A known 0 means the trial is spent, so no flag.
  const credits = contact?.trial_credits_remaining
  const hasCount = Number.isFinite(credits)
  if (
    FUNNEL_SLUGS.has(contact?.pipeline_stage_slug) &&
    !contact?.next_class_at &&
    (!hasCount || credits > 0)
  ) {
    items.push({
      key: 'no_next_class',
      label: 'No next class booked',
      detail: hasCount ? `${credits} trial credit${credits === 1 ? '' : 's'} unused` : '',
      tone: 'danger',
    })
  }
  // HATCHPIPE.2 — `overdue` is un1t.online's flag, which can be true while the
  // amount is unreported (null → no cents), so it raises the item by itself.
  if (arrearsCents > 0 || overdue) {
    const detail = [
      glofoxArrearsCents > 0 ? 'On the Overdue chase-list' : null,
      overdue ? 'Past due on un1t.online' : null,
    ].filter(Boolean).join(' · ')
    items.push({ key: 'arrears', label: 'Payment overdue', detail, tone: 'danger' })
  }
  if (todayStr) {
    const overdueTasks = (openTasks || []).filter((t) => t.due_date && t.due_date <= todayStr)
    if (overdueTasks.length > 0) {
      items.push({
        key: 'task_overdue',
        label: `${overdueTasks.length} task${overdueTasks.length === 1 ? '' : 's'} overdue`,
        detail: overdueTasks[0].subject || '',
        tone: 'warn',
      })
    }
  }
  return items
}

// CARDLENS.2 — { location_id: shortName } for the studio tags on the contact
// page, from loadContactStudios rows. Empty when the person has fewer than two
// studios, so a single-studio contact (the norm) shows no tag at all. A word
// every name starts with ("UN1T") is dropped, unless that would leave a name
// empty.
export function studioNameMap(rows) {
  const byId = new Map()
  for (const r of rows || []) {
    const name = String(r?.location?.name || '').trim()
    if (r?.location_id && name && !byId.has(r.location_id)) byId.set(r.location_id, name)
  }
  if (byId.size < 2) return {}
  const words = [...byId.values()].map((n) => n.split(/\s+/))
  const first = words[0][0]
  const strip = words.every((w) => w.length > 1 && w[0] === first)
  const out = {}
  for (const [id, name] of byId) out[id] = strip ? name.split(/\s+/).slice(1).join(' ') : name
  return out
}
