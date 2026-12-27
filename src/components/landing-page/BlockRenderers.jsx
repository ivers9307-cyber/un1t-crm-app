// Block renderers for the public /welcome pages.
//
// Pure presentational components — no hooks, no client state — so
// they can be rendered from either a server component (the live
// public page) or a client component (the in-iframe edit overlay).
// Interactivity ships as imported client islands (BookingWidget,
// WaitlistWidget, VideoTestimonials, CountUp, PaidTrialFunnel, HeaderAutoHide).
//
// SOURCE OF TRUTH for "what does each block type look like".
// Adding a new block type means: register it in
// src/lib/landing-page-blocks.js, add a case here, add an edit
// panel in LandingPageSettingsForm.jsx.
//
// WEBSITE-REDESIGN 2026-06 — "industrial athletic editorial":
// Poppins-only typography (set by src/app/welcome/layout.js) — display
// text is Poppins 700–800 + uppercase + tracking via the font-display
// utility — monochrome black/white, film-grain +
// outlined-watermark texture, scroll reveals (.lp-reveal, armed only
// on the public pages — see RevealManager). Every block keeps its
// exact data shape and EditableText/EditableImage field paths, so the
// operator's saved content and the CRM editor are untouched.

import { Fragment } from 'react'
import Link from 'next/link'
import { filterVisibleReviews, marqueeDurationSeconds } from '@/lib/google-business/reviews'
import {
  BookingWidget, RaceSignupWidget, WaitlistWidget, ClassFunnel, PaidTrialFunnel,
  EditableImage, HeroMediaTools, LogoSwapper,
} from './lazy'
import { classFunnelShownOnLanding } from '@/lib/public-landing'
import VideoTestimonials from './VideoTestimonials'
import HeaderAutoHide from './HeaderAutoHide'
import CountUp from './CountUp'
import { parseEmbed } from '@/lib/landing-page-embed'
import { E } from './EditableField'
import OfferPanel from './OfferPanel'
import { offerOf } from '@/lib/landing-page-blocks'
import { landingImageProps, landingImageUrl } from '@/lib/landing-image'

// Shared section header: hairline + uppercase tracked label. The label
// is presentational chrome (not operator data) so it stays consistent
// across every page.
function Eyebrow({ children, dark = true }) {
  return (
    <div className="lp-reveal flex items-center gap-4 mb-10 md:mb-14">
      <span className={`h-px w-10 ${dark ? 'bg-white/30' : 'bg-black/25'}`} aria-hidden="true" />
      <span className={`text-[11px] uppercase tracking-[0.35em] font-semibold ${dark ? 'text-white/55' : 'text-black/60'}`}>
        {children}
      </span>
    </div>
  )
}

// W1.S1b — `wordmark` (the brand's short name, org_settings.short_name: the
// outlined watermarks and "Why …") and `locationName` (the page's studio:
// consent and sign-off defaults) come from the page's own location load.
// Blank → the block words around it; never a literal gym.
//
// TRIALFIRST.1 — `trial` (the page's one sellable paid trial, or null) goes
// to the hero only, which then carries the buy card; `trialShown` tells the
// lead form that card is on the page, so it shrinks to the quiet
// "not ready yet" strip (`compact`).
// FIFTYPLUS.1 — `tone` ('dark' | 'light'): a light page (/50plus) passes
// 'light' so the one still-dark section it reuses (video testimonials)
// renders on the pale surface. Never read from block data.
export default function BlockRenderer({ block, onEdit, locationId, pageId = null, publicPath, page = null, reviewsData, ctaHref, ctaLabel, ctaSecondaryHref, ctaSecondaryLabel, wordmark = '', locationName = '', trial = null, trialShown = false, tone = 'dark' }) {
  // onEdit is bound to this block: caller hands us a generic
  // (blockId, path, value) function and we curry the blockId so
  // each child renderer thinks in local field paths.
  const localOnEdit = onEdit
    ? (path, value) => onEdit(block.id, path, value)
    : null
  // Common props bundled so we don't repeat ourselves on every
  // block case. locationId (legacy) or pageId (a landing page, PAGES.1) is
  // needed by EditableImage to attribute the upload.
  const editProps = { onEdit: localOnEdit, locationId, pageId }
  switch (block.type) {
    case 'hero':        return <HeroBlock        block={block} {...editProps} wordmark={wordmark} ctaHref={ctaHref} ctaLabel={ctaLabel} ctaSecondaryHref={ctaSecondaryHref} ctaSecondaryLabel={ctaSecondaryLabel} trial={trial} />
    case 'booking':     return <BookingBlock     block={block} />
    case 'pillars':     return <PillarsBlock     block={block} {...editProps} wordmark={wordmark} />
    case 'gallery':     return <GalleryBlock     block={block} {...editProps} />
    case 'event':       return <EventBlock       block={block} />
    case 'lead_form':   return <LeadFormBlock    block={block} onEdit={localOnEdit} publicPath={publicPath} page={page} wordmark={wordmark} locationName={locationName} ctaSecondaryHref={ctaSecondaryHref} ctaSecondaryLabel={ctaSecondaryLabel} compact={trialShown} />
    // MANUALFUNNEL.1 — a funnel switched off the main page still renders in
    // the editor (so its copy and timetable stay editable) and at /start/{path}.
    case 'class_funnel': return (localOnEdit || classFunnelShownOnLanding(block))
      ? <ClassFunnelBlock block={block} onEdit={localOnEdit} publicPath={publicPath} locationName={locationName} />
      : null
    // PAIDTRIAL.1 — the paid trial product has its own page (/trial); on a
    // landing page it renders only in the editor, as a stub, so its copy and
    // price stay editable there.
    case 'paid_trial':  return localOnEdit ? <PaidTrialBlock block={block} onEdit={localOnEdit} /> : null
    // CORPPROMO.1 — the /corp promo's words; shown on /corp, a stub in the editor.
    case 'corp_promo':  return localOnEdit ? <CorpPromoStubBlock block={block} /> : null
    // SALEPAGE.1 — a sale's card is the page's offer region, never a body block.
    case 'sale_offers': return null
    case 'embed':       return <EmbedBlock       block={block} onEdit={localOnEdit} />
    case 'stats':       return <StatsBlock       block={block} onEdit={localOnEdit} />
    case 'testimonial': return <TestimonialBlock block={block} onEdit={localOnEdit} />
    case 'reviews':     return <ReviewsBlock     block={block} onEdit={localOnEdit} reviewsData={reviewsData} />
    case 'video_testimonials': return <VideoTestimonialsBlock block={block} onEdit={localOnEdit} tone={tone} />
    default:            return null
  }
}

// Brand words for the hero's marquee strip. Presentational chrome —
// the brand voice, not operator data.
const MARQUEE_WORDS = [
  'We train as one',
  'Strength & conditioning',
  'Coach-led',
  'Built for racing',
  'Community',
]

function HeroMarquee() {
  // Track duplicated once so the -50% translate loops seamlessly
  // (same trick as the reviews marquee).
  const items = [...MARQUEE_WORDS, ...MARQUEE_WORDS]
  return (
    <div className="relative border-t border-white/10 py-4 overflow-hidden" aria-hidden="true">
      <div className="lp-marquee-track">
        {items.map((w, i) => (
          <span
            key={i}
            className="font-display font-bold uppercase text-sm md:text-base tracking-[0.25em] text-white/35 whitespace-nowrap flex items-center"
          >
            <span className="px-6">{w}</span>
            <span className="text-white/20">✦</span>
          </span>
        ))}
      </div>
    </div>
  )
}

// The hero's scrims. Classic: bottom-weighted so centred type carries.
// Trial-first (TRIALFIRST.1): left-weighted so the copy column carries,
// plus a bottom fade into the page.
const HERO_SCRIM = [
  'linear-gradient(180deg, rgba(0,0,0,0.5) 0%, rgba(0,0,0,0.35) 45%, rgba(0,0,0,0.88) 100%)',
]
const HERO_TRIAL_SCRIM = [
  'linear-gradient(90deg, rgba(0,0,0,0.82) 0%, rgba(0,0,0,0.55) 55%, rgba(0,0,0,0.35) 100%)',
  'linear-gradient(180deg, transparent 60%, rgba(0,0,0,0.9) 100%)',
]

// The hero's backdrop, written once for both layouts. Precedence:
// video > image > outlined-watermark fallback. Media gets a slow Ken
// Burns push-in (image only) and the `scrim` gradients laid over it;
// the wordmark fallback carries its own glow and takes no scrim.
function HeroBackdrop({ block, wordmark = '', scrim = HERO_SCRIM }) {
  const scrims = scrim.map((background, i) => (
    <div
      key={i}
      className="absolute inset-0 pointer-events-none"
      style={{ background }}
      aria-hidden="true"
    />
  ))
  if (block.video_url) {
    return (
      <>
        <video
          className="absolute inset-0 w-full h-full object-cover pointer-events-none"
          src={block.video_url}
          poster={block.image_url || undefined}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
          aria-hidden="true"
        />
        {scrims}
      </>
    )
  }
  if (block.image_url) {
    return (
      <>
        <div className="absolute inset-0 overflow-hidden pointer-events-none" aria-hidden="true">
          <div
            className="absolute inset-0 bg-cover bg-center lp-kenburns"
            style={{ backgroundImage: `url("${landingImageUrl(block.image_url, 1920)}")` }}
          />
        </div>
        {scrims}
      </>
    )
  }
  // No media: oversized outlined wordmark + soft radial glow.
  // Strong, brand-true, zero assets — never a dead black screen.
  return (
    <div className="absolute inset-0 pointer-events-none" aria-hidden="true">
      <div
        className="absolute inset-0 opacity-80"
        style={{
          background:
            'radial-gradient(ellipse 75% 55% at 50% 38%, rgba(255,255,255,0.10) 0%, rgba(0,0,0,0) 65%)',
        }}
      />
      <div className="absolute inset-0 flex items-center justify-center overflow-hidden">
        <span className="lp-outline font-display font-extrabold leading-none select-none text-[34vw] md:text-[26vw]">
          {wordmark}
        </span>
      </div>
    </div>
  )
}

// Hero media tools — only when in edit mode. Sit top-right inside the
// hero so they're visible without overlapping the headline. Uses the
// same /media upload route as everything else.
function HeroEditTools({ block, onEdit, locationId, pageId }) {
  if (!onEdit) return null
  return (
    <HeroMediaTools
      imageUrl={block.image_url}
      videoUrl={block.video_url}
      locationId={locationId} pageId={pageId}
      onChangeImage={(url) => onEdit(['image_url'], url)}
      onChangeVideo={(url) => onEdit(['video_url'], url)}
    />
  )
}

// TRIALFIRST.1 — trial-first hero: the page's one sellable paid trial is
// its offer, so the buy card sits in the hero beside the copy, anchored
// at #trial (the target of every trial CTA on the page). No hero button,
// scroll cue or marquee: the card is the call to action. The headline is
// mixed case so it reads as a sentence beside the card; the subtext steps
// aside on phones so the card comes up sooner.
function HeroTrialFirst({ block, onEdit, locationId, pageId, wordmark, trial }) {
  return (
    <section id="trial" className="scroll-mt-20 relative min-h-[92svh] flex flex-col overflow-hidden bg-black text-white lp-grain">
      <HeroBackdrop block={block} wordmark={wordmark} scrim={HERO_TRIAL_SCRIM} />
      <HeroEditTools block={block} onEdit={onEdit} locationId={locationId} pageId={pageId} />

      <div className="relative z-10 flex-1 flex items-center px-6 pt-28 pb-16 md:pt-32">
        {/* HEROFIT.1: `grid-cols-1` is not decoration. Without it the phone
            layout has one automatic column, which grows to its widest child:
            the class picker's row of day buttons (meant to scroll sideways)
            stretched the whole hero to 512px on a 375px screen and cut the
            headline and the card off on the right.
            HEROFIT.2: from `md` the card's column is `minmax(0,1fr)` for the
            same reason (at tablet widths the day row held it at 512px, which
            squeezed the copy or pushed the card off the screen). The copy's
            column keeps its automatic minimum on purpose: a long headline
            word must widen it, not run under the card. */}
        <div className="w-full max-w-6xl mx-auto grid grid-cols-1 md:grid-cols-[1.05fr_minmax(0,1fr)] gap-10 items-center">
          <div className="lp-hero-stagger">
            {(block.eyebrow || onEdit) && (
              <p className="text-[11px] md:text-xs uppercase tracking-[0.45em] text-white/60 mb-6 font-semibold">
                <E value={block.eyebrow} onEdit={onEdit} path={['eyebrow']} />
              </p>
            )}
            {(block.headline || block.subhead || onEdit) && (
              <h1 className="font-display font-extrabold text-[clamp(2.4rem,6vw,5rem)] leading-[0.98] tracking-tight">
                <E value={block.headline} onEdit={onEdit} path={['headline']} />
                {(block.subhead || onEdit) && (
                  <span className="block text-white/50 text-[clamp(1.35rem,3vw,2.4rem)] leading-[1.1] mt-2">
                    <E value={block.subhead} onEdit={onEdit} path={['subhead']} />
                  </span>
                )}
              </h1>
            )}
            {(block.subtext || onEdit) && (
              <p className="hidden md:block mt-7 text-lg text-white/75 max-w-xl leading-relaxed">
                <E value={block.subtext} onEdit={onEdit} path={['subtext']} multiline />
              </p>
            )}
          </div>
          <div className="flex justify-center md:justify-end">
            <PaidTrialFunnel
              studios={[trial.studio]}
              initialStudio={trial.studio.key}
              returnPath={trial.returnPath}
              resumePurchaseId={trial.resumePurchaseId}
              cancelled={trial.cancelled}
              hatchTerms={trial.hatchTerms}
              preview={trial.preview}
              page={trial.page || null}
            />
          </div>
        </div>
      </div>
    </section>
  )
}

// Hero — full-viewport opener. Backdrop (HeroBackdrop) with film grain
// and a bottom-weighted scrim so the type always carries. Content
// staggers in on load (CSS only). The primary CTA is passed down from
// the page (computed from the page's own funnel blocks) — the hero
// never invents a target. With a `trial` (TRIALFIRST.1) it renders
// HeroTrialFirst instead; without one this markup is unchanged.
export function HeroBlock({ block, onEdit, locationId, pageId, ctaHref, ctaLabel, ctaSecondaryHref, ctaSecondaryLabel, wordmark = '', trial = null }) {
  if (trial) {
    return <HeroTrialFirst block={block} onEdit={onEdit} locationId={locationId} pageId={pageId} wordmark={wordmark} trial={trial} />
  }
  const href = ctaHref || (onEdit ? '#book' : null)
  const label = ctaLabel || 'Book a free consult'
  // An off-site primary (the foundation checkout) gets rel=noopener.
  // Derived from the href rather than passed as a prop — the hero
  // already receives the target and nothing else needs to know.
  const external = /^https?:\/\//i.test(href || '')
  return (
    <section className="relative min-h-[92svh] flex flex-col overflow-hidden bg-black lp-grain">
      <HeroBackdrop block={block} wordmark={wordmark} scrim={HERO_SCRIM} />

      <HeroEditTools block={block} onEdit={onEdit} locationId={locationId} pageId={pageId} />

      <div className="relative z-10 flex-1 flex items-center justify-center px-6 pt-28 pb-16 md:pt-32">
        <div className="lp-hero-stagger max-w-6xl mx-auto text-center">
          {(block.eyebrow || onEdit) && (
            <p className="text-[11px] md:text-xs uppercase tracking-[0.45em] text-white/60 mb-6 font-semibold">
              <E value={block.eyebrow} onEdit={onEdit} path={['eyebrow']} />
            </p>
          )}
          {(block.headline || block.subhead || onEdit) && (
            <h1 className="font-display font-extrabold uppercase text-[clamp(2.25rem,6.5vw,5.5rem)] leading-[1.02] tracking-tight text-white">
              <E value={block.headline} onEdit={onEdit} path={['headline']} />
              {(block.subhead || onEdit) && (
                <span className="block mt-3 text-[clamp(1.05rem,2.2vw,1.8rem)] leading-[1.2] text-white/65">
                  <E value={block.subhead} onEdit={onEdit} path={['subhead']} />
                </span>
              )}
            </h1>
          )}
          {(block.subtext || onEdit) && (
            <p className="mt-7 text-base md:text-lg text-white/75 max-w-2xl mx-auto leading-relaxed">
              <E value={block.subtext} onEdit={onEdit} path={['subtext']} multiline />
            </p>
          )}
          {href && (
            <div className="mt-10 flex flex-wrap items-center justify-center gap-4">
              <a href={href} className="lp-btn" {...(external ? { rel: 'noopener' } : {})}>
                {label}
                <span className="lp-btn-arrow" aria-hidden="true">→</span>
              </a>
              {ctaSecondaryHref && (
                <a href={ctaSecondaryHref} className="lp-btn-ghost">
                  {ctaSecondaryLabel}
                  <span className="lp-btn-arrow" aria-hidden="true">→</span>
                </a>
              )}
            </div>
          )}
          {/* Scroll cue — decorative, fades under reduced motion. */}
          <div className="mt-12 flex justify-center" aria-hidden="true">
            <svg className="lp-cue w-5 h-5 text-white/50" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 5v14M19 12l-7 7-7-7" />
            </svg>
          </div>
        </div>
      </div>

      <div className="relative z-10">
        <HeroMarquee />
      </div>
    </section>
  )
}

export function BookingBlock({ block }) {
  return (
    <section id="book" className="scroll-mt-20 bg-black pt-20 pb-24 md:pt-28 md:pb-32">
      <div className="max-w-6xl mx-auto px-6">
        <Eyebrow>Your first step</Eyebrow>
        <div className="lp-reveal text-center mb-4">
          <h2 className="font-display font-extrabold uppercase text-3xl md:text-5xl tracking-tight text-white">
            Start here
          </h2>
        </div>
        {/* Trust row — generic on purpose: the widget itself names the
            session being booked, so these stay true for any slug. */}
        <ul className="lp-reveal lp-d1 flex flex-wrap justify-center gap-x-8 gap-y-2 mb-12 text-sm text-white/60">
          {['Takes under a minute', 'No commitment', 'All levels welcome'].map((t) => (
            <li key={t} className="flex items-center gap-2">
              <svg className="w-3.5 h-3.5 text-white/80" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M20 6L9 17l-5-5" />
              </svg>
              {t}
            </li>
          ))}
        </ul>
        <div className="lp-reveal lp-d2 flex justify-center">
          {block.slug ? (
            <div className="rounded-2xl ring-1 ring-white/15 shadow-[0_40px_120px_-40px_rgba(255,255,255,0.18)]">
              <BookingWidget slug={block.slug} />
            </div>
          ) : (
            <p className="text-white/50 text-sm">Booking form not configured.</p>
          )}
        </div>
        <p className="lp-reveal lp-d3 text-center text-xs text-white/45 mt-8">
          Prefer to talk to a human first? Just walk in — we&apos;d love to show you around.
        </p>
      </div>
    </section>
  )
}

export function EventBlock({ block }) {
  // Inline event signup — the full RaceSignupWidget for a chosen event,
  // rendered into the page. block.slug picks the event; unset shows a
  // gentle placeholder so the public page never has a broken section.
  return (
    <section id={`event-${block.slug || 'signup'}`} className="scroll-mt-20 bg-black pt-20 pb-24 md:pt-28 md:pb-32 border-t border-white/10">
      <div className="max-w-3xl mx-auto px-6">
        {block.title && (
          <h2 className="lp-reveal font-display font-extrabold uppercase text-3xl md:text-4xl tracking-tight text-white text-center mb-10">
            {block.title}
          </h2>
        )}
        <div className="lp-reveal lp-d1 flex justify-center">
          {block.slug ? (
            <div className="rounded-2xl ring-1 ring-white/15">
              <RaceSignupWidget slug={block.slug} />
            </div>
          ) : (
            <p className="text-white/50 text-sm">Event signup not configured.</p>
          )}
        </div>
      </div>
    </section>
  )
}

// TRIALFIRST.1 — the soft path. With the paid trial's card in the hero,
// this section is no longer a second offer: it is the quiet "not ready
// yet" strip near the footer. Pale, no watermark, no offer panel and no
// funnel button whatever the block's offer/second_path say; just the
// heading, subtext and the capture form in its light tone. Still
// anchored at #waitlist so every secondary CTA resolves.
function LeadFormCompact({ block, onEdit, publicPath, page, locationName }) {
  return (
    <section id="waitlist" className="scroll-mt-20 bg-lp-pale text-black py-16 md:py-20 border-t border-black/10">
      <div className="max-w-6xl mx-auto px-6 grid md:grid-cols-[1fr_1.2fr] gap-10 items-center">
        <div>
          {(block.heading || onEdit) && (
            <h2 className="lp-reveal font-display font-extrabold text-2xl md:text-3xl tracking-tight mb-3">
              <E value={block.heading} onEdit={onEdit} path={['heading']} />
            </h2>
          )}
          {(block.subtext || onEdit) && (
            <p className="lp-reveal lp-d1 text-black/65 leading-relaxed max-w-md">
              <E value={block.subtext} onEdit={onEdit} path={['subtext']} multiline />
            </p>
          )}
        </div>
        <div className="lp-reveal lp-d2">
          <WaitlistWidget
            publicPath={publicPath}
            page={page}
            buttonLabel={block.button_label}
            successMessage={block.success_message}
            consentLabel={block.consent_label}
            brandName={locationName}
            tone="light"
          />
        </div>
      </div>
    </section>
  )
}

export function LeadFormBlock({ block, onEdit, publicPath, page = null, ctaSecondaryHref, ctaSecondaryLabel, wordmark = '', locationName = '', compact = false }) {
  if (compact) {
    return <LeadFormCompact block={block} onEdit={onEdit} publicPath={publicPath} page={page} locationName={locationName} />
  }
  // offerOf() is the one place that decides whether there is an offer
  // to show; a malformed group returns null and we render exactly
  // what this section rendered before the group existed.
  const offer = offerOf(block)
  const eyebrow = offer ? (offer.section_eyebrow || 'Two ways in') : 'Join us'
  // HATCH-OPEN.1 — the panel beside the offer is a button to the class
  // funnel when the operator asked for it AND pageCtas resolved that
  // path (it only does so while the funnel is shown on this page). One
  // decision, made once in pageCtas: the hero's ghost button and this
  // panel can never point at different places.
  const funnelLink = offer && block.second_path === 'class_funnel' && ctaSecondaryHref === '#start'
    ? { href: ctaSecondaryHref, label: ctaSecondaryLabel || 'Book a class' }
    : null
  return (
    <section id="waitlist" className="scroll-mt-20 relative bg-black text-white py-24 md:py-32 border-t border-white/10 overflow-hidden">
      {/* Faint outlined watermark drifting behind the form — depth
          without noise. */}
      <div className="absolute inset-y-0 -right-10 hidden lg:flex items-center pointer-events-none" aria-hidden="true">
        <span className="lp-outline font-display font-extrabold leading-none text-[13rem]">{wordmark}</span>
      </div>

      {offer ? (
        <div className="relative max-w-6xl mx-auto px-6">
          <Eyebrow>{eyebrow}</Eyebrow>
          {(offer.section_heading || onEdit) && (
            <h2 className="lp-reveal whitespace-pre-line font-display font-extrabold uppercase text-3xl md:text-5xl leading-[1.04] tracking-tight mb-12 md:mb-16 max-w-2xl">
              <E value={offer.section_heading} onEdit={onEdit} path={['offer', 'section_heading']} multiline />
            </h2>
          )}
          <div className="grid lg:grid-cols-[1.25fr_1fr] gap-6 lg:gap-8 items-stretch">
            <OfferPanel offer={offer} onEdit={onEdit} />
            <div className="lp-reveal lp-d2 rounded-2xl border border-white/12 p-8 md:p-10 flex flex-col">
              {(block.heading || onEdit) && (
                <h3 className="font-display font-extrabold uppercase text-xl md:text-2xl tracking-tight mb-3">
                  <E value={block.heading} onEdit={onEdit} path={['heading']} />
                </h3>
              )}
              {(block.subtext || onEdit) && (
                <p className="text-white/60 leading-relaxed text-sm md:text-base mb-7">
                  <E value={block.subtext} onEdit={onEdit} path={['subtext']} multiline />
                </p>
              )}
              <div className="mt-auto">
                {funnelLink ? (
                  <a href={funnelLink.href} className="lp-btn">
                    {funnelLink.label}
                    <span className="lp-btn-arrow" aria-hidden="true">→</span>
                  </a>
                ) : (
                  <WaitlistWidget
                    publicPath={publicPath}
                    page={page}
                    buttonLabel={block.button_label}
                    successMessage={block.success_message}
                    consentLabel={block.consent_label}
                    brandName={locationName}
                  />
                )}
              </div>
            </div>
          </div>
        </div>
      ) : (
        <div className="relative max-w-6xl mx-auto px-6 grid lg:grid-cols-2 gap-12 lg:gap-20 items-center">
          <div>
            <Eyebrow>{eyebrow}</Eyebrow>
            {(block.heading || onEdit) && (
              <h2 className="lp-reveal font-display font-extrabold uppercase text-3xl md:text-5xl leading-[1.04] tracking-tight mb-5">
                <E value={block.heading} onEdit={onEdit} path={['heading']} />
              </h2>
            )}
            {(block.subtext || onEdit) && (
              <p className="lp-reveal lp-d1 text-white/70 leading-relaxed max-w-md text-base md:text-lg">
                <E value={block.subtext} onEdit={onEdit} path={['subtext']} multiline />
              </p>
            )}
          </div>
          <div className="lp-reveal lp-d2">
            <div className="lp-card-glow rounded-2xl p-6 md:p-8">
              <WaitlistWidget
                publicPath={publicPath}
                page={page}
                buttonLabel={block.button_label}
                successMessage={block.success_message}
                consentLabel={block.consent_label}
                brandName={locationName}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  )
}

export function ClassFunnelBlock({ block, onEdit, publicPath, locationName = '' }) {
  return (
    <section id="start" className="scroll-mt-20 relative min-h-[80svh] flex flex-col overflow-hidden bg-black text-white lp-grain border-t border-white/10">
      <div
        className="absolute inset-0 pointer-events-none"
        aria-hidden="true"
        style={{ background: 'linear-gradient(180deg, rgba(0,0,0,0.6) 0%, rgba(0,0,0,0.5) 45%, rgba(0,0,0,0.85) 100%)' }}
      />
      <div className="relative z-10 flex-1 flex items-center justify-center px-5 py-20">
        {onEdit ? (
          <div className="w-full max-w-lg rounded-3xl border border-white/12 bg-black/45 backdrop-blur-xl px-6 py-8 text-center">
            <div className="font-display font-extrabold uppercase text-2xl mb-2">{block.heading || 'Glofox Class Booking Funnel'}</div>
            <p className="text-white/60 text-sm">
              {classFunnelShownOnLanding(block)
                ? 'Live class-booking funnel — shown to visitors on the published page. Edit copy and the consult upsell in the panel.'
                : 'Class-booking funnel — hidden on this page, shown on its own booking page. Edit copy and the timetable in the panel.'}
            </p>
          </div>
        ) : (
          <ClassFunnel
            publicPath={publicPath}
            locationName={locationName}
            consultSlug={block.consult_slug}
            heading={block.heading}
            subhead={block.subhead}
            consentLabel={block.consent_label}
            classDoneTitle={block.class_done_title}
            classDoneBody={block.class_done_body}
            consultDoneTitle={block.consult_done_title}
            consultDoneBody={block.consult_done_body}
          />
        )}
      </div>
    </section>
  )
}

// PAIDTRIAL.1 — editor stub for the paid trial block. The live card is
// PaidTrialFunnel, rendered by the (public)/[slug] route (offer type paid_trial).
export function PaidTrialBlock({ block }) {
  const price = Number(block.price_cents) > 0 ? `€${(Number(block.price_cents) / 100).toFixed(Number(block.price_cents) % 100 ? 2 : 0)}` : 'no price'
  const ready = Boolean(block.membership_id && block.plan_code)
  return (
    <section className="relative bg-black text-white border-t border-white/10 py-20 px-5 flex items-center justify-center">
      <div className="w-full max-w-lg rounded-3xl border border-white/12 bg-black/45 px-6 py-8 text-center">
        <div className="font-display font-extrabold uppercase text-2xl mb-2">{block.heading || 'Paid trial'}</div>
        <p className="text-white/60 text-sm">
          Shown in this page&apos;s hero and at /trial for {price}. {ready ? 'Glofox product set.' : 'No Glofox product set yet: the page sells nothing until it is.'} Edit the copy, the price and the product in the panel.
        </p>
      </div>
    </section>
  )
}

export function CorpPromoStubBlock({ block }) {
  return (
    <section className="relative bg-black text-white border-t border-white/10 py-20 px-5 flex items-center justify-center">
      <div className="w-full max-w-lg rounded-3xl border border-white/12 bg-black/45 px-6 py-8 text-center">
        <div className="font-display font-extrabold uppercase text-2xl mb-2">{block.heading || 'Corporate promo'}</div>
        <p className="text-white/60 text-sm">
          Shown at /corp{block.promo_key ? ` for ${block.promo_key}` : ''}. Edit the words in the panel; the credits and their expiry are fixed per promo.
        </p>
      </div>
    </section>
  )
}

export function PillarsBlock({ block, onEdit, locationId, pageId, wordmark = '' }) {
  const items = Array.isArray(block.items) ? block.items.slice(0, 3) : []
  if (items.length === 0 && !onEdit) return null
  return (
    <section className="bg-lp-pale text-black py-14 md:py-28">
      <div className="max-w-6xl mx-auto px-6">
        <Eyebrow dark={false}>{wordmark ? `Why ${wordmark}` : 'Why us'}</Eyebrow>
        <div className="grid md:grid-cols-3 gap-3 md:gap-6">
          {items.map((p, i) => (
            <Pillar
              key={i}
              number={p.number || ''}
              title={p.title || ''}
              body={p.body || ''}
              photoUrl={p.photo_url || null}
              onEdit={onEdit}
              locationId={locationId} pageId={pageId}
              itemIndex={i}
              delayClass={i === 1 ? 'lp-d1' : i === 2 ? 'lp-d2' : ''}
            />
          ))}
        </div>
      </div>
    </section>
  )
}

export function GalleryBlock({ block, onEdit, locationId, pageId }) {
  const items = Array.isArray(block.items) ? block.items : []
  if (items.length === 0 && !onEdit) return null
  return (
    <section className="bg-black py-24 md:py-32 border-t border-white/10">
      <div className="max-w-6xl mx-auto px-6">
        {(block.title || onEdit) && (
          <div className="lp-reveal flex items-center gap-4 mb-10 md:mb-14">
            <span className="h-px w-10 bg-white/30" aria-hidden="true" />
            <p className="text-[11px] uppercase tracking-[0.35em] font-semibold text-white/55">
              <E value={block.title} onEdit={onEdit} path={['title']} />
            </p>
          </div>
        )}
        <div className="lp-reveal lp-d1 lp-mosaic grid grid-cols-2 md:grid-cols-4 gap-2 md:gap-3">
          {items.map((g, i) => (
            <figure key={i} className="relative aspect-square overflow-hidden bg-white/5 group rounded-lg">
              {onEdit ? (
                <EditableImage
                  src={g.url}
                  alt={g.alt || ''}
                  kind="image"
                  locationId={locationId} pageId={pageId}
                  className="absolute inset-0"
                  onChange={(url) => {
                    // null = remove this item; otherwise swap.
                    if (url === null) {
                      const next = items.filter((_, j) => j !== i)
                      onEdit(['items'], next)
                    } else {
                      onEdit(['items', i, 'url'], url)
                    }
                  }}
                />
              ) : (

                <img
                  {...landingImageProps(g.url, { sizes: '(min-width: 768px) 25vw, 50vw', minWidth: 256, maxWidth: 1080 })}
                  alt={g.alt || ''}
                  className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.06]"
                  loading="lazy"
                  decoding="async"
                />
              )}
              {g.caption && (
                <figcaption className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 to-transparent p-3 text-xs text-white/90 z-20 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                  {g.caption}
                </figcaption>
              )}
            </figure>
          ))}
          {onEdit && items.length < 24 && (
            // "Add photo" tile — sits at the end of the grid.
            // EditableImage with empty src renders the dashed
            // placeholder; on upload we append to items via the
            // setByPath route on the parent (path = ['items']
            // with the full new array).
            <figure className="relative aspect-square overflow-hidden bg-white/5 rounded-lg">
              <EditableImage
                src=""
                kind="image"
                locationId={locationId} pageId={pageId}
                className="absolute inset-0"
                emptyLabel="+ Add photo"
                onChange={(url) => {
                  if (!url) return
                  const next = [...items, { url, alt: '', caption: '' }]
                  onEdit(['items'], next)
                }}
              />
            </figure>
          )}
        </div>
      </div>
    </section>
  )
}

export function EmbedBlock({ block, onEdit }) {
  const embed = parseEmbed(block.url)
  // In edit mode, keep the block visible even when the URL hasn't
  // been pasted yet (or is invalid) so the operator can still edit
  // the title / caption from the iframe and isn't fighting an
  // invisible section.
  if (!embed && !onEdit) return null
  return (
    <section className="bg-black py-24 md:py-32 border-t border-white/10">
      <div className="max-w-4xl mx-auto px-6">
        {(block.title || onEdit) && (
          <div className="lp-reveal flex items-center gap-4 mb-10">
            <span className="h-px w-10 bg-white/30" aria-hidden="true" />
            <p className="text-[11px] uppercase tracking-[0.35em] font-semibold text-white/55">
              <E value={block.title} onEdit={onEdit} path={['title']} />
            </p>
          </div>
        )}
        {/* 16:9 wrapper for YouTube; Instagram uses a taller portrait
            aspect for reels — we let IG decide its own height inside
            its own iframe. */}
        {embed && (
          <div
            className={
              embed.provider === 'instagram'
                ? 'lp-reveal lp-d1 relative w-full max-w-md mx-auto rounded-2xl overflow-hidden ring-1 ring-white/15'
                : 'lp-reveal lp-d1 relative w-full aspect-video bg-white/5 rounded-2xl overflow-hidden ring-1 ring-white/15'
            }
            style={embed.provider === 'instagram' ? { minHeight: '600px' } : undefined}
          >
            <iframe
              src={embed.embedUrl}
              title={block.title || 'Embedded video'}
              className="absolute inset-0 w-full h-full"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
            />
          </div>
        )}
        {(block.caption || onEdit) && (
          <p className="lp-reveal lp-d2 text-center text-sm text-white/60 mt-5">
            <E value={block.caption} onEdit={onEdit} path={['caption']} />
          </p>
        )}
        {!embed && onEdit && (
          // Placeholder shown only in edit mode when no valid URL
          // is set — keeps the section interactive while the
          // operator pastes a YouTube / Instagram link in the form.
          <div className="aspect-video w-full bg-white/5 border border-dashed border-white/20 rounded-2xl flex items-center justify-center text-sm text-white/40 mt-2">
            Paste a YouTube or Instagram URL on the left to embed
          </div>
        )}
      </div>
    </section>
  )
}

export function StatsBlock({ block, onEdit }) {
  const items = Array.isArray(block.items) ? block.items.slice(0, 3) : []
  if (items.length === 0 && !onEdit) return null
  return (
    <section className="bg-lp-pale text-black py-20 md:py-28">
      <div className="max-w-6xl mx-auto px-6">
        <div className="grid md:grid-cols-3 text-center md:divide-x md:divide-black/10">
          {items.map((s, i) => (
            <Stat
              key={i}
              number={s.number || ''}
              label={s.label || ''}
              onEdit={onEdit}
              itemIndex={i}
              delayClass={i === 1 ? 'lp-d1' : i === 2 ? 'lp-d2' : ''}
            />
          ))}
        </div>
      </div>
    </section>
  )
}

export function TestimonialBlock({ block, onEdit }) {
  if (!block.quote && !block.author && !onEdit) return null
  // Long pasted reviews must read as editorial, not a wall — scale the
  // type down past ~280 chars. Pure function of the data, server-safe.
  const quoteLen = (block.quote || '').length
  const quoteCls = quoteLen > 280
    ? 'text-base md:text-lg leading-relaxed text-white/80'
    : 'text-2xl md:text-[2rem] leading-snug font-medium text-white/90'
  return (
    <section className="relative bg-black text-white py-24 md:py-32 border-t border-white/10 overflow-hidden">
      <div className="relative max-w-6xl mx-auto px-6">
        <blockquote className="lp-reveal max-w-3xl mx-auto text-center">
          <div className="text-white tracking-[0.3em] text-sm mb-8" aria-label="5 out of 5 stars">
            ★★★★★
          </div>
          {(block.quote || onEdit) && (
            <p className={quoteCls}>
              {onEdit
                ? <E value={block.quote} onEdit={onEdit} path={['quote']} multiline />
                : <>&ldquo;{block.quote}&rdquo;</>
              }
            </p>
          )}
          {(block.author || onEdit) && (
            <footer className="mt-8 flex items-center justify-center gap-4">
              <span className="h-px w-8 bg-white/25" aria-hidden="true" />
              <span className="text-xs uppercase tracking-[0.3em] text-white/60 font-semibold">
                <E value={block.author} onEdit={onEdit} path={['author']} />
              </span>
              <span className="h-px w-8 bg-white/25" aria-hidden="true" />
            </footer>
          )}
        </blockquote>
      </div>
    </section>
  )
}

// Reviews — continuous CSS marquee of Google reviews. Data is passed down
// from the page (reviewsData = { reviews }); the renderer does no fetching,
// so it stays pure + server-safe. Edit mode has no live reviewsData — show
// a placeholder so the operator sees where it lands. The "4.9 ★ · N Google
// reviews" aggregate header was removed with the Google Business Profile
// sync (mig 410) — reviews are populated manually now.
export function ReviewsBlock({ block, onEdit, reviewsData }) {
  const minRating = Number.isFinite(block.min_rating) ? block.min_rating : 4
  const all = reviewsData?.reviews || []
  const visible = filterVisibleReviews(all, minRating)

  if (visible.length === 0) {
    if (!onEdit) return null
    return (
      <section className="bg-lp-pale text-black py-20 md:py-28">
        <div className="max-w-6xl mx-auto px-6 text-center text-black/45 text-sm border border-dashed border-black/20 rounded py-10">
          Google reviews appear here on the live page once reviews have been
          added for this location.
        </div>
      </section>
    )
  }

  const duration = marqueeDurationSeconds(block.speed, visible.length)
  const track = [...visible, ...visible]

  return (
    <section className="bg-lp-pale text-black py-20 md:py-28 overflow-hidden">
      <div className="max-w-6xl mx-auto px-6">
        {block.title && (
          <div className="lp-reveal text-center mb-12">
            <h2 className="font-display font-extrabold uppercase text-3xl md:text-4xl tracking-tight">{block.title}</h2>
          </div>
        )}
      </div>
      <div className="reviews-marquee-viewport relative lp-reveal lp-d1">
        <div
          className="reviews-marquee-track gap-4 px-2"
          style={{ animationDuration: `${duration}s` }}
        >
          {track.map((r, i) => (
            <ReviewCard key={`${r.id || r.google_review_id || i}-${i}`} review={r} />
          ))}
        </div>
        <div className="pointer-events-none absolute inset-y-0 left-0 w-20 bg-gradient-to-r from-lp-pale to-transparent" aria-hidden="true" />
        <div className="pointer-events-none absolute inset-y-0 right-0 w-20 bg-gradient-to-l from-lp-pale to-transparent" aria-hidden="true" />
      </div>
    </section>
  )
}

// Video testimonials — up to 3 portrait clips. The pure renderer draws
// the section + (editable) heading; the interactive poster→tap-to-play
// tiles live in the VideoTestimonials client island so first paint
// ships zero video bytes. Hidden on the public page when no clip has a
// video_url; in edit mode it stays visible with a hint so the operator
// can find the section + edit the heading.
export function VideoTestimonialsBlock({ block, onEdit, tone = 'dark' }) {
  const clips = (Array.isArray(block.items) ? block.items : []).filter((it) => it && it.video_url).slice(0, 3)
  if (clips.length === 0 && !onEdit) return null
  const light = tone === 'light'
  return (
    <section className={light ? 'bg-lp-pale text-black py-20 md:py-28' : 'bg-black text-white py-24 md:py-32 border-t border-white/10'}>
      <div className="max-w-6xl mx-auto px-6">
        {(block.title || onEdit) && (
          <h2 className="lp-reveal font-display font-extrabold uppercase text-3xl md:text-4xl tracking-tight text-center mb-12">
            <E value={block.title} onEdit={onEdit} path={['title']} />
          </h2>
        )}
        {clips.length > 0 ? (
          <div className="lp-reveal lp-d1">
            <VideoTestimonials items={clips} />
          </div>
        ) : onEdit ? (
          <div className={`max-w-md mx-auto text-center text-sm border border-dashed rounded py-10 ${light ? 'text-black/45 border-black/20' : 'text-white/40 border-white/20'}`}>
            Add up to 3 portrait videos in the &ldquo;Video testimonials&rdquo; panel on the left.
          </div>
        ) : null}
      </div>
    </section>
  )
}

function ReviewCard({ review }) {
  const stars = '★★★★★'.slice(0, Math.max(0, Math.min(5, review.rating || 0)))
  return (
    <figure className="w-80 shrink-0 bg-white border border-black/10 rounded p-6">
      <div className="text-amber-400 text-sm tracking-[0.18em]" aria-label={`${review.rating} out of 5`}>{stars}</div>
      <blockquote className="mt-4 text-sm leading-relaxed text-black/80 line-clamp-5">
        {review.comment}
      </blockquote>
      <figcaption className="mt-5 flex items-center gap-2.5 text-xs text-black/55">
        {review.author_photo_url ? (

          <img src={landingImageUrl(review.author_photo_url, 96)} alt="" className="w-7 h-7 rounded-full object-cover" loading="lazy" decoding="async" />
        ) : null}
        <span className="text-black font-medium">{review.author_name || 'Google user'}</span>
        <span className="ml-auto inline-flex items-center gap-1 text-black/60">
          <span className="text-[#4285F4] font-bold">G</span> Google
        </span>
      </figcaption>
    </figure>
  )
}

// MOBILEFUNNEL.1 — below `md` a pillar is a compact row: a 72px square photo
// beside the number, title and text (three tall photo cards were ~2,200px on
// a phone). From `md` the card as before: the 3:4 photo over the words.
function Pillar({ number, title, body, photoUrl, onEdit, locationId, pageId, itemIndex, delayClass = '' }) {
  // Show the photo region if there IS a photo OR we're in edit mode
  // (so the operator has somewhere to drop one).
  const showPhotoRegion = !!photoUrl || !!onEdit
  return (
    <div data-pillar="" className={`lp-reveal ${delayClass} group bg-white border border-black/10 rounded p-4 md:p-7 flex items-start gap-4 md:block`}>
      {showPhotoRegion && (
        <div className="shrink-0 w-[72px] h-[72px] md:w-auto md:h-auto md:aspect-[3/4] overflow-hidden bg-black/5 relative rounded-xl">
          {onEdit ? (
            <EditableImage
              src={photoUrl || ''}
              kind="image"
              locationId={locationId} pageId={pageId}
              onChange={(url) => onEdit(['items', itemIndex, 'photo_url'], url)}
              emptyLabel="Add pillar photo"
              className="absolute inset-0"
            />
          ) : (

            <img
              {...landingImageProps(photoUrl, { sizes: '(min-width: 1280px) 380px, (min-width: 768px) 33vw, 72px', minWidth: 128, maxWidth: 828 })}
              alt=""
              className="w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-[1.05]"
              loading="lazy"
              decoding="async"
            />
          )}
        </div>
      )}
      <div className="min-w-0 flex-1">
        <div className="md:mt-6 flex items-baseline gap-4">
          <span className="font-display font-extrabold text-xl md:text-3xl text-black/20 tracking-wide">
            <E value={number} onEdit={onEdit} path={['items', itemIndex, 'number']} />
          </span>
          <span className="h-px flex-1 bg-black/10" aria-hidden="true" />
        </div>
        <h3 className="mt-1 md:mt-3 font-display font-extrabold uppercase text-base md:text-[1.3rem] leading-snug tracking-wide">
          <E value={title} onEdit={onEdit} path={['items', itemIndex, 'title']} />
        </h3>
        <p className="mt-1 md:mt-3 text-sm md:text-base text-black/65 leading-relaxed">
          <E value={body} onEdit={onEdit} path={['items', itemIndex, 'body']} multiline />
        </p>
      </div>
    </div>
  )
}

function Stat({ number, label, onEdit, itemIndex, delayClass = '' }) {
  return (
    <div className={`lp-reveal ${delayClass} px-6 py-8 md:py-4`}>
      <div className="font-display font-extrabold text-[clamp(3rem,6.5vw,5rem)] leading-none tracking-tight">
        {onEdit ? (
          <E value={number} onEdit={onEdit} path={['items', itemIndex, 'number']} />
        ) : (
          <CountUp value={number} />
        )}
      </div>
      <div className="mt-3 text-xs uppercase tracking-[0.3em] text-black/55 font-semibold">
        <E value={label} onEdit={onEdit} path={['items', itemIndex, 'label']} />
      </div>
    </div>
  )
}

// Site chrome — top nav (logo or wordmark) + footer. Same components
// in both public + edit-mode renders so the two never drift.
//
// Public pages pass `sticky` (fixed glass bar) + a CTA computed from
// the page's own funnel blocks, so the conversion action is visible at
// every scroll position. The edit-mode preview keeps the absolute
// header (no fixed bar fighting the editor's own toolbars) and its
// click-to-change logo affordance.
export function SiteHeader({
  logoUrl,
  logoAlt = '',
  // W1.S1b — the no-logo fallback is the brand's wordmark text (short name),
  // never a literal gym; blank renders no text.
  wordmark = '',
  logoWidthPx = 200,
  onChangeLogo = null,
  locationId = null,
  pageId = null,
  sticky = false,
  ctaHref = null,
  ctaLabel = 'Book a free consult',
  ctaLabelShort = '',
  eventsHref = null,
}) {
  // HEROHEADER.1 — the logo is capped at 48px tall as well as 170px wide: a
  // landscape logo file at 150px wide stood 84px tall and pushed the bar to
  // 117px, under which the hero's top padding (80 / 112px) left the top of
  // the coach video hidden behind it. HEROHEADER.2: the bar itself stays the
  // black glass it always was on every page tone (Richard's call, 31 Oct
  // 2026: a white bar was tried on /50plus and reverted the same evening).
  // The header is the tightest surface on the page — logo + Events +
  // button in one row, ~167px left for the button at 375px. A long
  // CTA overflows and gets clipped by the sticky bar, with no
  // horizontal scroll to reveal it. Falls back to the full label, so
  // every page without a short label renders exactly as before.
  const headerCtaLabel = (ctaLabelShort && ctaLabelShort.trim()) || ctaLabel
  // MOBILEFUNNEL.1 — below `lg` the bar is slim (~56px: py-2 and the logo
  // capped at 36px tall) and, when sticky, slides away while the visitor
  // scrolls down and back while they scroll up (HeaderAutoHide sets
  // data-hidden; the classes act only below `lg`, and a focused link inside
  // brings it back). From `lg` it is the bar it always was.
  return (
    <header
      className={
        sticky
          ? 'fixed inset-x-0 top-0 z-40 bg-black/55 backdrop-blur-md border-b border-white/10 transition-transform duration-300 motion-reduce:transition-none max-lg:data-[hidden=true]:-translate-y-full max-lg:data-[hidden=true]:focus-within:translate-y-0'
          : 'absolute inset-x-0 top-0 z-20'
      }
    >
      {sticky && <HeaderAutoHide />}
      <div className="max-w-6xl mx-auto px-6 py-2 lg:py-4 flex items-center justify-between gap-4">
        {onChangeLogo ? (
          <EditableLogo
            logoUrl={logoUrl}
            logoAlt={logoAlt}
            logoWidthPx={logoWidthPx}
            locationId={locationId} pageId={pageId}
            onChange={onChangeLogo}
          />
        ) : logoUrl ? (

          <img
            src={logoUrl}
            alt={logoAlt}
            style={{ maxWidth: `${Math.min(logoWidthPx, 170)}px`, maxHeight: '48px', width: 'auto', height: 'auto' }}
            className="object-contain max-lg:!max-h-9"
            decoding="async"
          />
        ) : (
          <div className="font-display font-extrabold text-2xl tracking-widest text-white">{wordmark}</div>
        )}
        {/* HEADER-FIT.1 — this row is the tightest surface on the site.
            At 375px the logo leaves it ~185px, and with Events present
            the button had only ~122px against real labels needing
            155-186px: "Claim 3 free classes" ran 82px off-screen on
            Stillorgan and "Join the waitlist" 55px on Hatch, both
            since launch. It failed SILENTLY — the sticky bar clips the
            overflow and the page never scrolls sideways, so a
            half-eaten button just looks like a button.

            Three changes, smallest first: Events steps aside below
            420px (it is one tap away in the footer, the CTA is not),
            the button loses some padding there, and it may now SHRINK
            and ellipsize rather than run off the edge — so an
            over-long label degrades visibly instead of disappearing. */}
        <div className="flex items-center gap-4 min-w-0">
          {eventsHref && (
            <Link href={eventsHref} className="hidden min-[420px]:inline-block text-white/80 hover:text-white transition-colors text-sm font-medium shrink-0">Events</Link>
          )}
          {sticky && ctaHref && (
            <a href={ctaHref} className="lp-btn !px-3.5 min-[420px]:!px-5 !py-2.5 !text-sm min-w-0 max-w-full">
              <span className="truncate">{headerCtaLabel}</span>
              <span className="lp-btn-arrow hidden sm:inline" aria-hidden="true">→</span>
            </a>
          )}
        </div>
      </div>
    </header>
  )
}

// EditableLogo — iframe-only affordance for swapping/removing the
// site logo. Lives here (in the same file as SiteHeader) because
// it's intimately tied to the logo's specific layout — width-driven
// sizing with auto height, object-contain (NOT object-cover so the
// logo isn't cropped).
function EditableLogo({ logoUrl, logoAlt, logoWidthPx, locationId, pageId, onChange }) {
  return (
    <LogoSwapper
      src={logoUrl}
      alt={logoAlt}
      widthPx={logoWidthPx}
      locationId={locationId} pageId={pageId}
      onChange={onChange}
    />
  )
}

// W1.S1b — the footer names the ORGANISATION: `brand` (its customer brand),
// `studios` (its live studio pages, [{ name, href }]) and `legalName` (the
// copyright holder) come from resolveOrgChrome (host-brand.js) on the page.
// Each part hides when blank, so no tenant's footer can name another gym.
export function SiteFooter({ ctaHref = '#book', ctaLabel = 'Book a free consult', brand = '', studios = [], legalName = '' }) {
  const studioLinks = Array.isArray(studios) ? studios.filter((s) => s && s.name && s.href) : []
  const holder = legalName || brand
  return (
    <footer className="relative bg-black text-white border-t border-white/10 overflow-hidden">
      {/* Closing conversion moment — the last thing every visitor sees
          is the brand promise and one more way in. */}
      <div className="max-w-6xl mx-auto px-6 pt-20 pb-14 md:pt-28 md:pb-20">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-8 pb-14 md:pb-20 border-b border-white/10">
          <h2 className="font-display font-extrabold uppercase text-[clamp(1.9rem,5vw,4rem)] leading-[1.05] tracking-tight max-w-3xl">
            Ready when
            <br />
            you are.
          </h2>
          <a href={ctaHref} className="lp-btn shrink-0">
            {ctaLabel}
            <span className="lp-btn-arrow" aria-hidden="true">→</span>
          </a>
        </div>

        <div className="grid md:grid-cols-3 gap-10 text-sm pt-14">
          <div>
            {brand && <div className="font-display font-extrabold text-xl tracking-widest uppercase mb-4">{brand}</div>}
            <p className="text-white/55 leading-relaxed max-w-xs">
              Coach-led strength &amp; conditioning. Built for racing.
              We train as one.
            </p>
          </div>
          {studioLinks.length > 0 ? (
            <div>
              <div className="text-[11px] uppercase tracking-[0.3em] text-white/45 font-semibold mb-4">Studios</div>
              <p className="leading-loose">
                {studioLinks.map((studio, i) => (
                  <Fragment key={studio.href}>
                    {i > 0 && <br />}
                    <Link href={studio.href} className="text-white/80 hover:text-white transition-colors">
                      {studio.name}
                    </Link>
                  </Fragment>
                ))}
              </p>
            </div>
          ) : (
            <div aria-hidden="true" />
          )}
          <div>
            <div className="text-[11px] uppercase tracking-[0.3em] text-white/45 font-semibold mb-4">Get in touch</div>
            <p className="leading-loose">
              <a href={ctaHref} className="text-white/80 hover:text-white transition-colors">{ctaLabel}</a>
              <br />
              <a
                href="https://instagram.com/un1tdublin"
                target="_blank"
                rel="noreferrer"
                className="text-white/80 hover:text-white transition-colors"
              >
                @un1tdublin on Instagram
              </a>
            </p>
          </div>
        </div>
      </div>

      <div className="border-t border-white/10">
        <div className="max-w-6xl mx-auto px-6 py-6 flex flex-wrap items-center justify-between gap-4 text-xs text-white/45">
          <span>© {new Date().getFullYear()}{holder ? ` ${holder}` : ''}. All rights reserved.</span>
          <span className="flex items-center gap-6">
            <Link href="/privacy" className="hover:text-white/80 transition-colors">Privacy</Link>
            <Link href="/login" className="hover:text-white/80 transition-colors">Member &amp; staff login</Link>
          </span>
        </div>
      </div>
    </footer>
  )
}
