// Sequence step handlers. Each function executes ONE step against
// a single (sequence, enrollment, contact) tuple and returns
// whatever the runner needs to advance — message id for sends,
// nothing for side-effect-only steps, target step_order for
// branches.
//
// All handlers share the same dispatch signature so the runner can
// route by step.type without a case-per-call:
//
//   handler(db, { step, sequence, contact, enrollment })
//
// Some handlers ignore some args (e.g. webhookStep doesn't touch db).
// All accept a destructured ctx so adding new context (e.g. an
// abort signal, a tracing tag) doesn't break the call sites.
//
// Step types covered (mig 087 / 089 / 091):
//   email, whatsapp                     — message sends (sms retired)
//   apply_tag, update_field             — contact mutations
//   branch                              — picks a continuation
//   webhook                             — outbound HTTP
//   internal_task                       — creates an activity row
//
// `wait` is not a handler — the runner just bumps next_step_at and
// returns; nothing to send.

import { tagOwnSiteLinks, siteUrlFromUnsubscribe } from '@/lib/email-link-utm'
import {
  sendMarketingEmail,
  sendTransactionalEmail,
  getLocationInboxReplyTo,
  applyMergeTags,
  buildUnsubscribeUrl,
  appendUnsubscribeFooter,
} from '@/lib/postmark'
import { resolveCustomerBaseUrl } from '@/lib/tenant-host'
import { Agent, fetch as undiciFetch } from 'undici'
import { resolvePublicHost, pinnedLookup } from '@/lib/public-address'
import {
  sendTemplateMessage,
  buildTemplateComponents,
  getOrCreateConversation,
  renderTemplateBody,
} from '@/lib/whatsapp'
import { logWarn } from '@/lib/log'
import { isWhatsAppNumberMissing } from '@/lib/whatsapp-number-missing'
import { signStartPrefillToken } from '@/lib/start-prefill-token'
import { getLocationBranding } from '@/lib/location-branding'
import { appLinksFrom, renderAppDownloadLinks, renderStudioLogo } from '@/lib/un1t-online-app-links'
import { getLocationZone, DEFAULT_TZ, instantToZonedParts } from '@/lib/location-time'
import { isFrequencyCapped, frequencyCapDeferUntil, FrequencyCapDeferral, stampMarketingTouch } from '@/lib/frequency-cap'
import { isFeatureEnabledAtLocation } from '@shared/permissions'
import { paymentFromEnrollment, paymentCtaHtml, payAmountPhrase, dunningPresendGate } from '@/lib/dunning-payment'
import { trialCheckoutFromEnrollment, trialResumeLink, trialAbandonPresendGate } from '@/lib/trial-abandoned-purchase'
import { URL_BUTTON_MAPPING_KEY, dynamicUrlButtonIndex } from '@/lib/whatsapp-template-buttons'
import { bookedWithinDaysError } from './graph/schema.js'
import { templateStamp, TEMPLATE_WAIT_STATUSES, TemplateNotApprovedDeferral } from './template-wait.js'

// ── DUNNING.3 — transactional lane ───────────────────────────────
// A dunning enrolment is a SERVICE message about the member's own account
// (their membership payment failed; update the card), not marketing — so
// it must reach members who have opted out of promos, who are exactly the
// ones most likely to lapse quietly. The lane is a property of HOW the
// contact was enrolled, never of the sequence: an operator cannot flag a
// promo sequence "transactional", and the same sequence enrolled by hand
// stays marketing. What the lane changes: the marketing-consent gate and
// the frequency cap are skipped. What it never changes: the location
// feature gate, "must be on this location's list" (row absent = may never
// send), bounced / complained / suppressed email, wa opted_out / blocked /
// undeliverable, and — for WhatsApp — only a UTILITY-category template
// rides the lane (a MARKETING template keeps the marketing gate).
export const TRANSACTIONAL_SOURCE_TYPES = Object.freeze(['invoice_past_due', 'churn_radar', 'un1t_account_created'])

// Answers "is this a payment reminder" (Mia's reminder lookup); the list above
// answers "which consent lane".
export const DUNNING_SOURCE_TYPES = Object.freeze(['invoice_past_due', 'churn_radar'])

/** @param {{ source_type?: string|null }|null|undefined} enrollment */
export function isTransactionalEnrolment(enrollment) {
  return TRANSACTIONAL_SOURCE_TYPES.includes(String(enrollment?.source_type || ''))
}

// ── UN1TWELCOME.3 — account stream ───────────────────────────────
// The welcome email for a new un1t.online account is a service message about
// the account the person just made, not marketing. Like the transactional lane
// it is a property of HOW the contact was enrolled. On top of that lane's
// gates it sends on the transactional stream: no unsubscribe footer or
// List-Unsubscribe header, no unsubscribe-token requirement, and no
// marketing-touch stamp (it must not count against the frequency cap of the
// marketing mail that follows).
export const ACCOUNT_STREAM_SOURCE_TYPES = Object.freeze(['un1t_account_created'])

/** @param {{ source_type?: string|null }|null|undefined} enrollment */
export function isAccountStreamEnrolment(enrollment) {
  return ACCOUNT_STREAM_SOURCE_TYPES.includes(String(enrollment?.source_type || ''))
}

// ── FREQ-CAP.1 — cross-channel marketing frequency cap ──────────
//
// The email + WhatsApp send handlers receive the sequence location's
// normalised cap setting as ctx.frequencyCap (resolved + cached per
// tick by the scheduler). When the contact is inside the window the
// handler throws FrequencyCapDeferral BEFORE any provider call; the
// scheduler catches it specifically and pushes next_step_at to the
// window-clear time (+ jitter) WITHOUT touching error_count or the
// cursor — the step is DEFERRED, never skipped, and because nothing
// was sent a deferral can never create a re-send loop.
//
// Order of gates: the cap check runs AFTER the per-contact consent/
// hygiene gates above it — a suppressed contact is a recorded skip
// (excluded anyway) and must be neither deferred nor stamped.
//
// The cap covers email + WhatsApp, the two channels campaigns/broadcasts
// share (SMS was retired with Twilio, TWILIO-RETIRE.1).
// LOCCOMMS.5 — resolve the contact's consent row for the SEQUENCE'S location.
//
// Sequences do not go through buildAudienceQuery, so the PR 3 cutover missed
// them and they were still gating on the denormalised global column. That was
// wrong in both directions: someone opted out globally but opted IN here was
// wrongly skipped, and someone opted in globally but opted OUT here was wrongly
// sent to — the harm this programme exists to prevent.
//
// Returns null when there is no row for that location, and callers treat null
// as "do not send". That matches the INNER join in contact_location_audience,
// so the broadcast and sequence paths agree: row absent = that location may
// never send to this person.
function locationConsent(contact, sequence) {
  const rows = contact?.contact_location_preferences || []
  const locId = sequence?.location_id
  if (!locId) return null
  return rows.find((r) => r.location_id === locId) || null
}

function assertNotFrequencyCapped(contact, frequencyCap) {
  if (frequencyCap?.enabled && isFrequencyCapped(contact, frequencyCap)) {
    throw new FrequencyCapDeferral(frequencyCapDeferUntil(contact, frequencyCap))
  }
}

// ── recorded skips (COMMS-AUDIT 2026-07-10, SEQ batch) ──────────
//
// A send step that CANNOT legitimately go to this contact — no
// number/consent on file, or a channel status of opted_out/blocked/
// undeliverable/bounced — is a per-CONTACT condition, not a sequence
// fault. Throwing routed it to the runner's error path: error_count
// climbed and after MAX_ERRORS the whole enrolment auto-PAUSED
// (live 2026-07-10: 11 of 17 enrollments of "New Lead – First Class
// Booking Nudge" wedged on "Contact has no WhatsApp phone number").
//
// Instead the handler records WHY on the contact's timeline
// (best-effort, the movePipelineStageStep retired-step idiom) and
// resolves null. The scheduler treats a null send id exactly like a
// wait step: ONE cursor-advance update through the normal path, so
// the throw-on-advance-failure discipline (the 22P02 re-send-loop
// incident class) is untouched and a skipped step is never retried.
//
// Sequence-CONFIG faults (missing/unapproved template, no body, no
// location) still throw — those need an operator fix, and the
// error-then-pause path is how they surface.
async function recordStepSkip(db, { contact, sequence, step, channel, reason }) {
  try {
    await db.from('activities').insert({
      contact_id: contact.id,
      location_id: sequence?.location_id || contact.location_id,
      kind: 'event',
      type: 'note',
      subject: `Sequence ${channel} step skipped — ${reason}`,
      note: `Step ${step?.step_order ?? '?'} of sequence "${sequence?.name || 'Untitled sequence'}" was not sent (${reason}). The enrolment advanced to the next step normally.`,
      done: false,
    })
  } catch { /* best-effort logging only — never wedge the runner */ }
}

// ── TENANT.8 (item 3b) — location bundle/feature gate ───────────
//
// TENANT.6's accepted gap #2: background senders never consulted
// isFeatureEnabledAtLocation/bundlesDenyKey at all, so a sequence
// configured before a location's bundle_marketing/bundle_messaging
// (or the plain per-key email/whatsapp/sms toggle) was turned off
// kept firing regardless. Closed here: every send handler fetches its
// sequence's location (features column) and gates through the SAME
// resolver web/mobile already use — isFeatureEnabledAtLocation ANDs
// the per-key toggle with the bundle layer's OR-across-owning-bundles
// check (shared/permission-bundles.js) automatically, so no new bundle
// logic lives in this file at all.
//
// Each handler fetches its own `locations` row (columns vary — email/sms
// already fetched one for name/sender-id before this change, this just
// adds `features` to that same select; WhatsApp did not previously fetch
// `locations` at all, so its gate call below is a genuinely NEW query —
// accepted, a sequence tick fires a handful of steps, not a fan-out) and
// passes it to channelEnabledOrSkip below.
//
// Missing/undeleted location info defaults OPEN (isFeatureEnabledAtLocation's
// own contract — `location == null` → features = {} → nothing denied),
// matching the "don't block on missing data" posture every other
// call site of this resolver takes.
async function channelEnabledOrSkip(db, { location, sequence, step, contact, channel, featureKey }) {
  if (isFeatureEnabledAtLocation(location, featureKey)) return true
  await recordStepSkip(db, {
    contact, sequence, step, channel,
    reason: `${featureKey} is disabled at this location (feature toggle or bundle off)`,
  })
  return false
}

// ── email ───────────────────────────────────────────────────────

export async function sendEmailStep(db, { enrollment, step, sequence, contact, frequencyCap }) {
  if (!contact?.email) {
    throw new Error('Contact has no email address — cannot send email step.')
  }

  // TENANT.8 (item 3b) — location bundle/feature gate, before any other
  // per-contact work. One query serves both this gate AND the
  // {{location_name}} merge-tag lookup further down (COMMSFIX.E.4) —
  // no extra round trip versus before this change.
  const { data: seqLocation } = await db
    .from('locations')
    .select('id, name, features, settings')
    .eq('id', sequence.location_id)
    .single()
  if (!(await channelEnabledOrSkip(db, {
    location: seqLocation, sequence, step, contact, channel: 'email', featureKey: 'email',
  }))) {
    return null
  }
  const locationName = seqLocation?.name || ''

  // Send-time consent gate — the same population campaign broadcasts
  // enforce (campaign-sender consentOk: email_marketing === true AND
  // email_status not bounced/complained; we also refuse a manually
  // stamped 'unsubscribed' as belt-and-braces — the unsubscribe page
  // normally flips email_marketing false via trigger). Without it an
  // active sequence keeps emailing a contact who has since
  // unsubscribed/bounced/complained (Postmark reputation + GDPR).
  // A consent-blocked contact is a recorded SKIP, not an error —
  // mid-sequence unsubscribes are normal contact behaviour, and the
  // error path pauses the whole enrolment after MAX_ERRORS (see
  // recordStepSkip).
  // DUNNING.3 — a transactional enrolment (a dunning run) skips only the
  // MARKETING half of this gate; "not on this location's list" still skips.
  const transactional = isTransactionalEnrolment(enrollment)
  const accountStream = isAccountStreamEnrolment(enrollment)
  const emailConsent = locationConsent(contact, sequence)
  if (!emailConsent) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'email', reason: 'not on this location\u2019s list' })
    return null
  }
  if (!transactional && emailConsent.email_marketing !== true) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'email', reason: 'no email marketing consent for this location' })
    return null
  }
  // LOCCOMMS.5 / mig 492 — 'unsubscribed' deliberately absent: the value is
  // retired (mig 501 CHECK), consent is the per-location gate above.
  if (contact.email_status && ['bounced', 'complained'].includes(contact.email_status)) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'email', reason: `email_status is '${contact.email_status}'` })
    return null
  }
  // NOENGSUP.1 — marketing-suppressed contacts are a recorded SKIP, mirroring
  // the campaign audience gate in buildAudienceQuery. This used to catch
  // 90-day non-openers too; that rule is retired (mig 537), so the only stamps
  // left are REPEAT-BOUNCE suppressions, each with an email_bounce_escalations
  // row behind it. Still reversible: a genuine open/click clears the stamp, as
  // does an operator release from the list-health page.
  if (contact.email_suppressed_at) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'email', reason: 'suppressed for repeat bounces' })
    return null
  }
  // FREQ-CAP.1 — after every consent/hygiene gate, before any send work.
  // Throws FrequencyCapDeferral (deferred, not skipped — see module header).
  // DUNNING.3 — a marketing-pressure cap; a service message is never deferred by it.
  if (!transactional) assertNotFrequencyCapped(contact, frequencyCap)

  // PRESEND.1 — belt and braces on the dunning exit. The invoice webhook
  // (PAID / FORGIVEN -> exitDunningForContact) is the only thing that stops a
  // reminder run today; if it is late or down, someone who has already paid
  // gets chased anyway. Re-ask Glofox whether this run's invoice is still
  // overdue, immediately before the send. No-ops (and costs nothing) for every
  // non-dunning enrolment, and fails open on any Glofox trouble.
  {
    const presend = await dunningPresendGate(db, { enrollment, contact, sequence })
    if (!presend.proceed) {
      await recordStepSkip(db, { contact, sequence, step, channel: 'email', reason: presend.reason })
      return null
    }
  }
  // TRIALABANDON.1 — an abandoned-checkout run stops the moment the person
  // has paid. The sweep's exit pass is the main stop; this covers the minutes
  // between a payment and the next pass. No-op for every other enrolment, and
  // fails open.
  {
    const presend = await trialAbandonPresendGate(db, { enrollment, contact, sequence })
    if (!presend.proceed) {
      await recordStepSkip(db, { contact, sequence, step, channel: 'email', reason: presend.reason })
      return null
    }
  }

  // Resolve content: inline OR via template_id reference. A saved template
  // is read only from the sequence's own studio (the rule the WhatsApp step
  // and the sequence test email hold too); one that is not there fails the
  // step, it is never sent.
  let subject = step.subject
  let html = step.html_content
  if (!html && step.template_id) {
    const { data: tpl, error: tplErr } = await db
      .from('email_templates')
      .select('subject, html_content')
      .eq('id', step.template_id)
      .eq('location_id', sequence.location_id)
      .maybeSingle()
    if (tplErr) throw new Error(`Could not read the step's email template: ${tplErr.message}`)
    if (!tpl) throw new Error("The step's email template was not found at this sequence's studio.")
    subject = subject || tpl.subject
    html = tpl.html_content
  }
  if (!html) throw new Error('Step has no content (no html_content and no template_id).')

  // Merge tags substitution — supports {{first_name}}, {{full_name}}
  // etc, same shape as campaigns (see src/lib/postmark.js#applyMergeTags).
  // UNSUB.1 — pass the per-contact unsubscribe URL through so inline
  // {{unsubscribe_url}} tokens still resolve; then auto-append the
  // 7pt "Unsubscribe" footer so every marketing sequence email has a
  // compliance link without the operator having to remember it. The
  // append is idempotent — if the merged body already contains the
  // unsubscribe link, appendUnsubscribeFooter skips it so recipients
  // don't see two "Unsubscribe" links.
  // COMMSFIX.E.4 — {{location_name}} renders in sequence EMAIL steps as
  // it already does in SMS steps. locationName is resolved above from the
  // same location row the bundle gate fetched.
  // W1.S1a — {{company_name}} is the sequence location's configured brand
  // (getLocationBranding never throws; '' when unresolved), resolved below
  // once the send is certain.
  // W1.L3a — the unsubscribe + preference links are minted on the SEQUENCE
  // LOCATION's tenant host (resolveCustomerBaseUrl floors to the CRM host and
  // never throws past it), so a second gym's leads never see crm.repset.ie.
  const baseUrl = await resolveCustomerBaseUrl(db, sequence?.location_id)
  const unsubscribeUrl = buildUnsubscribeUrl(contact, baseUrl, sequence?.location_id)
  // UNSUBTOKEN.2 — null means the contact has no
  // contact_preferences.unsubscribe_token, and a sequence step is MARKETING
  // mail (it rides the broadcast stream via sendMarketingEmail, headers and
  // all). Without a token there is no unsubscribe link and no List-Unsubscribe
  // header that can resolve — buildUnsubscribeUrl used to hand back
  // /unsubscribe/<contact.id>, which the token-only API always 404s.
  //
  // A recorded SKIP, not a throw: this is a per-CONTACT fault, and the
  // 2026-07-10 incident (11 of 17 enrolments wedged on "no WhatsApp phone
  // number") is what happens when a per-contact fault feeds error_count until
  // MAX_ERRORS pauses the enrolment for everybody on it. The activity row names
  // the reason on the contact's timeline; mig 532 means nobody is in this state
  // today, so one appearing is a real signal worth reading.
  // UN1TWELCOME.3 — the account stream carries no unsubscribe link at all.
  if (!unsubscribeUrl && !accountStream) {
    await recordStepSkip(db, {
      contact, sequence, step, channel: 'email',
      reason: 'no unsubscribe token — a marketing email needs a working opt-out link',
    })
    return null
  }
  // STARTPREFILL.1 — minted per send, so every email carries a fresh token and
  // the TTL is measured from when THAT email went out rather than from an
  // enrolment weeks earlier. Best-effort: a signing failure (an unset secret in
  // some environment) must lose the prefill, never the email.
  let bookingToken = ''
  try {
    bookingToken = signStartPrefillToken({ contactId: contact.id })
  } catch (e) {
    logWarn('sequences', `booking token not minted for ${contact.id}: ${e.message || e}`, { contactId: contact.id })
  }

  // PAYLINK.7 — the run's payment (if any) resolves the two payment merge
  // tags; both fragments are empty for every non-dunning email, so a body
  // that never uses them is unaffected. payAmountPhrase(payment) is computed
  // once and shared by both calls — the subject and body must never disagree
  // on which run's amount they're quoting.
  const payment = paymentFromEnrollment(enrollment)
  const payPhrase = payAmountPhrase(payment)
  const { companyName, logoUrl } = await getLocationBranding(db, sequence?.location_id)
  // UN1TWELCOME.3 — the app store buttons and the studio logo, for any
  // sequence email (empty strings when a body does not use the tags). Only
  // appLinksFrom reads the location settings, and nothing else leaves it.
  const appDownloadLinks = renderAppDownloadLinks(appLinksFrom(seqLocation?.settings))
  const studioLogo = renderStudioLogo({ logoUrl, name: companyName || locationName })
  if (html.includes('{{app_download_links}}') && !appDownloadLinks) {
    logWarn('sequences', 'app_download_links empty: no app links set', { locationId: sequence?.location_id })
  }
  // TZ.17 — {{current_year}} on the sequence studio's calendar. Text only, so
  // an unreadable zone falls back to Europe/Dublin rather than hold the email.
  const mergeZone = await getLocationZone(db, sequence?.location_id).catch(() => DEFAULT_TZ)
  const mergedSubject = applyMergeTags(subject, contact, { location_name: locationName, company_name: companyName || '', pay_amount_phrase: payPhrase, zone: mergeZone }, { html: false })
  const merged = applyMergeTags(html, contact, {
    zone: mergeZone,
    location_name: locationName,
    company_name: companyName || '',
    booking_token: bookingToken,
    unsubscribe_url: accountStream ? '' : unsubscribeUrl,
    // Derived from the unsubscribe URL because both endpoints resolve the same
    // token column. Safe to split now that the null case returned above (the
    // account stream has no link, so its tag is empty).
    preference_url: accountStream ? '' : `${baseUrl}/preferences/${unsubscribeUrl.split('/unsubscribe/')[1]}`,
    pay_amount_phrase: payPhrase,
    payment_cta: paymentCtaHtml(payment),
    // TRIALABANDON.1 — the link back to the /trial page for an abandoned
    // checkout run ('' for every other enrolment). HTML-escaped: the value
    // carries '&' and lands in an href.
    trial_resume_url: trialResumeLink({ baseUrl, checkout: trialCheckoutFromEnrollment(enrollment), medium: 'email' }).url.replaceAll('&', '&amp;'),
    app_download_links: appDownloadLinks,
    studio_logo: studioLogo,
  })

  // UN1TWELCOME.3 — the account stream sends the body as written: no footer,
  // no broadcast-stream headers, no marketing-touch stamp. Reply-To falls back
  // to the studio's inbox like a marketing step's default.
  if (accountStream) {
    const accountResult = await sendTransactionalEmail({
      to: contact.email,
      subject: mergedSubject,
      htmlBody: merged,
      contactId: contact.id,
      locationId: sequence.location_id,
      tag: `seq-${sequence.id}`,
      replyTo: sequence.reply_to || await getLocationInboxReplyTo(sequence.location_id) || undefined,
      sourceType: 'sequence',
      sequenceId: sequence.id,
      sequenceStepId: step.id,
    })
    return accountResult?.messageId || null
  }
  // EMAILUTM.1 — links back to the studio's own site carry utm_source=email
  // and utm_medium=automation (measurement only; never an ad signal).
  const mergedHtml = appendUnsubscribeFooter(
    tagOwnSiteLinks(merged, { siteUrl: siteUrlFromUnsubscribe(unsubscribeUrl), medium: 'automation' }),
    unsubscribeUrl,
  )

  // Attribution (source_type='sequence', sequence_id, sequence_step_id) is
  // passed in so the email_sends row is inserted WITH it — atomically. The
  // previous follow-up UPDATE keyed on postmark_message_id raced the open/
  // click webhook: a fast webhook could process the row before the UPDATE
  // landed, so the open was never attributed to the step.
  //
  // COMMS-AUDIT 2026-07-10: sequence step emails are MARKETING mail and
  // ride Postmark's broadcast stream via sendMarketingEmail (previously
  // sendTransactionalEmail → 'outbound', which never attached the RFC
  // 8058 List-Unsubscribe one-click headers). unsubscribeUrl is passed
  // through so sendEmail adds those headers alongside the visible footer.
  // SEQSENDER.1 (mig 555) / W1.E2 — a sequence may name its own sender, and
  // that name is a DISPLAY NAME on the resolved address (the platform address
  // with the studio's brand before a verified domain, the org's verified From
  // after). from_name NULL (every pre-existing sequence) → the resolver's own
  // name. FROMDOMAIN — sequence.from_email is the address only when it is on
  // the org's VERIFIED sending domain (sendMarketingEmail → pickFromAddress);
  // any other value is ignored and the resolver's address goes out.
  const result = await sendMarketingEmail({
    to: contact.email,
    subject: mergedSubject,
    htmlBody: mergedHtml,
    contactId: contact.id,
    locationId: sequence.location_id,
    tag: `seq-${sequence.id}`,
    unsubscribeUrl,
    fromName: sequence.from_name || undefined,
    fromEmail: sequence.from_email || undefined,
    // NULL keeps EMAIL-INBOX.1's default (the location's unified-inbox address).
    replyTo: sequence.reply_to || undefined,
    sourceType: 'sequence',
    sequenceId: sequence.id,
    sequenceStepId: step.id,
  })

  // FREQ-CAP.1 — marketing-touch stamp after the successful send (best-
  // effort in the helper; stamped even while the cap is disabled).
  await stampMarketingTouch(db, [contact.id])

  // STEPSENTRPC.1 — no per-step counter bump. increment_step_sent never
  // existed (no migration, not in pg_proc), so this 404'd on every send and
  // the resolved { error } was dropped; sequence_steps.total_* never moved.
  // Per-step email numbers are counted from email_sends (/stats).

  return result?.messageId || null
}

// ── whatsapp ────────────────────────────────────────────────────

// The step's template row, or a thrown sequence-CONFIG fault (missing /
// unapproved / another location's template) — those need an operator fix
// and surface through the error-then-pause path, never as a skip.
async function resolveApprovedWhatsappTemplate(db, step, sequence) {
  const { data: template } = await db
    .from('whatsapp_templates')
    .select('*')
    .eq('id', step.whatsapp_template_id)
    .single()
  const stamp = templateStamp(step.whatsapp_template_id)
  if (!template) throw new Error(`${stamp}WhatsApp template not found.`)
  // PIPEBUILD.1g — the studio check runs BEFORE the status checks: another
  // studio's template is an operator fault whatever its status, and a PENDING
  // one must error, not wait 48 h and then exit as if Meta were slow (its
  // approval would never wake this sequence anyway: onTemplateApproved only
  // touches the template's own studio).
  if (template.location_id !== sequence.location_id) {
    throw new Error(`${stamp}WhatsApp template belongs to a different location than the sequence.`)
  }
  if (template.status !== 'APPROVED') {
    // PIPEBUILD.1b — Meta may still approve it: wait (the scheduler retries
    // hourly and gives up after 48 h) instead of error-then-pause.
    if (TEMPLATE_WAIT_STATUSES.includes(template.status)) {
      throw new TemplateNotApprovedDeferral({
        templateId: step.whatsapp_template_id, templateName: template.name,
        status: template.status, stepOrder: step.step_order ?? null,
      })
    }
    throw new Error(`${stamp}WhatsApp template "${template.name}" is ${template.status}, not APPROVED — cannot send.`)
  }
  return template
}

export async function sendWhatsappStep(db, { enrollment, step, sequence, contact, frequencyCap }) {
  if (!step.whatsapp_template_id) {
    throw new Error('WhatsApp step has no template_id.')
  }

  // TENANT.8 (item 3b) — location bundle/feature gate, before any other
  // per-contact work. Unlike email/SMS, no `locations` row was
  // previously fetched here (getLocationBranding reads company_settings,
  // a different table) — this is a genuinely new query per step
  // execution. Accepted: a sequence tick fires a handful of steps, not
  // a fan-out, so the extra round trip is worth closing the RLS-bypass
  // gap on a service-role sender.
  const { data: waLocation } = await db
    .from('locations')
    .select('id, features')
    .eq('id', sequence.location_id)
    .single()
  if (!(await channelEnabledOrSkip(db, {
    location: waLocation, sequence, step, contact, channel: 'WhatsApp', featureKey: 'whatsapp',
  }))) {
    return null
  }

  // Per-contact gates — recorded SKIPS, never errors (see recordStepSkip;
  // the throw here is what auto-paused 11 of 17 live "First Class Booking
  // Nudge" enrollments on contacts with no wa_phone).
  if (!contact?.wa_phone) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: 'contact has no WhatsApp phone number' })
    return null
  }
  // DUNNING.3 — a transactional enrolment needs the template's CATEGORY
  // before the consent gate (only UTILITY rides the lane), so it pays the
  // template read early. A marketing enrolment keeps the original order —
  // consent, then cap, then template — so a capped contact never fetches it.
  const txnEnrolment = isTransactionalEnrolment(enrollment)
  let template = txnEnrolment ? await resolveApprovedWhatsappTemplate(db, step, sequence) : null

  // Send-time consent gate — mirrors the SMS step and the broadcast
  // reachability predicate (applyWhatsAppReachability in
  // src/lib/whatsapp.js, post mig 422: whatsapp_marketing is
  // denormalised onto contacts): opted into WA marketing AND not
  // opted_out/blocked/undeliverable. Broadcasts filter this at the
  // audience layer; a sequence contact can text STOP mid-flow, so the
  // gate must run at SEND time — that contact must never receive
  // another WA step.
  // DUNNING.3 — a transactional enrolment sending a UTILITY template skips
  // only the marketing half; off-list and the hard statuses still skip.
  const transactional = txnEnrolment
    && String(template?.category || '').toUpperCase() === 'UTILITY'
  const waConsent = locationConsent(contact, sequence)
  if (!waConsent) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: 'not on this location\u2019s list' })
    return null
  }
  if (!transactional && waConsent.whatsapp_marketing !== true) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: 'no WhatsApp marketing consent for this location' })
    return null
  }
  if (['opted_out', 'blocked', 'undeliverable'].includes(contact.wa_status)) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: `wa_status is '${contact.wa_status}'` })
    return null
  }
  // FREQ-CAP.1 — after every consent gate, before any send work. Throws
  // FrequencyCapDeferral (deferred, not skipped — see module header).
  // DUNNING.3 — a marketing-pressure cap; a service message is never deferred by it.
  if (!transactional) assertNotFrequencyCapped(contact, frequencyCap)

  // PRESEND.1 — belt and braces on the dunning exit. The invoice webhook
  // (PAID / FORGIVEN -> exitDunningForContact) is the only thing that stops a
  // reminder run today; if it is late or down, someone who has already paid
  // gets chased anyway. Re-ask Glofox whether this run's invoice is still
  // overdue, immediately before the send. No-ops (and costs nothing) for every
  // non-dunning enrolment, and fails open on any Glofox trouble.
  {
    const presend = await dunningPresendGate(db, { enrollment, contact, sequence })
    if (!presend.proceed) {
      await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: presend.reason })
      return null
    }
  }
  // TRIALABANDON.1 — as on the email step: stop once the person has paid.
  {
    const presend = await trialAbandonPresendGate(db, { enrollment, contact, sequence })
    if (!presend.proceed) {
      await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: presend.reason })
      return null
    }
  }

  // Resolve the template; must be APPROVED to send.
  if (!template) template = await resolveApprovedWhatsappTemplate(db, step, sequence)

  // Variable mapping resolution mirrors the broadcasts flow exactly.
  // locationId matters beyond branding: buildTemplateComponents needs it to
  // mint the per-contact flow_token for FLOW-button templates (e.g.
  // book_first_visit) — without it the button component is omitted and Meta
  // rejects the send with (#131009). Proven live by the First Class Booking
  // Nudge, whose WhatsApp step failed while broadcasts sent the same
  // template fine (they always passed locationId).
  const variableMapping = step.whatsapp_variables || {}
  // PAYLINK.6 — the overdue-payment reminder's pay link rides on the run. A
  // template whose URL button wants the invoice id cannot be sent without one
  // (Meta rejects a dynamic-URL send with no suffix, and a button to an
  // unpayable invoice is worse than silence), and the approved body reads
  // "payment of {{2}}", so an empty amount would ship a hole → recorded skip
  // either way; the run's email steps still go out with the card-update
  // wording. Templates that do not use the pay-link button are unaffected.
  const payment = paymentFromEnrollment(enrollment)
  if (variableMapping[URL_BUTTON_MAPPING_KEY] === 'pay_link_suffix' && !payment?.link_suffix) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: 'no payment link for this invoice' })
    return null
  }
  // PAYLINK.6b — keyed on the MAPPING (does this step actually place
  // pay_amount somewhere in the body?), not on the url_button mapping — a
  // pay-link step that maps the button but not {{2}} to pay_amount has no
  // "payment of {{2}}" wording to protect, so an empty amount must not
  // block its send.
  if (Object.values(variableMapping).includes('pay_amount') && !payment?.amount) {
    await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: 'no payment amount for this invoice' })
    return null
  }
  const branding = await getLocationBranding(db, sequence.location_id)
  // TRIALABANDON.1 — the resume link for an abandoned checkout run, on the
  // studio's customer host. Resolved only for such a run (one cached host
  // read); every other enrolment maps the two reserved names to ''.
  const trialCheckout = trialCheckoutFromEnrollment(enrollment)
  const trialResume = trialCheckout
    ? trialResumeLink({ baseUrl: await resolveCustomerBaseUrl(db, sequence.location_id), checkout: trialCheckout, medium: 'whatsapp' })
    : null
  const components = buildTemplateComponents(
    template,
    contact,
    variableMapping,
    step.whatsapp_header_media_url || null,
    { companyName: branding.companyName, locationName: branding.locationName, locationId: sequence.location_id, payment, trialResume },
  )
  // PAYLINK.6b — the general case the two checks above cover only for the
  // pay-link feature specifically: ANY template whose approved link ends in
  // a variable must ship a url-button component or Meta rejects the whole
  // send (132012), which throws, feeds error_count, and can auto-pause the
  // enrolment — killing its email steps too. An unmapped field, a wiped
  // `variables` blob from the node editor, or a whitespace typo all resolve
  // to nothing here just as surely as a missing payment link does, so treat
  // it the same way: a recorded skip, never a throw.
  if (dynamicUrlButtonIndex(template.components) >= 0
    && !components.some((c) => c.type === 'button' && c.sub_type === 'url')) {
    // PAYLINK.7 — this is an operator config fault (an unmapped field, a
    // wiped `variables` blob, a whitespace typo), not a per-contact one — it
    // will keep happening to every contact on the step until someone fixes
    // the mapping. A recordStepSkip alone only reaches THIS contact's
    // timeline; log it too so it surfaces to whoever watches the logs.
    logWarn('sequences', 'WhatsApp step skipped: dynamic URL button has no value', {
      sequenceId: sequence.id, stepId: step.id, contactId: contact.id,
    })
    await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: "no value for the template's link button" })
    return null
  }

  // COMMS-AUDIT 2026-07-10: route from the sequence location's
  // whatsapp_numbers row. Without { locationId } config resolution has
  // no number to use and refuses (it used to fall back to the global env
  // number, the wrong sender for every other location). The sequence's location is authoritative here (same as
  // broadcasts, which pass broadcast.location_id): the template,
  // branding, flow_token and conversation above are all already
  // resolved against sequence.location_id.
  //
  // WACONFIGFALLBACK.1 — a sequence location with no WhatsApp number of its
  // own used to send from the global env number. It is now refused, and the
  // refusal is a RECORDED SKIP, not a throw: a throw feeds error_count and
  // can auto-pause the whole enrolment, killing its email steps too (a
  // dunning or trial run losing its emails over a WhatsApp setup gap). Logged
  // structurally, like PAYLINK.7, so whoever watches the logs sees the gap.
  let result
  try {
    result = await sendTemplateMessage(
      contact.wa_phone,
      template.name,
      template.language,
      components,
      // WAORGNUMBER.2 (R5) — the studio's number on the template's own WABA.
      { locationId: sequence.location_id, ...(template.business_account_id && { businessAccountId: template.business_account_id }) },
    )
  } catch (e) {
    if (!isWhatsAppNumberMissing(e)) throw e
    logWarn('sequences', 'WhatsApp step skipped: no WhatsApp number at the sequence location', {
      sequenceId: sequence.id, stepId: step.id, contactId: contact.id, locationId: sequence.location_id,
    })
    await recordStepSkip(db, { contact, sequence, step, channel: 'WhatsApp', reason: 'no WhatsApp number at this location' })
    return null
  }

  // Log to whatsapp_messages so the inbox + analytics see it.
  // Conversation is upserted via the helper to attribute correctly.
  //
  // The inserted row's id is ALSO this step's send id. Handlers MUST return
  // OUR row uuids, never provider ids: sequence_enrollments.last_step_send_id
  // is a uuid column, and returning Meta's "wamid.…" string here made the
  // runner's cursor-advance update fail with 22P02 — silently — so the claim
  // lease expired and the step RE-SENT every ~10 minutes (the live
  // double-send, 2026-07-02).
  const conversationId = await getOrCreateConversation(db, contact, sequence.location_id)
  let sendRowId = null
  if (conversationId && result?.messageId) {
    const { data: msgRow, error: msgErr } = await db.from('whatsapp_messages').insert({
      conversation_id: conversationId,
      contact_id: contact.id,
      location_id: sequence.location_id,
      wa_message_id: result.messageId,
      direction: 'outbound',
      message_type: 'template',
      template_name: template.name,
      template_variables: variableMapping,
      body: renderTemplateBody(template, contact, variableMapping, { companyName: branding.companyName, locationName: branding.locationName, payment, trialResume }),
      status: 'sent',
      sent_at: new Date().toISOString(),
    }).select('id').single()
    // SINGLEERR.1 — this row's id IS the step's send id (see above), so a
    // rejected insert silently returns null and the runner advances its cursor
    // with no send to point at. Best-effort — the WhatsApp message HAS gone out,
    // so we must not throw — but never silent.
    if (msgErr) {
      logWarn('sequences', 'whatsapp_messages insert failed after a successful send', {
        err: msgErr.message, stepId: step.id, contactId: contact.id,
      })
    }
    sendRowId = msgRow?.id || null
  }

  // FREQ-CAP.1 — marketing-touch stamp after the successful send (best-
  // effort in the helper; stamped even while the cap is disabled).
  await stampMarketingTouch(db, [contact.id])

  // STEPSENTRPC.1 — no per-step counter bump (increment_step_sent never
  // existed; see sendEmailStep).

  return sendRowId
}

// ── sms (mig 062) — RETIRED (TWILIO-RETIRE.1) ───────────────────
//
// SMS left with Twilio. A legacy step row can still exist (the DB
// CHECK admits 'sms' and the rows stay on disk as history), so the
// runner keeps a branch for it — same reasoning as the retired
// move_pipeline_stage: an unknown step_type throws and would wedge the
// enrolment on this step forever. The step records a skip on the
// contact's timeline and the enrolment advances normally.

export async function retiredSmsStep(db, { step, sequence, contact }) {
  await recordStepSkip(db, { contact, sequence, step, channel: 'SMS', reason: 'the SMS channel has been retired' })
  return null
}

// ── apply_tag (Tier 1B / mig 087) ───────────────────────────────

/**
 * apply_tag step. Reads config.tag and upserts a contact_tags row
 * for this contact (location-scoped). Idempotent — the partial
 * UNIQUE on (contact_id, tag) WHERE removed_at IS NULL keeps a
 * single active row even if the operator queues the same tag
 * twice in a sequence.
 *
 * Tag string is operator-controlled — no whitelist. Lets operators
 * use the rules-engine tags AND custom tags they invent. Trim +
 * length cap at 60 chars to match contact_tags column.
 */
export async function applyTagStep(db, { step, contact, sequence }) {
  const tag = String(step.config?.tag || '').trim().slice(0, 60)
  if (!tag) throw new Error('apply_tag step: config.tag is required')

  // Re-activate a soft-deleted matching tag if one exists; otherwise
  // insert. The partial UNIQUE prevents concurrent dupes.
  const { data: existing } = await db
    .from('contact_tags')
    .select('id, removed_at')
    .eq('contact_id', contact.id)
    .eq('tag', tag)
    .order('added_at', { ascending: false })
    .limit(1)
  const row = existing?.[0]
  if (row && row.removed_at) {
    await db
      .from('contact_tags')
      .update({ removed_at: null, added_at: new Date().toISOString() })
      .eq('id', row.id)
  } else if (!row) {
    await db.from('contact_tags').insert({
      contact_id: contact.id,
      location_id: sequence?.location_id || contact.location_id,
      tag,
    })
  }
  // Active row already exists → no-op.
}

// ── update_field (Tier 1B / mig 087) ────────────────────────────

/**
 * update_field step. Whitelisted fields only — operators can't
 * stamp arbitrary columns. Currently allows 'label' only.
 *
 * CLASSIFY.2: lead_status was removed from the whitelist.
 * FUNNEL.1: pipeline stages are classifier-derived and cannot be
 * moved by sequences at all (the move_pipeline_stage step type was
 * retired) — pipeline_stage_slug / deals.stage_id must never be
 * written by sequence code.
 */
export async function updateFieldStep(db, { step, contact }) {
  const WHITELIST = new Set(['label'])
  const field = String(step.config?.field || '').trim()
  const value = step.config?.value
  if (!WHITELIST.has(field)) {
    throw new Error(`update_field step: field "${field}" is not allowed (whitelist: ${[...WHITELIST].join(', ')})`)
  }
  if (typeof value !== 'string' && value !== null) {
    throw new Error('update_field step: value must be a string or null')
  }

  const oldValue = contact[field]
  if (oldValue === value) return // no-op

  await db.from('contacts').update({ [field]: value }).eq('id', contact.id)
}

// ── branch (Tier 3E / mig 091) ──────────────────────────────────
//
// A branch step doesn't send anything — it picks one of two
// continuation points based on a predicate over the contact, and
// returns the chosen step_order. The runner uses that to advance
// the enrolment cursor.
//
// Predicate types:
//   - has_tag         { tag }           — contact has the active tag
//   - field_equals    { field, value }  — contact[field] === value
//   - field_in        { field, values } — contact[field] is in the list
//   - booked_class_at_studio { within_days? } — the contact has booked a class at
//                                         the sequence's studio (HATCHNUDGE.1);
//                                         within_days narrows it to a class in
//                                         the last N days or still to come
//                                         (STILL39SEQ.1)
//   - has_future_booking_at_studio {} — a non-cancelled class_bookings row at
//                                         the sequence's studio starting after
//                                         now, or a /start request in flight
//                                         (PIPEBUILD.1d: tells "already booked
//                                         their next class" from "attended and
//                                         stopped")
//   - in_pipeline_stage_at_studio { stages } — the contact has an open deal
//                                         at the sequence's studio, on an
//                                         enabled board, in one of the stage
//                                         slugs (TDSEQ.1)
//   - whatsapp_reply_since_enrolment {} — an inbound WhatsApp message from the
//                                         contact on any of the organisation's
//                                         threads since the enrolment began
//                                         (TDSEQ.1; needs enrolled_at)
//
// booked_class_at_studio exists because the only "has booked" signal a
// branch could read before was the glofox_first_booking tag, which the Glofox
// webhook alone stamps. A studio whose bookings come from un1t.online (Hatch
// Street) never gets it, so a "book your first class" nudge gated on the tag
// would go to people who had already booked. This predicate reads the
// bookings themselves: any non-cancelled class_bookings row for the contact
// at the studio, whatever platform it came from, or a /start request at the
// studio that is still in flight (queued / processing / booked / waiting on
// staff), since a un1t.online booking only lands in class_bookings on the
// next 15-minute sync. It selects ids only: it can withhold a step, never
// put a booking's details into one (tests/class-bookings-readers-guard.test.js,
// kind 'suppression').
//
// Allowed fields mirror update_field's whitelist plus a couple of
// read-only ones that operators commonly want to fork on. Anything
// outside the allow-list throws so a malicious config can't be used
// to probe arbitrary contact columns via the predicate.
//
// Pointer defaults: when then_step_order or else_step_order are
// missing/invalid, default to "step_order + 1" for then (proceed
// normally) and "step_order + 2" for else (skip the next step).
// This makes the simplest branch — "send follow-up if matched, skip
// it otherwise" — a one-line config: { predicate }.
//
// Loop guard: the runner refuses to jump backwards. then_step_order
// or else_step_order must be > the branch's own step_order. This
// rules out infinite loops while we don't have a per-enrolment loop
// counter; revisit if real loop patterns show up.
const BRANCH_FIELD_WHITELIST = new Set([
  'pipeline_stage_slug',
  'label',
  'email_status',
  'sms_status',
  'marketing_opt_in',
])

// /start requests still on their way to a booking (class_booking_requests
// status, mig 335). 'failed' is not a booking; 'awaiting_payment' has not
// been paid for.
const IN_FLIGHT_CLASS_REQUEST_STATUSES = ['queued', 'processing', 'booked', 'needs_review']

// STILL39SEQ.1 — `sinceIso` (from the predicate's within_days) narrows both
// reads: a class starting since then (so one still to come counts) and a
// request made since then. Absent = every booking ever, as before.
//
// PIPEBUILD.1d — `futureFromIso` (has_future_booking_at_studio) asks only for a
// class still to come: a booking, or an in-flight request, whose class starts
// after it (a request with no starts_at does not count). It takes
// no window, so it never combines with `sinceIso`.
async function hasBookedClassAtStudio(db, { contactId, locationId, sinceIso = null, futureFromIso = null, label = 'booked_class_at_studio' }) {
  let bookingsQuery = db
    .from('class_bookings')
    .select('id')
    .eq('contact_id', contactId)
    .eq('location_id', locationId)
    .neq('status', 'CANCELLED')
  if (sinceIso) bookingsQuery = bookingsQuery.gte('starts_at', sinceIso)
  if (futureFromIso) bookingsQuery = bookingsQuery.gt('starts_at', futureFromIso)
  const { data: bookings, error: bookingsError } = await bookingsQuery.limit(1)
  if (bookingsError) throw new Error(`branch ${label}: ${bookingsError.message}`)
  if (bookings && bookings.length > 0) return true

  let requestsQuery = db
    .from('class_booking_requests')
    .select('id')
    .eq('contact_id', contactId)
    .eq('location_id', locationId)
    .in('status', IN_FLIGHT_CLASS_REQUEST_STATUSES)
  if (sinceIso) requestsQuery = requestsQuery.gte('created_at', sinceIso)
  // A request's own class time must still be to come: a stale 'booked' or
  // 'needs_review' row (null starts_at included) is not a future booking.
  if (futureFromIso) requestsQuery = requestsQuery.gt('starts_at', futureFromIso)
  const { data: requests, error: requestsError } = await requestsQuery.limit(1)
  if (requestsError) throw new Error(`branch ${label}: ${requestsError.message}`)
  return Boolean(requests && requests.length > 0)
}

// TDSEQ.1 — the studio's open deal in one of `stages`, on an ENABLED board at
// that studio. contacts.pipeline_stage_slug cannot answer this: it follows the
// contact's HOME studio's primary board, so a Stillorgan contact on Hatch
// Street's un1t.online board reads Stillorgan's stage there. Bounded reads
// (a studio has a handful of boards and stages); every failure throws.
const STUDIO_LIST_MAX = 999

async function inPipelineStageAtStudio(db, { contactId, locationId, stages }) {
  const fail = (err) => new Error(`branch in_pipeline_stage_at_studio: ${err.message}`)
  const { data: boards, error: boardsErr } = await db
    .from('pipelines')
    .select('id')
    .eq('location_id', locationId)
    .eq('enabled', true)
    .order('id', { ascending: true })
    .range(0, STUDIO_LIST_MAX)
  if (boardsErr) throw fail(boardsErr)
  const boardIds = (boards || []).map((b) => b.id)
  if (boardIds.length === 0) return false

  const { data: stageRows, error: stagesErr } = await db
    .from('pipeline_stages')
    .select('id')
    .eq('location_id', locationId)
    .in('pipeline_id', boardIds)
    .in('slug', stages)
    .order('id', { ascending: true })
    .range(0, STUDIO_LIST_MAX)
  if (stagesErr) throw fail(stagesErr)
  const stageIds = (stageRows || []).map((s) => s.id)
  if (stageIds.length === 0) return false

  const { data: deals, error: dealsErr } = await db
    .from('deals')
    .select('id')
    .eq('contact_id', contactId)
    .eq('location_id', locationId)
    .eq('status', 'open')
    .in('stage_id', stageIds)
    .limit(1)
  if (dealsErr) throw fail(dealsErr)
  return Boolean(deals && deals.length > 0)
}

// TDSEQ.1 — an INBOUND WhatsApp message from this person after the enrolment
// started, on any thread of the sequence studio's organisation for this
// contact or this number (on an organisation-shared number a reply can file at
// another studio, WAORGNUMBER.1). The number joins the .or() only in its
// stored digits-only form, so nothing else can reach the filter.
async function whatsappReplySinceEnrolment(db, { contact, locationId, enrolledAt }) {
  const fail = (err) => new Error(`branch whatsapp_reply_since_enrolment: ${err.message}`)
  const { data: studio, error: studioErr } = await db
    .from('locations')
    .select('id, organization_id')
    .eq('id', locationId)
    .maybeSingle()
  if (studioErr) throw fail(studioErr)
  if (!studio) throw new Error('branch whatsapp_reply_since_enrolment: the sequence studio was not found')

  let studios = [locationId]
  if (studio.organization_id) {
    const { data: orgStudios, error: orgErr } = await db
      .from('locations')
      .select('id')
      .eq('organization_id', studio.organization_id)
      .order('id', { ascending: true })
      .range(0, STUDIO_LIST_MAX)
    if (orgErr) throw fail(orgErr)
    studios = [...new Set([...(orgStudios || []).map((l) => l.id), locationId])]
  }

  const match = [`contact_id.eq.${contact.id}`]
  if (typeof contact.wa_phone === 'string' && /^\d+$/.test(contact.wa_phone)) {
    match.push(`wa_phone.eq.${contact.wa_phone}`)
  }
  const { data: threads, error: threadsErr } = await db
    .from('whatsapp_conversations')
    .select('id')
    .in('location_id', studios)
    .or(match.join(','))
    .order('id', { ascending: true })
    .range(0, STUDIO_LIST_MAX)
  if (threadsErr) throw fail(threadsErr)
  const threadIds = (threads || []).map((t) => t.id)
  if (threadIds.length === 0) return false

  const { data: inbound, error: inboundErr } = await db
    .from('whatsapp_messages')
    .select('id')
    .in('conversation_id', threadIds)
    .eq('direction', 'inbound')
    .gt('created_at', enrolledAt)
    .limit(1)
  if (inboundErr) throw fail(inboundErr)
  return Boolean(inbound && inbound.length > 0)
}

export async function evaluateBranchPredicate(db, { contact, predicate, locationId = null, enrolledAt = null, nowMs = Date.now() }) {
  if (!predicate || typeof predicate !== 'object') {
    throw new Error('branch step: config.predicate is required')
  }
  const type = String(predicate.type || '').trim()

  if (type === 'in_pipeline_stage_at_studio') {
    // Thrown, not guessed, like booked_class_at_studio: the runner retries.
    if (!locationId) throw new Error('branch in_pipeline_stage_at_studio: the sequence studio is required')
    const stages = Array.isArray(predicate.stages)
      ? predicate.stages.map((s) => String(s || '').trim()).filter(Boolean)
      : []
    if (stages.length === 0) throw new Error('branch in_pipeline_stage_at_studio: stages must be a non-empty array')
    return inPipelineStageAtStudio(db, { contactId: contact.id, locationId, stages })
  }

  if (type === 'whatsapp_reply_since_enrolment') {
    if (!locationId) throw new Error('branch whatsapp_reply_since_enrolment: the sequence studio is required')
    if (!enrolledAt || !Number.isFinite(Date.parse(enrolledAt))) {
      throw new Error('branch whatsapp_reply_since_enrolment: the enrolment time is required')
    }
    return whatsappReplySinceEnrolment(db, { contact, locationId, enrolledAt })
  }

  if (type === 'booked_class_at_studio') {
    // Thrown, not guessed: the runner retries a throwing step, and a branch
    // that read "no studio" as "not booked" would nudge someone who booked.
    if (!locationId) throw new Error('branch booked_class_at_studio: the sequence studio is required')
    const windowErr = bookedWithinDaysError(predicate.within_days)
    if (windowErr) throw new Error(`branch booked_class_at_studio: within_days ${windowErr}`)
    const days = predicate.within_days == null || predicate.within_days === '' ? null : Number(predicate.within_days)
    const sinceIso = days ? new Date(nowMs - days * 86_400_000).toISOString() : null
    return hasBookedClassAtStudio(db, { contactId: contact.id, locationId, sinceIso })
  }

  if (type === 'has_future_booking_at_studio') {
    // Thrown, not guessed, like booked_class_at_studio. starts_at is an
    // instant, so "now" needs no timezone maths.
    if (!locationId) throw new Error('branch has_future_booking_at_studio: the sequence studio is required')
    return hasBookedClassAtStudio(db, {
      contactId: contact.id,
      locationId,
      futureFromIso: new Date(nowMs).toISOString(),
      label: 'has_future_booking_at_studio',
    })
  }

  if (type === 'has_tag') {
    const tag = String(predicate.tag || '').trim()
    if (!tag) throw new Error('branch has_tag: tag is required')
    const { data, error } = await db
      .from('contact_tags')
      .select('id')
      .eq('contact_id', contact.id)
      .eq('tag', tag)
      .is('removed_at', null)
      .limit(1)
    if (error) throw new Error(`branch has_tag: ${error.message}`)
    return Boolean(data && data.length > 0)
  }

  if (type === 'field_equals') {
    const field = String(predicate.field || '').trim()
    if (!BRANCH_FIELD_WHITELIST.has(field)) {
      throw new Error(`branch field_equals: field "${field}" is not allowed`)
    }
    return contact[field] === predicate.value
  }

  if (type === 'field_in') {
    const field = String(predicate.field || '').trim()
    if (!BRANCH_FIELD_WHITELIST.has(field)) {
      throw new Error(`branch field_in: field "${field}" is not allowed`)
    }
    const values = Array.isArray(predicate.values) ? predicate.values : []
    if (values.length === 0) {
      throw new Error('branch field_in: values must be a non-empty array')
    }
    return values.includes(contact[field])
  }

  throw new Error(`branch step: unknown predicate type "${type}"`)
}

/**
 * Resolve where the runner should land next after evaluating a
 * branch step. Returns the chosen step_order (always > the branch's
 * own step_order). Falls back to sensible defaults when the config
 * doesn't specify a pointer.
 */
export async function processBranchStep(db, { step, contact, locationId = null, enrolledAt = null }) {
  const cfg = step.config || {}
  const branchOrder = step.step_order
  const matched = await evaluateBranchPredicate(db, {
    contact,
    locationId,
    enrolledAt,
    predicate: cfg.predicate,
  })
  const rawTarget = matched ? cfg.then_step_order : cfg.else_step_order
  const fallback = matched ? branchOrder + 1 : branchOrder + 2
  const target = Number.isInteger(rawTarget) ? rawTarget : fallback
  if (target <= branchOrder) {
    throw new Error(
      `branch step: target step_order (${target}) must be greater than the branch's own step_order (${branchOrder}); refusing to loop backwards`,
    )
  }
  return target
}

// ── webhook (Tier 2C / mig 089) ─────────────────────────────────

/**
 * webhook step. POSTs (or other method) to a configured URL with
 * contact context. config:
 *   - url            (required, must be HTTPS)
 *   - method         (default POST)
 *   - headers        (record<string,string>, optional)
 *   - payload        (object, optional — defaults to a sensible
 *                     contact + sequence summary)
 *
 * No retry beyond what the runner already does (5 fails → pause).
 * Operators can build on top with a wait-step + condition step
 * if they need fancier logic.
 *
 * Security: URL must start with https:// to prevent accidental
 * plain-HTTP exfil. No HMAC signing in v1 — operators should use
 * a per-endpoint API key in the headers if they need it.
 *
 * The URL is a studio's own choice and is dialled from the shared
 * runner, so three more rules hold on every run:
 *   - the host must be on the public internet (resolvePublicHost): a
 *     literal address or a name that resolves anywhere else is refused
 *     undialled, and the connection is then made ONLY to the addresses that
 *     were judged (pinnedLookup), so a name that answers differently a
 *     moment later is not followed there;
 *   - a redirect is never followed, it fails the step, because the place
 *     it points to has not been judged;
 *   - the whole call (lookup, response, the slice of an error body that
 *     is kept) ends within WEBHOOK_TIMEOUT_MS, so one endpoint cannot
 *     hold the runner that every studio's sequences share.
 * Each is a failed step, handled like any other failure.
 */
const WEBHOOK_TIMEOUT_MS = 10_000
// How much of an error response is read. Only the first 200 characters
// are kept; nothing is read from a success.
const WEBHOOK_ERROR_BODY_BYTES = 2048

// At most `limit` bytes of a response body; the rest is never read.
async function readBodyStart(res, limit) {
  const reader = res.body?.getReader?.()
  if (!reader) return ''
  const chunks = []
  let size = 0
  try {
    while (size < limit) {
      const { done, value } = await reader.read()
      if (done) break
      chunks.push(value)
      size += value.byteLength
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  return new TextDecoder().decode(Buffer.concat(chunks).subarray(0, limit))
}

// `promise`, unless `signal` aborts first. For a call that takes no signal.
function unlessAborted(promise, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    if (signal.aborted) { onAbort(); return }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}

export async function webhookStep(_db, { step, contact, sequence, enrollment }) {
  const cfg = step.config || {}
  const url = String(cfg.url || '').trim()
  if (!url) throw new Error('webhook step: config.url is required')
  if (!url.startsWith('https://')) {
    throw new Error('webhook step: url must start with https:// for security')
  }
  // Judge and dial the same reading of the URL: the parsed one.
  let target = null
  try { target = new URL(url) } catch { /* refused just below */ }
  if (!target || target.protocol !== 'https:' || !target.hostname) {
    throw new Error('webhook step: url is not a valid https url')
  }
  const method = String(cfg.method || 'POST').toUpperCase()
  if (!['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
    throw new Error(`webhook step: method "${method}" not supported`)
  }

  // Default payload: contact + sequence + enrolment context. Operators
  // can override by setting cfg.payload — anything serialisable goes.
  const defaultPayload = {
    contact: {
      id: contact.id,
      name: contact.name,
      email: contact.email,
      phone: contact.phone,
      pipeline_stage_slug: contact.pipeline_stage_slug,
      location_id: contact.location_id,
    },
    sequence: {
      id: sequence.id,
      name: sequence.name,
    },
    enrolment: {
      id: enrollment.id,
      step_order: step.step_order,
    },
    fired_at: new Date().toISOString(),
  }
  const payload = cfg.payload && typeof cfg.payload === 'object'
    ? cfg.payload
    : defaultPayload

  const headers = {
    'content-type': 'application/json',
    'user-agent': 'un1t-sequences-webhook/1.0',
    ...(cfg.headers && typeof cfg.headers === 'object' ? cfg.headers : {}),
  }
  const body = method === 'GET' ? undefined : JSON.stringify(payload)

  // One deadline for everything that waits on the far end.
  const deadline = new AbortController()
  const timer = setTimeout(
    () => deadline.abort(new Error(`timed out after ${WEBHOOK_TIMEOUT_MS / 1000} seconds`)),
    WEBHOOK_TIMEOUT_MS,
  )
  let dialler = null
  try {
    let reach
    try {
      reach = await unlessAborted(resolvePublicHost(target.hostname), deadline.signal)
    } catch (e) {
      throw new Error(`webhook fetch failed: ${e.message || e}`)
    }
    if (reach.state === 'unresolved') {
      throw new Error('webhook step: url host could not be looked up')
    }
    if (reach.state !== 'public') {
      throw new Error('webhook step: url must point at a public internet address')
    }

    // Dial through an agent whose sockets may connect only to the addresses
    // just judged. undici's own fetch, because the agent is undici's.
    dialler = new Agent({ connect: { lookup: pinnedLookup(reach.addresses) } })
    let res
    try {
      res = await undiciFetch(target.href, {
        method, headers, body, redirect: 'manual', signal: deadline.signal, dispatcher: dialler,
      })
    } catch (e) {
      throw new Error(`webhook fetch failed: ${e.message || e}`)
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel?.().catch(() => {})
      throw new Error(`webhook returned a redirect (${res.status}), which is not followed: use the final url`)
    }
    if (!res.ok) {
      const text = await readBodyStart(res, WEBHOOK_ERROR_BODY_BYTES).catch(() => '')
      throw new Error(`webhook returned ${res.status}: ${text.slice(0, 200)}`)
    }
    await res.body?.cancel?.().catch(() => {})
  } finally {
    clearTimeout(timer)
    // One agent per call: nothing is kept open for the next one.
    if (dialler) await dialler.destroy().catch(() => {})
  }
}

// ── internal_task ───────────────────────────────────────────────

/**
 * internal_task step. Creates an activity row (kind='task') so it
 * shows up on the contact's open-tasks list + the staff's task
 * inbox. Config: subject, note, assignee_user_id (optional),
 * assignee_role (optional, e.g. 'manager').
 *
 * If assignee_user_id is provided, it's set directly. Otherwise
 * the assignee is left null — operators can pick it up from the
 * /activities queue. assignee_role is informational; we don't
 * fan-out to multiple users.
 */
export async function internalTaskStep(db, { step, contact, sequence }) {
  const cfg = step.config || {}
  const subject = String(cfg.subject || '').trim().slice(0, 200)
  const note = String(cfg.note || '').trim().slice(0, 4000)
  if (!subject) throw new Error('internal_task step: config.subject is required')

  // Blank "Due in" in the editor means no due date (its own hint says so).
  const dueOffsetMinutes = Number.isFinite(cfg.due_offset_minutes)
    ? cfg.due_offset_minutes
    : null
  const locationId = sequence?.location_id || contact.location_id
  if (!locationId) throw new Error('internal_task step: no studio to file the task at')

  // SEQTASK.1 (October audit A12) — the task's columns are due_date + due_time
  // (the studio's wall clock) and assignee_id, the same shape the Tasks board
  // and /api/activities/tasks write. The old insert named assigned_to/due_at,
  // which do not exist, and never read the error, so no task was ever made.
  // A failed zone read throws: the runner retries rather than filing a task
  // on the wrong day.
  let dueDate = null
  let dueTime = null
  if (dueOffsetMinutes != null) {
    const zone = await getLocationZone(db, locationId)
    const due = instantToZonedParts(Date.now() + Math.max(0, dueOffsetMinutes) * 60_000, zone)
    dueDate = due.dateKey
    dueTime = `${String(due.h).padStart(2, '0')}:${String(due.mi).padStart(2, '0')}`
  }

  // The assignee must work at the task's studio. One who does not (left, or
  // moved studio) is dropped and the task lands unassigned in the studio's
  // queue: a stale config must never wedge every enrolment on this step. A
  // failed read throws, so the runner retries.
  let assigneeId = cfg.assignee_user_id || null
  if (assigneeId) {
    const { data: member, error: memberErr } = await db
      .from('profile_locations')
      .select('profile_id')
      .eq('profile_id', assigneeId)
      .eq('location_id', locationId)
      .maybeSingle()
    if (memberErr) throw new Error(`internal_task step: could not check the assignee (${memberErr.message})`)
    if (!member) {
      logWarn('sequences', 'internal_task assignee not at the studio; task left unassigned', { sequenceId: sequence?.id, stepId: step.id })
      assigneeId = null
    }
  }

  const { error } = await db.from('activities').insert({
    contact_id: contact.id,
    location_id: locationId,
    type: 'task',
    kind: 'task',
    status: 'todo',
    source: 'crm',
    subject,
    note: note || null,
    assignee_id: assigneeId,
    due_date: dueDate,
    due_time: dueTime,
  })
  // A rejected insert must not complete the step: throwing leaves the cursor
  // where it is and the runner retries.
  if (error) throw new Error(`internal_task step: task insert failed (${error.message})`)
}

// ── move_pipeline_stage (GLOFOX4.3 — RETIRED, FUNNEL.1) ──────────
//
// Stage placement is classifier-derived (webhook + nightly cron); a
// sequence step writing deals.stage_id fights the classifier and is
// silently reverted by the next sync, so the step type was retired.
// The builder palette + AI vocabulary no longer offer it; this
// handler exists only for legacy step rows still on disk (at
// retirement: two never-executed drafts targeting the extinct
// 'conversion_ready' slug).
//
// It MUST resolve without throwing and MUST NOT write deals.stage_id.
// The runner treats a thrown handler as a failed advance, and a step
// that can never succeed wedges the enrolment on the same step
// forever — exactly the failed-advance send-LOOP incident
// (SEQ-LOOP-FIX: WhatsApp/SMS steps re-sent every ~10 min). A legacy
// row must advance PAST this step, never retry it.
export async function movePipelineStageStep(db, { step, contact, sequence }) {
  const seqLabel = sequence?.name ? `sequence "${sequence.name}"` : 'sequence'
  const targetSlug = String(step?.config?.stage_slug || '').trim() || '(unset)'

  // Timeline entry — this handler's existing no-op logging idiom — so
  // an operator auditing the enrolment sees the step executed and why
  // nothing moved. Best-effort: a logging failure must never block
  // the advance (see the incident note above).
  try {
    await db.from('activities').insert({
      contact_id: contact.id,
      location_id: sequence?.location_id || contact.location_id,
      kind: 'event',
      type: 'pipeline',
      subject: 'move_pipeline_stage retired (FUNNEL.1) — stage is classifier-derived; step skipped',
      note: `Target stage was '${targetSlug}' — via ${seqLabel}. No deal was modified.`,
      done: false,
    })
  } catch { /* best-effort logging only — never wedge the runner */ }
}

// ── glofox_provision (AUTOMATIONS Phase 1) ───────────────────────
//
// Operational action: create the contact's Glofox account + attach the
// studio trial as a step in an automation flow. Wraps the vetted
// findOrCreateGlofoxMember create-and-trial primitive — idempotent
// (links by email if the member already exists), audited to
// glofox_push_events (source='automation'), and never-throws on a
// per-contact data problem (missing name / no Glofox creds → a 'failed'
// status that surfaces in the Glofox Review queue, NOT a runner error).
//
// Config: none — uses the location's settings.glofox trial config.
// `_findOrCreateGlofoxMember` is a test seam; production resolves the
// real helper via dynamic import (avoids a top-level circular dep
// with the glofox modules).
export async function glofoxProvisionStep(db, { contact, sequence, _findOrCreateGlofoxMember }) {
  const findOrCreate = _findOrCreateGlofoxMember
    || (await import('../glofox-push.js')).findOrCreateGlofoxMember
  const locationId = sequence?.location_id || contact.location_id
  await findOrCreate({
    db,
    locationId,
    contact,
    source: 'automation',
    createIfMissing: true,
    attachTrial: true,
  })
}
