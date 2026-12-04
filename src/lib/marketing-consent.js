// CONSENT.4 — shared helper for form-time marketing consent capture.
//
// Used by:
//   - /api/public/book           (booking form submissions)
//   - /api/public/events/[slug]/register  (event/race registrations)
//   - any future public-facing form where a contact opts in/out
//     of marketing as part of the same submission
//
// Behaviour:
//   - ClassPass contacts (glofox_membership_status='classpass_payg')
//     are EXCLUDED — the CONSENT.2 trigger explicitly blanket-disables
//     all sends to ClassPass users to protect deliverability.
//     Form submissions don't override that. The operator can still
//     manually opt them back in via the contact profile if needed.
//
//   - Otherwise, sets all three marketing channels (email_marketing,
//     sms_marketing, whatsapp_marketing) on contact_preferences:
//       consent === true  → all three flags set to TRUE
//       consent === false → all three flags set to FALSE
//     except that an opt-IN from a public form never overturns the person's
//     OWN opt-out. A channel stays off when both are true: it is FALSE where
//     it would be written, and the consent history holds an opt-out from a
//     protected source (an unsubscribe link, the preference centre, a
//     WhatsApp STOP, staff, a spam report: PROTECTED_OPT_OUT_SOURCE in
//     consent-sources.js) with no opt-in after it. A FALSE that nobody chose
//     (a box left unticked, an import, a sync, a standing rule, no history)
//     is switched on by the tick as it always was. A caller with proof of
//     who the person is (`identityVerified`) is not held at all.
//
//   - Opt-IN normalises contacts.email_status to 'active' (clearing a
//     legacy NULL; bounced/complained are never touched). Opt-OUT never
//     writes email_status: mig 492 retired 'unsubscribed' — the column is
//     reputation-only, and the opt-out lives in
//     contact_location_preferences (same convention as the
//     preference-centre and admin-panel paths, LOCCOMMS.5).
//
//   - Diffs against current values so a no-op submission writes no
//     consent_log entries, and re-submissions don't spam the audit
//     trail with redundant rows.
//
//   - Writes one consent_log row per channel that actually changed,
//     tagged with the supplied source string ('booking_form',
//     'event_form', etc) so reporting can attribute opt-ins back to
//     the funnel they came from.

import { logWarn } from './log.js'
import {
  CONSENT_ACTION_VALUES,
  LEGACY_CONSENT_ACTIONS,
  consentActionFor,
  isConsentOptIn,
  isConsentOptOut,
} from './consent-actions.js'
import { protectedOptOutSources } from './consent-sources.js'
import { emailStatusNormaliseForOptIn } from './email-reputation.js'

const MARKETING_CHANNELS = ['email_marketing', 'sms_marketing', 'whatsapp_marketing']

// Every stored spelling of each action: consent-actions.js keeps the older
// ones readable, and an opt-out missed here is an opt-out overturned.
const ACTION_SPELLINGS = [...CONSENT_ACTION_VALUES, ...Object.keys(LEGACY_CONSENT_ACTIONS)]
const OPT_OUT_ACTIONS = ACTION_SPELLINGS.filter(isConsentOptOut)
const OPT_IN_ACTIONS = ACTION_SPELLINGS.filter(isConsentOptIn)

/**
 * The channels, of those asked about, on which the contact's own explicit
 * opt-out still stands: the newest opt-out from a protected source
 * (PROTECTED_OPT_OUT_SOURCE in consent-sources.js) has no opt-in from a
 * protected source after it. Only the person's own re-subscribe (the
 * preference centre, a keyword, their own WhatsApp, or staff recording their
 * wish) lifts their own opt-out; an opt-in written by a sync, an import or
 * another typed form does not.
 *
 * Judged per contact and channel, not per studio: an explicit opt-out made
 * anywhere holds the channel wherever it is off. Rows of a host's own mailing
 * list (host_id set) are a separate mechanism and are never read.
 *
 * Each answer is its own newest-first read of one row. consent_log can hold
 * many machine-written rows for a contact (the ClassPass rule writes on every
 * transition), so "the last N rows" could miss the one that matters. A row
 * whose time cannot be compared counts for the person: the opt-out stands.
 *
 * @returns {Promise<{ standing: string[], error: string|null }>}
 */
async function standingExplicitOptOuts(db, contactId, channels) {
  const protectedSources = protectedOptOutSources()
  const newest = (channel, actions, sources) => {
    let query = db
      .from('consent_log')
      .select('created_at')
      .eq('contact_id', contactId)
      .eq('channel', channel)
      .in('action', actions)
      .is('host_id', null)
    if (sources) query = query.in('source', sources)
    return query.order('created_at', { ascending: false, nullsFirst: false }).limit(1)
  }

  const answers = await Promise.all(channels.map(async (channel) => {
    const { data: outs, error: outErr } = await newest(channel, OPT_OUT_ACTIONS, protectedSources)
    if (outErr) return { error: outErr.message || 'consent history read failed' }
    const optOut = outs?.[0]
    if (!optOut) return { channel, stands: false }
    const { data: ins, error: inErr } = await newest(channel, OPT_IN_ACTIONS, protectedSources)
    if (inErr) return { error: inErr.message || 'consent history read failed' }
    const optIn = ins?.[0]
    const lifted = !!optIn && Date.parse(optIn.created_at) > Date.parse(optOut.created_at)
    return { channel, stands: !lifted }
  }))

  const failed = answers.find((a) => a.error)
  if (failed) return { standing: [], error: failed.error }
  return { standing: answers.filter((a) => a.stands).map((a) => a.channel), error: null }
}

/**
 * Apply form-submission marketing consent to a contact.
 *
 * @param {SupabaseClient} db
 * @param {object} args
 * @param {string}  args.contactId
 * @param {boolean} args.consent          true = enroll in marketing, false = opt out
 * @param {string}  args.source           consent_log.source ('booking_form', 'event_form', etc.)
 * @param {string}  [args.ipAddress]      caller IP for the audit row
 * @param {string}  [args.locationId]     LOCCOMMS.2 — the location the FORM belongs to,
 *        which is often NOT contacts.location_id. Supplying it records the decision in
 *        contact_location_preferences for that location AND on consent_log.location_id
 *        (CONSENTLOC.1, mig 487); omitting it writes only the global row, with a NULL
 *        on the audit rows. Every public form should pass it — a form that forgets records the
 *        consent globally and the location can never send to that person (row absent =
 *        never send). Host-list signups deliberately omit it: hosts have their own
 *        mechanism (host_contacts + host_email_suppressions).
 * @param {boolean} [args.identityVerified]  true ONLY when the caller has proof that
 *        the person acting is the contact (a WhatsApp Flow completed from the
 *        contact's own account). A public form finds its contact by a typed email,
 *        which proves nothing, and never passes it: without it an opt-IN leaves a
 *        channel off where it is FALSE and the person's own explicit opt-out
 *        still stands (see the rule below). Every other FALSE is switched on.
 *
 * @returns {Promise<{
 *   ok:      boolean,
 *   skipped: 'classpass'|'no_contact'|null,
 *   changed: string[],
 *   held?:   string[],
 *   error?:  string,
 * }>} `changed`: the channels switched organisation wide (one consent_log row
 *   each). `held`: the channels left off because the person's own opt-out stands.
 */
export async function applyFormMarketingConsent(db, args) {
  const { contactId, consent, source, ipAddress = null, locationId = null, identityVerified = false } = args || {}
  if (!db || !contactId || typeof consent !== 'boolean' || !source) {
    return { ok: false, error: 'invalid args', skipped: null, changed: [] }
  }

  // 1. Pull the contact so we can:
  //    - skip ClassPass contacts (they're permanently opted out per
  //      mig 151 — form submissions don't override that)
  //    - decide whether email_status needs flipping
  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, email, location_id, glofox_membership_status, email_status')
    .eq('id', contactId)
    .maybeSingle()
  if (contactErr) {
    logWarn('marketing-consent', 'contact load failed', { err: contactErr.message })
    return { ok: false, error: contactErr.message, skipped: null, changed: [] }
  }
  if (!contact) {
    return { ok: false, error: 'contact not found', skipped: 'no_contact', changed: [] }
  }
  if (contact.glofox_membership_status === 'classpass_payg') {
    return { ok: true, skipped: 'classpass', changed: [] }
  }

  // A form's tick never overturns the person's OWN opt-out. The contact was
  // matched by the email typed into the form, so anyone who knows the address
  // could be typing. An opt-IN from a caller without proof of identity is
  // therefore HELD for a channel when both of these are true:
  //   1. the channel is FALSE where it would be written: the organisation row,
  //      or the form's studio row (a NULL was never decided, and a missing row
  //      is the default); and
  //   2. the person's own explicit opt-out still stands for that channel (see
  //      standingExplicitOptOuts above).
  // A held channel is not written: no preference change, no consent_log row,
  // no mail suppression lifted. The person changes their mind through the
  // preference centre or staff. Every other FALSE (a box left unticked, an
  // import, a sync, a standing rule, no history) is switched on exactly as
  // before. The consent history is read only when something is FALSE, and a
  // read that fails is never taken as "no opt-out": nothing is written. An
  // opt-OUT is unaffected.
  const guarded = consent === true && identityVerified !== true
  let orgPref = null
  let studioRow = null
  let explicitOff = []
  if (guarded) {
    const { data, error: orgErr } = await db
      .from('contact_preferences')
      .select('email_marketing, sms_marketing, whatsapp_marketing')
      .eq('contact_id', contactId)
      .maybeSingle()
    if (orgErr) {
      logWarn('marketing-consent', 'preference read failed; consent not written', { err: orgErr.message })
      return { ok: false, error: orgErr.message, skipped: null, changed: [] }
    }
    orgPref = data || null
    if (locationId) {
      const { data: row, error: rowErr } = await db
        .from('contact_location_preferences')
        .select('email_marketing, sms_marketing, whatsapp_marketing')
        .eq('contact_id', contactId)
        .eq('location_id', locationId)
        .maybeSingle()
      if (rowErr) {
        logWarn('marketing-consent', 'location preference read failed; consent not written', { err: rowErr.message, locationId })
        return { ok: false, error: rowErr.message, skipped: null, changed: [] }
      }
      studioRow = row || null
    }
    const off = MARKETING_CHANNELS.filter((ch) => orgPref?.[ch] === false || studioRow?.[ch] === false)
    if (off.length > 0) {
      const { standing, error: historyErr } = await standingExplicitOptOuts(db, contactId, off)
      if (historyErr) {
        logWarn('marketing-consent', 'consent history read failed; consent not written', { err: historyErr })
        return { ok: false, error: historyErr, skipped: null, changed: [] }
      }
      explicitOff = standing
    }
  }
  // Held organisation wide: FALSE on the organisation row, by the person's own
  // opt-out. Held at the form's studio: the same test on that studio's row
  // when it exists; a first row there never starts a channel that is held
  // organisation wide.
  const orgHeld = explicitOff.filter((ch) => orgPref?.[ch] === false)
  const studioHeld = studioRow ? explicitOff.filter((ch) => studioRow[ch] === false) : orgHeld
  const held = [...new Set([...orgHeld, ...studioHeld])]

  // LOCCOMMS.2 — record the decision at the location the FORM belongs to, which
  // is frequently NOT contacts.location_id: a Stillorgan member joining the
  // Hatch Street waitlist needs a row at Hatch. The mig 489 sync triggers
  // deliberately never create that row, because a global preference change is
  // not evidence that someone joined a particular location's list. This is.
  //
  // MUST run before the "nothing changed" early return below. Someone already
  // opted in globally who joins a new location produces an empty `changed` set,
  // so anything written after that return would never run — the person would
  // join the list with nothing recording it, and row-absent means that location
  // may never send to them.
  if (locationId && studioRow && studioHeld.length > 0) {
    // An existing row with a held channel is not rewritten for that channel:
    // its column is left out of the write (and unsubscribed_at with it when
    // the held channel is email). The channels that are off and NOT held are
    // switched on as before. With none of those the row is left exactly as it
    // is: restamping its source would misdescribe a row the form did not change.
    const reopen = MARKETING_CHANNELS.filter((ch) => studioRow[ch] === false && !studioHeld.includes(ch))
    if (reopen.length > 0) {
      const patch = { source, updated_at: new Date().toISOString() }
      for (const ch of reopen) patch[ch] = true
      // unsubscribed_at tracks EMAIL (mig 543).
      if (reopen.includes('email_marketing')) patch.unsubscribed_at = null
      const { error: locErr } = await db
        .from('contact_location_preferences')
        .update(patch)
        .eq('contact_id', contactId)
        .eq('location_id', locationId)
      if (locErr) {
        logWarn('marketing-consent', 'location preference write failed', { err: locErr.message, locationId })
      }
    }
  } else if (locationId) {
    // No held channel on an existing row (the ordinary case, written exactly
    // as before), or a first row here, which starts with any channel held
    // organisation wide off.
    const emailOff = !consent || studioHeld.includes('email_marketing')
    const locRow = {
      contact_id:      contactId,
      location_id:     locationId,
      source,
      updated_at:      new Date().toISOString(),
      // unsubscribed_at tracks EMAIL (mig 543).
      unsubscribed_at: emailOff ? new Date().toISOString() : null,
    }
    for (const ch of MARKETING_CHANNELS) locRow[ch] = consent && !studioHeld.includes(ch)
    const { error: locErr } = await db
      .from('contact_location_preferences')
      .upsert(locRow, { onConflict: 'contact_id,location_id' })
    if (locErr) {
      logWarn('marketing-consent', 'location preference write failed', { err: locErr.message, locationId })
    }
  }

  // 2. Load current preferences (if any). Mig 005 trigger creates a
  //    row on contact insert; defensive in case an older contact
  //    predates that. The guarded path read it above, before any write.
  const { data: pref } = guarded ? { data: orgPref } : await db
    .from('contact_preferences')
    .select('email_marketing, sms_marketing, whatsapp_marketing')
    .eq('contact_id', contactId)
    .maybeSingle()

  // 3. Diff: only changed channels go into the update + consent_log.
  const changed = []
  for (const ch of MARKETING_CHANNELS) {
    // Default for a contact without a preferences row yet is TRUE
    // (mig 005 default). For a contact with a row, use its current
    // value.
    const current = pref ? !!pref[ch] : true
    // The person's own opt-out stands against an unverified opt-in (see above).
    if (orgHeld.includes(ch)) continue
    if (current !== consent) changed.push(ch)
  }

  if (changed.length === 0) {
    // Nothing to do — preferences already match the consent intent.
    return { ok: true, skipped: null, changed: [], held }
  }

  // 4. Upsert preferences. Use upsert by contact_id to handle the
  //    "no row yet" case in one round-trip.
  if (changed.length > 0) {
    const upsertRow = { contact_id: contactId, updated_at: new Date().toISOString() }
    for (const ch of changed) upsertRow[ch] = consent
    const { error: upsertErr } = await db
      .from('contact_preferences')
      .upsert(upsertRow, { onConflict: 'contact_id' })
    if (upsertErr) {
      return { ok: false, error: upsertErr.message, skipped: null, changed: [] }
    }

    // 5. Audit one row per channel that flipped.
    //
    // CONSENTLOC.1 — location_id (mig 487) is the location this decision was
    // made AT, and it is the same locationId the contact_location_preferences
    // row above was written for: those two rows describe one event and must
    // not disagree. NULL when the caller has none — see the note on the
    // locationId param. Never contacts.location_id as a stand-in: the whole
    // point of LOCCOMMS.2 is that the two routinely differ, so substituting
    // it would file a real consent decision against the wrong gym.
    const logRows = changed.map((ch) => ({
      contact_id:  contactId,
      channel:     ch,
      action:      consentActionFor(consent),
      source,
      ip_address:  ipAddress,
      location_id: locationId,
    }))
    await db.from('consent_log').insert(logRows)
  }

  // 6. Mirror to contacts.email_status ONLY on opt-in, normalising a
  //    legacy NULL (or deploy-gap 'unsubscribed' residue) to 'active'.
  //    LOCCOMMS.5 / mig 492 — reputation only; never stamp 'unsubscribed'
  //    (mig 501's CHECK would reject it). An opt-out is already recorded
  //    in contact_location_preferences + contact_preferences above.
  //    'bounced' / 'complained' are never cleared — reputation states a
  //    form submission must not reset.
  //    EMAILREP.2 — the rule itself now lives in email-reputation.js, shared
  //    with applyMarketingPreferencesBulk, the bulk-import route and the
  //    admin marketing-preferences PATCH (which had no guard at all).
  const emailFlipped = changed.includes('email_marketing')
  if (emailFlipped && consent) {
    const nextStatus = emailStatusNormaliseForOptIn(contact.email_status)
    if (nextStatus) {
      await db.from('contacts').update({ email_status: nextStatus }).eq('id', contactId)
    }
  }

  // 7. RESUB-SUPP.1 — an opt-in here must ALSO lift Postmark's own suppression.
  //
  // PMSUPP.1 made our opt-outs push a suppression to Postmark, and taught the
  // preference centre to lift it again on a resubscribe. This path — every
  // public form: the event form, the waitlist, the /start booking funnel —
  // never got the other half. So someone could opt out through a form, be
  // suppressed at Postmark by the drift cron, opt back IN through a form, and
  // be re-granted consent in our database while Postmark went on refusing
  // every send. Both systems then agree they are subscribed and no mail
  // arrives, which is invisible from either side.
  //
  // Not theoretical: measured 2026-08-21, four contacts sat in exactly that
  // state. It only surfaced because a sequence step THROWS on a Postmark
  // rejection and burned five retries doing it.
  //
  // 🔴 The lift is safe ONLY because unsuppressAtPostmark reads the reason
  // first and deletes exclusively a ManualSuppression. It never touches a
  // HardBounce — Postmark describes deleting one as "reactivating the
  // associated bounce" — and a SpamComplaint cannot be deleted at all. Consent
  // is NOT evidence the mailbox works: the click can come from a copy
  // delivered before the bounce. Do not "simplify" this by deleting
  // unconditionally.
  //
  // Best-effort and last: this is a fire-and-forget side effect on a public
  // form submission, and the consent decision above is already durably
  // recorded. Losing the lift leaves someone missing mail they asked for,
  // which the next opt-in or a human can fix; failing the whole request would
  // lose the form submission itself.
  //
  // Gated on emailFlipped so the hot path (every /start booking arrives with
  // consent already true) does not make a Postmark round-trip per submission.
  // A contact who is already opted in has no suppression this call created,
  // and the daily consent-drift-check is what reconciles pre-existing residue.
  //
  // W1.E4 — lifted on the server the person's mail comes from: the org's own
  // Postmark server when it has a live tenant_email_domains row, else the
  // global one. The CONTACT's home location names the org; the form's
  // location is only the fallback for a contact row that carries none.
  if (emailFlipped && consent && contact.email) {
    try {
      const { unsuppressAtPostmark } = await import('@/lib/postmark-suppressions')
      const { serverTokenForLocation } = await import('@/lib/postmark-server-for-location')
      const serverToken = await serverTokenForLocation(db, contact.location_id || locationId)
      const result = await unsuppressAtPostmark(contact.email, { serverToken })
      if (result?.failed?.length) {
        logWarn('marketing-consent', 'Postmark suppression lift failed — the opt-in IS recorded, but mail stays blocked until it is lifted', {
          contactId, message: result.failed[0]?.message,
        })
      }
    } catch (e) {
      logWarn('marketing-consent', 'Postmark suppression lift threw', { contactId, err: e?.message || String(e) })
    }
  }

  return { ok: true, skipped: null, changed, held }
}

/**
 * CONSENT.5 — bulk-import variant. Accepts a partial preferences
 * object and only flips the channels actually present. Used by the
 * marketing-preferences-import route to migrate consent data from
 * external platforms (Mailchimp, Klaviyo, ActiveCampaign, etc.)
 * where the export may only carry one or two channels.
 *
 * Same ClassPass safety + audit + email_status mirror as the
 * applyFormMarketingConsent path.
 *
 * @param {SupabaseClient} db
 * @param {object} args
 * @param {string} args.contactId
 * @param {object} args.prefs            partial channel map:
 *   { email_marketing?: bool, sms_marketing?: bool,
 *     whatsapp_marketing?: bool }
 *   omitted channels are LEFT UNCHANGED.
 * @param {string} args.source           consent_log.source string
 * @param {string} [args.ipAddress]
 * @param {string} [args.locationId]     CONSENTLOC.1 — the location this consent
 *        decision belongs to, recorded on consent_log.location_id (mig 487).
 *        Pass it whenever the triggering event names one: the Postmark
 *        webhook paths read it off the email_sends row the event refers to.
 *        Omit it (→ NULL) when the caller genuinely has none — a CSV import of
 *        somebody else's list carries no location, and a NULL that reads
 *        "unknown" is safer than contacts.location_id, which is a guess that
 *        is wrong for exactly the cross-location cases LOCCOMMS.2 exists for.
 *        This ONLY affects what is recorded; it never changes which channels
 *        flip or who ends up opted in.
 *
 * @returns {Promise<{
 *   ok: boolean, skipped: string|null,
 *   changed: string[], error?: string
 * }>}
 */
export async function applyMarketingPreferencesBulk(db, args) {
  const { contactId, prefs, source, ipAddress = null, locationId = null } = args || {}
  if (!db || !contactId || !prefs || typeof prefs !== 'object' || !source) {
    return { ok: false, error: 'invalid args', skipped: null, changed: [] }
  }

  // Filter to known channels with explicit boolean values. Anything
  // else (undefined / null / strings) is silently dropped — caller
  // is responsible for parsing CSV cells into booleans.
  const wantedPrefs = {}
  for (const ch of MARKETING_CHANNELS) {
    if (typeof prefs[ch] === 'boolean') wantedPrefs[ch] = prefs[ch]
  }
  if (Object.keys(wantedPrefs).length === 0) {
    return { ok: true, skipped: null, changed: [] }
  }

  // 1. Load contact for ClassPass check + email_status mirror.
  const { data: contact, error: contactErr } = await db
    .from('contacts')
    .select('id, glofox_membership_status, email_status')
    .eq('id', contactId)
    .maybeSingle()
  if (contactErr) {
    return { ok: false, error: contactErr.message, skipped: null, changed: [] }
  }
  if (!contact) {
    return { ok: false, error: 'contact not found', skipped: 'no_contact', changed: [] }
  }
  if (contact.glofox_membership_status === 'classpass_payg') {
    return { ok: true, skipped: 'classpass', changed: [] }
  }

  // 2. Load current preferences row.
  const { data: pref } = await db
    .from('contact_preferences')
    .select('email_marketing, sms_marketing, whatsapp_marketing')
    .eq('contact_id', contactId)
    .maybeSingle()

  // 3. Diff each requested channel.
  const changed = []
  for (const ch of Object.keys(wantedPrefs)) {
    const current = pref ? !!pref[ch] : true
    if (current !== wantedPrefs[ch]) changed.push(ch)
  }
  if (changed.length === 0) {
    return { ok: true, skipped: null, changed: [] }
  }

  // 4. Upsert preferences (only the changed columns + updated_at).
  const upsertRow = { contact_id: contactId, updated_at: new Date().toISOString() }
  for (const ch of changed) upsertRow[ch] = wantedPrefs[ch]
  const { error: upsertErr } = await db
    .from('contact_preferences')
    .upsert(upsertRow, { onConflict: 'contact_id' })
  if (upsertErr) {
    return { ok: false, error: upsertErr.message, skipped: null, changed: [] }
  }

  // 5. Audit one row per channel that flipped — action mirrors the
  //    direction the channel went. CONSENTLOC.1 — location_id records WHERE
  //    the decision happened; NULL when the caller can't know (see the param
  //    doc), never a substituted contacts.location_id.
  const logRows = changed.map((ch) => ({
    contact_id:  contactId,
    channel:     ch,
    action:      consentActionFor(wantedPrefs[ch]),
    source,
    ip_address:  ipAddress,
    location_id: locationId,
  }))
  await db.from('consent_log').insert(logRows)

  // 6. Mirror email_status ONLY on opt-in — same rule as
  //    applyFormMarketingConsent: LOCCOMMS.5 / mig 492, reputation only;
  //    never stamp 'unsubscribed'. The opt-out lives in the preference
  //    rows written above.
  if (changed.includes('email_marketing') && wantedPrefs.email_marketing) {
    const nextStatus = emailStatusNormaliseForOptIn(contact.email_status)
    if (nextStatus) {
      await db.from('contacts').update({ email_status: nextStatus }).eq('id', contactId)
    }
  }

  return { ok: true, skipped: null, changed }
}

