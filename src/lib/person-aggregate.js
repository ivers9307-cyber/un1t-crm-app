// src/lib/person-aggregate.js — unified read-model for a person_group (PERSON-LINK.1)
//
// aggregatePerson(db, groupId) rolls every linked account's data into one
// payload for the unified profile view. The result merges contacts, arrears,
// attendance, deals, and activities across all member contact rows.
//
// Design notes:
//  - arrears: reuses nettedOutByRetry from glofox-arrears.js exactly as
//    fetchPastDue (churn-radar-data.js) does, so behaviour matches the live
//    Overdue feature.
//  - attended: sums total_attended_30d across member contacts. This mirrors
//    the signal the contact page surfaces (contacts.total_attended_30d) and
//    the churn radar reads (last_attended_at / total_attended_30d). Naming is
//    honest: the field is `attended` with value from total_attended_30d
//    summed across accounts — a rolling 30-day window, not an all-time count.
//    If a cross-member all-time figure is needed later, query bookings.attended
//    directly; the current codebase has no cross-member attended aggregation.
//  - timeline: single .in() query, limit 50, newest-first — no pagination
//    (the 50-row cap is the spec; the data source is the activities table).
//  - invoices: may exceed 1k rows; paginated with .range() following the
//    CLAUDE.md pattern from pipeline-reclassify.js.
//  - thenables: never .catch() a supabase builder — try { await } catch {} only.

import { nettedOutByRetry } from './glofox-arrears'
import { noteLeftByPerson } from './note-author'
import { normalisePhone9 } from './person-links'

const PAGE_SIZE = 1000
const HARD_LIMIT = 20_000

// Non-contactable email statuses (mirrors the per-channel gate in CLAUDE.md)
// LOCCOMMS.5 / mig 492 — 'unsubscribed' retired; reputation states only.
const NON_CONTACTABLE_EMAIL_STATUSES = new Set(['bounced', 'complained'])

/**
 * Page all glofox_invoices rows for a given set of contact_ids and status.
 * Uses the CLAUDE.md pagination loop; invoices can exceed the 1k row cap.
 */
async function fetchGroupInvoicesByStatus(db, memberIds, status, columns) {
  const rows = []
  let pageStart = 0
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const pageEnd = Math.min(pageStart + PAGE_SIZE - 1, HARD_LIMIT - 1)
    const { data: page, error } = await db
      .from('glofox_invoices')
      .select(columns)
      .in('contact_id', memberIds)
      .eq('status', status)
      .order('id', { ascending: true })
      .range(pageStart, pageEnd)
    if (error) throw new Error(error.message)
    if (!Array.isArray(page) || page.length === 0) break
    rows.push(...page)
    if (page.length < PAGE_SIZE) break
    if (rows.length >= HARD_LIMIT) break
    pageStart += PAGE_SIZE
  }
  return rows
}

/**
 * aggregatePerson(db, groupId)
 *
 * Loads all data for a person_group and returns a unified payload.
 * Returns null if the group doesn't exist or has no members.
 *
 * @param {object} db  Supabase service-role client
 * @param {string} groupId  UUID of the person_group
 * @returns {Promise<object|null>}
 */
export async function aggregatePerson(db, groupId) {
  // ── Step 1: Load group + members ──────────────────────────────────────────
  const [groupRes, membersRes] = await Promise.all([
    db.from('person_groups').select('*').eq('id', groupId).single(),
    db.from('person_group_members').select('contact_id').eq('group_id', groupId),
  ])

  const group = groupRes.data
  const members = membersRes.data

  if (!group || !Array.isArray(members) || members.length === 0) return null

  const memberIds = members.map(m => m.contact_id)
  const primaryContactId = group.primary_contact_id

  // ── Step 2: Fetch member contact rows ────────────────────────────────────
  const { data: contactRows } = await db
    .from('contacts')
    .select('id, name, first_name, last_name, email, email_status, phone, wa_phone, glofox_member_id, glofox_membership_status, glofox_membership_state, glofox_account_active, pipeline_stage_slug, last_attended_at, total_attended_30d, location_id')
    .in('id', memberIds)

  const contacts = contactRows || []

  // ── Step 3: Build parallel fetches ───────────────────────────────────────
  const [pastDueRows, paidRows, dealCountRes, timelineRes, notesRes] = await Promise.all([
    // Arrears: PAST_DUE invoices for these members. AWAITING-AUTH.1 — PENDING
    // "awaiting authorization" fees are NOT fetched: they're provisional (they
    // expire if unpaid), so they never count as owed and don't inflate the
    // grouped-profile arrears figure. They surface only in the radar's
    // Awaiting-authorization tab.
    fetchGroupInvoicesByStatus(
      db,
      memberIds,
      'PAST_DUE',
      'id, contact_id, glofox_user_id, amount_cents, invoice_date',
    ),
    // Arrears: PAID invoices for netting (retry detection)
    fetchGroupInvoicesByStatus(
      db,
      memberIds,
      'PAID',
      'glofox_user_id, amount_cents, invoice_date',
    ),
    // Deals count — select ids + pipeline_id and count DISTINCT BOARDS
    // client-side (avoids head-only count, which supabase-js requires on the
    // FIRST .select() call, not chained). PIPELINES.6b: a person can now sit
    // on two boards at once, so counting rows would read "2 deals" for what
    // is one pipeline relationship.
    db.from('deals').select('id, pipeline_id').in('contact_id', memberIds),
    // Timeline: newest 50 activities across all members. `note` carries the
    // body of a Glofox-synced note/call/email (mapGlofoxInteraction), `source`
    // flags 'glofox' vs CRM-authored — both surfaced so the grouped timeline
    // shows note content + provenance (GLOFOX-NOTES-FIX). `location_id` is the
    // studio the row was filed at: the clock its time is written on
    // (TIMELINEZONE.1), here and on the notes read below.
    db
      .from('activities')
      .select('id, contact_id, location_id, type, subject, note, source, created_at')
      .in('contact_id', memberIds)
      .order('created_at', { ascending: false })
      .limit(50),
    // Notes: the CRM sticky-notes table is a SEPARATE source from activities.
    // Without this the grouped/linked-profile timeline never showed notes at
    // all (they saved but were invisible — the bug that surfaced GLOFOX-NOTES).
    // `author` (mig 909) is read so the one rule can say who left each note.
    db
      .from('notes')
      .select('id, contact_id, location_id, content, created_at, author')
      .in('contact_id', memberIds)
      .order('created_at', { ascending: false })
      .limit(50),
  ])

  // ── Step 4: Accounts — primary first ─────────────────────────────────────
  const primaryContact = contacts.find(c => c.id === primaryContactId)
  const otherContacts = contacts.filter(c => c.id !== primaryContactId)
  // Put primary first, then others in the order they came back
  const orderedContacts = primaryContact
    ? [primaryContact, ...otherContacts]
    : [...contacts]

  const accounts = orderedContacts.map(c => ({
    contactId: c.id,
    name: c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || null,
    email: c.email || null,
    status: c.glofox_membership_status || null,
    state: c.glofox_membership_state || null,
    glofoxMemberId: c.glofox_member_id || null,
    active: c.glofox_account_active ?? false,
    isPrimary: c.id === primaryContactId,
    attended30d: Number(c.total_attended_30d) || 0,
    lastAttendedAt: c.last_attended_at || null,
    // CONTACTDATES.1 — the account's studio, whose clock its "last" day is on.
    locationId: c.location_id || null,
  }))

  // ── Step 5: Emails — deduped by lowercased value ─────────────────────────
  const emailsSeen = new Set()
  const emails = []
  for (const c of orderedContacts) {
    if (!c.email) continue
    const normalised = c.email.toLowerCase().trim()
    if (!normalised) continue
    if (emailsSeen.has(normalised)) continue
    emailsSeen.add(normalised)
    emails.push({
      value: normalised,
      sourceContactId: c.id,
      contactable: !NON_CONTACTABLE_EMAIL_STATUSES.has(c.email_status),
    })
  }

  // ── Step 6: Phones — deduped by normalised last-9-digits ─────────────────
  const phonesSeen = new Set()
  const phones = []
  for (const c of orderedContacts) {
    const rawPhone = c.wa_phone || c.phone
    if (!rawPhone) continue
    const norm = normalisePhone9(rawPhone)
    if (!norm) continue
    if (phonesSeen.has(norm)) continue
    phonesSeen.add(norm)
    phones.push({
      value: rawPhone,
      sourceContactId: c.id,
    })
  }

  // ── Step 7: Arrears — nettedOutByRetry (same as fetchPastDue) ────────────
  // AWAITING-AUTH.1 — CONFIRMED PAST_DUE only. PENDING "awaiting authorization"
  // fees are provisional (they expire if unpaid), so they never count as owed.
  const { kept: survivingPastDue } = nettedOutByRetry(pastDueRows, paidRows)
  const arrearsCents = survivingPastDue.reduce(
    (sum, r) => sum + (Number(r.amount_cents) || 0),
    0,
  )

  // ── Step 8: Attended — sum total_attended_30d across member contacts ──────
  // Signal: contacts.total_attended_30d — the rolling 30-day attendance count
  // that the contact page and churn radar both surface. Named `attended` in
  // the payload; the field counts "attended in the last 30 days" summed across
  // all linked accounts. This is the cleanest existing cross-account signal
  // without a separate bookings query; a future all-time query could use
  // bookings.attended=true but that table isn't queried per-member here.
  const attended = contacts.reduce(
    (sum, c) => sum + (Number(c.total_attended_30d) || 0),
    0,
  )

  // ── Step 8b: lastAttendedAt — MAX last_attended_at across member contacts ──
  // A person can be ACTIVE on a non-primary account (e.g. ClassPass: 6 visits/30d,
  // last seen last week) while their PRIMARY account is dormant. Reading only from
  // the primary would make the person look quiet when they're actually in every
  // other day. Take the max across all accounts so the profile reflects combined
  // real activity. Attendance data only exists as rolled-up Glofox fields —
  // total_attended_30d and last_attended_at — so we compare those directly.
  const lastAttendedAt = contacts.reduce((max, c) => {
    if (!c.last_attended_at) return max
    if (!max) return c.last_attended_at
    return new Date(c.last_attended_at) > new Date(max) ? c.last_attended_at : max
  }, null)

  // ── Step 9: Deals count — DISTINCT BOARDS, not rows ───────────────────────
  // PIPELINES.6b: a contact can hold a deal on more than one board at once,
  // so counting rows over-reports. Count distinct pipeline_id instead; a
  // legacy row with no pipeline_id (pre-PIPELINES.1) falls back to its own
  // id so it still counts once rather than collapsing several such rows
  // into one via a shared `null` key.
  const dealRows = Array.isArray(dealCountRes?.data) ? dealCountRes.data : []
  const dealsCount = new Set(dealRows.map(d => d.pipeline_id || d.id)).size

  // ── Step 10: Timeline — merge activities + notes, newest-first, capped at 50,
  //    each tagged with sourceContactId. `body` carries the display text: an
  //    activity's subject (or its note body for Glofox-synced notes/calls/emails),
  //    or a CRM note's content. `source` flags 'glofox' for the provenance chip.
  //    `leftByPerson` (NOTEAUTHOR.1) is the orange highlight's only input: a
  //    `notes` row by the one rule (noteLeftByPerson), an activity never.
  //    `locationId` (TIMELINEZONE.1) is the studio the row was filed at, null
  //    when it has none: the Timeline writes the row's time on that studio's clock.
  const rawActivities = timelineRes?.data || []
  const rawNotes = notesRes?.data || []
  const timeline = [
    ...rawActivities.map(e => ({
      sourceContactId: e.contact_id,
      type: e.type || null,
      title: e.subject || null,
      body: e.subject || e.note || null,
      source: e.source || null,
      createdAt: e.created_at,
      locationId: e.location_id || null,
      leftByPerson: false,
    })),
    ...rawNotes.map(n => ({
      sourceContactId: n.contact_id,
      type: 'note',
      title: null,
      body: n.content || null,
      source: null, // CRM-authored (notes table); Glofox notes come via activities
      createdAt: n.created_at,
      locationId: n.location_id || null,
      leftByPerson: noteLeftByPerson(n),
    })),
  ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))
  // Cap at 50 after the merge (both sources were individually limited to 50).
  const cappedTimeline = timeline.slice(0, 50)

  return {
    groupId,
    primaryContactId,
    accounts,
    emails,
    phones,
    arrearsCents,
    attended,
    lastAttendedAt,
    dealsCount,
    timeline: cappedTimeline,
  }
}
