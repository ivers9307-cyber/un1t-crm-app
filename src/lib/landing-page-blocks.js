// landing-page-blocks — shared definitions for the block-based
// landing page (Phase 3b, mig 128).
//
// Blocks are the operator-orderable sections rendered between the
// top nav and the footer. Each block: { id, type, ...content }.
//
// SOURCE OF TRUTH for:
//   - Block type registry (BLOCK_TYPES) — list of types the
//     renderer + form know about.
//   - Per-type defaults — used to seed a new block when the
//     operator clicks "+ Add section", and to seed the whole
//     blocks array when no row has been saved yet.
//   - blocksOrDefault() — the function the welcome page uses to
//     decide whether to render the saved blocks or the default
//     starter blocks.
//
// The form, the API route, and the welcome page all import from
// here so adding a new block type is a single-file change.

import { z } from 'zod'
import { classFunnelCtaLabel, classFunnelShownOnLanding } from '@/lib/public-landing'
import { PAID_TRIAL_PENDING_BODY, PAID_TRIAL_REVIEW_BODY, PAID_TRIAL_REFUNDED_BODY, PAID_TRIAL_ACCOUNT_EMAIL_DEFAULT } from '@/lib/paid-trial'
import { CAMPAIGN_FUNNEL_COPY_DEFAULTS, CAMPAIGN_FUNNEL_EXPECT_CARDS_DEFAULT, CAMPAIGN_FUNNEL_SECTIONS } from '@/lib/campaign-funnel'
import { CORP_PROMO_COPY_DEFAULT } from '@/lib/corp-promos'
import { CLASS_FIRST_HERO_DEFAULTS, PAID_TRIAL_CLASS_FIRST_DEFAULTS, CORP_PROMO_CLASS_FIRST_DEFAULTS } from '@/lib/class-first-copy'

// Stable id helper — a uuid string. We keep ids in the saved JSON
// because @dnd-kit needs stable per-item keys for smooth drag
// animations across re-orders. Crypto.randomUUID() is browser-
// available and Node 16+; both surfaces (form + API + page) have it.
export function newBlockId() {
  // Prefer crypto.randomUUID where available (browser, modern Node).
  // Fallback for environments without it (older Node test runners).
  if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID()
  // Non-cryptographic fallback — only used if crypto is unavailable,
  // which today's runtimes don't hit but tests have historically been
  // patchy about polyfilling.
  return 'b_' + Math.random().toString(36).slice(2) + Date.now().toString(36)
}

// ─────────────────────────────────────────────────────────────
// Per-type defaults — what a NEW block of each type starts with
// when the operator adds one from the "+ Add section" library.
// ─────────────────────────────────────────────────────────────

const HERO_DEFAULT = () => ({
  id:        newBlockId(),
  type:      'hero',
  eyebrow:   'Stillorgan, Dublin',
  headline:  'Train with intent.',
  subhead:   'Race with proof.',
  subtext:   'Coach-led strength & conditioning, built for racing. Beginners welcome — book a free 30-minute consultation below.',
  image_url: null,
  video_url: null,
})

const BOOKING_DEFAULT = () => ({
  id:   newBlockId(),
  type: 'booking',
  slug: 'consultation',
})

const PILLARS_DEFAULT = () => ({
  id:    newBlockId(),
  type:  'pillars',
  items: [
    { number: '01', title: 'Coach-led, every session', body: "A head coach on the floor for every class — programming, cueing, form-checking. You're not just being timed; you're being taught.", photo_url: null },
    { number: '02', title: 'Race-ready conditioning', body: "Hyrox-style stations built into your week. Whether you're racing or just training like you might, you'll be ready when the day comes.", photo_url: null },
    { number: '03', title: 'A room that shows up',     body: 'Members across every level — first-time movers to elite competitors. Intense, friendly, zero judgment.', photo_url: null },
  ],
})

const GALLERY_DEFAULT = () => ({
  id:    newBlockId(),
  type:  'gallery',
  title: 'Inside the studio',
  items: [],
})

const EMBED_DEFAULT = () => ({
  id:      newBlockId(),
  type:    'embed',
  title:   'See it in motion',
  url:     '',
  caption: '',
})

const EVENT_DEFAULT = () => ({
  id:    newBlockId(),
  type:  'event',
  slug:  '',
  title: 'Sign up',
})

// Foundation-offer group on the lead-form block (HATCH-OFFER.1).
// Off by default: with `enabled` false the lead-form section renders
// exactly as it did before this group existed, so no other studio
// page changes. Every visitor-facing string is a field — including
// the prices and the deadline — so closing the offer on 19 September
// is an edit at /settings/landing-page, not a deploy.
//
// Prices are STRINGS, not cents. Nothing here computes with them:
// they are display copy pointing at a checkout this repo does not
// own (hatchstreet.un1t.online). Deliberately unlike
// class_funnel.price_cents, which actually charges.
// Exported so the editor can SEED these into a block saved before
// this group existed. Every live lead_form row predates it, so a bare
// { enabled: true } would open an offer panel with a blank price —
// the operator ticks the box and sees empty fields with nothing
// telling them what belongs there.
export const OFFER_DEFAULT = () => ({
  enabled:         false,
  section_eyebrow: 'Two ways in',
  section_heading: 'Fix your rate\nbefore we open',
  eyebrow:         'Foundation membership',
  price:           '€189',
  was_price:       '€219',
  was_price_note:  'a month from 19 September',
  unit:            'per month\nfixed for life',
  deadline:        'Offer ends 19 September',
  ticks: [
    'Unlimited classes, full access from day one',
    'Your rate never rises while your membership stays active',
    'Pay today, next payment October',
  ],
  cta_label:       'Claim your rate',
  // The sticky header has ~167px beside the logo and Events on a
  // 375px screen. A CTA long enough to read as an action in the hero
  // is clipped there, so the header takes this shorter one instead.
  cta_label_short: '',
  cta_url:         'https://hatchstreet.un1t.online/#join',
})

// W1.S1b — default consent copy names the studio's brand (the editor passes
// it; the renderers pass the page's location), never a literal gym. With no
// brand it still reads as a complete sentence.
export function leadFormConsentDefault(brand = '') {
  const b = typeof brand === 'string' ? brand.trim() : ''
  return b
    ? `I’d like to hear from ${b} about the launch and offers by email, SMS and WhatsApp. I can opt out anytime.`
    : 'I’d like to hear about the launch and offers by email, SMS and WhatsApp. I can opt out anytime.'
}

export function classFunnelConsentDefault(brand = '') {
  const b = typeof brand === 'string' ? brand.trim() : ''
  return b
    ? `I'd like to hear from ${b} by email, SMS and WhatsApp.`
    : "I'd like to hear from this studio by email, SMS and WhatsApp."
}

const LEAD_FORM_DEFAULT = ({ brand = '' } = {}) => ({
  id:              newBlockId(),
  type:            'lead_form',
  heading:         'Keep me posted',
  subtext:         'Not ready to join yet? Leave your details and we’ll keep you in the loop on the opening, classes and offers.',
  button_label:    'Keep me posted',
  success_message: "You're on the list — we'll be in touch soon.",
  consent_label:   leadFormConsentDefault(brand),
  tag:             'hatch-founding-member',
  lead_source:     'hatch_launch',
  offer:           OFFER_DEFAULT(),
  // HATCH-OPEN.1 — what sits beside a live offer card: 'form' (this
  // block's own capture form, the pre-opening waitlist) or
  // 'class_funnel' (a button to the class funnel shown on this page,
  // i.e. the free class). 'form' is every block saved before the switch.
  second_path:     'form',
})

// Single reader for the offer group — every consumer (pageCtas, the
// renderer) goes through this, so "is there an offer to show?" is
// answered in exactly one place. Returns a normalised offer or null.
// A corrupted group must degrade to the no-offer render rather than
// throw: this is the public funnel and a bad JSONB blob must never
// 500 it.
export function offerOf(block) {
  const o = block && typeof block === 'object' ? block.offer : null
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null
  if (o.enabled !== true) return null
  return {
    ...o,
    // POSITION-PRESERVING on purpose. This used to filter blanks out,
    // which silently broke inline editing: OfferPanel maps this list
    // and emits setByPath(['offer','ticks', i]) against the RAW block,
    // so one blank raw tick made every index after it point at the
    // wrong slot — editing the first visible tick overwrote a
    // different one and duplicated its neighbour on screen. The
    // settings form always writes a fixed 3-slot array, so a blank in
    // the middle is the normal shape, not an edge case. Blanks and
    // non-strings normalise to '' and the renderer skips them by
    // index instead.
    ticks: Array.isArray(o.ticks)
      ? o.ticks.map((t) => (typeof t === 'string' && t.trim() ? t : ''))
      : [],
    cta_url: typeof o.cta_url === 'string' ? o.cta_url.trim() : '',
    cta_label: (typeof o.cta_label === 'string' && o.cta_label.trim()) || 'Claim your rate',
    // The strike is aria-hidden, so this note is the ONLY thing that
    // tells a screen reader which way the price moves. Emptied, the
    // reading collapses to "EUR 219. EUR 189", which is the
    // misleading was/now the note exists to prevent — so it falls
    // back rather than rendering a bare price.
    was_price_note: (typeof o.was_price_note === 'string' && o.was_price_note.trim())
      || 'before the offer ends',
  }
}

const CLASS_FUNNEL_DEFAULT = ({ brand = '' } = {}) => ({
  id:                newBlockId(),
  type:              'class_funnel',
  heading:           'Your first 3 classes are free',
  subhead:           'Book your first class now — pop in your details to start.',
  consent_label:     classFunnelConsentDefault(brand),
  class_done_title:  "You're being booked in 🎉",
  class_done_body:   "That's the first of your 3 free classes — watch for a WhatsApp confirming it. See you soon!",
  consult_done_title:"You're booked 🎉",
  consult_done_body: "You'll get a WhatsApp confirming your consultation if we have your number. See you soon!",
  consult_slug:      '', // operator picks a booking type; empty ⇒ no consult upsell
  trial_membership_id: '', // '' ⇒ grant the location's default trial product
  trial_plan_code:     '',
  price_cents:         0,     // 0 ⇒ free trial (today's behaviour); >0 ⇒ paid intro
  currency:            'EUR',
})

// TRIALSTUDIO.2 — the active-member gate copy names the studio's brand like the
// consent defaults do (W1.S1b: no default carries a literal gym), so the
// brand-less block reads "at Hatch Street" and a branded one "at UN1T Hatch Street".
export function paidTrialActiveMemberDefault(brand = '') {
  const b = typeof brand === 'string' ? brand.trim() : ''
  return `It looks like you already have an active membership at ${b ? `${b} ` : ''}Hatch Street, which already covers your classes. If that's not right, tap I need help and the team will be in touch.`
}

// PAIDTRIAL.1 — a paid trial product sold from its own page (/trial): the
// price panel + buyer form + embedded checkout, then the grant of a Glofox
// plan onto the buyer's account once the money is in. Every customer-facing
// string, the price, the duration and the Glofox product are operator fields.
// membership_id + plan_code name the €0 Glofox plan bought after payment (the
// CRM takes the money; Glofox never charges). BOTH must be set for the page
// to take a purchase: paidTrialConfigFromBlocks (src/lib/paid-trial.js).
const PAID_TRIAL_DEFAULT = ({ brand = '' } = {}) => ({
  id:             newBlockId(),
  type:           'paid_trial',
  eyebrow:        '14 day reset',
  heading:        'The 14 Day Reset',
  subhead:        'Coach-led 45-minute sessions, as many as you want, for 14 days. Pay once, start this week.',
  product_name:   'The 14 Day Reset',
  price_cents:    3900,
  currency:       'EUR',
  duration_days:  14,
  ticks:          ['Unlimited classes for 14 days', 'Every session coach-led', 'Book straight after you pay'],
  cta_label:      'Start my 14 Day Reset',
  // TRIALFIRST.1 — header-only short form of cta_label (a phone header has no
  // room for the full label). Blank ⇒ the header uses cta_label.
  cta_label_short: '',
  consent_label:  classFunnelConsentDefault(brand),
  done_title:     "You're in 🎉",
  done_body:      'Your 14 Day Reset is on your account. Check your email for how to book your first class.',
  // TRIALSTUDIO.10 — a un1t.online (Hatch Street) purchase not settled yet.
  pending_body:   PAID_TRIAL_PENDING_BODY,
  // TRIALHAND.1 — paid, but a person has to finish it (review_body); and that
  // purchase closed as refunded (refunded_body).
  review_body:    PAID_TRIAL_REVIEW_BODY,
  refunded_body:  PAID_TRIAL_REFUNDED_BODY,
  // TRIALSTUDIO.2 — the studio choice. studio_label '' ⇒ the page shows the
  // studio's own name. un1t_product_id names the un1t.online product a Hatch
  // Street block sells (priced from the mirrored un1t_products row, not here).
  studio_label:   '',
  un1t_product_id: '',
  trial_used_text: "It looks like you've already had a trial with us at Stillorgan, so the 14 Day Reset can't be redeemed on this account. If that's not right, or you'd like to talk about your options, tap I need help and the team will be in touch.",
  active_member_text: paidTrialActiveMemberDefault(brand),
  help_cta_label: 'I need help',
  help_sent_text: 'Thanks. The team will be in touch shortly.',
  // TRIALSCROLL.1 — the cue under the /trial hero that points down to the
  // studio sections. Blank ⇒ the default.
  scroll_cue_label: 'Learn more about the studio',
  // Final-review F2 — a un1t.online studio only: the email a buyer whose
  // un1t.online account the CRM created gets once the purchase settles.
  account_email_subject: PAID_TRIAL_ACCOUNT_EMAIL_DEFAULT.account_email_subject,
  account_email_body:    PAID_TRIAL_ACCOUNT_EMAIL_DEFAULT.account_email_body,
  // CLASSFIRST.1 — the one_class layout's hero media, the class step's words
  // and the expect strip (class-first-copy.js). The page's hero photo stands
  // in for a missing poster.
  ...CLASS_FIRST_HERO_DEFAULTS,
  ...PAID_TRIAL_CLASS_FIRST_DEFAULTS,
  expect_cards:   PAID_TRIAL_CLASS_FIRST_DEFAULTS.expect_cards.map((c) => ({ ...c })),
  membership_id:  '',
  plan_code:      '',
  tag:            '',
  lead_source:    '',
  event_source_url: '',
})

// CORPPROMO.1 — the words of a /corp promo (src/lib/corp-promos.js). The
// grant itself (studio, credits, expiry) is fixed in that registry; this block
// holds only what the visitor reads. promo_key '' ⇒ every promo at this studio.
const CORP_PROMO_DEFAULT = () => ({
  id:        newBlockId(),
  type:      'corp_promo',
  promo_key: '',
  ...CORP_PROMO_COPY_DEFAULT,
  ticks:     [...CORP_PROMO_COPY_DEFAULT.ticks],
  // CLASSFIRST.1 — the one_class layout's hero media, the class step's words
  // and the expect strip (class-first-copy.js).
  ...CLASS_FIRST_HERO_DEFAULTS,
  ...CORP_PROMO_CLASS_FIRST_DEFAULTS,
  expect_cards: CORP_PROMO_CLASS_FIRST_DEFAULTS.expect_cards.map((c) => ({ ...c })),
})

const STATS_DEFAULT = () => ({
  id:    newBlockId(),
  type:  'stats',
  items: [
    { number: '200+', label: 'Members training every week' },
    { number: '6',    label: 'Race events hosted in 2025' },
    { number: '4.9',  label: 'Average member rating' },
  ],
})

const TESTIMONIAL_DEFAULT = () => ({
  id:     newBlockId(),
  type:   'testimonial',
  quote:  "The coaching is what separates this place from any gym I've trained at. I came in for a Hyrox PB. I stayed for the room.",
  author: 'Member, joined 2024',
})

const REVIEWS_DEFAULT = () => ({
  id:         newBlockId(),
  type:       'reviews',
  title:      'What our members say',
  min_rating: 4,        // 1–5; reviews below this are hidden
  speed:      'normal', // 'slow' | 'normal' | 'fast' marquee speed
  // `show_aggregate` (the "4.9 ★ · N Google reviews" header) was removed
  // with the Google Business Profile sync (mig 410); saved blocks may
  // still carry the key harmlessly (BlockBaseSchema is passthrough).
})

// FIFTYPLUS.1 — a booking page for ONE class and ONE trial plan at
// /<campaign> (src/lib/campaign-funnel.js). Edited on the studio's landing
// row, never rendered on it. The trial pair is REQUIRED for the page to take a
// booking: '' here means the page says booking is not open online.
const CAMPAIGN_FUNNEL_DEFAULT = ({ brand = '' } = {}) => ({
  id:                  newBlockId(),
  type:                'campaign_funnel',
  campaign:            '50plus',
  class_keywords:      '50+',
  trial_membership_id: '',
  trial_plan_code:     '',
  tag:                 '',
  lead_source:         '',
  event_source_url:    '',
  video_url:           null,
  poster_url:          null,
  // HEROVIDEO.1 — the same literals as CAMPAIGN_FUNNEL_VIDEO_DEFAULTS
  // (campaign-funnel.js imports this module, so they are spelled here).
  video_focus:         'top',
  sound_default:       'on',
  ...CAMPAIGN_FUNNEL_COPY_DEFAULTS,
  consent_label:       classFunnelConsentDefault(brand),
  expect_cards:        CAMPAIGN_FUNNEL_EXPECT_CARDS_DEFAULT.map((c) => ({ ...c })),
  show_sections:       [...CAMPAIGN_FUNNEL_SECTIONS],
})

const VIDEO_TESTIMONIALS_DEFAULT = () => ({
  id:    newBlockId(),
  type:  'video_testimonials',
  title: 'Hear from our members',
  // up to 3 × { video_url, poster_url, name } — added by the editor on upload
  items: [],
})

// SALEPAGE.1 — the page half of a sale: its words. Which offers it shows is
// each studio's (landing_page_studios.offer.offer_ids); the offers themselves
// are the studio's sale_offers rows, edited in Settings > Offers, and each is
// bought on its own /offers page.
const SALE_OFFERS_DEFAULT = () => ({
  id:          newBlockId(),
  type:        'sale_offers',
  eyebrow:     'Limited time',
  heading:     'This season\'s offers',
  subhead:     'Pick an offer to see the details and buy it.',
  cta_label:   'See the offers',
  empty_text:  'No offers are on right now. Check back soon.',
})

// Registry — single source of truth for "what types exist". Used by:
//   - Form's "+ Add section" picker
//   - Renderer's type-dispatch
//   - API schema validator
export const BLOCK_TYPES = [
  { type: 'hero',        label: 'Hero',         description: 'Headline + booking copy. Image or video background.', factory: HERO_DEFAULT },
  { type: 'booking',     label: 'Booking form', description: 'Embed the booking form for a chosen booking type.',    factory: BOOKING_DEFAULT },
  { type: 'event',       label: 'Event signup', description: 'Embed the full signup form for a chosen event.',        factory: EVENT_DEFAULT },
  { type: 'lead_form',   label: 'Lead form',    description: 'Waitlist / interest capture — name, email, phone + consent.',  factory: LEAD_FORM_DEFAULT },
  { type: 'class_funnel', label: 'Glofox Class Booking Funnel', description: 'Pick a class, enter details, book. Live Glofox classes, or a timetable you type in for a studio without Glofox (staff then book by hand). Optional free-consult upsell.', factory: CLASS_FUNNEL_DEFAULT , offer: true },
  { type: 'paid_trial',  label: 'Paid trial product', description: 'A paid trial (e.g. 2 weeks for €39) sold from its own page: price panel, buyer form, embedded checkout, then the Glofox plan, or the un1t.online product, is put on their account.', factory: PAID_TRIAL_DEFAULT , offer: true },
  { type: 'corp_promo',  label: 'Corporate promo (/corp)', description: 'The words of a free corporate offer at /corp (e.g. 3 free classes). The credits and their expiry are fixed per promo; this edits what visitors read.', factory: CORP_PROMO_DEFAULT , offer: true },
  { type: 'sale_offers', label: 'Sale offers', description: 'The studio\'s chosen packs, memberships and gift cards from Settings > Offers. Each studio picks which of its offers to show; each is bought on its own page.', factory: SALE_OFFERS_DEFAULT, offer: true },
  { type: 'campaign_funnel', label: 'Campaign funnel (own page)', description: 'A booking page for one class and one trial plan at /<campaign>: coach video, date tiles, details, booked. Edited here, never shown on this landing page.', factory: CAMPAIGN_FUNNEL_DEFAULT , offer: true },
  { type: 'pillars',     label: 'Pillars',      description: '3 value-prop tiles. Each can have a photo.',           factory: PILLARS_DEFAULT },
  { type: 'gallery',     label: 'Photo gallery',description: 'Grid of photos with optional captions.',                factory: GALLERY_DEFAULT },
  { type: 'embed',       label: 'Video embed',  description: 'YouTube or Instagram video embed.',                    factory: EMBED_DEFAULT },
  { type: 'stats',       label: 'Stats',        description: '3 big-number tiles for social proof.',                 factory: STATS_DEFAULT },
  { type: 'testimonial', label: 'Testimonial',  description: 'Single member quote + attribution.',                   factory: TESTIMONIAL_DEFAULT },
  { type: 'reviews',     label: 'Google reviews', description: 'Auto-scrolling marquee of your Google reviews.',       factory: REVIEWS_DEFAULT },
  { type: 'video_testimonials', label: 'Video testimonials', description: 'Up to 3 portrait member videos. Poster image, tap to play.', factory: VIDEO_TESTIMONIALS_DEFAULT },
]

const TYPE_BY_NAME = new Map(BLOCK_TYPES.map((t) => [t.type, t]))

// `opts.brand` (W1.S1b): the studio's brand, for the defaults that name it.
export function newBlockOfType(type, opts = {}) {
  const meta = TYPE_BY_NAME.get(type)
  if (!meta) throw new Error(`Unknown block type: ${type}`)
  return meta.factory(opts)
}

// Default starter set — what an operator sees the FIRST time they
// open the settings form, AND what the welcome page renders if no
// row exists yet. Matches the Phase 3a fixed render order so the
// public surface is identical to today's default.
export function defaultBlocks() {
  return [
    HERO_DEFAULT(),
    BOOKING_DEFAULT(),
    PILLARS_DEFAULT(),
    STATS_DEFAULT(),
    TESTIMONIAL_DEFAULT(),
  ]
}

// Welcome page consumer — pick the saved blocks if present and
// non-empty, else seed from defaults. Defensive against bad shapes
// (non-array, non-object items) so a corrupted row never 500s the
// public marketing page — we'd rather render the default than
// crash the funnel.
export function blocksOrDefault(savedBlocks) {
  if (!Array.isArray(savedBlocks) || savedBlocks.length === 0) return defaultBlocks()
  const cleaned = savedBlocks.filter(
    (b) => b && typeof b === 'object' && typeof b.type === 'string' && TYPE_BY_NAME.has(b.type)
  )
  return cleaned.length > 0 ? cleaned : defaultBlocks()
}

// ─────────────────────────────────────────────────────────────
// EDITGATE.1 — what may leave the server for a browser as a BLOCK.
//
// The public page renders blocks on the server and hands client
// components named props, so a block's operator configuration (the
// Glofox trial / plan ids a funnel grants, the un1t.online product it
// sells, the lead attribution it files) never reaches a visitor. The
// editor preview (/welcome/<path>?edit=1) is the one place a whole
// block object is passed to a client component (EditModeOverlay's
// initialBlocks), so it goes through here first. The editor itself
// pushes the full blocks over postMessage from the settings form, which
// loaded them through the permission-checked settings page; the first
// paint is all this seed is for.
//
// A key listed here is withheld from that seed; the test pins each one
// to a key its type's factory writes. `campaign_funnel` (#2256, the
// /50plus campaign page) withholds its class allow-list and attribution.
// ─────────────────────────────────────────────────────────────
export const CLIENT_WITHHELD_KEYS = Object.freeze({
  class_funnel:    ['trial_membership_id', 'trial_plan_code'],
  paid_trial:      ['membership_id', 'plan_code', 'un1t_product_id', 'tag', 'lead_source', 'event_source_url'],
  lead_form:       ['tag', 'lead_source'],
  campaign_funnel: ['class_keywords', 'tag', 'lead_source', 'event_source_url', 'trial_membership_id', 'trial_plan_code'],
})

/**
 * FUNNELPREVIEW.1 — the class funnel card's word props off a class_funnel
 * block. One mapping for the [slug] route (the public card) and the editor's
 * preview (the live block), so a word the editor has is a word the card gets.
 */
export function classFunnelWordProps(block) {
  const b = block && typeof block === 'object' ? block : {}
  return {
    heading: b.heading,
    subhead: b.subhead,
    consentLabel: b.consent_label,
    classDoneTitle: b.class_done_title,
    classDoneBody: b.class_done_body,
    consultDoneTitle: b.consult_done_title,
    consultDoneBody: b.consult_done_body,
  }
}

export function clientSafeBlocks(blocks) {
  if (!Array.isArray(blocks)) return []
  return blocks.map((block) => {
    if (!block || typeof block !== 'object') return block
    const withheld = CLIENT_WITHHELD_KEYS[block.type]
    if (!withheld) return block
    const safe = { ...block }
    for (const key of withheld) delete safe[key]
    return safe
  })
}

// ─────────────────────────────────────────────────────────────
// Validation — Zod schema used by the API PUT route to validate
// the incoming blocks payload. Strict-mode disabled here because
// each block has type-specific fields and a discriminated union
// would balloon the payload size in the route. We trust the form
// to send sane shapes; the renderer's blocksOrDefault() filter is
// the last line of defence.
// ─────────────────────────────────────────────────────────────

const BlockBaseSchema = z.object({
  id:   z.string().min(1).max(64),
  type: z.enum(BLOCK_TYPES.map((t) => t.type)),
}).passthrough() // allow any per-type fields, validated at render

export const BlocksArraySchema = z.array(BlockBaseSchema).max(40)

// The first paid_trial block of a page, else null.
export function paidTrialBlockOf(blocks) {
  return (Array.isArray(blocks) ? blocks : []).find((b) => b && b.type === 'paid_trial') || null
}

// Conversion targets — derived from a page's own blocks.
// Priority: a shown paid trial (caller passes { trialShown: true } and the
// page has a paid_trial block) > a live foundation offer > explicit lead
// capture > booking > event signup.
//
// `primary` is what the sticky header, hero and footer point at.
// `secondary` exists only when a live offer or a shown paid trial has
// pushed the lead form out of the primary slot, and only the hero renders it — the header
// and footer are space-constrained and the second path is one scroll
// away on the same page.
//
// Either may be null: a page with no funnel block renders no CTA
// rather than a dead anchor.
export function pageCtas(blocks, { trialShown = false } = {}) {
  const list = Array.isArray(blocks) ? blocks : []
  const leadForm = list.find((b) => b && b.type === 'lead_form')

  // TRIALFIRST.1 — a paid trial shown in the hero (#trial) owns the primary
  // slot; the lead form drops to secondary and any live offer is ignored.
  const trialBlock = trialShown ? paidTrialBlockOf(list) : null
  if (trialBlock) {
    return {
      primary: {
        href: '#trial',
        label: (typeof trialBlock.cta_label === 'string' && trialBlock.cta_label.trim()) || 'Start my trial',
        labelShort: (typeof trialBlock.cta_label_short === 'string' && trialBlock.cta_label_short.trim()) || '',
      },
      secondary: leadForm
        ? { href: '#waitlist', label: (leadForm.button_label && leadForm.button_label.trim()) || 'Join the waitlist' }
        : null,
    }
  }
  const offer = leadForm ? offerOf(leadForm) : null
  const waitlist = leadForm
    ? {
        href: '#waitlist',
        label: (leadForm.button_label && leadForm.button_label.trim()) || 'Join the waitlist',
      }
    : null

  // A live offer with no URL is an operator half-edit, not a reason
  // to ship <a href="">. Fall through to the form.
  if (offer && offer.cta_url) {
    // HATCH-OPEN.1 — once the studio is open the second way in is the
    // free class, not the waitlist. Operator-chosen on the lead form
    // (`second_path`), and honoured only while the funnel is actually
    // shown on this page: otherwise #start is a dead anchor and the
    // form keeps the slot.
    const funnelSecond = leadForm.second_path === 'class_funnel' && list.some((b) => classFunnelShownOnLanding(b))
      ? { href: '#start', label: classFunnelCtaLabel(list) }
      : null
    return {
      primary: {
        href: offer.cta_url,
        label: offer.cta_label,
        // Header-only. Blank ⇒ the header just uses `label`, which is
        // the pre-existing behaviour for every page without an offer.
        labelShort: (typeof offer.cta_label_short === 'string' && offer.cta_label_short.trim()) || '',
        external: true,
      },
      secondary: funnelSecond || waitlist,
    }
  }
  if (waitlist) return { primary: waitlist, secondary: null }
  // MANUALFUNNEL.1 — a funnel kept off the main page (it only configures
  // /start/{path}) has no #start anchor here, so it must not own the CTA.
  if (list.some((b) => classFunnelShownOnLanding(b))) {
    return { primary: { href: '#start', label: classFunnelCtaLabel(list) }, secondary: null }
  }
  if (list.some((b) => b && b.type === 'booking')) {
    return { primary: { href: '#book', label: 'Book a free consult' }, secondary: null }
  }
  const event = list.find((b) => b && b.type === 'event')
  if (event) {
    return {
      primary: {
        href: `#event-${event.slug || 'signup'}`,
        label: (event.title && event.title.trim()) || 'Sign up',
      },
      secondary: null,
    }
  }
  return { primary: null, secondary: null }
}

// Back-compat wrapper. Both pages now call pageCtas directly, so the
// only remaining callers are the tests — which is the point: they are
// the regression harness proving pageCtas().primary still answers
// exactly what primaryCta always answered.
export function primaryCta(blocks) {
  return pageCtas(blocks).primary
}

// ─────────────────────────────────────────────────────────────
// Path-based immutable update — used by the LP3c.2 inline editor
// to apply edits like ['items', 2, 'title'] to a block.
//
// Path = array of string keys (object) or number indices (array).
// Empty path = replace the whole obj with value. Returns a new
// tree, never mutates the input.
// ─────────────────────────────────────────────────────────────
export function setByPath(obj, path, value) {
  if (!Array.isArray(path) || path.length === 0) return value
  const [head, ...rest] = path
  if (typeof head === 'number') {
    const arr = Array.isArray(obj) ? obj.slice() : []
    arr[head] = setByPath(arr[head], rest, value)
    return arr
  }
  return { ...(obj || {}), [head]: setByPath(obj?.[head], rest, value) }
}
