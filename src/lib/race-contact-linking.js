// race-contact-linking — find-or-create the contact for a race
// team_member (mig 086).
//
// Used by every code path that writes a team_members row with an
// email: public race signup (captain + every member), manual
// operator-add at /api/events/[id]/teams, member edits at
// /api/team-members/[id], and adds at /api/teams/[id]/members.
//
// The single rule: every team_member with an email has a
// contact_id pointing at someone in the contacts table. Match by
// case-insensitive email at the team's location, else anywhere in its
// organisation (W0.6: never beyond it); create otherwise.
//
// CLASSIFY.2: lead_status is decommissioned. New contacts get their
// pipeline_stage_slug derived from the deal trigger when a deal is
// later attached. Race signups arrive with no deal, so they sit at
// pipeline_stage_slug=NULL until classified — that's fine for the
// "show me everyone who signed up for a race" reporting path
// (audience filters on lead_source='website' + tags).
//
// Returns the contact_id (string|null). Best-effort — never
// throws. Caller is expected to update team_members.contact_id
// itself; this helper only cares about the contacts row.

import { logWarn } from './log'
import { splitName } from './name-utils'
import { escapeLikePattern } from './like-escape'
import { upsertContactStudio } from './contact-studios.js'

// W0.6b — contacts_email_org_unique (mig 712) is case-SENSITIVE on `email`,
// so one organisation can legitimately hold `Sam@Example.com` and
// `sam@example.com` as two rows, while every lookup here is a
// case-INSENSITIVE ilike that matches both. `.maybeSingle()` turned that
// pair into PGRST116, which the discarded error read as "no match": the
// INSERT then 23505'd, the in-org re-check PGRST116'd again, and a known
// member was refused on every signup. Each lookup reads `.limit(2)` and
// picks deterministically instead; two is enough to tell "one" from "more".
const HOLDER_LIMIT = 2

/**
 * Deterministic choice among contacts matched by a case-insensitive email
 * lookup: the row whose stored email equals the normalised input EXACTLY
 * first (it is the row the index would have collided on), then the oldest
 * `created_at` (the original record, not a later import dupe), then the
 * lowest id as a total-order tiebreak. Null for no rows.
 *
 * @param {Array<{id: string, email?: string|null, created_at?: string|null}>|null} rows
 * @param {string} normalisedEmail lower-cased, trimmed
 */
export function pickEmailHolder(rows, normalisedEmail) {
  if (!Array.isArray(rows) || rows.length === 0) return null
  const exact = rows.filter((r) => r?.email === normalisedEmail)
  const pool = exact.length ? exact : rows
  return [...pool].sort((a, b) => {
    const at = new Date(a?.created_at || 0).getTime()
    const bt = new Date(b?.created_at || 0).getTime()
    if (at !== bt) return at - bt
    return String(a?.id).localeCompare(String(b?.id))
  })[0] || null
}

/** Pick from a `.limit(HOLDER_LIMIT)` page, saying so when it held two. */
function holderFrom(rows, normalisedEmail, where) {
  const picked = pickEmailHolder(rows, normalisedEmail)
  if (picked && rows.length > 1) {
    logWarn('race-contact-linking', `several contacts hold ${normalisedEmail} ${where} (case variants); linking one deterministically`, {
      picked: picked.id, candidates: rows.map((r) => r.id),
    })
  }
  return picked?.id || null
}

/**
 * Find an existing contact at the location with the given email,
 * or create a fresh one. Returns the contact_id (or null on hard
 * failure).
 *
 * IMPORTANT: existing contacts are NOT modified. If the email
 * already belongs to a contact, we link the team_member to it
 * without touching the existing row.
 *
 * @param {object} args
 * @param {SupabaseClient} args.db          service-role client
 * @param {string} args.locationId          where to scope the lookup
 * @param {string|null} [args.email]        normalised case is fine; we'll lower-case
 * @param {string|null} [args.name]
 * @param {string|null} [args.phone]
 * @param {boolean} [args.restrictToLocation=false]  when true, skip the
 *        sibling-location email fallback and match at this location only.
 *        The INSERT is still judged by contacts_email_org_unique (per
 *        organisation), so on a 23505 the in-org holder is adopted even
 *        under this flag: a sibling-location contact is the same person,
 *        and the alternative is a 500 for a known member.
 * @param {boolean} [args.restrictToOrg=false]  LEADCAP.1 — match at this
 *        location first, then fall back to sibling locations in the SAME
 *        organisation, never globally. Since W0.6 this is the DEFAULT for
 *        every caller (`contacts_email_org_unique`, mig 712, is unique per
 *        organisation, so a match outside the org is another tenant's person,
 *        never this one); the flag is kept only so a public-form call site
 *        reads as the org-scoped lookup it is. It never widens anything.
 *        restrictToLocation still narrows to the one location.
 * @param {object} [args.insertFields={}]  extra columns stamped onto the
 *        contact INSERT only (HOST-MASTER.4: e.g. { automations_exempt: true }
 *        for host-sourced signups). NEVER applied to a matched existing
 *        contact — matches keep their settings untouched.
 * @returns {Promise<string|null>}
 */
/**
 * Resolve an email to a contact at any location in the SAME organisation as
 * locationId. Two hops (location → org → its locations) rather than a
 * PostgREST embed: the embed form is ambiguous once a table has ≥2 FKs and
 * the explicit .in('location_id', …) keeps the query legibly location-scoped.
 * Returns the contact_id or null; never throws.
 */
export async function findContactInOrg(db, locationId, normalisedEmail) {
  const { data: loc } = await db
    .from('locations')
    .select('organization_id')
    .eq('id', locationId)
    .maybeSingle()
  const orgId = loc?.organization_id
  if (!orgId) return null

  const { data: siblings } = await db.from('locations').select('id').eq('organization_id', orgId)
  const ids = (siblings || []).map((l) => l.id).filter(Boolean)
  if (!ids.length) return null

  const { data: matches, error } = await db
    .from('contacts')
    .select('id, email, created_at')
    .ilike('email', escapeLikePattern(normalisedEmail))
    .in('location_id', ids)
    .limit(HOLDER_LIMIT)
  if (error) {
    logWarn('race-contact-linking', `org-scoped lookup failed for ${normalisedEmail}`, { locationId, err: error })
    return null
  }
  return holderFrom(matches || [], normalisedEmail, 'in this organisation')
}

// `restrictToOrg` is accepted and deliberately not read: the org-scoped lookup
// is the default (W0.6). Call sites keep passing it so they read as the
// public-form rule they implement.
// ORGCONTACTS.1 — a sibling studio's contact registering here has joined
// this studio: its contact_studios lead row (mig 764). A contact created or
// found AT this studio needs none (the contacts trigger made its primary row).
// Best-effort bookkeeping: logged, never the signup's failure.
async function recordJoinedHere(db, contactId, locationId) {
  const rel = await upsertContactStudio(db, { contactId, locationId, kind: 'lead', source: 'lead_form', status: 'active' })
  if (!rel.ok) logWarn('race-contact-linking', 'contact_studios lead row not written', { locationId, contactId, error: rel.error })
}

export async function findOrCreateRaceContact(args) {
  return (await findOrCreateRaceContactWithOutcome(args)).contactId
}

/**
 * MOBILEFUNNEL.1 — findOrCreateRaceContact, also saying whether THIS call
 * created the contact. `created` is true only when this call's INSERT made
 * the row; a match at this studio, a sibling-studio match and a raced 23505
 * adoption are all `false` (the person existed before this request). Same
 * arguments, same lookups and the same writes as findOrCreateRaceContact,
 * which is this function's `contactId`.
 *
 * The public offer forms (/api/public/corp-claims, class-booking) use it to record an unticked consent box as an opt-out
 * for a contact they just created (a new contact's marketing rows default
 * to TRUE, migs 005/487/489), while leaving an existing contact's earlier
 * choice alone.
 *
 * @returns {Promise<{ contactId: string|null, created: boolean }>}
 */
export async function findOrCreateRaceContactWithOutcome({ db, locationId, email, name = null, phone = null, restrictToLocation = false, insertFields = {} }) {
  const found = (contactId) => ({ contactId: contactId || null, created: false })
  if (!email || typeof email !== 'string') return found(null)
  const normalised = email.toLowerCase().trim()
  if (!normalised || !normalised.includes('@')) return found(null)
  if (!locationId) return found(null)

  try {
    // Match at this location first.
    //
    // escapeLikePattern on all three lookups here: `email` arrives from PUBLIC
    // forms (leads, class-booking, host-list subscribe, event/race register).
    // Unescaped, a wildcard address resolves to somebody else's contact and the
    // caller then links a team_member / lead / booking to that stranger — the
    // same IDOR the restrictToLocation flag below exists to prevent, reached by
    // a different route. See src/lib/like-escape.js.
    const { data: existing, error: existingErr } = await db
      .from('contacts')
      .select('id, email, created_at')
      .eq('location_id', locationId)
      .ilike('email', escapeLikePattern(normalised))
      .limit(HOLDER_LIMIT)
    if (existingErr) {
      logWarn('race-contact-linking', `location lookup failed for ${normalised}`, { locationId, err: existingErr })
    }
    const here = holderFrom(existing || [], normalised, 'at this location')
    if (here) return found(here)

    // No match here. Unless the caller restricts to this location, try the
    // sibling locations in the same organisation. Don't change location_id —
    // the contact stays where it is, the team_members row just points across.
    if (!restrictToLocation) {
      // W0.6 — org-wide is the WIDEST any caller may resolve, public or
      // staff: contacts_email_org_unique (mig 712) is per organisation, so
      // a match outside it is another tenant's person, never this one.
      const sibling = await findContactInOrg(db, locationId, normalised)
      if (sibling) {
        await recordJoinedHere(db, sibling, locationId)
        return found(sibling)
      }
    }

    // Create. CLASSIFY.2: no lead_status / pipeline_stage_slug set
    // here. The deal trigger (mig 155) will populate
    // pipeline_stage_slug if a deal is later attached. Race-signup
    // audience targeting works off lead_source='website' + tags.
    // Split the single signup name into first/last so the contact
    // edit form and the "Create in Glofox" gate (both read
    // first_name/last_name) work — mirrors /api/contacts. A blank
    // name leaves first/last null and falls back to the 'Race
    // competitor' placeholder for the required `name` column.
    const { firstName, lastName } = splitName(name)
    const { data: inserted, error } = await db
      .from('contacts')
      .insert({
        location_id: locationId,
        name: name || 'Race competitor',
        first_name: firstName,
        last_name: lastName,
        email: normalised,
        phone: phone || null,
        source: 'race_signup',
        lead_source: 'website',
        ...insertFields,
      })
      .select('id')
      .single()
    if (error) {
      // 23505 = contacts_email_org_unique (mig 712): this email already
      // exists in this ORGANISATION. That can only be a concurrent insert
      // racing us in-org (two rapid submits), or a row outside the org
      // under a half-applied schema. Re-check in-org and adopt the winner;
      // otherwise fail closed rather than link across organisations.
      if (error.code === '23505') {
        const raced = await findContactInOrg(db, locationId, normalised)
        if (raced) {
          await recordJoinedHere(db, raced, locationId)
          return found(raced)
        }
        logWarn('race-contact-linking', `email exists outside this org, refusing to link: ${normalised}`, { locationId })
        return found(null)
      }
      logWarn('race-contact-linking', `insert failed for ${normalised}`, { err: error })
      return found(null)
    }
    return inserted?.id ? { contactId: inserted.id, created: true } : found(null)
  } catch (e) {
    logWarn('race-contact-linking', `threw`, { err: e })
    return found(null)
  }
}

/**
 * Bulk version — given a list of { name, email } members, returns
 * an array of the same length where each entry is { ...member,
 * contact_id }. Order preserved. null email → contact_id stays null.
 */
export async function resolveContactsForRoster({ db, locationId, members }) {
  const out = []
  for (const m of members || []) {
    const contact_id = await findOrCreateRaceContact({
      db,
      locationId,
      email: m?.email || null,
      name: m?.name || null,
      phone: m?.phone || null,
    })
    out.push({ ...m, contact_id })
  }
  return out
}

