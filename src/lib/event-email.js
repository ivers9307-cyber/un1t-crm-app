// EVENTS-EMAILCFG.1 — the shared branded shell + per-event resolution for the
// standalone events-platform emails (signup CONFIRMATION + pre-event REMINDER,
// the EVENT-MOVE.1 "your entry has moved" notice, and the EVENT-MOVE.5
// price-difference payment link and receipt).
//
// Two entry points:
//   buildEventEmailShell(...) — the branded HTML skeleton. With accentHex /
//     headerImageUrl null it renders the black #000 header band carrying the
//     SENDING location's brand as its wordmark (W1.S1a: it used to be a fixed
//     gym name). accentHex recolours the header; headerImageUrl swaps in a
//     banner-image header. Every scalar it interpolates (member names, location)
//     is HTML-escaped; the *Html slots (heading/introHtml/infoRows/afterInfoHtml/
//     footerHtml) are raw fragments the caller has ALREADY escaped.
//   resolveEventEmail(...) — applies the per-event precedence for one email:
//     1. race[<kind>_email_template_id] set → render that email_templates row's
//        html_content with merge tags; subject = race[<kind>_email_subject] ||
//        the current default subject.
//     2. else → the shared shell, tinted by the event's accent_hex/hero_image_url,
//        with race[<kind>_email_intro] copy dropped into the "what's next" block
//        (falling back to the caller's default copy when blank).
//
// Merge tags available in copy + templates: the standard applyMergeTags contact
// tags PLUS {{event_name}}, {{team_name}}, {{when}}, {{location}}, (the
// moved email only, EVENT-MOVE.1) {{old_event_name}}, {{old_when}}, and (the
// price-difference link email, EVENT-MOVE.5) {{difference}},
// {{old_event_name}}, {{pay_url}}, (the confirmation and moved emails,
// EVENT-MOVE.6) {{manage_url}}: the entry's own page, where the booker can
// change the date, and (the waitlist offer email, EVENT-WAITLIST.1)
// {{claim_url}}.
//
// LIVE EMAILS: with no per-event config (all columns NULL) the shell output is
// identical to the pre-refactor builders — locked by event-email.test.js.

import { applyMergeTags } from '@/lib/postmark'
import { logWarn } from '@/lib/log'
import { getLocationBranding } from '@/lib/location-branding'

// Mirrors the strict per-event accent validation the public signup widget uses
// (RaceSignupWidget) — only a literal #rrggbb can ever reach an inline style.
const HEX_RE = /^#[0-9a-fA-F]{6}$/

// {{manage_url}}, with or without inner spaces: one pattern for the sender
// (applyEventMergeTags) and for confirmationEmailHasManageLink.
const MANAGE_URL_TAG = /\{\{\s*manage_url\s*\}\}/
const MANAGE_URL_TAG_ALL = /\{\{\s*manage_url\s*\}\}/g

/**
 * HTML-escape a scalar for safe interpolation. Identical to the local escapers
 * the two senders previously carried (kept here as the single copy).
 */
export function escapeHtml(s) {
  if (s == null) return ''
  return String(s)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

// ============================================================
// MERGE TAGS — event extras on top of the standard contact tags
// ============================================================

/**
 * Plain-text merge (for the SUBJECT line, which is not HTML). Reuses the
 * standard applyMergeTags contact tags and adds the event extras.
 */
export function applyEventMergeTags(text, contact, extras = {}) {
  if (!text) return text
  // { html: false }: a subject is not HTML, and applyEventMergeTagsHtml below
  // hands this a contact it has already escaped.
  let out = applyMergeTags(text, contact || {}, { location_name: extras.location || '' }, { html: false })
  out = out.replaceAll('{{event_name}}', extras.event_name || '')
  out = out.replaceAll('{{team_name}}', extras.team_name || '')
  out = out.replaceAll('{{when}}', extras.when || '')
  out = out.replaceAll('{{location}}', extras.location || '')
  // EVENT-MOVE.1 — only the "your entry has moved" email sets these.
  out = out.replaceAll('{{old_event_name}}', extras.old_event_name || '')
  out = out.replaceAll('{{old_when}}', extras.old_when || '')
  // EVENT-MOVE.5 — set by the price-difference emails ({{old_event_name}}
  // too). Operator copy (gap_email_*) is the link email's, where pay_url is
  // the link; the receipt uses fixed wording.
  out = out.replaceAll('{{difference}}', extras.difference || '')
  out = out.replaceAll('{{pay_url}}', extras.pay_url || '')
  // EVENT-MOVE.6 — the confirmation and moved emails set it: the signed link
  // to the entry's own page ("Change your date").
  // Inner spaces are accepted (`{{ manage_url }}`): confirmationEmailHasManageLink
  // answers by the same pattern, so the page never promises a link the email dropped.
  out = out.replace(MANAGE_URL_TAG_ALL, () => extras.manage_url || '')
  // EVENT-WAITLIST.1 — set by the waitlist offer email (waitlist_email_*):
  // the link to the event page that books the freed place.
  out = out.replaceAll('{{claim_url}}', extras.claim_url || '')
  // HOSTPAGE.2 — set by the post-event rating request (rating_email_*): the
  // host's name and the signed link to the rate page.
  out = out.replaceAll('{{host_name}}', extras.host_name || '')
  out = out.replaceAll('{{rate_url}}', extras.rate_url || '')
  // CHARITYENTRY.1 — set by the confirmation email: what the entry paid in
  // total, and per person (the chosen amount on a choose-your-amount event).
  out = out.replaceAll('{{amount_per_person}}', extras.amount_per_person || '')
  out = out.replaceAll('{{amount}}', extras.amount || '')
  return out
}

/**
 * HTML-context merge (for a full-HTML template body). The operator's own
 * html_content is inserted verbatim, but every merge VALUE (contact + event
 * fields — names, team names, locations are attacker-influenced) is escaped so
 * a crafted name can't inject markup. This is stricter than the sibling
 * booking-confirmations template path, in line with the events security bar.
 */
export function applyEventMergeTagsHtml(html, contact, extras = {}) {
  if (!html) return html
  const safeContact = {}
  for (const [k, v] of Object.entries(contact || {})) {
    safeContact[k] = typeof v === 'string' ? escapeHtml(v) : v
  }
  const safeExtras = {
    event_name: escapeHtml(extras.event_name || ''),
    team_name: escapeHtml(extras.team_name || ''),
    when: escapeHtml(extras.when || ''),
    location: escapeHtml(extras.location || ''),
    old_event_name: escapeHtml(extras.old_event_name || ''),
    old_when: escapeHtml(extras.old_when || ''),
    difference: escapeHtml(extras.difference || ''),
    pay_url: escapeHtml(extras.pay_url || ''),
    manage_url: escapeHtml(extras.manage_url || ''),
    claim_url: escapeHtml(extras.claim_url || ''),
    // HOSTPAGE.2 — the rating request's host name and signed rate link.
    host_name: escapeHtml(extras.host_name || ''),
    rate_url: escapeHtml(extras.rate_url || ''),
    amount: escapeHtml(extras.amount || ''),
    amount_per_person: escapeHtml(extras.amount_per_person || ''),
  }
  return applyEventMergeTags(html, safeContact, safeExtras)
}

// ============================================================
// BRANDED SHELL
// ============================================================

// The header band. Default = a black #000 band with the brand as its wordmark
// (W1.S1a: the sending location's configured brand; blank brand = an empty
// band, never another gym's name). accentHex recolours the band;
// headerImageUrl renders a full-width banner image instead (with the accent,
// or black, as the load/letterbox background) whose alt text is the brand.
function headerBlock(accentHex, headerImageUrl, brand) {
  const accent =
    typeof accentHex === 'string' && HEX_RE.test(accentHex.trim()) ? accentHex.trim() : null
  const imageUrl =
    typeof headerImageUrl === 'string' && headerImageUrl.trim() ? headerImageUrl.trim() : null
  const bg = accent || '#000'
  const mark = escapeHtml(brand || '')
  if (imageUrl) {
    return `<div style="background:${bg};text-align:center;padding:0;line-height:0"><img src="${escapeHtml(imageUrl)}" alt="${mark}" width="560" style="display:block;width:100%;max-width:560px;height:auto;border:0;margin:0 auto"/></div>`
  }
  return `<div style="background:${bg};color:#fff;padding:24px;text-align:center;letter-spacing:2px;font-weight:700;font-size:24px">${mark}</div>`
}

// The signature line under the email: "brand · location", each part only when
// known, and the location dropped when it IS the brand (a studio whose brand
// is its own name would otherwise read "UN1T Hatch Street · UN1T Hatch Street").
function signatureLine(brand, locationName) {
  const b = String(brand || '').trim()
  const l = String(locationName || '').trim()
  const parts = [b, l && l.toLowerCase() !== b.toLowerCase() ? l : ''].filter(Boolean)
  return parts.map(escapeHtml).join(' · ')
}

// The per-person check-in QR grid. Renders only members that carry a qrSrc.
// `captain` truthy appends the "(captain)" tag (confirmation email); the
// reminder passes plain { name, qrSrc } so no tag renders. Byte-identical to the
// two former inline grids.
function qrBlockHtml(memberQrs) {
  const items = (Array.isArray(memberQrs) ? memberQrs : []).filter((m) => m && m.qrSrc)
  if (!items.length) return ''
  const rows = items
    .map((m) => `<tr>
      <td style="padding:10px 0;font-size:14px;vertical-align:middle">${escapeHtml(m.name)}${m.captain ? ' <em style="color:#666">(captain)</em>' : ''}</td>
      <td style="padding:10px 0;text-align:right"><img src="${escapeHtml(m.qrSrc)}" alt="Check-in code" width="110" height="110" style="border:1px solid #eee;border-radius:8px"/></td>
    </tr>`)
    .join('')
  return `
  <h3 style="font-size:16px;margin:24px 0 8px">Check-in codes</h3>
  <p style="margin:0 0 12px;color:#666;font-size:13px">Show your code to a team member at the door for a quick check-in.</p>
  <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:0 0 24px">
    ${rows}
  </table>`
}

/**
 * The shared branded email skeleton. Composes, top to bottom: header band →
 * heading → intro paragraph → info table → (optional) afterInfoHtml block →
 * (optional) QR grid → the grey "what's next" copy box → the "brand · location"
 * signature line.
 *
 * Scalar params (memberQrs[].name, locationName, brand) are escaped here. The raw-HTML
 * slots — heading, introHtml, infoRows, afterInfoHtml, footerHtml — must be
 * pre-escaped by the caller (they legitimately contain markup like <strong> and
 * intentional literal apostrophes such as "You're").
 *
 * @param {object} args
 * @param {string} args.heading         h1 text (raw; caller pre-escaped dynamics)
 * @param {string} args.introHtml       intro <p> inner HTML (raw)
 * @param {?string} args.accentHex      #rrggbb header colour, or null for #000
 * @param {?string} args.headerImageUrl banner image URL, or null for the wordmark
 * @param {string} args.infoRows        the info <table>'s inner rows (raw, indented)
 * @param {Array<{name:string,qrSrc:string,captain?:boolean}>} args.memberQrs
 * @param {string} args.afterInfoHtml   block between the info table and QR grid (raw)
 * @param {string} args.footerHtml      inner HTML of the grey "what's next" box (raw)
 * @param {string} args.locationName    signature-line location (escaped here)
 * @param {string} args.brand           W1.S1a: the SENDING location's brand
 *   (getLocationBranding().companyName): the header wordmark, the banner
 *   image's alt text and the signature line. '' renders neither.
 * @returns {string} HTML body
 */
export function buildEventEmailShell({
  heading = '',
  introHtml = '',
  accentHex = null,
  headerImageUrl = null,
  infoRows = '',
  memberQrs = [],
  afterInfoHtml = '',
  footerHtml = '',
  locationName = '',
  brand = '',
} = {}) {
  const header = headerBlock(accentHex, headerImageUrl, brand)
  const qr = qrBlockHtml(memberQrs)
  const signature = signatureLine(brand, locationName)

  return `
<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif;background:#fff;color:#111;max-width:560px;margin:0 auto;padding:24px">
  ${header}
  <h1 style="font-size:24px;margin:24px 0 8px">${heading}</h1>
  <p style="margin:0 0 16px;color:#444;font-size:15px">${introHtml}</p>

  <table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;margin:24px 0;font-size:14px">
${infoRows}
  </table>${afterInfoHtml}
${qr}
  <div style="background:#f5f5f5;padding:16px;border-radius:8px;font-size:13px;color:#333;line-height:1.5">
    ${footerHtml}
  </div>

  <p style="color:#999;font-size:12px;margin-top:24px;text-align:center">${signature}</p>
</div>`.trim()
}

// ============================================================
// PER-EVENT RESOLUTION
// ============================================================

// Operator intro copy → the grey "what's next"/"before you arrive" box. Merge
// first (so {{event_name}} etc. resolve), THEN escape the whole result so both
// the operator's literal copy and the merged values are safe, and turn newlines
// into <br> so multi-line copy keeps its breaks.
function renderOperatorIntro(text, contact, extras) {
  const merged = applyEventMergeTags(text, contact, extras)
  return escapeHtml(merged).replaceAll('\n', '<br>')
}

/**
 * Resolve one event email (kind = 'confirmation' | 'reminder' | 'moved' | 'gap' | 'waitlist') against the
 * per-event configuration on the race row. Returns { subject, htmlBody }.
 *
 * Precedence (see module header):
 *   template_id set → full-HTML email_templates override (merge-tagged).
 *   else            → the shared shell, tinted by accent_hex/hero_image_url,
 *                     with <kind>_email_intro copy in the "what's next" box.
 *
 * `defaults` carries this email's current default subject + the shell slots to
 * render when a field is blank: { subject, heading, introHtml, infoRows,
 * afterInfoHtml, memberQrs, footerHtml, locationName, brand? }. With NO per-event
 * config the shell branch reproduces the caller's default builder exactly.
 *
 * W1.S1a — the brand (header wordmark + signature line) is `defaults.brand`
 * when the caller already resolved it, else the configured brand of
 * `brandLocationId` (the SENDING location the caller resolved for the email
 * identity), else of the race's sending_location_id / location_id. Resolved
 * through getLocationBranding, which never throws; no db = no brand.
 *
 * A configured-but-missing template row FALLS BACK to the shell rather than
 * throwing — a styling misconfiguration must never drop a live email.
 *
 * @param {object} args
 * @param {import('@supabase/supabase-js').SupabaseClient} [args.db]
 * @param {'confirmation'|'reminder'|'moved'|'gap'|'waitlist'|'rating'} args.kind  ('gap' = the
 *   price-difference payment-link email, race_events.gap_email_subject/intro,
 *   mig 710; the receipt passes the race with that copy cleared; 'waitlist' =
 *   the "a spot opened up" offer, race_events.waitlist_email_subject/intro,
 *   mig 713; 'rating' = the post-event "How was <event>?" request,
 *   race_events.rating_email_subject/intro, mig 823)
 * @param {object} args.race     the race_events row (new EVENTS-EMAILCFG columns + accent_hex/hero_image_url)
 * @param {object} args.contact  merge contact ({ first_name, name, email, ... })
 * @param {object} args.extras   { event_name, team_name, when, location, old_event_name?, old_when?, difference?, pay_url?, manage_url?, claim_url?, host_name?, rate_url? }
 * @param {object} args.defaults default subject + shell slots for this email
 * @param {?string} [args.brandLocationId] the sending location whose brand the shell carries
 * @returns {Promise<{ subject: string, htmlBody: string }>}
 */
export async function resolveEventEmail({ db, kind, race, contact, extras, defaults, brandLocationId = null }) {
  const r = race || {}
  const d = defaults || {}
  const templateId = r[`${kind}_email_template_id`] || null
  const operatorSubject = (r[`${kind}_email_subject`] || '').trim()
  const operatorIntro = (r[`${kind}_email_intro`] || '').trim()

  const subject = operatorSubject
    ? applyEventMergeTags(operatorSubject, contact, extras)
    : (d.subject || '')

  // 1. Advanced: a full email_templates row overrides the shared shell.
  if (templateId && db) {
    try {
      const { data: tpl } = await db
        .from('email_templates')
        .select('subject, html_content')
        .eq('id', templateId)
        .single()
      if (tpl && tpl.html_content) {
        return { subject, htmlBody: applyEventMergeTagsHtml(tpl.html_content, contact, extras) }
      }
      logWarn('event-email', 'template configured but missing/empty; using shell', { kind, templateId })
    } catch (e) {
      logWarn('event-email', 'template load failed; using shell', { kind, templateId, err: e })
    }
  }

  // 2. Shell: branded default, tinted by the event's accent/hero, with the
  //    operator's intro copy in the grey box when set.
  const footerHtml = operatorIntro
    ? renderOperatorIntro(operatorIntro, contact, extras)
    : (d.footerHtml || '')

  const brand = await resolveEventBrand(db, d, brandLocationId || r.sending_location_id || r.location_id || null)
  const htmlBody = buildEventEmailShell({
    heading: d.heading || '',
    introHtml: d.introHtml || '',
    accentHex: r.accent_hex ?? null,
    headerImageUrl: r.hero_image_url ?? null,
    infoRows: d.infoRows || '',
    memberQrs: d.memberQrs || [],
    afterInfoHtml: d.afterInfoHtml || '',
    footerHtml,
    locationName: d.locationName || '',
    brand,
  })

  return { subject, htmlBody }
}

/**
 * W1.S1a — the brand an event email's shell carries: the caller's resolved
 * `defaults.brand` when it is a non-empty string, else the configured brand of
 * `locationId` (getLocationBranding: company_settings → org_settings →
 * locations.name). Never throws; '' when nothing resolves.
 * @param {object|null} db
 * @param {object} defaults
 * @param {?string} locationId
 * @returns {Promise<string>}
 */
export async function resolveEventBrand(db, defaults, locationId) {
  const given = typeof defaults?.brand === 'string' ? defaults.brand.trim() : ''
  if (given) return given
  if (!db || !locationId) return ''
  const { companyName } = await getLocationBranding(db, locationId)
  return companyName || ''
}

/**
 * EVENTCONFIRM.1 — does this event's confirmation email carry the "manage
 * your booking" link (/event/entry/<token>)? The built-in email always does
 * (manageLineHtml in race-confirmations.js). An operator's own "what's next"
 * copy replaces that line, so it does only when the copy uses {{manage_url}}
 * (inner spaces allowed, as the sender allows them);
 * a whole custom template is not read here, so the answer is then no and the
 * confirmed page promises nothing about a link. Pure.
 * @param {{ confirmation_email_template_id?: string|null, confirmation_email_intro?: string|null }|null|undefined} race
 * @returns {boolean}
 */
export function confirmationEmailHasManageLink(race) {
  if (!race) return false
  if (race.confirmation_email_template_id) return false
  const intro = typeof race.confirmation_email_intro === 'string' ? race.confirmation_email_intro.trim() : ''
  return !intro || MANAGE_URL_TAG.test(intro)
}
