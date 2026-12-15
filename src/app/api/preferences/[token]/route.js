import { createServerClient } from '@/lib/supabase'
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getClientIp, rateLimitResponse } from '@/lib/rate-limit'
import { recordContactIp, requestAddress, IP_LOG_ACTION } from '@/lib/contact-ip-log'
import { validateBody } from '@/lib/validate'
import { consentActionFor } from '@/lib/consent-actions'
import { propagateOptOut } from '@/lib/consent-propagation'
import { emailStatusNormaliseForOptIn } from '@/lib/email-reputation'
import { suppressAtPostmark, unsuppressAtPostmark } from '@/lib/postmark-suppressions'
import { serverTokenForLocation } from '@/lib/postmark-server-for-location'
import { applyStudioPreferenceChange, STUDIO_CONSENT_CHANNELS } from '@/lib/studio-consent'
import { resolveOrgChrome } from '@/lib/host-brand'
import {
  REFUSAL_REASONS,
  guardBeforeTokenLookup,
  penaliseInvalidToken,
  guardResolvedToken,
  recordRefusedOptOut,
} from '@/lib/consent-token-guard'

const PreferencesUpdateSchema = z.object({
  // LOCCOMMS.4 — when present, the update applies to THAT location's list only.
  // Absent = the global row, which the mig 489 trigger then fans out to every
  // location (the "unsubscribe from everything" control).
  locationId: z.string().optional(),
  email_marketing: z.boolean().optional(),
  email_administrative: z.boolean().optional(),
  whatsapp_marketing: z.boolean().optional(),
  whatsapp_administrative: z.boolean().optional(),
  // SMS toggles (mig 063 added administrative; mig 064 added marketing).
  sms_marketing: z.boolean().optional(),
  sms_administrative: z.boolean().optional(),
})

export const runtime = 'nodejs'

// UNSUB-RL.1 — this route carried the same defect as /api/unsubscribe: a flat
// per-IP limiter (20 / 15 min) shared by GET and PUT, spent before the token
// was resolved. The preference centre is reached by a human clicking a link in
// an email, so it is less exposed than the RFC 8058 POST — but a corporate NAT
// or carrier CGNAT still puts many recipients of one campaign behind one
// egress IP, and 20 requests covers roughly four visits between them. Past
// that, somebody adjusting their consent got a 429 and their change was lost
// with nothing written.
//
// Same split as the unsubscribe route: per-IP budget for tokens that do NOT
// resolve, per-token budget for tokens that do. See @/lib/consent-token-guard.
//
// `contact_preferences.unsubscribe_token` is `UUID DEFAULT gen_random_uuid()`
// (mig 005), so a non-UUID cannot resolve and is rejected without a query.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * The shared front half of both handlers: shape-check, per-IP peek, resolve,
 * per-token budget. Returns either `{ refused: Response }` or `{ pref }`.
 *
 * Factored out because GET and PUT must budget identically — when they were
 * two copies sharing one IP bucket, loading the page spent from the same
 * allowance as saving it.
 */
async function resolveTokenOrRefuse(db, request, token) {
  const ip = getClientIp(request)
  const userAgent = request.headers.get('user-agent') || null
  const refusal = (reason, extra = {}) => recordRefusedOptOut(db, {
    endpoint: 'preferences', reason, ip, token, userAgent, ...extra,
  })
  const notFound = () => NextResponse.json({ success: false, error: 'Invalid token' }, { status: 404 })

  if (!UUID_RE.test(token || '')) {
    await penaliseInvalidToken(db, 'preferences', ip)
    await refusal(REFUSAL_REASONS.INVALID_TOKEN)
    return { refused: notFound() }
  }

  const ipBudget = await guardBeforeTokenLookup(db, 'preferences', ip)
  if (!ipBudget.allowed) {
    await refusal(REFUSAL_REASONS.IP_ENUMERATION)
    return { refused: rateLimitResponse(ipBudget) }
  }

  // EMAILREP.4 — `email_status` is selected for the PUT handler, not for the
  // GET response: the opt-in path has to know the CURRENT reputation before it
  // may write one, and emailStatusNormaliseForOptIn reads `undefined` as
  // "unknown" and declines to stamp. Leaving it out of the embed would make
  // the guard look correct while silently never normalising a legacy NULL row.
  const { data: pref, error } = await db
    .from('contact_preferences')
    .select('*, contacts(id, name, email, email_status, location_id, wa_phone)')
    .eq('unsubscribe_token', token)
    .single()

  if (error || !pref) {
    await penaliseInvalidToken(db, 'preferences', ip)
    await refusal(REFUSAL_REASONS.INVALID_TOKEN)
    return { refused: notFound() }
  }

  const tokenBudget = await guardResolvedToken(db, 'preferences', token)
  if (!tokenBudget.allowed) {
    await refusal(REFUSAL_REASONS.TOKEN_FLOOD, { contactId: pref.contact_id })
    return { refused: rateLimitResponse(tokenBudget) }
  }

  return { pref, ip }
}

// GET /api/preferences/[token] — fetch current preferences
export async function GET(request, props) {
  const params = await props.params;
  const db = createServerClient()
  const { token } = params

  const gate = await resolveTokenOrRefuse(db, request, token)
  if (gate.refused) return gate.refused
  const { pref } = gate

  // LOCCOMMS.4 — every list this person is actually on. Each location is a
  // standalone business, so leaving one must not remove them from the others;
  // showing all of them is what makes that legible instead of surprising.
  const { data: locRows } = await db
    .from('contact_location_preferences')
    .select('location_id, email_marketing, sms_marketing, whatsapp_marketing, locations(name, organization_id)')
    .eq('contact_id', pref.contact_id)

  const lists = (locRows || [])
    .map((r) => ({
      locationId: r.location_id,
      locationName: r.locations?.name || '',
      email_marketing: r.email_marketing,
      sms_marketing: r.sms_marketing,
      whatsapp_marketing: r.whatsapp_marketing,
    }))
    .sort((a, b) => a.locationName.localeCompare(b.locationName))

  // W1.S1b — the page header and the "leave everything" line name the
  // ORGANISATION's brand (the page lists every studio list the person is
  // on, so no one studio speaks for it). The org is the one the contact's
  // lists belong to; cached per org (host-brand.js). Empty when unknown, and
  // the page words around it rather than printing a literal.
  const orgId = (locRows || []).map((r) => r.locations?.organization_id).find(Boolean) || null
  const { companyName: brand } = await resolveOrgChrome({ orgId, db })

  return NextResponse.json({
    success: true,
    brand,
    contact: {
      name: pref.contacts?.name,
      email: pref.contacts?.email,
    },
    lists,
    preferences: {
      email_marketing: pref.email_marketing,
      email_administrative: pref.email_administrative,
      whatsapp_marketing: pref.whatsapp_marketing,
      whatsapp_administrative: pref.whatsapp_administrative,
      sms_marketing: pref.sms_marketing,
      sms_administrative: pref.sms_administrative,
    },
  })
}

// PUT /api/preferences/[token] — update preferences
export async function PUT(request, props) {
  const params = await props.params;
  const db = createServerClient()
  const { token } = params

  const gate = await resolveTokenOrRefuse(db, request, token)
  if (gate.refused) return gate.refused
  const { pref, ip } = gate

  const validation = await validateBody(request, PreferencesUpdateSchema)
  if (!validation.ok) return validation.response
  const body = validation.data

  // STAFFCONSENT.1 — a change to ONE studio's list goes through the shared
  // per-studio write (src/lib/studio-consent.js), which staff use too. It
  // writes the studio row only (never contact_preferences, whose mig 489
  // trigger fans an opt-out to every studio), and keeps every rule this branch
  // used to carry inline: the write error is a failure, the log row is
  // secondary, opt-outs propagate, an opt-in normalises reputation and lifts a
  // manual Postmark suppression, a studio opt-out never suppresses there.
  if (body.locationId) {
    const changes = {}
    for (const channel of STUDIO_CONSENT_CHANNELS) {
      if (typeof body[channel] === 'boolean') changes[channel] = body[channel]
    }
    const result = await applyStudioPreferenceChange(db, {
      contact: { ...(pref.contacts || {}), id: pref.contact_id },
      locationId: body.locationId,
      changes,
      source: 'preference_centre',
      ipAddress: ip,
    })
    if (!result.ok && result.status === 404) {
      return NextResponse.json({ success: false, error: 'Invalid token' }, { status: 404 })
    }
    if (!result.ok) {
      return NextResponse.json(
        { success: false, error: 'Could not record your preference' },
        { status: 500 },
      )
    }
    if (result.changed.length === 0) {
      return NextResponse.json({ success: true, message: 'No changes' })
    }
    // IPLOG.1 — the address the person changed this studio's preferences from. Never throws.
    await recordContactIp(db, { contactId: pref.contact_id, locationId: body.locationId, action: IP_LOG_ACTION.PREFERENCES, ...requestAddress(request) })
    return NextResponse.json({ success: true, message: 'Preferences updated' })
  }

  const allowed = [
    'email_marketing', 'email_administrative',
    'whatsapp_marketing', 'whatsapp_administrative',
    'sms_marketing', 'sms_administrative',
  ]
  const updates = {}
  const logEntries = []

  // From here on the change is to the GLOBAL row (a studio change returned above).
  const current = pref

  for (const channel of allowed) {
    if (typeof body[channel] === 'boolean' && body[channel] !== current[channel]) {
      updates[channel] = body[channel]
      logEntries.push({
        contact_id: pref.contact_id,
        channel,
        action: consentActionFor(body[channel]),
        source: 'preference_centre',
        ip_address: ip,
        location_id: null,
      })
    }
  }

  if (Object.keys(updates).length === 0) {
    return NextResponse.json({ success: true, message: 'No changes' })
  }

  updates.updated_at = new Date().toISOString()

  // The global write. It trips the mig 489 trigger, which fans any channel
  // going FALSE out to every location: that is the "unsubscribe from
  // everything" control. A one-studio change never reaches here (see
  // applyStudioPreferenceChange above, LOCCOMMS.4).
  //
  // UNSUBAUTO.3 — THE ASYMMETRY BETWEEN THIS WRITE AND THE consent_log INSERT
  // BELOW IS DELIBERATE. Do not tidy it into consistency.
  //
  // THIS write *is* the preference change. It used to be awaited with the
  // error discarded while the handler returned `{ success: true }`
  // regardless (CLAUDE.md's discarded-error defect class). Both callers —
  // PreferenceCentre's toggles and UnsubscribePage's Resubscribe button —
  // render their confirmation off that flag, so a failed write told the
  // person the opposite of what the database holds.
  const { error: writeError } = await db
    .from('contact_preferences')
    .update(updates)
    .eq('id', pref.id)
  if (writeError) {
    console.error('[preferences] preference write failed — change NOT recorded:', {
      contactId: pref.contact_id,
      locationId: null,
      channels: Object.keys(updates).filter((k) => k !== 'updated_at'),
      message: writeError.message,
    })
    return NextResponse.json(
      { success: false, error: 'Could not record your preference' },
      { status: 500 },
    )
  }

  // Log all changes to consent audit trail.
  //
  // The OTHER half of the asymmetry: by this line the change has landed, so
  // the audit row is secondary. Failing the request would tell somebody their
  // opt-out did not take when it did — and on the opt-out direction that is
  // the harm this branch exists to remove. Log it and carry on.
  if (logEntries.length > 0) {
    const { error: logErr } = await db.from('consent_log').insert(logEntries)
    if (logErr) {
      console.error('[preferences] consent_log insert failed (the change itself IS recorded):', {
        contactId: pref.contact_id,
        locationId: null,
        message: logErr.message,
      })
    }
  }

  // IPLOG.1 — the address the person changed their preferences from, on their
  // contact's IP log at the contact's own studio. Never throws.
  await recordContactIp(db, { contactId: pref.contact_id, locationId: pref.contacts?.location_id, action: IP_LOG_ACTION.PREFERENCES, ...requestAddress(request) })

  // DUPEUNSUB.1 — best-effort, after the person's own change is durable.
  // Only the channels that went FALSE: an opt-IN must never propagate — it
  // is evidence for this contact record, not for a sibling's.
  const optedOut = Object.keys(updates).filter(k => k !== 'updated_at' && updates[k] === false)
  if (optedOut.length > 0) {
    await propagateOptOut(db, {
      contactId: pref.contact_id,
      email: pref.contacts?.email,
      waPhone: pref.contacts?.wa_phone,
      channels: optedOut,
      locationId: null,
    })
  }

  // The contacts.* columns an email-marketing change may touch. Neither is
  // consent, and neither is the other:
  //   • email_status        REPUTATION (active | bounced | complained).
  //     Address-bound, and a hard send-time gate buildAudienceQuery applies
  //     UNCONDITIONALLY — to administrative mail as well as marketing.
  //   • email_suppressed_at MARKETING SUPPRESSION. This used to be our own
  //     90-day-non-opener call, which is why re-consent cleared it: it was our
  //     heuristic, so a contact asking for marketing outranked it. NOENGSUP.1
  //     (mig 537) retired that rule, and the column now means one thing only —
  //     suppressed for REPEAT BOUNCES, with an email_bounce_escalations audit
  //     row (mig 515) behind every stamp. So this route no longer touches it.
  if (typeof updates.email_marketing === 'boolean') {
    // LOCCOMMS.5 — no longer stamps 'unsubscribed'. email_status carries
    // reputation only; the opt-out itself lives in contact_location_preferences.
    const contactUpdate = {}
    if (updates.email_marketing === true) {
      // EMAILREP.4 — this was the last marketing-opt-in writer stamping
      // 'active' with no bounce check, so one re-consent click through the
      // customer preference centre put a hard-bounced or complaining mailbox
      // back into every audience, administrative mail included. Consent is not
      // evidence the mailbox works: the click may come from a copy delivered
      // BEFORE the bounce, and Postmark keeps its own suppression list
      // regardless of this column. emailStatusNormaliseForOptIn is the shared
      // rule the three other opt-in writers already use (marketing-consent.js
      // ×2, the admin PATCH, the bulk import) — 'active' only for NULL /
      // retired-'unsubscribed' residue, null (leave it) for everything else.
      const nextStatus = emailStatusNormaliseForOptIn(pref.contacts?.email_status)
      if (nextStatus) contactUpdate.email_status = nextStatus
      // NOENGSUP.1 — this used to clear email_suppressed_at unconditionally.
      // That was right while the stamp was our own engagement heuristic. It is
      // wrong now: with the engagement rule retired (mig 537) the only stamps
      // left are REPEAT-BOUNCE suppressions, so clearing one here would let a
      // customer click un-suppress a bouncing address — and worse, silently,
      // because bounce-escalation-sweep reconciles a cleared stamp by closing
      // the escalation as 'stamp_cleared_externally'. One click would erase
      // both the suppression and its audit row.
      //
      // Same rule as email_status directly above, for the same reason: consent
      // is not evidence the mailbox works. A bounce suppression comes off via
      // the list-health release (which records who and why), a genuine
      // open/click, or Postmark lifting its own suppression.
    }
    // COMMSFIX.A.3 — on an opt-out there is nothing to write at all (LOCCOMMS.5
    // retired the 'unsubscribed' stamp); running .update() anyway was a
    // guaranteed-failing PATCH on every opt-out. Since NOENGSUP.1 an opt-IN can
    // also produce an empty patch (when reputation needs no normalising), so
    // this guard now carries both cases rather than just the opt-out.
    if (Object.keys(contactUpdate).length > 0) {
      await db
        .from('contacts')
        .update(contactUpdate)
        .eq('id', pref.contact_id)
    }

    // PMSUPP.1 — mirror the change at POSTMARK, so our database and Postmark
    // refuse independently instead of our database being the single gate.
    //
    // Best-effort by contract, like propagateOptOut above and for the same
    // reason: by this line the person's change is already durable, and a
    // Postmark hiccup must never fail their opt-out. The daily reconciliation
    // in /api/cron/consent-drift-check repairs anything dropped here.
    //
    // THE TWO DIRECTIONS ARE NOT SYMMETRIC, deliberately:
    //
    //   OPT-OUT → suppress, but only on a GLOBAL change. A Postmark
    //   suppression is per (server, stream), NOT per location, so pushing one
    //   for somebody leaving ONE location's list would silently stop the mail
    //   they still want from the others — the LOCCOMMS.4 harm, landing outside
    //   our database where no CRM screen would ever show it.
    //
    //   OPT-IN → lift, scoped or not. Here a leftover server-wide suppression
    //   is the thing that blocks mail the person just explicitly asked for, so
    //   the same server-wide reach that makes suppression dangerous above
    //   makes lifting necessary here. Consent is still gated by our database
    //   per location; this only removes Postmark's refusal.
    //
    // The lift is safe because unsuppressAtPostmark reads the suppression
    // first and deletes ONLY a ManualSuppression — never a HardBounce (whose
    // deletion Postmark describes as "reactivating the associated bounce") and
    // never a SpamComplaint. That is the same rule as
    // emailStatusNormaliseForOptIn directly above: consent is not evidence the
    // mailbox works.
    //
    // A location-scoped OPT-OUT is the one combination with nothing to do at
    // Postmark; the other three all act.
    //
    // W1.E4 — both directions act on the server the person's mail comes from:
    // the org's own Postmark server when it has a live tenant_email_domains
    // row, else the global one. Resolved from the contact's home location.
    if (pref.contacts?.email) {
      try {
        const serverToken = await serverTokenForLocation(db, pref.contacts.location_id)
        if (updates.email_marketing === false) {
          const result = await suppressAtPostmark(pref.contacts.email, { serverToken })
          if (result?.failed?.length) {
            console.error('[preferences] Postmark suppression failed (the opt-out itself IS recorded; consent-drift-check will retry):', {
              contactId: pref.contact_id,
              message: result.failed[0]?.message,
            })
          }
        } else {
          const result = await unsuppressAtPostmark(pref.contacts.email, { serverToken })
          if (result?.failed?.length) {
            console.error('[preferences] Postmark un-suppression failed (the opt-in itself IS recorded):', {
              contactId: pref.contact_id,
              message: result.failed[0]?.message,
            })
          }
          // Left suppressed ON PURPOSE — a hard bounce or a spam complaint.
          // Worth a line so a "why am I still not getting email?" question has
          // an answer, but never an error for the customer. 'NotSuppressed' is
          // the ordinary case (nothing was there to lift) and says nothing.
          const heldBack = (result?.skipped || []).filter(s => s.reason !== 'NotSuppressed')
          if (heldBack.length) {
            console.warn('[preferences] Postmark suppression left in place on opt-in:', {
              contactId: pref.contact_id,
              reason: heldBack[0].reason,
            })
          }
        }
      } catch (err) {
        // The helper is best-effort by contract and should never throw — but a
        // Postmark problem must not reach the customer's own change even if it
        // one day does.
        console.error('[preferences] Postmark suppression sync threw (the change itself IS recorded):', err?.message || err)
      }
    }
  }

  return NextResponse.json({ success: true, message: 'Preferences updated' })
}
