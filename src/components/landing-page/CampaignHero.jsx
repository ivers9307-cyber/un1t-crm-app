'use client'

// CampaignHero — FIFTYPLUS.1: the top of a campaign page (/50plus). The coach
// video with the eyebrow, heading and sub-copy over its lower edge, and the
// booking card as `children`: stacked on a phone (video, then card), two
// columns from `lg` (video left, card right; brainstorm direction C1).
//
// HEROVIDEO.1 — two operator choices off the block (campaignFunnelCopy):
//   videoFocus   'top' | 'center' | 'bottom': which edge of the clip the box
//                keeps when it crops (object-position). A talking coach has
//                their face at the top, so 'top' is the default; 'center' was
//                the old behaviour and cut the top of the frame off.
//   soundDefault 'on' | 'muted': whether the clip ASKS to start with sound.
//                Every browser refuses sound before a gesture on the page
//                (iOS always; Chrome unless the site has engagement), and the
//                `autoplay` attribute fails silently, so with 'on' the hero
//                calls play() itself after mount. HEROHEADER.1: a browser can
//                ANSWER play() and still not advance (seen live: paused false,
//                currentTime pinned near 0, the button saying Sound on over a
//                silent frame), so the promise is not the proof; the clip is
//                judged on its currentTime moving within PLAYBACK_CHECK_MS. A
//                refusal or a stall falls back to muted autoplay with the Tap
//                for sound button, and the first gesture anywhere on the page
//                (a tap, a key) then unmutes it, unless the visitor muted it
//                themselves with the button. So "sound on" means "with sound
//                as soon as the browser lets us", and the clip should still
//                carry burned-in captions.
// No video: the poster alone; neither: the words on black.
//
// PAGES.1 — `renderText(path, value)` (optional) renders the eyebrow,
// heading and sub-copy instead of the plain words: the editor's preview
// passes EditableText through it (path ['eyebrow'] | ['heading'] |
// ['subhead']). Without it the hero renders exactly as before.
//
// HEROVIDEO.2 — the coach clips are shot portrait, so the box leans that way:
// 1.3fr against the card's 1fr (was 1.6fr), 640px tall from lg (was 560px),
// 5:4 on a tablet (was 16:10), 4:5 on a phone as before. A portrait clip
// loses less of itself to object-cover; the booking card gains width.
//
// MOBILEFUNNEL.1 — below `sm` (a phone) the media box is about half the old
// 4:5 height (min 240px instead of ~430px at 375px wide), so the card's day
// row and first class times are on the first screen. The words sit in the
// box's flow there (flex column, bottom-aligned), so a long heading grows the
// box instead of being clipped; from `sm` they overlay the bottom edge and
// every ratio is as before. The top padding follows the slimmer phone header.
//
// FUNNELPREVIEW.1 — the words carry their own scrim (HERO_WORDS_SCRIM_CLS):
// a flat black at HERO_SCRIM_ALPHA behind every line, fading out over the
// block's top padding (HERO_SCRIM_FADE), at every width. The footage has an
// Instagram handle and captions burned in, and which part of the clip the box
// shows changes with its ratio, so at one width or another they landed under
// the heading or the sub-copy (the handle under the heading at 667px, under
// the sub-copy at 375px, a caption under the heading on desktop), where the
// old whole-box gradient was down to about a third black. The words no longer
// depend on what is behind them: over pure white footage the weakest line
// (the eyebrow, white at 75%) is still above 7:1 (CampaignHero.test.jsx works
// it out). The scrim REPLACES that whole-box gradient: stacked, the two left
// a phone's box close to solid black; alone, the clip shows clear above the
// words and faintly through them. No size, position or height changes: the
// phone box is exactly as tall as before, and the fade zone is the top
// padding the phone already had (from `sm` the top padding grows from 2rem
// to 4rem, upwards, so the words do not move).
//
// TRIALTOP.1 — `offerLine` ("€39 for 14 days") under the heading, and `cta`
// ({ href, label }) a button to the card, below `lg` only: beside the card on
// a wide screen it would point at what is already in view. The paid trial
// passes both; a page that passes neither renders exactly as before.
//
// TRIALPHONE.1 — `subheadShort` (the paid trial): on a phone this one line
// replaces the sub-copy, the eyebrow and the button go and the box is as tall
// as its words, so the card's class times are on the first screen. From `sm`
// nothing changes (the button stays between `sm` and `lg`).
//
// The video box is the one dark island on a light page: `bg-black` sits on
// the element whose text is white, which is the rule no-low-contrast-accent-
// text asks for.
import { useEffect, useRef, useState } from 'react'
import { landingImageProps } from '@/lib/landing-image'

/** How long an unmuted start gets to prove it is advancing before the muted fallback. */
export const PLAYBACK_CHECK_MS = 1200
const GESTURE_EVENTS = ['pointerdown', 'keydown', 'touchend']

// Literal class names so Tailwind sees them.
const FOCUS_CLASS = Object.freeze({ top: 'object-top', center: 'object-center', bottom: 'object-bottom' })

/** How black the scrim behind the hero's words is (0-1), and how tall its fade-out is. */
export const HERO_SCRIM_ALPHA = 0.85
export const HERO_SCRIM_FADE = '4rem'
// One literal so Tailwind sees it; the test pins it to the two constants above.
export const HERO_WORDS_SCRIM_CLS = 'bg-[linear-gradient(to_top,rgb(0_0_0/0.85)_calc(100%-4rem),transparent)]'

export function heroFocusClass(videoFocus) {
  return FOCUS_CLASS[videoFocus] || FOCUS_CLASS.top
}

export default function CampaignHero({
  videoUrl, posterUrl, soundLabel = 'Tap for sound', videoFocus = 'top', soundDefault = 'on',
  eyebrow, heading, subhead, subheadShort = null, offerLine = null, cta = null, children, renderText = null,
}) {
  const short = Boolean(subheadShort)
  const text = (key, value) => (renderText ? renderText([key], value) : value)
  const videoRef = useRef(null)
  const wantSound = soundDefault === 'on'
  const [muted, setMuted] = useState(!wantSound)
  // The visitor pressed the button to mute: no gesture unmutes it again.
  const userMutedRef = useRef(false)
  const focusClass = heroFocusClass(videoFocus)

  const safePlay = (v) => { try { const p = v.play(); if (p && p.catch) p.catch(() => {}) } catch { /* no autoplay at all: the poster stays */ } }

  // Sound on: ask to play with sound, and believe it only when the clip is
  // seen to advance. A refusal or a stall falls back to muted autoplay.
  useEffect(() => {
    const v = videoRef.current
    if (!v || !videoUrl || !wantSound) return
    let settled = false
    const fallBack = () => {
      if (settled) return
      settled = true
      v.muted = true
      setMuted(true)
      safePlay(v)
    }
    const startedAt = Number(v.currentTime) || 0
    v.muted = false
    try {
      const p = v.play()
      if (p && p.catch) p.catch(fallBack)
    } catch { fallBack() }
    const timer = setTimeout(() => {
      if (settled) return
      if (v.paused || (Number(v.currentTime) || 0) - startedAt < 0.05) fallBack()
      else settled = true
    }, PLAYBACK_CHECK_MS)
    return () => { settled = true; clearTimeout(timer) }
  }, [videoUrl, wantSound])

  // Muted only because the browser made us: the first gesture anywhere on
  // the page is the permission we were waiting for.
  useEffect(() => {
    if (!wantSound || !muted || !videoUrl || userMutedRef.current) return
    const onGesture = (e) => {
      if (e.target && e.target.closest && e.target.closest('[data-sound-toggle]')) return // the button toggles itself
      const v = videoRef.current
      if (!v || userMutedRef.current) return
      v.muted = false
      setMuted(false)
      safePlay(v)
      for (const name of GESTURE_EVENTS) document.removeEventListener(name, onGesture, true)
    }
    for (const name of GESTURE_EVENTS) document.addEventListener(name, onGesture, true)
    return () => { for (const name of GESTURE_EVENTS) document.removeEventListener(name, onGesture, true) }
  }, [muted, wantSound, videoUrl])

  function toggleSound() {
    const v = videoRef.current
    if (!v) return
    const nextMuted = !muted
    userMutedRef.current = nextMuted
    v.muted = nextMuted
    if (!nextMuted) safePlay(v)
    setMuted(nextMuted)
  }

  return (
    <section className="bg-white text-black pt-[4.25rem] sm:pt-20 lg:pt-28 pb-10 lg:pb-16">
      {/* CLASSFIRST.2 — the columns start together and the media box keeps its
          own height (a sticky 4:5 on desktop) instead of stretching to the
          card: a busy studio's class list used to elongate the photo. */}
      {/* MOBILEFUNNEL.1 — minmax(0,1fr) below lg: the day strip scrolls
          sideways, and an auto column would grow to its full width (864px
          on /newstart) and push the page past the screen. */}
      <div className={`max-w-6xl mx-auto px-4 sm:px-6 grid grid-cols-[minmax(0,1fr)] ${short ? 'gap-3 sm:gap-5' : 'gap-5'} lg:gap-8 lg:grid-cols-[1.3fr_1fr] lg:items-start`}>
        <div data-hero-media="" className={`relative overflow-hidden rounded-3xl bg-black text-white flex flex-col justify-end ${short ? '' : 'min-h-[240px]'} sm:block sm:min-h-0 sm:aspect-[5/4] lg:aspect-[4/5] lg:max-h-[720px] lg:sticky lg:top-24`}>
          {videoUrl ? (
            <video
              ref={videoRef}
              className={`absolute inset-0 w-full h-full object-cover ${focusClass}`}
              src={videoUrl}
              poster={posterUrl || undefined}
              autoPlay
              muted={muted}
              loop
              playsInline
              preload="metadata"
              data-sound-default={soundDefault}
            />
          ) : posterUrl ? (

            <img {...landingImageProps(posterUrl, { sizes: '100vw', minWidth: 640 })} alt="" fetchPriority="high" decoding="async" className={`absolute inset-0 w-full h-full object-cover ${focusClass}`} />
          ) : null}
          {videoUrl && (
            <button
              type="button"
              onClick={toggleSound}
              data-sound-toggle=""
              aria-pressed={!muted}
              className="absolute top-4 right-4 z-10 rounded-full bg-black/65 backdrop-blur px-4 py-2.5 text-sm font-semibold text-white border border-white/25"
            >
              {muted ? `🔊 ${soundLabel}` : '🔇 Sound on'}
            </button>
          )}
          <div data-hero-words="" className={`relative px-5 ${short ? 'pb-4 pt-20 sm:pt-16' : 'pb-5 pt-16'} sm:absolute sm:inset-x-0 sm:bottom-0 sm:px-8 sm:pb-8 ${HERO_WORDS_SCRIM_CLS}`}>
            {eyebrow && <div className={`${short ? 'hidden sm:block ' : ''}text-[11px] uppercase tracking-[0.3em] font-semibold text-white/75 mb-2 sm:mb-3`}>{text('eyebrow', eyebrow)}</div>}
            <h1 className="font-display font-extrabold uppercase text-[1.75rem] sm:text-[clamp(2rem,6vw,3.5rem)] leading-[1.02] tracking-tight">{text('heading', heading)}</h1>
            {offerLine && <p data-hero-offer="" className="mt-2 sm:mt-3 font-display font-extrabold text-2xl sm:text-3xl leading-tight">{offerLine}</p>}
            {short && <p data-hero-short="" className="sm:hidden mt-1 text-[15px] text-white/85 leading-snug">{subheadShort}</p>}
            {subhead && <p className={`${short ? 'hidden sm:block ' : ''}mt-2 sm:mt-4 text-[15px] sm:text-lg text-white/85 max-w-xl leading-snug sm:leading-relaxed`}>{text('subhead', subhead)}</p>}
            {cta?.href && cta?.label && (
              <a data-hero-cta="" href={cta.href} className={`lg:hidden mt-4 ${short ? 'hidden' : 'block'} w-full sm:w-auto sm:inline-block rounded-full bg-white text-black text-center py-3.5 px-8 font-bold text-base`}>{cta.label}</a>
            )}
          </div>
        </div>
        <div className="flex items-center justify-center lg:justify-stretch">
          {children}
        </div>
      </div>
    </section>
  )
}
