'use client'

// PaidTrialFunnel — PAIDTRIAL.1 / TRIALSTUDIO.10: the buyer's side of the paid
// trial (/trial), in one card (TRIALFIRST.1: `./trial-card`, the look the
// studio pages' heroes share; CLASSFIRST.1: the /50plus recipe). The buyer
// chooses a studio first (TrialStudioPicker; `?studio=` preselects a sellable
// one), then CLASSFIRST.1's class step (ClassPickStep over the studio's
// visible timetable: the class they will be booked into once the trial is on
// their account; an empty or unreadable timetable offers "continue without a
// class"), then the price panel with the form (details → POST
// /api/public/trial-purchases with the studio and the chosen `event_id`; a
// class that filled meanwhile answers class_unavailable and the card returns
// to the tiles with the details kept). Then, by studio:
//   Stillorgan: the embedded checkout (ClassFunnelCheckout against the trial
//     status route), then done.
//   Hatch Street: un1t.online's terms tick on the form, and the browser goes
//     to un1t.online's own hosted checkout (`redirect_url`). The return
//     (?purchase=<id>&studio=hatch) confirms off the status route; the cron
//     settles the row off the un1t.online mirror, so after the poll budget the
//     screen says the payment is being confirmed (the block's pending_body),
//     never "it's on your account" before it is. `?cancelled=1` is back to
//     the form with the studio chosen.
//   A refusal (trial_used at Stillorgan, active_member at Hatch) shows the
//   studio's message and one help button, which files a staff card
//   (POST /api/public/trial-purchases/help) and shows its thanks. help_filed
//   (the server already filed one) goes straight to the thanks.
// Every studio-specific word is the studio's paid_trial block or the server's
// answer.
//
// TRIALFIRST.1, for a studio page's hero: given ONE studio there is no
// "Change studio" (and an unsellable one shows the picker's disabled tile
// with the not-available line); `returnPath` goes to the POST as
// `return_path`, so a checkout comes back to the page it started on (the
// server allows /trial, /stillorgan, /hatch-street); `preview` is the
// operator's editor: the form renders disabled, posts nothing, tracks nothing.
//
// What it tells Meta (no-ops without consent / fbq): the browser Lead at the
// POST, sharing the server's event id so Meta counts one, and (TRIALCHECKOUT.1)
// an InitiateCheckout at the same moment with the price, sharing
// `trialcheckout-<lead id>` with the server's copy: the Sales campaign's ad set
// optimises on it, since Meta's Sales objective cannot optimise on Lead. A
// refused buyer was still captured, so gets the Lead alone. The browser
// Purchase fires once on paid (Stillorgan) or granted (both), sharing
// `trialpurchase-<id>` with the server's CAPI Purchase for the same reason.
// Funnel steps go out as custom `trial_*` events for drop-off diagnostics,
// never as optimisation events.
//
// TRIALSTEPS.1 — what the CRM keeps. The Pixel loads only for a visitor who
// accepted the cookie banner, so its steps describe those visitors alone.
// Every step is also saved as a `funnel_events` row (funnel `trial`, POST
// /api/public/funnel-event, as /start and /50plus do): the studio, the page,
// a random id for the tab, the ad tags the visit arrived with, and nothing
// that says who the visitor is. The names are the Pixel's without `trial_`,
// plus `picker_view` for a page that opened on the studio choice. This card
// also sits in the studio pages' heroes, so a count for /trial is read by
// page (`page_id`), never by the funnel name alone. `paid` is the browser
// seeing the money land (a Hatch Street buyer who closes the tab before the
// sync never sends it): sales are counted from `trial_purchases`.
//
// TRIALLEAK.1 — a checkout survives the browser. Most buyers arrive from a Meta
// ad inside Facebook's or Instagram's in-app browser, which reloads the page
// on the way back from a banking app:
//   - entering the payment step puts `?purchase=<id>` in the URL (the other
//     params kept); a load with it for a Stillorgan row that still awaits
//     payment (`resumable` on the status route) puts the embedded checkout
//     back, after two polls in case the money is already on its way;
//   - a pending Stillorgan return never spins for ever: after the poll budget
//     the buyer is told and handed back to try again;
//   - a failed or timed-out order (the checkout's own poll, or the confirming
//     poll) returns to the form with the details kept. They are also kept in
//     sessionStorage for this tab, so a reload or a cancelled Hatch checkout
//     (`?cancelled=1`) comes back to a filled form and a plain message;
//   - inside Facebook or Instagram the payment step says a wallet button may
//     not show and offers a link to copy, which resumes in Safari or Chrome.
//
// HATCHTRACK.1 — Hatch Street gets the same care, within what un1t.online's
// hosted checkout allows:
//   - `retry`: a buyer back from that checkout without paying (`cancelled=1`),
//     or one who opens `?purchase=<id>` for a Hatch row that still awaits
//     payment (the follow-up email's button, a copied link), sees one message
//     and one button, "Continue to payment". It posts the purchase id alone
//     (POST …/[id]/checkout) and the server sends back the same row's
//     checkout: nothing is retyped and no second row is made. un1t.online's
//     success return carries `paid=1`, which is the only thing that tells
//     "came back from paying" (wait for the mirror, as before) from "came
//     back without paying": the CRM cannot see the money until the sync
//     mirrors it. A return without either marker is told both possibilities.
//   - inside Facebook or Instagram the form and the retry step say so before
//     the redirect and offer the link to copy. Nothing is blocked.
//   - the ad parameters of the visit's first page are kept for the tab
//     (visit-origin.js firstTouchAttribution), so a second attempt, loaded
//     from a URL with no fbclid, still carries the click id.
//   - the Lead and InitiateCheckout also go to the chosen studio's own pixel
//     (`metaPixelId`), which a page whose pixel does not follow the studio
//     (/trial with the studio chosen in the picker) had not loaded.
//   - a Hatch purchase is granted when the sync mirrors it (up to ~17
//     minutes), so the "being confirmed" screen keeps listening for 20
//     minutes at a slow beat and fires the browser Purchase if the tab is
//     still open: before this the Hatch dataset saw no browser Purchase.
//
// TRIALPHONE.1 — `compact` (the [slug] pages): on a phone the class step and
// the details step each fit one screen. The details step drops what the
// visitor has just read (heading, ticks) and opens at its own top; the hero's
// full sub-copy (`phoneNote`) sits under the pay button. From `sm` the steps
// are as before. Two facts join the CRM's own step rows, and go nowhere else:
// `form_start` (the first thing typed) and `meta.device`.
import { useEffect, useRef, useState } from 'react'
import { trackFunnelStep } from '@/lib/funnel-track'
import { funnelDevice } from '@/lib/funnel-events'
import { readVisitOrigin, firstTouchAttribution, marketingConsentGiven } from '@/lib/visit-origin'
import { newLeadEventId, pixelUserData, fireBrowserLead, fireBrowserInitiateCheckout, checkoutEventIdFor } from '@/lib/meta-pixel-lead'
import { fireTikTokInitiateCheckout, fireTikTokPurchase, identifyTikTokVisitor, fireTikTokViewContent, fireTikTokAddToCart, onTikTokReady, readTikTokServerMatch, tiktokPurchaseEventIdFor } from '@/lib/tiktok-pixel'
import { metaPixelIdsForPath, pageLocationIdFromDocument } from '@/lib/meta-pixel-paths'
import { isValidMobileNumber } from '@/lib/phone-validate'
import { formatTrialPrice, trialTicks, PAID_TRIAL_PENDING_BODY, PAID_TRIAL_REVIEW_BODY, PAID_TRIAL_REFUNDED_BODY } from '@/lib/paid-trial'
import ClassFunnelCheckout from './ClassFunnelCheckout'
import TrialStudioPicker from './TrialStudioPicker'
import TrialTermsTick from './TrialTermsTick'
import ClassPickStep, { useClassList, ctaLabelFor } from './ClassPickStep'
import { TRIAL_CARD, TRIAL_CARD_COMPACT, TRIAL_INPUT, TRIAL_BTN, TRIAL_MUTED, TRIAL_FINE, TRIAL_ERROR, TRIAL_LINK, TRIAL_SUMMARY } from './trial-card'
import { customerErrorText } from '@/lib/page-request-errors'
import { classFirstStepCopy, classLine } from '@/lib/class-first-funnel'
import { inAppBrowserFromUserAgent } from '@/lib/trial-checkout-window'
import { readAttributionFromUrl, buildAttribution as buildAdAttribution, funnelSessionId } from '@/lib/campaign-funnel-attribution'
import EmailTypoHint from '@/components/EmailTypoHint'

const STATUS_PATH = '/api/public/trial-purchases'
const HELP_PATH = '/api/public/trial-purchases/help'
// TRIALSTEPS.1 — where the CRM keeps its own copy of each step, and the name
// this card's rows are filed under (funnel_events.funnel).
const STEP_PATH = '/api/public/funnel-event'
const STEP_FUNNEL = 'trial'
const REFUSALS = new Set(['trial_used', 'active_member'])
// TRIALLEAK.1 — polls spent on "is the money already on its way?" before a
// still-unpaid Stillorgan return gets its checkout back.
const RESUME_AFTER_POLLS = 2
const DRAFT_KEY = 'trial_checkout_draft'
const INCOMPLETE_TEXT = "Your checkout wasn't completed. Nothing was charged. You can try again whenever you're ready."
const DECLINED_TEXT = 'That payment did not go through. Nothing was charged; please try again.'
const UNCONFIRMED_TEXT = 'We have not received a payment for that checkout. If you did pay, your confirmation email is on its way; otherwise please try again.'
const IN_APP_NAMES = { facebook: 'Facebook', instagram: 'Instagram' }
// HATCHTRACK.1 — a Hatch `?purchase=` load with neither `paid=1` nor
// `cancelled=1` (the follow-up email's button, a copied link, a return minted
// before `paid=1` existed): the CRM cannot tell yet, so it says both.
const NOT_CONFIRMED_TEXT = "We haven't received a payment for this trial yet. If you have already paid, there is nothing more to do: we will email you as soon as it is on your account. If you didn't finish, you can pick up where you left off."
const EXPIRED_TEXT = 'That checkout expired. Nothing was charged; please start again.'
const CHECK_LATER_TEXT = 'We could not check your payment just now. Please try again in a minute.'
const ALREADY_PAID_LINE = 'Already paid? Please do not pay again: we will email you as soon as your trial is on your account.'
const RETRY_FAILED_TEXT = 'We could not open the payment page just now. Please try again in a moment.'
// A Hatch grant waits on the un1t.online sync (every 15 minutes) and the
// settle sweep (every 2): the pending screen listens this long, this often.
const HATCH_PENDING_POLLS = 80
const HATCH_PENDING_POLL_MS = 15_000

// The buyer's typed details and class, for this tab only: a reload (or a
// cancelled Hatch checkout) comes back to a filled form. Storage may throw.
function saveDraft(draft) {
  try { window.sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft)) } catch { /* private mode */ }
}
function readDraft() {
  try {
    const d = JSON.parse(window.sessionStorage.getItem(DRAFT_KEY) || 'null')
    return d && typeof d === 'object' && d.form && typeof d.form === 'object' ? d : null
  } catch { return null }
}
function clearDraft() {
  try { window.sessionStorage.removeItem(DRAFT_KEY) } catch { /* private mode */ }
}
const hasDetails = (f) => Boolean(f && String(f.first_name || '').trim() && String(f.email || '').trim())

// `?purchase=<id>` in the address bar (or out of it), every other param kept.
function setUrlPurchase(id) {
  try {
    const u = new URL(window.location.href)
    if (id) u.searchParams.set('purchase', id)
    else u.searchParams.delete('purchase')
    u.searchParams.delete('cancelled')
    u.searchParams.delete('paid')
    window.history.replaceState(null, '', `${u.pathname}${u.search}${u.hash}`)
  } catch { /* never block the page */ }
}

function readFbpCookie() {
  try {
    if (typeof document === 'undefined') return null
    const m = document.cookie.match(/(?:^|;\s*)_fbp=([^;]+)/)
    return m ? decodeURIComponent(m[1]) : null
  } catch { return null }
}

function fireBrowserPurchase({ purchaseId, amountCents, currency, contentName }) {
  try {
    if (typeof window === 'undefined' || typeof window.fbq !== 'function') return
    window.fbq('track', 'Purchase', { value: (amountCents || 0) / 100, currency: currency || 'EUR', content_name: contentName }, { eventID: `trialpurchase-${purchaseId}` })
  } catch { /* pixel not loaded / blocked */ }
}

// TIKTOKFUNNEL.1 — what a studio's trial is, for the TikTok Pixel's earlier
// steps: the price, currency and product name, with whatever is unknown left out.
function tiktokProduct(studio) {
  const cents = studio?.priceCents
  return {
    ...(Number.isFinite(cents) ? { value: cents / 100 } : {}),
    currency: studio?.currency || 'EUR',
    contentName: studio?.productName || undefined,
  }
}

// TIKTOKPIXEL.1 — the same purchase for the TikTok Pixel. Separate from the
// Meta call above so one pixel being blocked never stops the other.
// TIKTOKEVENTS.1 — the event id is a hash of the purchase id, the value the
// server's copy carries, so TikTok counts one purchase. Never the purchase id
// itself (it opens the purchase's status). A browser that cannot hash sends a
// fresh id.
function fireTikTokTrialPurchase({ purchaseId, amountCents, currency, contentName }) {
  if (!purchaseId) return
  const fire = (eventId) => fireTikTokPurchase({ eventId, value: (amountCents || 0) / 100, currency: currency || 'EUR', contentName })
  tiktokPurchaseEventIdFor(purchaseId)
    .then((id) => fire(id || `ttpurchase-${newLeadEventId()}`))
    .catch(() => fire(`ttpurchase-${newLeadEventId()}`))
}

// TIKTOKEVENTS.1 — what the server needs to send its own TikTok events, and
// only when marketing cookies were accepted (undefined otherwise).
function tiktokServerMatch() {
  try {
    if (typeof document === 'undefined') return undefined
    let storage = null
    try { storage = window.sessionStorage } catch { /* storage denied */ }
    return readTikTokServerMatch({ consent: marketingConsentGiven(document.cookie), search: window.location.search, cookie: document.cookie, storage })
  } catch { return undefined }
}

/**
 * @param {{ studios: Array<{ key: 'stillorgan'|'hatch', label: string, sellable: boolean, block: object,
 *   priceCents: number|null, currency: string, durationDays: number, productName: string }>,
 *   initialStudio?: string|null, resumePurchaseId?: string|null, cancelled?: boolean, hatchTerms?: object|null,
 *   returnPath?: string, preview?: boolean, page?: string|null }} props
 *
 * PAGES.1 — with `page` (the [slug] route passes the page's slug) the purchase
 * and the help request name `{ page, studio: <the chosen studio's public path> }`
 * and the server reads the product, price and attribution from that page's
 * studio row; without it they send the studio key as before.
 */
// CLASSFIRST.1 — `anchorId` ('trial' on the /trial page) wraps every step in
// one element the page's CTAs can scroll to; the studio pages' hero owns
// `#trial` itself (HeroTrialFirst) and passes none.
export default function PaidTrialFunnel({ anchorId = null, ...props }) {
  const card = <PaidTrialCard {...props} />
  return anchorId ? <div id={anchorId} className="w-full max-w-lg scroll-mt-24">{card}</div> : card
}

function PaidTrialCard({ studios = [], initialStudio = null, resumePurchaseId = null, cancelled = false, hatchTerms = null, returnPath = '/trial', preview = false, page = null, compact = false, priceInHero = false, phoneNote = null }) {
  const list = Array.isArray(studios) ? studios : []
  const byKey = (k) => list.find((s) => s.key === k) || null
  const resuming = Boolean(resumePurchaseId) && !cancelled
  const preselected = byKey(initialStudio)?.sellable ? initialStudio : null
  // A return without ?studio= is a Stillorgan redirect-flow payment (the only kind before TRIALSTUDIO).
  const [studioKey, setStudioKey] = useState(resuming ? (initialStudio === 'hatch' ? 'hatch' : 'stillorgan') : preselected)
  // CLASSFIRST.1 — `pick` (the class) sits between the studio and the form.
  // HATCHTRACK.1 — back from un1t.online's checkout without paying: one step to payment.
  const retryOnLoad = Boolean(resumePurchaseId) && cancelled && preselected === 'hatch' && !preview
  const [step, setStep] = useState(resuming ? 'confirming' : retryOnLoad ? 'retry' : (preselected ? 'pick' : 'choose')) // choose | pick | form | payment | retry | confirming | done | refused | help_sent
  // TRIALTOP.1 — the studio choice counts as a step only for a visitor who saw
  // it: an ad link that names the studio opens on "Step 1 of 2", not on 2 of 3.
  const [sawChoice, setSawChoice] = useState(step === 'choose')
  const [retryNote, setRetryNote] = useState(retryOnLoad ? INCOMPLETE_TEXT : null)
  const [confirmNote, setConfirmNote] = useState(null) // the CRM could not check the payment: try again in a minute
  const [chosen, setChosen] = useState(null) // the public class picked, or null (skipped)
  const [reloadKey, setReloadKey] = useState(0)
  const [doneClass, setDoneClass] = useState(null) // the class the status route reports (a resumed checkout)
  const [form, setForm] = useState({ first_name: '', last_name: '', email: '', phone: '', consent: true })
  const [payment, setPayment] = useState(null) // { purchaseId, checkout, amount_cents, currency, product_name }
  const [done, setDone] = useState(null) // { state: 'paid'|'granted'|'pending'|'review' }
  const [refusal, setRefusal] = useState(null) // { message, ctaLabel }
  const [helpMessage, setHelpMessage] = useState('')
  const [termsOverride, setTermsOverride] = useState(null)
  const [termsAccepted, setTermsAccepted] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  // TRIALLEAK.1 — a cancelled checkout says so (it used to say nothing).
  const [error, setError] = useState(cancelled && !preview && !retryOnLoad ? INCOMPLETE_TEXT : null)
  const [inApp, setInApp] = useState(null) // 'facebook' | 'instagram' | null
  const [copied, setCopied] = useState(null) // null | 'copied' | 'manual'
  const [manualLink, setManualLink] = useState('') // HATCHTRACK.1 — the link to copy by hand, when there is no clipboard
  const formRef = useRef(form)
  useEffect(() => { formRef.current = form }, [form])
  const attributionRef = useRef(null)
  const originPurchaseRef = useRef(null)
  const purchaseIdRef = useRef(resuming || retryOnLoad ? resumePurchaseId : null)
  // HATCHTRACK.1 — un1t.online's success return (`paid=1`), read once on mount.
  const returnedPaidRef = useRef(false)
  // HATCHWAIT.1 — whether Hatch's "your payment is being confirmed" may show:
  // only once something says they paid. The follow-up email's button opens the
  // same screen for people who have not.
  const [paymentLikely, setPaymentLikely] = useState(false)
  const markReturnedPaid = () => { returnedPaidRef.current = true; setPaymentLikely(true) }
  const purchaseFiredRef = useRef(false)
  // TRIALSTEPS.1 — the visit's id on the CRM's step rows, the studios this
  // page load has already filed a view under, and whether it has filed its
  // landing on the studio choice.
  const stepSessionRef = useRef(null)
  const viewedRef = useRef(new Set())
  const pickerViewedRef = useRef(false)
  // TRIALPHONE.1 — the studios whose form has been started, the details card,
  // and whether the visitor's own tap opened it (a restored form never moves the page).
  const formStartedRef = useRef(new Set())
  const detailsRef = useRef(null)
  const openedByTapRef = useRef(false)

  const studio = byKey(studioKey)
  const block = studio?.block || {}
  // Who the server is asked about: the page and the studio's public path, or (no page) the studio key.
  const target = () => (page ? { page, studio: studio?.publicPath || studioKey } : { studio: studioKey })
  const isHatch = studioKey === 'hatch'
  // un1t.online's terms tick: Hatch only; the page's copy, or the server's when it asked for it.
  const terms = isHatch ? (termsOverride || (hatchTerms?.required === true ? hatchTerms : null)) : null
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }))
  const price = formatTrialPrice(studio?.priceCents, studio?.currency)
  const ticks = trialTicks(block)
  const stepCopy = classFirstStepCopy(block, 'paid_trial')
  // The class list for the chosen studio: by the page and the studio's public
  // path, else (no page: a card that predates PAGES.1) the studio's legacy path.
  const listPath = studio?.publicPath || (studioKey === 'hatch' ? 'hatch-street' : studioKey) || null
  // Fetched only while the list can be shown (the class step, and the form
  // and payment behind it, whose Change returns to the tiles): a resumed
  // checkout never asks for it.
  const classList = useClassList({ page, publicPath: listPath, enabled: Boolean(studioKey && listPath && ['pick', 'form', 'payment'].includes(step)), reloadKey })

  // TRIALSTEPS.1 — the CRM's own copy of a step: one funnel_events row under
  // the studio the card is on, with the ad tags the visit arrived with. It
  // holds what the /start and /50plus rows hold and nothing that says who the
  // visitor is: no name, email, phone, click id or purchase. `meta` is the
  // studio, the kind of device (phone, tablet or computer: its screen width,
  // never a model), a refusal's code and the visit's source and medium, each named
  // here, so a new Pixel parameter never reaches a row by accident.
  // Best-effort: a step that cannot be saved never gets in the buyer's way.
  // Reached only through fireStep, saveView and savePickerView, which leave
  // the editor's preview out.
  function saveStep(name, key, code) {
    if (!key) return
    try {
      if (!stepSessionRef.current) {
        let storage = null
        try { storage = window.sessionStorage } catch { /* storage denied */ }
        stepSessionRef.current = funnelSessionId(storage)
      }
      const s = byKey(key)
      const a = attributionRef.current || {}
      fetch(STEP_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        body: JSON.stringify({
          // The studio, as the purchase names it (target): the page and the
          // studio's public path, or (no page) the studio page's own path.
          ...(page ? { page, studio: s?.publicPath || key } : { location_path: s?.publicPath || (key === 'hatch' ? 'hatch-street' : key) }),
          funnel: STEP_FUNNEL, step: name,
          session_id: stepSessionRef.current,
          ad_provider: a.meta_ad_id ? 'meta' : undefined,
          ad_external_id: a.meta_ad_id,
          utm_campaign: a.utm_campaign, utm_content: a.utm_content, utm_term: a.utm_term,
          meta: { studio: key, device: funnelDevice(window), ...(code ? { code } : {}), ...(a.utm_source ? { utm_source: a.utm_source } : {}), ...(a.utm_medium ? { utm_medium: a.utm_medium } : {}) },
        }),
      }).catch(() => {})
    } catch { /* never block the card */ }
  }
  // The card is showing a studio: that studio's `view`, once per page load.
  function saveView(key) {
    if (preview || !key || viewedRef.current.has(key)) return
    viewedRef.current.add(key)
    saveStep('view', key)
  }
  // The page opened on the studio choice (no `?studio=`; the ads always carry
  // one). No studio is chosen yet and a row has to belong to one, so the
  // landing is saved as `picker_view` once under each studio the choice
  // offers: each studio's own count says how many people were shown it, and
  // the visit is one session id under both. Whoever then chooses is that
  // studio's `view` and `studio_chosen`; whoever leaves is neither.
  function savePickerView() {
    if (preview || pickerViewedRef.current) return
    pickerViewedRef.current = true
    for (const s of list) if (s?.sellable) saveStep('picker_view', s.key)
  }
  // TRIALPHONE.1 — the first thing typed on the details step, once per studio
  // and page load. A tick is not typing, and restored details fire nothing.
  // The CRM's own, like `picker_view`: not sent to the Pixel or Vercel.
  function onFormChange(e) {
    if (preview || e.target?.type === 'checkbox' || !studioKey || formStartedRef.current.has(studioKey)) return
    formStartedRef.current.add(studioKey)
    saveStep('form_start', studioKey)
  }
  // One step of a studio's card: to the Pixel and Vercel as `trial_<name>`,
  // exactly as before, and to the CRM. The editor's preview reports nothing.
  function fireStep(name, params) {
    if (preview) return
    trackFunnelStep(`trial_${name}`, params)
    saveStep(name, params.studio, params.code)
  }

  useEffect(() => {
    try {
      // TRIALLEAK.1 — the shared reader: utm_source / utm_medium too, and an
      // unfilled Meta macro (`{{adset.id}}`) is no value.
      // HATCHTRACK.1 — first touch: a return or a retry is loaded from a URL
      // with no fbclid or utm_*, so what the visit's first page carried is
      // kept for the tab and used again (the preview stores nothing).
      const fromUrl = readAttributionFromUrl(window.location.search)
      attributionRef.current = preview ? fromUrl : firstTouchAttribution(fromUrl)
      if (new URLSearchParams(window.location.search).get('paid') === '1') markReturnedPaid()
      // RESUMESOURCE.1 — the checkout a follow-up link names (`from`), sent
      // with the next purchase so it keeps that checkout's source.
      const from = new URLSearchParams(window.location.search).get('from') || ''
      originPurchaseRef.current = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(from) ? from : null
    } catch { /* never block the page */ }
    if (preview) return // the editor's preview tracks nothing and restores nothing
    try { setInApp(inAppBrowserFromUserAgent(window.navigator?.userAgent)) } catch { /* never block the page */ }
    // TRIALLEAK.1 — back from a checkout (a reload, a return, a cancel): the
    // details they typed in this tab, for the same studio.
    if (resuming || cancelled) {
      const draft = readDraft()
      if (draft && (!draft.studioKey || draft.studioKey === studioKey)) {
        setForm((f) => ({ ...f, ...draft.form }))
        if (draft.chosen && typeof draft.chosen === 'object') setChosen(draft.chosen)
        if (cancelled && !retryOnLoad && studio?.sellable && hasDetails(draft.form)) setStep('form')
      }
    }
    trackFunnelStep('trial_view')
    if (studioKey) saveView(studioKey)
    else savePickerView()
    // TIKTOKFUNNEL.1 — the page was opened. The Pixel may not be on the page
    // yet (the banner loads it after this, or when Accept is pressed), so
    // this waits for it and tells it once.
    return onTikTokReady(() => fireTikTokViewContent({ eventId: `ttview-${newLeadEventId()}`, ...tiktokProduct(studio) }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount: the return this page was loaded with
  }, [preview])

  // Back from un1t.online's checkout restores this page from the back-forward
  // cache with the button still on "One moment…": give it back.
  useEffect(() => {
    const onShow = (e) => { if (e.persisted) setSubmitting(false) }
    window.addEventListener('pageshow', onShow)
    return () => window.removeEventListener('pageshow', onShow)
  }, [])

  // TRIALPHONE.1 — on a phone the details step opens at its own top, under the
  // header, so the boxes and the pay button are what the visitor sees.
  useEffect(() => {
    if (step !== 'form' || !openedByTapRef.current) return
    openedByTapRef.current = false
    if (!compact || preview || funnelDevice(window) !== 'phone') return
    detailsRef.current?.scrollIntoView?.({ block: 'start' })
  }, [step, compact, preview])

  function buildAttribution() {
    return buildAdAttribution(attributionRef.current, readFbpCookie())
  }

  // TRIALLEAK.1 — back to the form (the details kept) with a reason, or the
  // class step when there are none (a fresh page), or the choice when the
  // studio is no longer for sale. The dead purchase leaves the address bar.
  function backToStart(msg) {
    setUrlPurchase(null)
    setPayment(null)
    if (!studio?.sellable) setSawChoice(true)
    setStep(!studio?.sellable ? 'choose' : hasDetails(formRef.current) ? 'form' : 'pick')
    setError(msg)
  }
  // What a failed or timed-out order says: a refusal is one thing, a checkout
  // nobody finished another.
  const failureText = (d) => (d?.payment_status === 'failed' ? DECLINED_TEXT : INCOMPLETE_TEXT)

  // The link that reopens this card where it is, in another browser.
  // HATCHTRACK.1 — Hatch: the studio is named (the picker may have chosen it)
  // and the return markers are dropped, so it opens on the form (no purchase
  // yet) or on "Continue to payment" (a purchase this tab already holds).
  function resumeLinkHref() {
    try {
      const u = new URL(window.location.href)
      if (purchaseIdRef.current) u.searchParams.set('purchase', purchaseIdRef.current)
      if (isHatch) {
        if (list.length > 1) u.searchParams.set('studio', 'hatch')
        u.searchParams.delete('cancelled')
        u.searchParams.delete('paid')
      }
      return u.toString()
    } catch { return typeof window !== 'undefined' ? window.location.href : '' }
  }

  async function copyResumeLink() {
    try {
      await window.navigator.clipboard.writeText(resumeLinkHref())
      setCopied('copied')
    } catch { setManualLink(resumeLinkHref()); setCopied('manual') } // no clipboard here: show the link to copy by hand
    fireStep('copy_link', { studio: studioKey })
  }

  function choose(key) {
    if (!byKey(key)?.sellable) return
    if (key !== studioKey) { setTermsOverride(null); setTermsAccepted(false) }
    setStudioKey(key)
    setError(null)
    saveView(key)
    fireStep('studio_chosen', { studio: key })
    setChosen(null)
    setStep('pick')
  }

  // CLASSFIRST.1 — the class step.
  function pickClass(cls) { setChosen(cls); setError(null) }
  // MOBILEFUNNEL.1 — the class comes with the call (a tapped time continues
  // in the same event, before `chosen` re-renders); else the one chosen.
  function toForm(cls) {
    const picked = cls || chosen
    if (!picked) return
    setChosen(picked)
    fireStep('class_chosen', { studio: studioKey })
    fireTikTokAddToCart({ eventId: `ttcart-${newLeadEventId()}`, ...tiktokProduct(studio) })
    setError(null)
    openedByTapRef.current = true
    setStep('form')
  }
  function skipClass() {
    setChosen(null)
    setError(null)
    fireStep('class_skipped', { studio: studioKey })
    openedByTapRef.current = true
    setStep('form')
  }

  function firePurchaseOnce({ purchaseId, amountCents, currency, contentName }) {
    if (purchaseFiredRef.current) return
    purchaseFiredRef.current = true
    fireBrowserPurchase({ purchaseId, amountCents, currency, contentName })
    fireTikTokTrialPurchase({ purchaseId, amountCents, currency, contentName })
    fireStep('paid', { studio: studioKey })
  }

  async function submit(e) {
    e.preventDefault()
    if (preview) return
    setError(null)
    if (!form.first_name.trim() || !form.last_name.trim() || !form.email.trim() || !form.phone.trim() || !form.consent) {
      setError('Please complete every field and tick consent.'); return
    }
    if (!isValidMobileNumber(form.phone)) { setError('Please enter a valid mobile number (e.g. 087 123 4567).'); return }
    if (terms && !termsAccepted) { setError(terms.required_message || 'Please tick to accept the terms and waiver.'); return }
    setSubmitting(true)
    let leaving = false
    const leadEventId = newLeadEventId()
    const fireLead = (contentName) => fireBrowserLead({
      // HATCHTRACK.1 — and the chosen studio's own pixel, which the page may not have loaded.
      pixelIds: typeof window !== 'undefined'
        ? [...new Set([...metaPixelIdsForPath(window.location.pathname, { primaryLocationId: pageLocationIdFromDocument() }), studio?.metaPixelId].filter(Boolean))]
        : [],
      eventId: leadEventId,
      userData: pixelUserData({ email: form.email, phone: form.phone, firstName: form.first_name, lastName: form.last_name }),
      contentName,
    })
    try {
      const r = await fetch(STATUS_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...target(),
          first_name: form.first_name.trim(), last_name: form.last_name.trim(),
          email: form.email.trim(), phone: form.phone.trim(), consent: form.consent,
          ...(terms ? { terms_accepted: termsAccepted } : {}),
          ...(chosen ? { event_id: chosen.event_id } : {}),
          attribution: buildAttribution(),
          tiktok: tiktokServerMatch(),
          visit: readVisitOrigin() || undefined,
          lead_event_id: leadEventId,
          return_path: returnPath,
          // TRIALLEAK.1 — the purchase this browser already holds: the proof
          // that lets the server hand the same open checkout back.
          ...(purchaseIdRef.current ? { resume_purchase_id: purchaseIdRef.current } : {}),
          ...(originPurchaseRef.current ? { origin_purchase_id: originPurchaseRef.current } : {}),
        }),
      })
      const j = await r.json().catch(() => ({}))
      // CLASSFIRST.1 — the class filled while they typed: back to the tiles,
      // the details kept, the list reloaded so the same tile cannot be pressed
      // into the same refusal.
      if (j.code === 'class_unavailable') {
        setChosen(null)
        setStep('pick')
        setError(customerErrorText(j.error, 'That class filled up while you were typing. Pick another one, your details are saved.'))
        setReloadKey((k) => k + 1)
        return
      }
      // The studio needs un1t.online's tick and this page did not know: show it from the answer.
      if (j.code === 'terms_required' && j.terms?.required === true) {
        setTermsOverride(j.terms)
        setError(j.error || j.terms.required_message || null); return
      }
      // A refusal is a state, not an error. The server captured the lead and sent its Lead.
      if (j.success === false && (REFUSALS.has(j.code) || j.code === 'help_filed')) {
        fireLead(studio?.productName)
        fireStep('refused', { studio: studioKey, code: j.code })
        if (j.code === 'help_filed') {
          fireStep('help_sent', { studio: studioKey })
          setHelpMessage(j.error || block.help_sent_text)
          setStep('help_sent'); return
        }
        setRefusal({
          message: j.error || (j.code === 'trial_used' ? block.trial_used_text : block.active_member_text),
          ctaLabel: j.help?.cta_label || block.help_cta_label,
        })
        setStep('refused'); return
      }
      if (!r.ok || j.success === false || !j.data) {
        setError(customerErrorText(j.error, 'Something went wrong. Please try again.')); return
      }
      fireLead(j.data.product_name)
      fireBrowserInitiateCheckout({
        eventId: checkoutEventIdFor(leadEventId),
        value: (j.data.amount_cents ?? studio?.priceCents ?? 0) / 100,
        currency: j.data.currency || studio?.currency,
        contentName: j.data.product_name,
      })
      // TIKTOKPIXEL.1 — the hashed email and phone first, so the checkout
      // event that follows is matched to them. Waits at most a moment.
      await identifyTikTokVisitor({ email: form.email, phone: form.phone })
      fireTikTokInitiateCheckout({
        eventId: checkoutEventIdFor(leadEventId),
        value: (j.data.amount_cents ?? studio?.priceCents ?? 0) / 100,
        currency: j.data.currency || studio?.currency,
        contentName: j.data.product_name,
      })
      fireStep('checkout_view', { studio: studioKey })
      purchaseIdRef.current = j.data.purchaseId
      saveDraft({ studioKey, form, chosen })
      if (j.data.redirect_url) {
        // Hatch Street: un1t.online takes the money on its own checkout.
        fireStep('hatch_redirect', { studio: studioKey })
        leaving = true
        window.location.assign(j.data.redirect_url)
        return
      }
      setPayment(j.data)
      setStep('payment')
      // TRIALLEAK.1 — a reload now comes back to this checkout.
      setUrlPurchase(j.data.purchaseId)
    } catch {
      setError('Network error. Please try again.')
    } finally {
      if (!leaving) setSubmitting(false)
    }
  }

  // HATCHTRACK.1 — back to un1t.online's checkout for the purchase this
  // browser already holds: the id alone, nothing retyped, no second row.
  async function continuePayment() {
    const id = purchaseIdRef.current
    if (preview || !id) return
    setError(null)
    setSubmitting(true)
    let leaving = false
    try {
      const r = await fetch(`${STATUS_PATH}/${id}/checkout`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ return_path: returnPath }),
      })
      const j = await r.json().catch(() => ({}))
      if (j.success === true && j.data?.redirect_url) {
        fireStep('hatch_retry', { studio: studioKey })
        leaving = true
        window.location.assign(j.data.redirect_url)
        return
      }
      // A state, not a failure: paid meanwhile (or with the team) goes to the
      // confirming screen; anything else starts again, the details kept.
      // Paid already, or the CRM could not look: the being-confirmed screen,
      // never a pay button (a second payment would settle nothing).
      if (j.code === 'already_paid' || j.code === 'confirming') {
        markReturnedPaid()
        setConfirmNote(j.code === 'confirming' ? (j.error || CHECK_LATER_TEXT) : null)
        setStep('confirming')
        return
      }
      if (j.code === 'not_resumable') {
        if (['granted', 'paid', 'help'].includes(j.state)) { markReturnedPaid(); setStep('confirming'); return }
        backToStart(j.state === 'expired' ? EXPIRED_TEXT : INCOMPLETE_TEXT); return
      }
      if (r.status === 404) { backToStart('We could not find that purchase. Please start again.'); return }
      setError(customerErrorText(j.error, RETRY_FAILED_TEXT))
    } catch {
      setError('Network error. Please try again.')
    } finally {
      if (!leaving) setSubmitting(false)
    }
  }

  // The retry step checks the row once: a purchase that was paid after all,
  // or that has ended, never sits behind a "Continue to payment" button.
  useEffect(() => {
    if (step !== 'retry') return
    const id = purchaseIdRef.current
    if (!id) { backToStart(null); return }
    let stopped = false
    ;(async () => {
      try {
        const r = await fetch(`${STATUS_PATH}/${id}`, { cache: 'no-store' })
        if (stopped) return
        if (r.status === 404) { backToStart('We could not find that purchase. Please start again.'); return }
        const d = (await r.json().catch(() => ({})))?.data
        if (stopped || !d) return
        if (d.class && d.class.name) setDoneClass(d.class)
        if (d.state === 'granted' || d.state === 'help') { setStep('confirming'); return }
        if (d.state === 'expired') { backToStart(EXPIRED_TEXT); return }
        // Not retryable while still pending: it may be paid (the mirror shows a
        // payment, or its checkout predates the paid=1 return). Being confirmed,
        // never a form to pay again on.
        if (d.retryable !== true) { markReturnedPaid(); setStep('confirming') }
      } catch { /* the button still works; the server judges the row again */ }
    })()
    return () => { stopped = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per entry to the step
  }, [step])

  async function askForHelp() {
    setError(null)
    setSubmitting(true)
    try {
      const r = await fetch(HELP_PATH, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...target(),
          first_name: form.first_name.trim(), last_name: form.last_name.trim(),
          email: form.email.trim(), phone: form.phone.trim(),
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok || j.success === false) { setError(customerErrorText(j.error, 'Something went wrong. Please try again.')); return }
      fireStep('help_sent', { studio: studioKey })
      setHelpMessage(j.data?.message || block.help_sent_text)
      setStep('help_sent')
    } catch {
      setError('Network error. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  function onPaid() {
    const p = payment || {}
    firePurchaseOnce({ purchaseId: purchaseIdRef.current, amountCents: p.amount_cents ?? studio?.priceCents, currency: p.currency || studio?.currency, contentName: p.product_name || studio?.productName })
    clearDraft()
    setDone({ state: 'paid' })
    setStep('done')
  }

  // Confirming (a return from a checkout) and done: poll until the trial is
  // on the account so the screen can say so honestly. Stops on granted,
  // refunded, failed, expired or help. A Hatch row stays pending until the cron
  // settles it off the mirror: after the budget the screen says it is being
  // confirmed, and the done screen keeps listening for the grant.
  // TRIALHAND.1 — a paid row that stopped for a person (`review`) is said
  // plainly and listened to like any other: staff may still get the plan on.
  useEffect(() => {
    if (step !== 'confirming' && step !== 'done') return
    const id = purchaseIdRef.current
    // Back to the start with a reason (backToStart: the form when the details
    // are still here, else the class step, else the choice).
    const restart = backToStart
    if (!id) { restart(null); return }
    let stopped = false
    let polls = 0
    const tick = async () => {
      if (stopped) return
      polls += 1
      try {
        const r = await fetch(`${STATUS_PATH}/${id}`, { cache: 'no-store' })
        if (r.status === 404) { if (!stopped) restart('We could not find that purchase. Please start again.'); return }
        const j = await r.json().catch(() => ({}))
        const d = j?.data
        if (stopped || !d) return
        if (d.class && d.class.name) setDoneClass(d.class)
        if (d.state === 'granted') {
          firePurchaseOnce({ purchaseId: id, amountCents: d.amount_cents, currency: d.currency, contentName: d.product_name })
          clearDraft()
          setDone({ state: 'granted' }); setStep('done'); return
        }
        // TRIALHAND.1 — closed by staff after a refund: say so and stop. Not a sale.
        if (d.state === 'refunded') { setHelpMessage(block.refunded_body || PAID_TRIAL_REFUNDED_BODY); setStep('help_sent'); return }
        if (d.state === 'failed') { restart(failureText(d)); return }
        if (d.state === 'expired') { restart(EXPIRED_TEXT); return }
        // HATCHTRACK.1 — a Hatch row still awaiting payment, on a load that did
        // not come back from paying (`paid=1`): one step to payment, not a wait
        // for a payment that was never made.
        if (step === 'confirming' && isHatch && studio && d.state === 'pending' && d.retryable === true && !returnedPaidRef.current) {
          setRetryNote(NOT_CONFIRMED_TEXT)
          setStep('retry')
          fireStep('hatch_retry_view', { studio: studioKey })
          return
        }
        // HATCHWAIT.1 — pending but not payable again: a payment may be on its way.
        if (isHatch && d.state === 'pending') setPaymentLikely(true)
        // TRIALLEAK.1 — still unpaid and still payable (a reload, or the copied
        // link in another browser): the checkout goes back in front of them.
        // Two polls first, each of which re-asks the provider, so a payment
        // already on its way lands as paid instead.
        if (step === 'confirming' && !isHatch && d.state === 'pending' && d.resumable === true && d.checkout?.token && polls >= RESUME_AFTER_POLLS) {
          setPayment({ purchaseId: id, checkout: d.checkout, amount_cents: d.amount_cents, currency: d.currency, product_name: d.product_name })
          setStep('payment')
          fireStep('checkout_resumed', { studio: studioKey })
          return
        }
        if (d.state === 'help') { setHelpMessage(block.help_sent_text); setStep('help_sent'); return }
        if (d.state === 'paid' && step === 'confirming') {
          firePurchaseOnce({ purchaseId: id, amountCents: d.amount_cents, currency: d.currency, contentName: d.product_name })
          setDone({ state: 'paid' }); setStep('done'); return
        }
        // TRIALHAND.1 — the money is in (the sale counts, as on the paid screen)
        // but the plan could not be put on the account: the screen says a person
        // will finish it. From the done screen the polling simply carries on.
        if (d.state === 'review') {
          firePurchaseOnce({ purchaseId: id, amountCents: d.amount_cents, currency: d.currency, contentName: d.product_name })
          setDone((cur) => (cur?.state === 'review' ? cur : { state: 'review' }))
          if (step === 'confirming') { setStep('done'); return }
        }
      } catch { /* keep polling */ }
      if (stopped) return
      // Give the grant up to ~2 minutes of polling, then leave the screen as is
      // (a Hatch purchase moves to its "being confirmed" screen).
      // HATCHTRACK.1 — a Hatch purchase is granted when the sync mirrors it,
      // so its pending screen listens longer, slowly, and fires the browser
      // Purchase (the server's twin) if the tab is still open then.
      const slow = step === 'done' && isHatch
      if (polls < (slow ? HATCH_PENDING_POLLS : 40)) setTimeout(tick, slow ? HATCH_PENDING_POLL_MS : 3000)
      else if (step === 'confirming' && isHatch) { setDone({ state: 'pending' }); setStep('done') }
      // TRIALLEAK.1 — Stillorgan never spins for ever: say so, and hand them back.
      else if (step === 'confirming') restart(UNCONFIRMED_TEXT)
    }
    const t = setTimeout(tick, step === 'confirming' ? 300 : 3000)
    return () => { stopped = true; clearTimeout(t) }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the studio and its block are fixed while polling; re-arming on them would double the polls
  }, [step])

  if (step === 'choose') {
    return (
      <div className={TRIAL_CARD}>
        <TrialStudioPicker studios={list} onChoose={choose} />
        {error && <p className={`mt-4 ${TRIAL_ERROR}`} role="alert">{error}</p>}
        {!list.some((s) => s.sellable) && (
          <p className={`mt-4 ${TRIAL_MUTED}`}>The trial is not available online right now. Message us on WhatsApp or drop into the studio and we will sort you out.</p>
        )}
      </div>
    )
  }

  if (step === 'pick' && studio) {
    const hidePhonePrice = compact && priceInHero
    const cta = chosen ? ctaLabelFor(stepCopy.pick_cta_label, chosen) : stepCopy.pick_cta_label.replace(/\{day\}|\{time\}/g, '').replace(/\s+/g, ' ').trim()
    return (
      <div className={compact ? TRIAL_CARD_COMPACT : TRIAL_CARD}>
        {/* TRIALTOP.1 — the price beside the studio, before the class list
            (it was one small line under it). TRIALPHONE.1: on a phone, not
            again when the hero just above shows it. */}
        <div className={`flex items-start justify-between gap-3 ${compact ? 'mb-1 sm:mb-3' : 'mb-3'}`}>
          <div className={hidePhonePrice ? 'flex-1 flex items-center justify-between gap-3 sm:block' : ''}>
            <p className={`text-xs uppercase tracking-[0.25em] font-semibold ${TRIAL_MUTED}`}>{studio?.label}</p>
            {list.length > 1 && (
              <button type="button" disabled={preview} onClick={() => { setError(null); setSawChoice(true); setStep('choose') }} className={`shrink-0 text-xs ${TRIAL_MUTED} ${TRIAL_LINK}`}>
                Change studio
              </button>
            )}
          </div>
          <div className={`${hidePhonePrice ? 'hidden sm:block ' : ''}text-right shrink-0`}>
            <div className="font-display font-extrabold text-3xl leading-none">{price}</div>
            <div className="text-xs text-black/55 mt-1">once, for {studio.durationDays || 14} days</div>
          </div>
        </div>
        <ClassPickStep
          list={classList}
          copy={stepCopy}
          chosen={chosen}
          onPick={pickClass}
          onContinue={toForm}
          onSkip={skipClass}
          showClassName
          compact={compact}
          stepNumber={list.length > 1 && sawChoice ? 2 : 1}
          stepLabel={list.length > 1 && sawChoice ? 'Step 2 of 3' : 'Step 1 of 2'}
          ctaLabel={cta}
          error={error}
          title={stepCopy.pick_title}
          body={stepCopy.pick_body}
        />
      </div>
    )
  }

  // HATCHTRACK.1 — Hatch pays on un1t.online's page, so the hint comes before
  // the redirect (TRIALLEAK.1's, for the embedded checkout, sits on the
  // payment step). Nothing is blocked.
  const hatchInAppHint = inApp && isHatch && !preview ? (
    <div className={`mt-4 rounded border border-black/10 p-3 text-xs ${TRIAL_MUTED}`}>
      <p>You will pay on our secure payment page. Apple Pay and Google Pay may not show inside {IN_APP_NAMES[inApp]}. You can carry on here, or open this page in your own browser.</p>
      <button type="button" onClick={copyResumeLink} className={`mt-2 font-semibold ${TRIAL_LINK}`}>
        {copied === 'copied' ? 'Link copied. Paste it into Safari or Chrome.' : 'Copy link to open in your browser'}
      </button>
      {copied === 'manual' && (
        <input readOnly aria-label="Link to this page" className={`mt-2 ${TRIAL_INPUT}`} value={manualLink} onFocus={(e) => e.target.select()} />
      )}
    </div>
  ) : null

  if (step === 'retry' && studio) {
    const picked = chosen || doneClass
    return (
      <div className={TRIAL_CARD}>
        <p className={`text-xs uppercase tracking-[0.25em] font-semibold mb-3 ${TRIAL_MUTED}`}>{studio.label}</p>
        <p className="font-display font-extrabold text-2xl text-black mb-2">{retryNote === NOT_CONFIRMED_TEXT ? 'Pick up where you left off' : 'Your trial is one step away'}</p>
        <p className={`${TRIAL_MUTED} mb-4`} role="status">{retryNote || INCOMPLETE_TEXT}</p>
        {picked?.name ? (
          <div className={TRIAL_SUMMARY}>
            <div className="text-[11px] uppercase tracking-wider text-black/55">Your first class</div>
            <div className="mt-1 text-base"><span className="font-bold">{picked.time}</span> · {picked.day_label} · {picked.name}</div>
          </div>
        ) : null}
        {error && <p className={`${TRIAL_ERROR} mb-3`} role="alert">{error}</p>}
        <button type="button" onClick={continuePayment} disabled={submitting} className={TRIAL_BTN}>
          {submitting ? 'One moment…' : `Continue to payment${price ? ` · ${price}` : ''}`}
        </button>
        <p className={TRIAL_FINE}>You are charged {price} once on our secure payment page; nothing renews.</p>
        <p className={`mt-2 text-xs font-semibold text-black/80`}>{ALREADY_PAID_LINE}</p>
        <button type="button" disabled={submitting} onClick={() => backToStart(null)} className={`mt-3 text-xs ${TRIAL_MUTED} ${TRIAL_LINK}`}>
          Start again with different details
        </button>
        {hatchInAppHint}
      </div>
    )
  }

  // TRIALLOADING.1 — says nothing about a payment: the follow-up email's link
  // opens here too, before its reader has paid anything.
  if (step === 'confirming') {
    return (
      <div className={`${TRIAL_CARD} text-center`}>
        <p className="font-display font-extrabold text-2xl text-black mb-2">Loading your booking</p>
        <p className={TRIAL_MUTED}>{isHatch && paymentLikely ? (block.pending_body || PAID_TRIAL_PENDING_BODY) : 'One moment please.'}</p>
        {confirmNote ? <p className={`mt-3 ${TRIAL_MUTED}`} role="status">{confirmNote}</p> : null}
      </div>
    )
  }

  if (step === 'done') {
    const state = done?.state
    const title = state === 'granted' ? (block.done_title || "You're in") : state === 'pending' ? 'Almost there' : 'Payment received'
    const body = state === 'granted'
      ? (block.done_body || 'Your trial is on your account. Check your email for how to book your first class.')
      : state === 'pending'
        ? (block.pending_body || PAID_TRIAL_PENDING_BODY)
        : state === 'review'
          ? (block.review_body || PAID_TRIAL_REVIEW_BODY)
          : 'Thanks, your payment is in. We are setting the trial up on your account now; this usually takes under a minute. Your confirmation email has the details.'
    // CLASSFIRST.1 — the class they picked (this session's, or the one the
    // status route reports after a checkout return), once the trial is theirs.
    // TRIALHAND.1 — never while a person still has to finish it: no class is booked.
    const line = state === 'pending' || state === 'review' ? '' : classLine(stepCopy.done_class_body, chosen || doneClass)
    return (
      <div className={`${TRIAL_CARD} text-center`}>
        <p className="font-display font-extrabold text-3xl text-black mb-3">{title}</p>
        <p className={TRIAL_MUTED}>{body}</p>
        {line ? <p className="mt-3 text-black font-semibold">{line}</p> : null}
      </div>
    )
  }

  if (step === 'help_sent') {
    return (
      <div className={`${TRIAL_CARD} text-center`}>
        <p className="text-black/80" role="status">{helpMessage}</p>
      </div>
    )
  }

  if (step === 'refused' && refusal) {
    return (
      <div className={TRIAL_CARD}>
        <p className="text-black/80 mb-5">{refusal.message}</p>
        {error && <p className={`${TRIAL_ERROR} mb-3`} role="alert">{error}</p>}
        <button type="button" onClick={askForHelp} disabled={submitting} className={TRIAL_BTN}>
          {submitting ? 'One moment…' : refusal.ctaLabel}
        </button>
      </div>
    )
  }

  if (step === 'payment' && payment) {
    return (
      <div className={TRIAL_CARD}>
        <ClassFunnelCheckout
          tone="light"
          paymentId={payment.purchaseId}
          checkout={payment.checkout}
          priceLabel={`${payment.product_name || studio?.productName} · ${formatTrialPrice(payment.amount_cents, payment.currency)}`}
          statusPath={STATUS_PATH}
          onPaid={onPaid}
          onCancel={() => { setUrlPurchase(null); setStep('form') }}
          onFailed={(d) => backToStart(failureText(d))}
        />
        {/* TRIALLEAK.1 — inside Facebook or Instagram a wallet button may not
            show. Nothing is blocked: the card form works, and the link opens
            this same checkout in their own browser. */}
        {inApp && (
          <div className={`mt-4 rounded border border-black/10 p-3 text-xs ${TRIAL_MUTED}`}>
            <p>Apple Pay and Google Pay may not show inside {IN_APP_NAMES[inApp]}. You can pay by card here, or open this page in your own browser.</p>
            <button type="button" onClick={copyResumeLink} className={`mt-2 font-semibold ${TRIAL_LINK}`}>
              {copied === 'copied' ? 'Link copied. Paste it into Safari or Chrome.' : 'Copy link to open in your browser'}
            </button>
            {copied === 'manual' && (
              <input readOnly aria-label="Link to this checkout" className={`mt-2 ${TRIAL_INPUT}`} value={typeof window !== 'undefined' ? window.location.href : ''} onFocus={(e) => e.target.select()} />
            )}
          </div>
        )}
      </div>
    )
  }

  // TRIALPHONE.1 — what a phone leaves out of the details step.
  const wideOnly = compact ? 'hidden sm:block ' : ''
  return (
    <div ref={detailsRef} className={`${compact ? TRIAL_CARD_COMPACT : TRIAL_CARD} scroll-mt-[4.25rem]`}>
      {compact && (
        <div data-phone-details="" className="sm:hidden flex items-center justify-between gap-3 mb-3">
          <h2 className="font-display font-extrabold uppercase text-xl">{list.length > 1 && sawChoice ? 3 : 2}. Your details</h2>
          <p className="shrink-0"><span className="font-display font-extrabold text-2xl leading-none">{price}</span> <span className="text-xs text-black/55">once</span></p>
        </div>
      )}
      <div className={`${compact ? 'hidden sm:flex' : 'flex'} items-center justify-between gap-3 mb-4`}>
        <p className={`text-xs uppercase tracking-[0.25em] font-semibold ${TRIAL_MUTED}`}>{studio?.label}</p>
        {/* One studio (a studio page's hero) has nothing to change to. */}
        {list.length > 1 && (
          <button type="button" disabled={preview} onClick={() => { setError(null); setSawChoice(true); setStep('choose') }} className={`text-xs ${TRIAL_MUTED} ${TRIAL_LINK}`}>
            Change studio
          </button>
        )}
      </div>
      {/* CLASSFIRST.1 — what they picked, with the way back to the tiles. */}
      <div className={TRIAL_SUMMARY}>
        <div className={`${wideOnly}text-[11px] uppercase tracking-wider text-black/55`}>{chosen ? 'Your first class' : 'First class'}</div>
        <div className="sm:mt-1 flex items-center justify-between gap-3">
          <span className="min-w-0 text-base">
            {chosen ? <><span className="font-bold">{chosen.time}</span> · {chosen.day_label} · {chosen.name}</> : 'Pick one after you pay'}
            {/* The studio's row above is not on a phone: it is named here. */}
            {compact && <span className="sm:hidden block text-xs text-black/60">{studio?.label}</span>}
          </span>
          <button type="button" disabled={preview} onClick={() => { setError(null); setStep('pick') }} className="shrink-0 text-sm underline text-black/60 hover:text-black">{chosen ? 'Change' : 'Pick a class'}</button>
        </div>
      </div>
      {/* The price region: the heading and the price first, where the eye
          lands (the Hatch foundation-offer lesson). */}
      <div className={`${wideOnly}mb-6`}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] uppercase tracking-[0.3em] font-semibold text-black/55 mb-2">{list.length > 1 && sawChoice ? 'Step 3 of 3' : 'Step 2 of 2'}</p>
            <h1 className="font-display font-extrabold uppercase text-2xl leading-tight">{block.heading}</h1>
          </div>
          <div className="text-right shrink-0">
            <div className="font-display font-extrabold text-4xl leading-none">{price}</div>
            <div className="text-xs text-black/55 mt-1">once, for {studio?.durationDays || 14} days</div>
          </div>
        </div>
        <p className="mt-3 text-sm text-black/70">{stepCopy.details_body}</p>
        {ticks.length > 0 && (
          <ul className="mt-4 space-y-1.5">
            {ticks.map((t) => (
              <li key={t} className="flex items-start gap-2 text-sm">
                <span aria-hidden="true" className="mt-0.5 inline-block h-4 w-4 rounded-full bg-black text-white text-[10px] leading-4 text-center">✓</span>
                <span>{t}</span>
              </li>
            ))}
          </ul>
        )}
      </div>

      <form onSubmit={submit} onChange={onFormChange} className="space-y-3" aria-label="Your details">
        <div className="grid grid-cols-2 gap-4">
          <input className={TRIAL_INPUT} disabled={preview} placeholder="First name" value={form.first_name} onChange={set('first_name')} maxLength={120} autoComplete="given-name" aria-label="First name" />
          <input className={TRIAL_INPUT} disabled={preview} placeholder="Last name" value={form.last_name} onChange={set('last_name')} maxLength={120} autoComplete="family-name" aria-label="Last name" />
        </div>
        <input className={TRIAL_INPUT} disabled={preview} type="email" placeholder="Email" value={form.email} onChange={set('email')} maxLength={320} autoComplete="email" aria-label="Email" />
        <EmailTypoHint email={form.email} onAccept={(v) => setForm((f) => ({ ...f, email: v }))} />
        <input className={TRIAL_INPUT} disabled={preview} type="tel" placeholder="Phone" value={form.phone} onChange={set('phone')} maxLength={50} autoComplete="tel" aria-label="Phone" />
        <label className={`flex items-start gap-2.5 text-xs pt-1 ${TRIAL_MUTED}`}>
          <input type="checkbox" disabled={preview} checked={form.consent} onChange={set('consent')} className="mt-0.5 w-4 h-4 accent-black" />
          <span>{block.consent_label} <a href="/privacy" target="_blank" rel="noreferrer" className={TRIAL_LINK}>Privacy</a></span>
        </label>
        {terms && <TrialTermsTick terms={terms} checked={termsAccepted} onChange={setTermsAccepted} disabled={preview} />}
        {error && <p className={TRIAL_ERROR} role="alert">{error}</p>}
        <button type="submit" disabled={preview || submitting} className={TRIAL_BTN}>
          {submitting ? 'One moment…' : `${block.cta_label || 'Start my trial'} · ${price}`}
        </button>
        <p className={TRIAL_FINE}>Secure payment. You are charged {price} once; nothing renews.</p>
        {compact && phoneNote ? <p data-phone-note="" className="sm:hidden text-center text-xs text-black/55">{phoneNote}</p> : null}
      </form>
      {hatchInAppHint}
    </div>
  )
}
