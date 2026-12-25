'use client'

// RaceEventForm — operator create/edit form for a multi-kind event
// (race | workshop | seminar | open_day | masterclass). Used by
// /events/new and /events/[id]/edit.
//
// The component name + filename keep the "Race" prefix because the
// underlying table is still race_events (mig 082) and lots of internal
// code references this component by name. The operator-facing UI says
// "Event"; only the file/component identifier is unchanged. A future
// internal rename can rename the file without changing behaviour.
//
// Kind-aware behaviour (mig 122 added the discriminator):
//   - kind='race' (default, original Hyrox-sim shape):
//       Multiple waves, team sizes, TV display logos, "Race date"
//       terminology. Race-day control panel + race-timing cron run.
//   - kind != 'race' (workshop, seminar, open_day, masterclass):
//       Single time slot (auto-becomes a synthetic wave on submit so
//       the underlying data shape doesn't change), simple capacity
//       input, "Group sizes" label instead of "Team sizes" (data is
//       the same allowed_team_sizes column), no TV logos section,
//       no race-day terminology.
//
// Same Revolut Race payment pipeline + member/non-member pricing
// (mig 084) regardless of kind — that revenue path is preserved
// verbatim across all kinds.

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui'
import { eventSlug } from '@/lib/event-slug'
import { compressImageForUpload, parseUploadResponse } from '@/lib/landing-media-upload'
import { generateWaveTimes } from '@/lib/wave-generate'
import { windowedWaves, resolveWaveWindowMinutes, WAVE_WINDOW_MINUTES, WAVE_WINDOW_CHOICES } from '@/lib/wave-window'
import { useLocationBrand } from './use-location-brand'
import { kindMeta } from './race-event-form/kinds'
import { charityFromForm, charityToForm, entryPolicyFromForm, entryPolicyToForm, findTeamFromForm, findTeamToForm, toLocalInput } from './race-event-form/saved-settings'
import KindPicker from './race-event-form/KindPicker'
import DetailsSection from './race-event-form/DetailsSection'
import DateSection from './race-event-form/DateSection'
import WavesSection from './race-event-form/WavesSection'
import RegistrationWindowSection from './race-event-form/RegistrationWindowSection'
import StaffingSection from './race-event-form/StaffingSection'
import SizesSection from './race-event-form/SizesSection'
import CapacityModeSection from './race-event-form/CapacityModeSection'
import PricingSection from './race-event-form/PricingSection'
import TvLogosSection from './race-event-form/TvLogosSection'
import HeroSection from './race-event-form/HeroSection'
import EmailsSection from './race-event-form/EmailsSection'
import GlofoxSection from './race-event-form/GlofoxSection'
import ActiveSection from './race-event-form/ActiveSection'
import CharityDaySection from './race-event-form/CharityDaySection'
import FindTeamSection from './race-event-form/FindTeamSection'
import EntryPolicySection from './race-event-form/EntryPolicySection'

/**
 * @param {object} props
 * @param {object} [props.race]  the event being edited (absent = create)
 * @param {string} props.locationId  the owning studio to start from
 * @param {Array<{id: string, name: string}>} [props.ownerOptions]  EVENT-OWNER.1 —
 *   studios this user may pick as the owner (eventOwnerOptions). Fewer than two
 *   = the owner is shown, not chosen.
 * @param {string} [props.ownerName]  the starting studio's name, for display
 */
export default function RaceEventForm({ race, locationId: initialLocationId, ownerOptions = [], ownerName = null }) {
  const router = useRouter()
  const isEditing = !!race
  // EVENT-OWNER.1 — the owning studio is a choice on the form (it used to be
  // whatever studio was active in the switcher, invisibly). Everything below
  // that reads `locationId` (brand, templates, sending identity, submit)
  // follows the pick.
  const [locationId, setLocationId] = useState(initialLocationId)
  const ownerLabel = ownerOptions.find((o) => o.id === locationId)?.name || ownerName || ''
  const ownerMoved = isEditing && locationId !== race.location_id
  // W1.S2 — the studio's brand names its members and its events; the platform
  // (Revolut rail, booking fee) is named by PLATFORM_NAME.
  const { companyName: brand } = useLocationBrand(locationId)
  const memberNoun = brand ? `${brand} members` : 'members'

  const [kind, setKind] = useState(race?.kind || 'race')
  const meta = kindMeta(kind)

  // Mig 125: staff_required for the studio overview demand classifier.
  // Initial value: existing race's value, or the kind's default for new
  // events. When the operator switches kind on a new event, the default
  // for the new kind is loaded UNLESS they've already manually edited
  // the field (`staffRequiredTouched`) — that respects intent.
  const [staffRequired, setStaffRequired] = useState(
    race?.staff_required != null ? String(race.staff_required) : String(kindMeta(race?.kind || 'race').defaultStaffRequired ?? 1)
  )
  const [staffRequiredTouched, setStaffRequiredTouched] = useState(isEditing)

  // EVENTS-CAPACITY-MODE.1 — cap by 'teams' or 'people'. New events default
  // by kind (race -> teams, others -> people); existing events keep their
  // stored mode. Switching kind on a NEW event re-applies the kind default
  // until the operator picks one explicitly.
  const [capacityMode, setCapacityMode] = useState(
    race?.capacity_mode || ((race?.kind || 'race') === 'race' ? 'teams' : 'people')
  )
  const [capacityModeTouched, setCapacityModeTouched] = useState(isEditing)

  function handleKindChange(newKind) {
    setKind(newKind)
    if (!staffRequiredTouched) {
      const def = kindMeta(newKind).defaultStaffRequired ?? 1
      setStaffRequired(String(def))
    }
    if (!capacityModeTouched) {
      setCapacityMode(newKind === 'race' ? 'teams' : 'people')
    }
  }

  const [name, setName] = useState(race?.name || '')
  // EVENT-SLUG.2 — on create the link is left to the server's place-date-time
  // rule (EVENT-SLUG.1) unless someone types one. The form used to fill this
  // from the name and send it, and a sent slug always wins, so every
  // staff-created event kept a name-based link (/event/sean-noble-hyrox-workshop).
  const [slug, setSlug] = useState(race?.slug || '')
  const [slugAuto, setSlugAuto] = useState(!isEditing)
  const [description, setDescription] = useState(race?.description || '')
  const [raceDate, setRaceDate] = useState(race?.race_date || '')

  // Start times + capacity for non-race kinds. Usually one; EVENT-
  // MULTITIME.1 lets staff add more (an 8am and a 9am class on one
  // page). Each becomes a wave on submit so the data shape (waves[],
  // race_registrations.wave_id) stays uniform across kinds. EVERY
  // existing wave is loaded — reading only waves[0] would make a save
  // delete the others (the server diff-and-applies the wave list).
  // For races these stay unused and the waves array is operator-managed.
  const [timeSlots, setTimeSlots] = useState(() => {
    const incoming = race && race.kind && race.kind !== 'race' && Array.isArray(race.waves)
      ? race.waves
      : []
    const rows = incoming
      .slice()
      .sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
      .map((w) => ({
        id: w.id,
        start_time: (w.start_time || '').slice(0, 5),
        capacity: w.capacity != null ? String(w.capacity) : '',
        label: w.label || '',
      }))
    return rows.length > 0 ? rows : [{ start_time: '', capacity: '', label: '' }]
  })
  const updateTimeSlot = (i, patch) =>
    setTimeSlots((prev) => prev.map((row, j) => (j === i ? { ...row, ...patch } : row)))

  const [registrationOpensAt, setRegistrationOpensAt] = useState(
    race?.registration_opens_at ? toLocalInput(race.registration_opens_at) : ''
  )
  const [registrationClosesAt, setRegistrationClosesAt] = useState(
    race?.registration_closes_at ? toLocalInput(race.registration_closes_at) : ''
  )
  const [allowedTeamSizes, setAllowedTeamSizes] = useState(
    Array.isArray(race?.allowed_team_sizes) && race.allowed_team_sizes.length > 0
      ? race.allowed_team_sizes
      : [1, 2, 4]
  )
  // Waves (mig 083) — only managed via UI for kind='race'. For other
  // kinds the timeSlots rows above become the waves on submit.
  const [waves, setWaves] = useState(() => {
    const incoming = Array.isArray(race?.waves) && race.waves.length > 0
      ? race.waves
      : [{ start_time: '09:00:00', capacity: null, label: null }]
    return incoming
      .slice()
      .sort((a, b) => (a.start_time || '').localeCompare(b.start_time || ''))
      .map((w) => ({
        id: w.id,
        start_time: (w.start_time || '').slice(0, 5),
        capacity: w.capacity != null ? String(w.capacity) : '',
        label: w.label || '',
      }))
  })
  // EVENT-SLUG.2 — the link the server will build (same rule, same inputs:
  // the owning studio's name, the date, the earliest start time). Shown as the
  // slug placeholder; the server still picks the final free one.
  const autoSlug = eventSlug({
    place: ownerLabel,
    date: meta.isLeadGen ? null : raceDate,
    times: (kind === 'race' ? waves : timeSlots).map((w) => w.start_time).filter(Boolean),
    name,
  })
  // WAVEGEN.1 — bulk wave generator inputs. Generate replaces the
  // wave list with start→end at the cadence; rows stay editable after.
  const [genStart, setGenStart] = useState('')
  const [genEnd, setGenEnd] = useState('')
  const [genEvery, setGenEvery] = useState('')
  const [genCapacity, setGenCapacity] = useState('')
  // Live preview of what Generate would produce; [] disables the button.
  const generatedTimes = generateWaveTimes(genStart, genEnd, genEvery)

  const [active, setActive] = useState(race?.active ?? true)
  // Member pricing (mig 084). Stored as cents on the wire; the form
  // shows whole-euro inputs and converts on submit. Same pricing path
  // for all kinds.
  const [memberPricingEnabled, setMemberPricingEnabled] = useState(!!race?.member_pricing_enabled)
  const [membersOnly, setMembersOnly] = useState(!!race?.members_only)
  // EVENTFORM.1 — whether signup requires a phone (race_events.phone_required,
  // mig 920). A new event starts optional; an existing one keeps what is
  // stored, and only an explicit false there reads as optional.
  const [phoneRequired, setPhoneRequired] = useState(race ? race.phone_required !== false : false)
  // EVENTS-LOC.2: shared = event appears in every location's list.
  const [shared, setShared] = useState(!!race?.shared)
  const [memberFee, setMemberFee] = useState(
    race?.member_fee_cents != null ? String(race.member_fee_cents / 100) : ''
  )
  const [nonMemberFee, setNonMemberFee] = useState(
    race?.non_member_fee_cents != null ? String(race.non_member_fee_cents / 100) : ''
  )
  // Mig 092: TV-display logos. race-only.
  const [logos, setLogos] = useState(() => {
    const incoming = Array.isArray(race?.tv_logos) ? race.tv_logos : []
    return [incoming[0] || null, incoming[1] || null, incoming[2] || null]
  })
  const [logoBusy, setLogoBusy] = useState(null) // slot index currently uploading
  const [logoError, setLogoError] = useState(null)
  // Public-page hero image + accent colour. Shown for every kind (every
  // public event page has a hero). hero_image_url is set after the
  // /hero upload route returns the bytes URL; accent_hex is an optional,
  // clearable 6-digit hex persisted via the main save payload.
  const [heroUrl, setHeroUrl] = useState(race?.hero_image_url || null)
  const [heroBusy, setHeroBusy] = useState(false)
  const [heroError, setHeroError] = useState(null)
  const [accentHex, setAccentHex] = useState(race?.accent_hex || '')
  // EVENTS-EMAILCFG.1 (mig 385) — per-event styling of the two LIVE
  // transactional emails this event sends: the signup CONFIRMATION and the
  // pre-event REMINDER. For each: an optional subject + intro/body drop into
  // the shared branded shell (which the accent colour + hero image above
  // already tint); an optional "full template" pointer overrides that shell
  // with a saved email_templates row's HTML. Blank everywhere = today's
  // default copy/look (behaviour-preserving). Hydrated from the race on edit;
  // '' means "use default" and is sent to the API as null.
  const [confirmationSubject, setConfirmationSubject] = useState(race?.confirmation_email_subject || '')
  const [confirmationIntro, setConfirmationIntro] = useState(race?.confirmation_email_intro || '')
  const [confirmationTemplateId, setConfirmationTemplateId] = useState(race?.confirmation_email_template_id || '')
  const [reminderSubject, setReminderSubject] = useState(race?.reminder_email_subject || '')
  const [reminderIntro, setReminderIntro] = useState(race?.reminder_email_intro || '')
  const [reminderTemplateId, setReminderTemplateId] = useState(race?.reminder_email_template_id || '')
  const [movedSubject, setMovedSubject] = useState(race?.moved_email_subject || '')
  const [movedIntro, setMovedIntro] = useState(race?.moved_email_intro || '')
  const [gapSubject, setGapSubject] = useState(race?.gap_email_subject || '')
  const [gapIntro, setGapIntro] = useState(race?.gap_email_intro || '')
  // EVENT-WAITLIST.1 (mig 713) — the waitlist "a spot opened up" offer email.
  const [waitlistSubject, setWaitlistSubject] = useState(race?.waitlist_email_subject || '')
  const [waitlistIntro, setWaitlistIntro] = useState(race?.waitlist_email_intro || '')
  // CHARITY.9 (mig 765) — "Charity day": card donations on the public page.
  // The switch is race_events.charity_enabled; the rest is the charity jsonb,
  // held as form strings and converted (euros -> cents) on save.
  // TIERS.1 (mig 818) — early bird / capacity / group tiers.
  const [pricingTiers, setPricingTiers] = useState(Array.isArray(race?.pricing_tiers) ? race.pricing_tiers : [])
  // QUESTIONS.1 (mig 819) — asked at signup.
  const [registrationQuestions, setRegistrationQuestions] = useState(Array.isArray(race?.registration_questions) ? race.registration_questions : [])
  // CALENDAR.1 (mig 820) — minutes; blank = the kind's default.
  const [durationMinutes, setDurationMinutes] = useState(race?.duration_minutes != null ? String(race.duration_minutes) : '')
  // WAVEWIN.2 (mig 825) — the public wave picker's release window, in
  // minutes as a string; '' = the 90-minute default (saved as null).
  const [waveWindow, setWaveWindow] = useState(() => {
    const saved = resolveWaveWindowMinutes(race)
    return race?.wave_window_minutes != null && saved !== WAVE_WINDOW_MINUTES ? String(saved) : ''
  })
  const waveWindowMinutes = waveWindow === '' ? WAVE_WINDOW_MINUTES : parseInt(waveWindow, 10)
  // The presets, plus a saved value that is not one of them (set through the API).
  const waveWindowOptions = WAVE_WINDOW_CHOICES.includes(waveWindowMinutes)
    ? WAVE_WINDOW_CHOICES
    : [...WAVE_WINDOW_CHOICES, waveWindowMinutes].sort((a, b) => a - b)
  // What the picker shows before anyone has signed up, from the rows in the
  // editor: the same rule the public page runs, with no wave full yet.
  const timedWaves = waves.filter((w) => /^\d{1,2}:\d{2}/.test(w.start_time || ''))
  const waveWindowPreview = timedWaves.length > 1
    ? { shown: windowedWaves(timedWaves, waveWindowMinutes).length, total: timedWaves.length }
    : null
  const [charityEnabled, setCharityEnabled] = useState(!!race?.charity_enabled)
  const [charityForm, setCharityForm] = useState(() => charityToForm(race?.charity))
  const setCharityField = (key, value) => setCharityForm((f) => ({ ...f, [key]: value }))
  // FINDTEAM.6 (mig 766) — "Find me a team": race_events.find_team jsonb, the
  // switch plus its copy. Race kind only.
  const [findTeamForm, setFindTeamForm] = useState(() => findTeamToForm(race?.find_team))
  const setFindTeamField = (key, value) => setFindTeamForm((f) => ({ ...f, [key]: value }))
  // ENTRYPOLICY.1 (mig 767) — the entry policy: race_events.entry_policy
  // jsonb, the two self-service switches, the cutoff, the unpaid hold and
  // the refusal copy. Every kind with entries (not lead_gen).
  const [entryPolicyForm, setEntryPolicyForm] = useState(() => entryPolicyToForm(race?.entry_policy))
  const setEntryPolicyField = (key, value) => setEntryPolicyForm((f) => ({ ...f, [key]: value }))
  // The location's saved email templates, for the "Advanced: use a full
  // template" pickers. Fetched from the shared templates list endpoint,
  // scoped to this event's location. A fetch failure just leaves the list
  // empty (operator keeps the branded-default option).
  const [emailTemplates, setEmailTemplates] = useState([])
  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    fetch(`/api/templates?location_id=${encodeURIComponent(locationId)}`)
      .then((r) => r.json())
      .then((j) => {
        if (!cancelled && j?.success && Array.isArray(j.templates)) setEmailTemplates(j.templates)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [locationId])
  // GLOFOX3.3 (mig 145). When on, every confirmed public registration
  // on this event pushes the registrant + every team_member with a
  // contact to Glofox: search-by-email first (link if found),
  // otherwise create + attach the per-location trial membership + tag
  // for the welcome sequence. Default off — operator opts in per
  // event.
  const [createInGlofox, setCreateInGlofox] = useState(!!race?.create_in_glofox)
  // EVENTS-HOST.4 — payout routing. '' = internal event (settled via
  // Revolut, the default); a host id = pay that third-party host directly
  // via Stripe Connect. Hosts are org-scoped and fetched on mount; a fetch
  // failure just leaves the list empty (operator keeps the internal default).
  const [hostId, setHostId] = useState(race?.host_id || '')
  const [hosts, setHosts] = useState([])
  useEffect(() => {
    let cancelled = false
    fetch('/api/hosts')
      .then((r) => r.json())
      .then((j) => {
        if (!cancelled && j?.success && Array.isArray(j.data)) setHosts(j.data)
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [])
  // EVENTS-HOST.4 — only third-party (stripe_connect) hosts are selectable
  // payees; a Revolut/internal host is the implicit default (host_id '').
  const stripeHosts = hosts.filter((h) => h.payment_provider === 'stripe_connect')
  const selectedHost = stripeHosts.find((h) => h.id === hostId) || null
  // HIREFEE.1 — the per-event venue hire fee override (euros as typed). ''
  // = use the host's fee; 0 = no fee for this event. Shown only when editing
  // an event with a host, to a caller who could load the host list (managers
  // and up); PUT /api/events/[id] judges it again.
  const [hireFeeOverride, setHireFeeOverride] = useState(
    race?.venue_hire_fee_cents === null || race?.venue_hire_fee_cents === undefined ? '' : (race.venue_hire_fee_cents / 100).toFixed(2),
  )
  // The fee applies to any host, on either payment rail: look the event's host
  // up in the full list, not the Stripe-only one.
  const hireFeeHost = hosts.find((h) => h.id === hostId) || null
  const showHireFeeOverride = isEditing && !!hireFeeHost
  // EVENT-COMMS-LOC (mig 553) — for host events, which real studio location's
  // email identity this event's confirmation/reminder emails use. Host events
  // sit on a sender-less per-host anchor location, so this override is only surfaced when hostId is set. Options
  // are the org's real (non-anchor) locations, fetched per event location —
  // mirrors the emailTemplates fetch above. A fetch failure just leaves the
  // list empty (operator keeps whatever was already saved).
  const [sendingLocationId, setSendingLocationId] = useState(race?.sending_location_id || '')
  const [locationOptions, setLocationOptions] = useState([]) // {id,name,is_master}
  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    fetch(`/api/locations/sendable?event_location_id=${encodeURIComponent(locationId)}`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return
        const opts = Array.isArray(j?.data) ? j.data : []
        setLocationOptions(opts)
        // Only HOST events carry a sending-location override; a normal event
        // must keep NULL so its comms resolve to its own location_id (spec
        // non-goal). Default the picker to the org master for host events only.
        if (hostId && !sendingLocationId) {
          const master = opts.find((o) => o.is_master)
          if (master) setSendingLocationId(master.id)
        }
      })
      .catch(() => {})
    return () => { cancelled = true }
  }, [locationId, hostId]) // eslint-disable-line react-hooks/exhaustive-deps
  // SHELLYEVENTS.2 — where the event is held. '' = the default (a studio's own event: this studio; a host
  // event: somewhere else), a studio id, or 'offsite' (own events only).
  const [venueChoice, setVenueChoice] = useState(race?.held_offsite ? 'offsite' : (race?.venue_location_id || ''))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  // PUBLISHCHECK.1 — why a save that would put the event on sale was refused.
  const [publishIssues, setPublishIssues] = useState([])

  function onNameChange(v) {
    setName(v)
  }

  // EVENT-OWNER.1 — templates are per studio, so a new owner starts from the
  // shared shell; the template list refetches for the new studio.
  function onOwnerChange(id) {
    setLocationId(id)
    setConfirmationTemplateId('')
    setReminderTemplateId('')
  }

  // Mig 092: upload a single TV logo into the slot. Race-only — gated
  // at the section render level.
  async function handleLogoUpload(slot, file) {
    if (!race?.id) {
      setLogoError('Save the race first, then add logos.')
      return
    }
    setLogoError(null)
    setLogoBusy(slot)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('slot', String(slot))
      const r = await fetch(`/api/events/${race.id}/logo`, { method: 'POST', body: fd })
      // Safe parse — a >4.5MB file is rejected by the platform with a
      // plain-text 413, which a bare r.json() turns into a parse crash.
      const out = await parseUploadResponse(r)
      if (!out.success) {
        setLogoError(out.error)
        return
      }
      const next = [...logos]
      next[slot] = out.url
      setLogos(next)
    } catch (e) {
      setLogoError(e.message || 'Network error')
    } finally {
      setLogoBusy(null)
    }
  }

  async function handleLogoRemove(slot) {
    if (!race?.id) return
    setLogoError(null)
    setLogoBusy(slot)
    try {
      await fetch(`/api/events/${race.id}/logo?slot=${slot}`, { method: 'DELETE' })
      const next = [...logos]
      next[slot] = null
      setLogos(next)
    } finally {
      setLogoBusy(null)
    }
  }

  // Upload the single public-page hero image. Like logos, gated on a
  // saved event because the upload route namespaces storage by id.
  async function handleHeroUpload(file) {
    if (!race?.id) {
      setHeroError('Save the event first, then add a hero image.')
      return
    }
    setHeroError(null)
    setHeroBusy(true)
    try {
      // Downscale in the browser first — a photo straight off a phone is
      // often over Vercel's ~4.5MB body cap, which rejects with a
      // plain-text 413 before the route (and its 5MB check) ever runs.
      const toSend = await compressImageForUpload(file)
      const fd = new FormData()
      fd.append('file', toSend, toSend.name || file.name || 'hero')
      const r = await fetch(`/api/events/${race.id}/hero`, { method: 'POST', body: fd })
      const out = await parseUploadResponse(r)
      if (!out.success) {
        setHeroError(out.error)
        return
      }
      setHeroUrl(out.url)
    } catch (e) {
      setHeroError(e.message || 'Network error')
    } finally {
      setHeroBusy(false)
    }
  }

  async function handleHeroRemove() {
    if (!race?.id) return
    setHeroError(null)
    setHeroBusy(true)
    try {
      await fetch(`/api/events/${race.id}/hero`, { method: 'DELETE' })
      setHeroUrl(null)
    } finally {
      setHeroBusy(false)
    }
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    setPublishIssues([])

    if (!name.trim()) { setError('Name is required.'); return }
    if (!meta.isLeadGen && !raceDate) { setError(`${meta.dateLabel} is required.`); return }
    if (!meta.isLeadGen && allowedTeamSizes.length === 0) { setError(`Pick at least one ${meta.value === 'race' ? 'team' : 'group'} size.`); return }

    // Wave-shape validation depends on kind. Race uses the full waves
    // UI; non-race kinds use the single start_time + capacity inputs
    // and we synthesise a wave from them.
    let outboundWaves
    if (meta.isLeadGen) {
      outboundWaves = []
    } else if (meta.showWaves) {
      if (waves.length === 0) { setError('Add at least one wave.'); return }
      const seenTimes = new Set()
      for (const w of waves) {
        if (!w.start_time) { setError('Every wave needs a start time.'); return }
        if (seenTimes.has(w.start_time)) {
          setError(`Two waves can't share the same start time (${w.start_time}).`)
          return
        }
        seenTimes.add(w.start_time)
      }
      outboundWaves = waves.slice().sort((a, b) => a.start_time.localeCompare(b.start_time))
    } else {
      const seenTimes = new Set()
      for (const slot of timeSlots) {
        if (!slot.start_time) { setError(timeSlots.length > 1 ? 'Every time needs a start time.' : 'Start time is required.'); return }
        if (seenTimes.has(slot.start_time)) {
          setError(`Two times can't be the same (${slot.start_time}).`)
          return
        }
        seenTimes.add(slot.start_time)
        const cap = slot.capacity.trim() === '' ? null : Number(slot.capacity)
        if (cap != null && (!Number.isInteger(cap) || cap < 1)) {
          setError('Capacity must be a positive whole number (or empty for unlimited).')
          return
        }
      }
      // Existing ids ride along so the server's diff-and-apply updates
      // rather than re-inserts (and never orphans registrations whose
      // wave_id points at a slot).
      outboundWaves = timeSlots.slice().sort((a, b) => a.start_time.localeCompare(b.start_time))
    }

    // Pricing validation. Empty input → null fee (free for that
    // category). Negative or non-numeric → error.
    const memberFeeCents = memberFee.trim() === '' ? null : Math.round(Number(memberFee) * 100)
    const nonMemberFeeCents = nonMemberFee.trim() === '' ? null : Math.round(Number(nonMemberFee) * 100)
    if (memberFeeCents != null && (!Number.isFinite(memberFeeCents) || memberFeeCents < 0)) {
      setError('Member fee must be a positive number (or empty for free).')
      return
    }
    if (nonMemberFeeCents != null && (!Number.isFinite(nonMemberFeeCents) || nonMemberFeeCents < 0)) {
      setError('Non-member fee must be a positive number (or empty for free).')
      return
    }

    // Mig 125 validation: staff_required must be 0-50 integer.
    const staffReqNum = Number(staffRequired)
    if (!Number.isFinite(staffReqNum) || !Number.isInteger(staffReqNum) || staffReqNum < 0 || staffReqNum > 50) {
      setError('Staff required must be a whole number between 0 and 50.')
      return
    }

    // Accent colour is optional; if set it must be a 6-digit hex.
    const accentTrimmed = accentHex.trim()
    if (accentTrimmed && !/^#[0-9a-fA-F]{6}$/.test(accentTrimmed)) {
      setError('Accent colour must be a 6-digit hex like #1A2B3C (or leave it blank).')
      return
    }

    // CHARITY.9 — sent on every save, switch on or off, so the settings survive a toggle.
    const charityResult = charityFromForm(charityForm)
    if (charityResult.error) { setError(charityResult.error); return }
    let hireFeeCents = null
    if (showHireFeeOverride && hireFeeOverride.trim() !== '') {
      const euros = Number(hireFeeOverride.trim().replace(',', '.'))
      if (!Number.isFinite(euros) || euros < 0 || euros > 10000) {
        setError('Venue hire fee: enter an amount from 0 to 10,000, or leave it blank to use the host\'s fee.')
        return
      }
      hireFeeCents = Math.round(euros * 100)
    }
    // A blank name would read "Every euro goes to ." on the public page.
    if (charityEnabled && !String(charityForm.name || '').trim()) {
      setError('Charity day: enter the charity name. It is shown on the public page and the receipt.')
      return
    }

    setSaving(true)
    const payload = {
      ...(isEditing ? {} : { location_id: locationId, kind }),
      ...(ownerMoved ? { location_id: locationId } : {}),
      name: name.trim(),
      staff_required: staffReqNum,
      ...(isEditing || slugAuto ? {} : { slug: slug.trim() || undefined }),
      description: description.trim() || null,
      ...(meta.isLeadGen ? {} : { race_date: raceDate }),
      registration_opens_at: registrationOpensAt ? new Date(registrationOpensAt).toISOString() : null,
      registration_closes_at: registrationClosesAt ? new Date(registrationClosesAt).toISOString() : null,
      allowed_team_sizes: meta.isLeadGen ? [1] : allowedTeamSizes,
      capacity_mode: capacityMode,
      active,
      member_pricing_enabled: memberPricingEnabled,
      members_only: membersOnly,
      phone_required: phoneRequired,
      shared,
      // EVENTS-HOST.4 — payout routing. '' → null = internal (Revolut).
      host_id: hostId || null,
      // EVENT-COMMS-LOC (mig 553) — '' → null = resolved at send time
      // (host event → org master location; normal event → its own location).
      // EVENT-COMMS-LOC — host events only; a normal event keeps NULL so its
      // comms resolve to its own location_id (never stamped with the master).
      sending_location_id: hostId ? (sendingLocationId || null) : null,
      // HIREFEE.1 — sent only when the field is shown; null = the host's fee.
      ...(showHireFeeOverride ? { venue_hire_fee_cents: hireFeeCents } : {}),
      member_fee_cents: memberPricingEnabled ? memberFeeCents : null,
      non_member_fee_cents: nonMemberFeeCents,
      pricing_tiers: pricingTiers.length > 0 ? pricingTiers : null,
      registration_questions: registrationQuestions.length > 0 ? registrationQuestions : null,
      duration_minutes: durationMinutes.trim() === '' ? null : parseInt(durationMinutes, 10),
      // SHELLYEVENTS.2 — a host event has no "off-site" choice ('' already
      // means somewhere else), so the flag is only ever set on an own event.
      venue_location_id: venueChoice && venueChoice !== 'offsite' ? venueChoice : null,
      held_offsite: !hostId && venueChoice === 'offsite',
      // WAVEWIN.2 — race only; the default and every other kind save null.
      wave_window_minutes: meta.showWaves && waveWindow !== '' ? parseInt(waveWindow, 10) : null,
      // TV logos: race-only. For non-race kinds we send an empty
      // array so any historical slots (shouldn't exist, since the
      // upload UI is gated) get cleared.
      tv_logos: meta.showLogos
        ? logos.filter((u) => typeof u === 'string' && u.length > 0).slice(0, 3)
        : [],
      // Public-page hero + accent — shown for every kind. hero bytes
      // are already uploaded via /hero; here we persist the URL + colour.
      hero_image_url: heroUrl || null,
      accent_hex: accentTrimmed || null,
      // GLOFOX3.3 — explicit boolean so toggling off persists.
      create_in_glofox: createInGlofox === true,
      // EVENTS-EMAILCFG.1 (mig 385) — per-event email styling. Empty string
      // → null = today's default copy/look; a template_id → the full-template
      // override, '' → null = the branded shell. Always sent so clearing a
      // field persists back to the default.
      confirmation_email_subject: confirmationSubject.trim() || null,
      confirmation_email_intro: confirmationIntro.trim() || null,
      confirmation_email_template_id: confirmationTemplateId || null,
      reminder_email_subject: reminderSubject.trim() || null,
      reminder_email_intro: reminderIntro.trim() || null,
      reminder_email_template_id: reminderTemplateId || null,
      moved_email_subject: movedSubject.trim() || null,
      moved_email_intro: movedIntro.trim() || null,
      gap_email_subject: gapSubject.trim() || null,
      gap_email_intro: gapIntro.trim() || null,
      waitlist_email_subject: waitlistSubject.trim() || null,
      waitlist_email_intro: waitlistIntro.trim() || null,
      charity_enabled: charityEnabled,
      charity: charityResult.charity,
      // Races only: another kind never touches the column (an unsent key is left as saved).
      ...(kind === 'race' ? { find_team: findTeamFromForm(findTeamForm) } : {}),
      ...(kind !== 'lead_gen' ? { entry_policy: entryPolicyFromForm(entryPolicyForm) } : {}),
      ...(meta.isLeadGen ? {} : {
        waves: outboundWaves.map((w, i) => ({
          ...(w.id ? { id: w.id } : {}),
          start_time: w.start_time,
          capacity: w.capacity ? Number(w.capacity) : null,
          label: w.label && w.label.trim ? (w.label.trim() || null) : (w.label || null),
          display_order: i,
        })),
      }),
    }

    const url = isEditing ? `/api/events/${race.id}` : '/api/events'
    const method = isEditing ? 'PUT' : 'POST'
    let res, json
    try {
      res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      json = await res.json()
    } catch {
      // No answer is not a refusal: the event may have been saved.
      setPublishIssues([])
      setError(isEditing
        ? 'No answer from the server, so this may not be saved. Check your connection and save again.'
        : 'No answer from the server, so this may not be saved. Check the events list in another tab before you save again.')
      return
    } finally {
      setSaving(false)
    }

    if (!res.ok || json.success === false) {
      // PUBLISHCHECK.1 — a blocked save: the reasons as a list (the route's
      // `error` carries the same reasons in one line, for a client with no list).
      const blocked = json.code === 'publish_blocked' && Array.isArray(json.issues) && json.issues.length > 0
      setPublishIssues(blocked ? json.issues : [])
      setError(blocked ? 'This event cannot go on sale yet. Fix these, or switch Active off to save it.' : (json.error || `Save failed (${res.status})`))
      return
    }
    router.push('/events')
    router.refresh()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {error && (
        <div role="alert" className="rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink">
          {error}
          {publishIssues.length > 0 && (
            <ul className="mt-1 list-disc space-y-0.5 pl-4">
              {publishIssues.map((issue) => <li key={issue.code}>{issue.message}</li>)}
            </ul>
          )}
        </div>
      )}

      <KindPicker handleKindChange={handleKindChange} isEditing={isEditing} kind={kind} />
      <DetailsSection
        autoSlug={autoSlug} description={description} isEditing={isEditing}
        locationId={locationId} meta={meta} name={name}
        onNameChange={onNameChange} onOwnerChange={onOwnerChange} ownerLabel={ownerLabel}
        ownerMoved={ownerMoved} ownerOptions={ownerOptions} race={race}
        setDescription={setDescription} setSlug={setSlug} setSlugAuto={setSlugAuto}
        slug={slug} slugAuto={slugAuto}
      />
      {!meta.isLeadGen && (
        <DateSection
          meta={meta} raceDate={raceDate} setRaceDate={setRaceDate}
          setTimeSlots={setTimeSlots} timeSlots={timeSlots} updateTimeSlot={updateTimeSlot}
        />
      )}
      {meta.showWaves && (
        <WavesSection
          genCapacity={genCapacity} genEnd={genEnd} genEvery={genEvery}
          genStart={genStart} generatedTimes={generatedTimes} setGenCapacity={setGenCapacity}
          setGenEnd={setGenEnd} setGenEvery={setGenEvery} setGenStart={setGenStart}
          setWaveWindow={setWaveWindow} setWaves={setWaves} waveWindow={waveWindow}
          waveWindowOptions={waveWindowOptions} waveWindowPreview={waveWindowPreview} waves={waves}
        />
      )}
      <RegistrationWindowSection
        meta={meta} registrationClosesAt={registrationClosesAt} registrationOpensAt={registrationOpensAt}
        setRegistrationClosesAt={setRegistrationClosesAt} setRegistrationOpensAt={setRegistrationOpensAt}
      />
      {!meta.isLeadGen && (
        <StaffingSection
          meta={meta} setStaffRequired={setStaffRequired} setStaffRequiredTouched={setStaffRequiredTouched}
          staffRequired={staffRequired}
        />
      )}
      {!meta.isLeadGen && (
        <SizesSection allowedTeamSizes={allowedTeamSizes} meta={meta} setAllowedTeamSizes={setAllowedTeamSizes} />
      )}
      {!meta.isLeadGen && (
        <CapacityModeSection
          capacityMode={capacityMode} meta={meta} setCapacityMode={setCapacityMode}
          setCapacityModeTouched={setCapacityModeTouched}
        />
      )}
      {!meta.isLeadGen && (
        <PricingSection
          brand={brand} durationMinutes={durationMinutes} hireFeeHost={hireFeeHost}
          hireFeeOverride={hireFeeOverride} hostId={hostId} kind={kind}
          locationId={locationId} locationOptions={locationOptions} memberFee={memberFee}
          memberNoun={memberNoun} memberPricingEnabled={memberPricingEnabled} membersOnly={membersOnly}
          meta={meta} nonMemberFee={nonMemberFee} phoneRequired={phoneRequired}
          pricingTiers={pricingTiers} registrationQuestions={registrationQuestions} selectedHost={selectedHost}
          setDurationMinutes={setDurationMinutes} setHireFeeOverride={setHireFeeOverride} setHostId={setHostId}
          setMemberFee={setMemberFee} setMemberPricingEnabled={setMemberPricingEnabled} setMembersOnly={setMembersOnly}
          setNonMemberFee={setNonMemberFee} setPhoneRequired={setPhoneRequired} setPricingTiers={setPricingTiers}
          setRegistrationQuestions={setRegistrationQuestions} setShared={setShared} setVenueChoice={setVenueChoice}
          shared={shared} showHireFeeOverride={showHireFeeOverride} stripeHosts={stripeHosts}
          venueChoice={venueChoice}
        />
      )}

      <CharityDaySection
        enabled={charityEnabled}
        onEnabled={setCharityEnabled}
        values={charityForm}
        onChange={setCharityField}
        eventId={isEditing ? race?.id || null : null}
      />

      {kind === 'race' && (
        <FindTeamSection values={findTeamForm} onChange={setFindTeamField} waves={waves} />
      )}
      {kind !== 'lead_gen' && (
        <EntryPolicySection values={entryPolicyForm} onChange={setEntryPolicyField} />
      )}

      {meta.showLogos && (
        <TvLogosSection
          handleLogoRemove={handleLogoRemove} handleLogoUpload={handleLogoUpload} isEditing={isEditing}
          logoBusy={logoBusy} logoError={logoError} logos={logos}
        />
      )}
      <HeroSection
        accentHex={accentHex} handleHeroRemove={handleHeroRemove} handleHeroUpload={handleHeroUpload}
        heroBusy={heroBusy} heroError={heroError} heroUrl={heroUrl}
        isEditing={isEditing} meta={meta} setAccentHex={setAccentHex}
      />
      {!meta.isLeadGen && (
        <EmailsSection
          brand={brand} confirmationIntro={confirmationIntro} confirmationSubject={confirmationSubject}
          confirmationTemplateId={confirmationTemplateId} emailTemplates={emailTemplates} gapIntro={gapIntro}
          gapSubject={gapSubject} hostId={hostId} locationOptions={locationOptions}
          meta={meta} movedIntro={movedIntro} movedSubject={movedSubject}
          reminderIntro={reminderIntro} reminderSubject={reminderSubject} reminderTemplateId={reminderTemplateId}
          sendingLocationId={sendingLocationId} setConfirmationIntro={setConfirmationIntro} setConfirmationSubject={setConfirmationSubject}
          setConfirmationTemplateId={setConfirmationTemplateId} setGapIntro={setGapIntro} setGapSubject={setGapSubject}
          setMovedIntro={setMovedIntro} setMovedSubject={setMovedSubject} setReminderIntro={setReminderIntro}
          setReminderSubject={setReminderSubject} setReminderTemplateId={setReminderTemplateId} setSendingLocationId={setSendingLocationId}
          setWaitlistIntro={setWaitlistIntro} setWaitlistSubject={setWaitlistSubject} waitlistIntro={waitlistIntro}
          waitlistSubject={waitlistSubject}
        />
      )}
      <GlofoxSection createInGlofox={createInGlofox} meta={meta} setCreateInGlofox={setCreateInGlofox} />
      <ActiveSection active={active} meta={meta} setActive={setActive} />

      <Button type="submit" size="lg" loading={saving} className="max-sm:w-full">
        {saving ? 'Saving…' : isEditing ? 'Save Changes' : meta.submitLabel}
      </Button>
    </form>
  )
}
