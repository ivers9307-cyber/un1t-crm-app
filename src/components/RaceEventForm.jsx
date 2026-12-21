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
import { ArrowLeft, Calendar, Clock, Users, Save, AlertCircle, Loader2, Plus, Trash2, BadgeEuro, ImagePlus, X as XIcon, Tv, Flag, GraduationCap, Mic, Star, DoorOpen, UserPlus, Image as ImageIcon, Mail, HeartHandshake } from 'lucide-react'
import Link from 'next/link'
import { eventSlug } from '@/lib/event-slug'
import { compressImageForUpload, parseUploadResponse, uploadEventVideo } from '@/lib/landing-media-upload'
import { generateWaveTimes } from '@/lib/wave-generate'
import { windowedWaves, resolveWaveWindowMinutes, waveWindowLabel, WAVE_WINDOW_MINUTES, WAVE_WINDOW_ALL_MINUTES, WAVE_WINDOW_CHOICES } from '@/lib/wave-window'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { CHARITY_DEFAULTS, CharitySettingsSchema, formatCents } from '@/lib/charity-donations'
import { FIND_TEAM_DEFAULTS } from '@/lib/find-team'
import PricingTiersEditor from '@/components/PricingTiersEditor'
import RegistrationQuestionsEditor from '@/components/RegistrationQuestionsEditor'
import { ENTRY_POLICY_DEFAULTS, ENTRY_POLICY_TEXT_KEYS, ENTRY_POLICY_HOURS_MAX } from '@/lib/entry-policy'
import { useLocationBrand } from './use-location-brand'

const ALL_SIZES = [1, 2, 3, 4, 5, 6, 8]

// Kind metadata. Order = picker display order. The tuple
// [icon, label, description, dateLabel, sizeLabel, sizeHint] is
// surfaced through the UI; behaviour-defining flags
// (showWaves, showLogos, hasRaceDayControl) live next to it so
// adding a new kind is a one-tuple change.
const KINDS = [
  {
    value: 'race',
    label: 'Race',
    icon: Flag,
    description: 'Multiple waves, team-first signup, race-day control panel, TV display.',
    sectionLabel: 'Race details',
    dateLabel: 'Race date',
    timeLabel: null, // races use waves, not a single start_time
    sizeLabel: 'Allowed team sizes',
    sizeHint: 'The signup form shows a radio constrained to these sizes. For each size > 1, the form renders N−1 additional name+email pairs. Hyrox formats: 1 (singles), 2 (doubles), 4 (relay).',
    submitLabel: 'Create race',
    showWaves: true,
    showLogos: true,
    defaultStaffRequired: 4,
  },
  {
    value: 'workshop',
    label: 'Workshop',
    icon: GraduationCap,
    description: 'Hands-on, capacity-limited, single time slot. Per-spot name + email capture.',
    sectionLabel: 'Workshop details',
    dateLabel: 'Workshop date',
    timeLabel: 'Start time',
    sizeLabel: 'Available group sizes',
    sizeHint: 'How customers can buy spots: 1 = solo, 2 = bring a friend, larger sizes = group buys. For sizes > 1, the signup form captures name + email for every spot.',
    submitLabel: 'Create workshop',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 1,
  },
  {
    value: 'seminar',
    label: 'Seminar',
    icon: Mic,
    description: 'Talk / lecture style, capacity-limited, single time slot.',
    sectionLabel: 'Seminar details',
    dateLabel: 'Seminar date',
    timeLabel: 'Start time',
    sizeLabel: 'Available group sizes',
    sizeHint: 'How customers can buy spots: 1 = solo, 2 = bring a friend, larger sizes = group buys. For sizes > 1, the signup form captures name + email for every spot.',
    submitLabel: 'Create seminar',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 1,
  },
  {
    value: 'open_day',
    label: 'Open day',
    icon: DoorOpen,
    description: 'Often free or token price, larger capacity, single time slot.',
    sectionLabel: 'Open day details',
    dateLabel: 'Open day date',
    timeLabel: 'Start time',
    sizeLabel: 'Available group sizes',
    sizeHint: 'How customers can buy spots: 1 = solo, 2 = bring a friend, larger sizes = group buys. For sizes > 1, the signup form captures name + email for every spot.',
    submitLabel: 'Create open day',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 2,
  },
  {
    value: 'masterclass',
    label: 'Masterclass',
    icon: Star,
    description: 'Premium one-off with a guest coach. Capacity-limited, single time slot.',
    sectionLabel: 'Masterclass details',
    dateLabel: 'Masterclass date',
    timeLabel: 'Start time',
    sizeLabel: 'Available group sizes',
    sizeHint: 'How customers can buy spots: 1 = solo, 2 = bring a friend, larger sizes = group buys. For sizes > 1, the signup form captures name + email for every spot.',
    submitLabel: 'Create masterclass',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 1,
  },
  {
    value: 'lead_gen',
    label: 'Lead Gen',
    icon: UserPlus,
    description: 'Signup form to capture name, email & phone. No date or time — drops contacts straight into the sales funnel.',
    sectionLabel: 'Lead gen form details',
    dateLabel: null,
    timeLabel: null,
    sizeLabel: null,
    sizeHint: null,
    submitLabel: 'Create form',
    showWaves: false,
    showLogos: false,
    defaultStaffRequired: 0,
    // Lead Gen is a pure data-capture form: no date/time/waves/team
    // sizes/pricing. These flags collapse the form down to the
    // essentials and tell the submit handler to skip date + wave
    // synthesis entirely.
    isLeadGen: true,
  },
]

const kindMeta = (k) => KINDS.find((x) => x.value === k) || KINDS[0]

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
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = await res.json()
    setSaving(false)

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
    <form onSubmit={handleSubmit} className="space-y-6">
      <Link href="/events" className="inline-flex items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text">
        <ArrowLeft size={16} /> Back to Events
      </Link>

      {error && (
        <div className="bg-red-500/10 border border-red-500/30 text-red-700 text-sm rounded-lg p-3 inline-flex items-start gap-2">
          <AlertCircle size={14} className="mt-0.5 shrink-0" />
          <div>
            {error}
            {publishIssues.length > 0 && (
              <ul className="mt-1 list-disc pl-4 space-y-0.5">
                {publishIssues.map((issue) => <li key={issue.code}>{issue.message}</li>)}
              </ul>
            )}
          </div>
        </div>
      )}

      {/* Kind picker. Interactive on create; locked on edit because
          changing kind on a saved event would orphan its data
          (race waves on a workshop, etc.). The lock-on-edit message
          tells the operator how to do it intentionally if needed. */}
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle">Event type</h3>
        {isEditing && (
          <p className="text-[11px] text-un1t-muted -mt-2">
            Locked after creation — changing the type would orphan registrations and waves. Create a new event if you need a different type.
          </p>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
          {KINDS.map((k) => {
            const Icon = k.icon
            const on = kind === k.value
            return (
              <button
                key={k.value}
                type="button"
                disabled={isEditing && !on}
                onClick={() => handleKindChange(k.value)}
                className={`text-left p-3 rounded-md border transition-colors ${
                  on
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-un1t-text'
                    : 'bg-un1t-bg border-un1t-border text-un1t-subtle hover:border-un1t-muted disabled:opacity-30 disabled:hover:border-un1t-border disabled:cursor-not-allowed'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <Icon size={14} />
                  <span className="text-sm font-medium">{k.label}</span>
                </div>
                <div className="text-[11px] text-un1t-subtle leading-snug">{k.description}</div>
              </button>
            )
          })}
        </div>
      </div>

      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle">{meta.sectionLabel}</h3>

        {/* EVENT-OWNER.1 — which studio runs the event. Shared or not, the
            owner decides the inbox, the templates and where new sign-ups'
            contacts live. */}
        <div>
          <label htmlFor="event-owner" className="block text-sm text-un1t-subtle mb-1">Studio</label>
          {ownerOptions.length > 1 ? (
            <select
              id="event-owner"
              value={locationId || ''}
              onChange={(e) => onOwnerChange(e.target.value)}
              className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
            >
              {ownerOptions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          ) : (
            <div id="event-owner" className="text-sm text-un1t-text">{ownerLabel || '—'}</div>
          )}
          <p className="text-[11px] text-un1t-muted mt-1">
            The studio that runs this event: its inbox, email templates and new sign-ups belong here. &ldquo;Shared&rdquo; only lists it at every studio too.
          </p>
          {ownerMoved && (
            <p className="text-[11px] text-amber-700 mt-1">
              Saving moves this event to {ownerLabel}. Its custom email templates reset to the default look, and new sign-ups&apos; contacts are filed under {ownerLabel}. Existing registrations and the public link don&apos;t change.
            </p>
          )}
        </div>

        <div>
          <label className="block text-sm text-un1t-subtle mb-1">Name *</label>
          <input
            type="text"
            required
            value={name}
            onChange={e => onNameChange(e.target.value)}
            placeholder={meta.value === 'race' ? 'Hyrox race sim — May 2026' : meta.value === 'workshop' ? 'Mobility workshop — May 2026' : meta.value === 'seminar' ? 'Nutrition seminar — May 2026' : meta.value === 'masterclass' ? 'Olympic-lift masterclass — May 2026' : 'Open day — May 2026'}
            className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
          />
        </div>

        <div>
          <label className="block text-sm text-un1t-subtle mb-1">
            Slug
            {slugAuto && <span className="ml-1 text-[10px] text-un1t-muted">(auto-derived)</span>}
          </label>
          <input
            type="text"
            value={slug}
            onChange={e => { const v = e.target.value.toLowerCase(); setSlug(v); setSlugAuto(!v) }}
            disabled={isEditing}
            pattern="^[a-z0-9]+(-[a-z0-9]+)*$"
            placeholder={autoSlug}
            className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text font-mono disabled:opacity-50"
          />
          <p className="text-[11px] text-un1t-muted mt-1">
            Public signup page is at <span className="font-mono">/event/{slug || autoSlug}</span>.
            {!isEditing && slugAuto && ' Built from the studio, date and first start time. Type your own to override it (a number is added if it is taken).'}
            {isEditing && ' Slug cannot be changed after creation (would break shared links).'}
          </p>
          {/* QR-code download is operator-only and only renders for
              saved events (it needs an id to look up). Right-aligned
              under the slug field so it sits visually with the
              public-URL line. */}
          {isEditing && race?.id && (
            <a
              href={`/api/events/${race.id}/qr-code`}
              download
              className="mt-2 inline-flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300"
              title="Download a printable QR code that links to the public signup page"
            >
              <ImagePlus size={12} /> Download QR code (PNG)
            </a>
          )}
        </div>

        <div>
          <label className="block text-sm text-un1t-subtle mb-1">Description</label>
          <textarea
            value={description}
            onChange={e => setDescription(e.target.value)}
            rows={3}
            placeholder={meta.value === 'race' ? 'Tell teams what to expect…' : 'Tell attendees what to expect — agenda, materials, who it\'s for…'}
            className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
          />
        </div>
      </div>

      {!meta.isLeadGen && (
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
          <Calendar size={14} /> {meta.dateLabel}
        </h3>
        <div>
          <input
            type="date"
            required
            value={raceDate}
            onChange={e => setRaceDate(e.target.value)}
            className="w-56 bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
          />
        </div>

        {/* Non-race kinds: start time(s) + capacity, replacing the
            waves UI block below. One row by default; EVENT-MULTITIME.1
            adds more (customers then pick a time on the public page). */}
        {!meta.showWaves && (
          <div className="pt-2 border-t border-un1t-border space-y-2">
            <div className="grid grid-cols-[1fr_1fr_auto] gap-3">
              <label className="block text-sm text-un1t-subtle">{meta.timeLabel} *</label>
              <label className="block text-sm text-un1t-subtle">Capacity</label>
              <span className="w-8" />
            </div>
            {timeSlots.map((slot, i) => (
              <div key={slot.id || `new-${i}`} className="grid grid-cols-[1fr_1fr_auto] gap-3 items-center">
                <input
                  type="time"
                  required
                  title="Start time"
                  value={slot.start_time}
                  onChange={e => updateTimeSlot(i, { start_time: e.target.value })}
                  className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Unlimited"
                  title="Spots at this time (empty = unlimited)"
                  value={slot.capacity}
                  onChange={e => updateTimeSlot(i, { capacity: e.target.value })}
                  className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
                />
                {timeSlots.length > 1 ? (
                  <button
                    type="button"
                    onClick={() => setTimeSlots(prev => prev.filter((_, j) => j !== i))}
                    aria-label={`Remove time ${slot.start_time || i + 1}`}
                    className="w-8 h-8 flex items-center justify-center rounded-md text-un1t-muted hover:text-red-400 hover:bg-un1t-bg"
                  >
                    <Trash2 size={14} />
                  </button>
                ) : <span className="w-8" />}
              </div>
            ))}
            <div className="flex items-start justify-between gap-3">
              <p className="text-[11px] text-un1t-muted">
                {timeSlots.length > 1
                  ? 'Spots per time. Empty = unlimited. Customers choose a time when they book.'
                  : 'Total spots. Empty = unlimited.'}
              </p>
              <button
                type="button"
                onClick={() => setTimeSlots(prev => [...prev, { start_time: '', capacity: prev[prev.length - 1]?.capacity || '', label: '' }])}
                className="shrink-0 inline-flex items-center gap-1 text-xs text-un1t-subtle hover:text-un1t-text"
              >
                <Plus size={11} /> Add another time
              </button>
            </div>
          </div>
        )}
      </div>
      )}

      {/* Waves — race only. Non-race kinds use the single
          start_time + capacity inputs above. */}
      {meta.showWaves && (
        <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
              <Clock size={14} /> Waves
            </h3>
            <button
              type="button"
              onClick={() => setWaves(prev => [...prev, { start_time: '', capacity: '', label: '' }])}
              className="text-xs text-blue-400 hover:text-blue-300 inline-flex items-center gap-1"
            >
              <Plus size={11} /> Add wave
            </button>
          </div>
          <p className="text-[11px] text-un1t-subtle -mt-2">
            Multiple start times throughout the race day. Each wave has its own capacity. Teams pick a
            wave at signup. Per-wave capacity is soft-enforced at signup time (a fast-fingered team
            can in theory squeeze in over the cap during a near-simultaneous signup; acceptable for v1).
            Signup only offers the start times inside the window below. Later times release as earlier
            waves fill.
          </p>

          {/* WAVEWIN.2 — how much of the day signup opens with. */}
          <div className="border border-un1t-border rounded-md p-3 bg-un1t-bg space-y-1.5">
            <label htmlFor="wave-window" className="block text-[11px] font-semibold uppercase tracking-wider text-un1t-subtle">
              Start times on offer
            </label>
            <select
              id="wave-window"
              value={waveWindow}
              onChange={(e) => setWaveWindow(e.target.value)}
              className="w-full sm:w-72 bg-un1t-surface border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
            >
              {waveWindowOptions.map((minutes) => (
                <option key={minutes} value={minutes === WAVE_WINDOW_MINUTES ? '' : String(minutes)}>
                  {minutes === WAVE_WINDOW_ALL_MINUTES
                    ? 'Every start time at once'
                    : `The next ${waveWindowLabel(minutes)}${minutes === WAVE_WINDOW_MINUTES ? ' (standard)' : ''}`}
                </option>
              ))}
            </select>
            <p className="text-[11px] text-un1t-muted">
              Counted from the earliest wave that still has space.
              {waveWindowPreview && (
                <> Signup opens with {waveWindowPreview.shown === waveWindowPreview.total
                  ? `all ${waveWindowPreview.total} waves`
                  : `${waveWindowPreview.shown} of the ${waveWindowPreview.total} waves`}.</>
              )}
            </p>
          </div>

          {/* WAVEGEN.1 — generate the whole day in one go. Generated
              rows land in the editable list below, so one-off tweaks
              (a lunch gap, a different cap on the last wave) are still
              a normal edit. */}
          <div className="border border-un1t-border rounded-md p-3 bg-un1t-bg space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-un1t-subtle">
              Generate waves
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-[110px_110px_120px_120px_auto] gap-2 items-center">
              <input
                type="time"
                value={genStart}
                onChange={e => setGenStart(e.target.value)}
                title="First wave start time"
                className="bg-un1t-surface border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
              />
              <input
                type="time"
                value={genEnd}
                onChange={e => setGenEnd(e.target.value)}
                title="Last wave start time"
                className="bg-un1t-surface border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
              />
              <input
                type="number"
                min={1}
                placeholder="Every (min)"
                value={genEvery}
                onChange={e => setGenEvery(e.target.value)}
                title="Minutes between wave starts"
                className="bg-un1t-surface border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
              />
              <input
                type="number"
                min={1}
                placeholder="Teams/wave"
                value={genCapacity}
                onChange={e => setGenCapacity(e.target.value)}
                title="Capacity per wave (empty = unlimited)"
                className="bg-un1t-surface border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
              />
              <button
                type="button"
                disabled={generatedTimes.length === 0}
                onClick={() => {
                  setWaves(generatedTimes.map((t) => ({
                    start_time: t,
                    capacity: genCapacity || '',
                    label: '',
                  })))
                }}
                className="text-xs font-semibold bg-un1t-text text-un1t-surface rounded-md px-3 py-2 disabled:opacity-40"
              >
                Generate{generatedTimes.length > 0 ? ` ${generatedTimes.length} waves` : ''}
              </button>
            </div>
            <p className="text-[11px] text-un1t-muted">
              First start, last start, minutes between waves, capacity per wave. Generating replaces the
              current wave list.
            </p>
          </div>

          <div className="space-y-2">
            {waves.map((w, i) => (
              <div key={i} className="grid grid-cols-[110px_120px_1fr_auto] gap-2 items-center">
                <input
                  type="time"
                  required
                  value={w.start_time}
                  onChange={e => setWaves(prev => prev.map((x, j) => j === i ? { ...x, start_time: e.target.value } : x))}
                  className="bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
                />
                <input
                  type="number"
                  min={1}
                  placeholder="Unlimited"
                  value={w.capacity}
                  onChange={e => setWaves(prev => prev.map((x, j) => j === i ? { ...x, capacity: e.target.value } : x))}
                  className="bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
                  title="Max teams in this wave (empty = unlimited)"
                />
                <input
                  type="text"
                  placeholder="Label (optional, e.g. Morning)"
                  value={w.label}
                  onChange={e => setWaves(prev => prev.map((x, j) => j === i ? { ...x, label: e.target.value } : x))}
                  className="bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
                />
                <button
                  type="button"
                  onClick={() => setWaves(prev => prev.length > 1 ? prev.filter((_, j) => j !== i) : prev)}
                  disabled={waves.length === 1}
                  className="text-un1t-subtle hover:text-red-700 disabled:opacity-30 p-1"
                  title={waves.length === 1 ? 'A race must have at least one wave' : 'Remove this wave'}
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
          <Clock size={14} /> Registration window
        </h3>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-sm text-un1t-subtle mb-1">Opens</label>
            <input
              type="datetime-local"
              value={registrationOpensAt}
              onChange={e => setRegistrationOpensAt(e.target.value)}
              className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
            />
            <p className="text-[11px] text-un1t-muted mt-1">Empty = open from now.</p>
          </div>
          <div>
            <label className="block text-sm text-un1t-subtle mb-1">Closes</label>
            <input
              type="datetime-local"
              value={registrationClosesAt}
              onChange={e => setRegistrationClosesAt(e.target.value)}
              className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
            />
            <p className="text-[11px] text-un1t-muted mt-1">Empty = closes when the {meta.value === 'race' ? 'last wave' : 'event'} starts.</p>
          </div>
        </div>
      </div>

      {/* Mig 125: staffing requirement for the studio overview demand
          classifier on /schedule. Pre-fills from the kind's default
          when the operator hasn't manually edited it. Hidden for
          lead_gen — a data-capture form isn't a staffed occurrence. */}
      {!meta.isLeadGen && (
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
          <Users size={14} /> Staffing
        </h3>
        <div>
          <label className="block text-sm text-un1t-subtle mb-1">Staff required *</label>
          <input
            type="number"
            min={0}
            max={50}
            step={1}
            required
            value={staffRequired}
            onChange={e => { setStaffRequired(e.target.value); setStaffRequiredTouched(true) }}
            className="w-32 bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text tabular-nums"
          />
          <p className="text-[11px] text-un1t-muted mt-1">
            How many staff are needed to run this {meta.label.toLowerCase()}.
            Used by the studio overview on <code>/schedule</code> to flag undermanned days.
            Default for {meta.label.toLowerCase()}: {meta.defaultStaffRequired}.
            {' '}Set <strong>0</strong> if covered by another role already on shift.
          </p>
        </div>
      </div>
      )}

      {!meta.isLeadGen && (
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
          <Users size={14} /> {meta.sizeLabel}
        </h3>
        <p className="text-[11px] text-un1t-subtle">
          {meta.sizeHint}
        </p>
        <div className="flex flex-wrap gap-2">
          {ALL_SIZES.map(s => {
            const on = allowedTeamSizes.includes(s)
            return (
              <button
                key={s}
                type="button"
                onClick={() => setAllowedTeamSizes(prev =>
                  prev.includes(s) ? prev.filter(x => x !== s) : [...prev, s].sort((a, b) => a - b)
                )}
                className={`text-xs px-3 py-1.5 rounded-md border ${
                  on
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-700'
                    : 'bg-un1t-bg border-un1t-border text-un1t-subtle hover:border-un1t-muted'
                }`}
              >
                {s}-{s === 1
                  ? (meta.value === 'race' ? 'person' : 'spot')
                  : (meta.value === 'race' ? 'people' : 'spots')}
              </button>
            )
          })}
        </div>
      </div>
      )}

      {!meta.isLeadGen && (
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-3">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
          <Users size={14} /> Capacity counts
        </h3>
        <p className="text-[11px] text-un1t-subtle">
          {meta.value === 'race'
            ? 'Whether each wave’s capacity limits the number of teams or the total number of people across all teams.'
            : 'Whether the capacity limits the number of signups or the total number of people (a group can bring several).'}
        </p>
        <div className="inline-flex rounded-md border border-un1t-border overflow-hidden">
          {[
            { value: 'teams', label: meta.value === 'race' ? 'Teams' : 'Signups' },
            { value: 'people', label: 'People' },
          ].map(opt => {
            const on = capacityMode === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => { setCapacityMode(opt.value); setCapacityModeTouched(true) }}
                className={`text-xs px-4 py-1.5 ${
                  on
                    ? 'bg-emerald-500/15 text-emerald-700 font-medium'
                    : 'bg-un1t-bg text-un1t-subtle hover:text-un1t-text'
                }`}
              >
                {opt.label}
              </button>
            )
          })}
        </div>
        <p className="text-[11px] text-un1t-muted">
          {capacityMode === 'people'
            ? 'A capacity of 40 means 40 people — a group only fits if the whole group fits.'
            : `A capacity of 40 means 40 ${meta.value === 'race' ? 'teams' : 'signups'}, regardless of group size.`}
        </p>
      </div>
      )}

      {!meta.isLeadGen && (
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
          <BadgeEuro size={14} /> Pricing
        </h3>
        <p className="text-[11px] text-un1t-subtle -mt-2">
          Per-person pricing. Mixed groups pay each head at their own rate (e.g. 2 members + 2
          non-members on a 4-{meta.value === 'race' ? 'person team' : 'spot group'} = 2 × member fee + 2 × non-member fee). Leave a fee blank
          to make that category free. {brand ? `${brand} members` : 'Members'} are matched by the email on their member account.
        </p>

        {/* EVENTS-HOST.4 — payout routing: who gets paid for this event */}
        <div className="pb-1">
          <label className="block text-sm text-un1t-subtle mb-1">Who gets paid</label>
          {stripeHosts.length === 0 ? (
            <p className="text-[11px] text-un1t-muted">
              {PLATFORM_NAME} (settles via Revolut). Add a third-party host in{' '}
              <Link href="/settings/hosts" className="text-un1t-text underline">Settings → Event hosts</Link>{' '}
              to pay someone else directly.
            </p>
          ) : (
            <>
              <select
                value={hostId}
                onChange={(e) => setHostId(e.target.value)}
                className="w-full max-w-md bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
              >
                <option value="">{PLATFORM_NAME} (settles via Revolut)</option>
                {stripeHosts.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}{h.charges_enabled ? '' : ' — Stripe not connected'}
                  </option>
                ))}
              </select>
              {selectedHost ? (
                <p className="text-[11px] text-un1t-muted mt-1">
                  Tickets settle to {selectedHost.name}&apos;s own Stripe account, with {PLATFORM_NAME}&apos;s €{(((selectedHost.platform_fee_cents ?? 0)) / 100).toFixed(2)} booking fee added per ticket.
                </p>
              ) : (
                <p className="text-[11px] text-un1t-muted mt-1">
                  {brand ? `${brand} event` : 'Internal event'} — ticket money settles to {PLATFORM_NAME} via Revolut.
                </p>
              )}
              {selectedHost && !selectedHost.charges_enabled && (
                <p className="mt-1 text-[11px] text-amber-700">
                  {selectedHost.name} hasn&apos;t finished connecting Stripe — this event can&apos;t take paid registrations until they do.{' '}
                  <Link href={`/settings/hosts/${selectedHost.id}`} className="underline">Finish setup</Link>.
                </p>
              )}
            </>
          )}
          {showHireFeeOverride && (
            <div className="mt-3">
              <label htmlFor="event-hire-fee" className="block text-sm text-un1t-subtle mb-1">Venue hire fee for this event (€)</label>
              <input
                id="event-hire-fee"
                type="number"
                min={0}
                max={10000}
                step="0.01"
                inputMode="decimal"
                value={hireFeeOverride}
                onChange={(e) => setHireFeeOverride(e.target.value)}
                placeholder={hireFeeHost.venue_hire_fee_cents ? (hireFeeHost.venue_hire_fee_cents / 100).toFixed(2) : '0.00'}
                className="w-40 bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
              />
              <p className="text-[11px] text-un1t-muted mt-1">
                Leave blank to use {hireFeeHost.name}&apos;s fee ({`€${(((hireFeeHost.venue_hire_fee_cents ?? 0)) / 100).toFixed(2)}`}); 0 means no fee for this event. A fee already being charged or paid keeps its amount.
              </p>
            </div>
          )}
        </div>

        <div>
          <label className="block text-sm text-un1t-subtle mb-1">Non-member fee (€ per person)</label>
          <input
            type="number"
            min={0}
            step="0.01"
            value={nonMemberFee}
            onChange={e => setNonMemberFee(e.target.value)}
            placeholder="Free"
            className="w-40 bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
          />
          <p className="text-[11px] text-un1t-muted mt-1">
            Charged per non-member entrant. Leave empty for a free {meta.value === 'race' ? 'race' : 'event'}.
          </p>
        </div>

        {/* TIERS.1 — early bird, capacity tiers and a group price replace the
            non-member fee while they apply. */}
        <div>
          <label className="block text-sm text-un1t-subtle mb-1">Pricing tiers <span className="text-un1t-muted">(optional)</span></label>
          <PricingTiersEditor value={pricingTiers} onChange={setPricingTiers} />
        </div>

        {/* CALENDAR.1 — the "add to calendar" entry's length. */}
        <div>
          <label className="block text-sm text-un1t-subtle mb-1">Duration (minutes) <span className="text-un1t-muted">(optional)</span></label>
          <input
            type="number"
            min={5}
            max={1440}
            step={1}
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(e.target.value)}
            placeholder={kind === 'race' ? '120' : '60'}
            className="w-40 bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
          />
          <p className="text-[11px] text-un1t-muted mt-1">For the calendar entry customers add. Blank = {kind === 'race' ? '2 hours' : '1 hour'}.</p>
        </div>

        {/* SHELLYEVENTS.2 — the studio it is held at keeps that studio's
            lights, power and air conditioning on for the event. */}
        {!meta.isLeadGen && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="re-held-at" className="block text-sm text-un1t-subtle mb-1">Where is it held?</label>
              <select
                id="re-held-at"
                value={venueChoice}
                onChange={(e) => setVenueChoice(e.target.value)}
                className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
              >
                <option value="">{hostId ? 'Somewhere else' : 'This studio'}</option>
                {locationOptions.filter((o) => hostId || o.id !== locationId).map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
                {!hostId && <option value="offsite">Somewhere else</option>}
              </select>
              <p className="text-[11px] text-un1t-muted mt-1">The studio is kept on while the event runs, for the time set under Automations. Somewhere else leaves every studio alone.</p>
            </div>
          </div>
        )}

        {/* QUESTIONS.1 — asked at signup; answers appear on the Teams page and in the export. */}
        <div>
          <label className="block text-sm text-un1t-subtle mb-1">Questions at signup <span className="text-un1t-muted">(optional)</span></label>
          <RegistrationQuestionsEditor value={registrationQuestions} onChange={setRegistrationQuestions} />
        </div>

        {/* EVENTFORM.1 — the phone field is always on the form; this decides
            whether a booking can be made without one. */}
        <div className="flex items-center justify-between gap-3 pt-2 border-t border-un1t-border">
          <div>
            <div className="text-sm text-un1t-text">Require a phone number</div>
            <div className="text-[11px] text-un1t-subtle">When off, the signup form still asks for a phone number but people can book without one. WhatsApp reminders reach only people who gave a number.</div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={phoneRequired}
            aria-label="Require a phone number"
            onClick={() => setPhoneRequired(v => !v)}
            className={`shrink-0 w-10 h-5 rounded-full ${phoneRequired ? 'bg-amber-500' : 'bg-un1t-border'}`}
          >
            <div className={`w-4 h-4 rounded-full bg-white transition-transform ${phoneRequired ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-un1t-border">
          <div>
            <div className="text-sm text-un1t-text">Different pricing for {memberNoun}</div>
            <div className="text-[11px] text-un1t-subtle">When on, the signup form validates member emails and applies the member rate per verified head.</div>
          </div>
          <button
            type="button"
            onClick={() => setMemberPricingEnabled(v => !v)}
            className={`shrink-0 w-10 h-5 rounded-full ${memberPricingEnabled ? 'bg-emerald-500' : 'bg-un1t-border'}`}
          >
            <div className={`w-4 h-4 rounded-full bg-white transition-transform ${memberPricingEnabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </button>
        </div>

        {memberPricingEnabled && (
          <div className="pl-2">
            <label className="block text-sm text-un1t-subtle mb-1">Member fee (€ per person)</label>
            <input
              type="number"
              min={0}
              step="0.01"
              value={memberFee}
              onChange={e => setMemberFee(e.target.value)}
              placeholder="Free for members"
              className="w-40 bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
            />
            <p className="text-[11px] text-un1t-muted mt-1">
              Empty = members enter free. Members are matched against contacts with active membership at the {meta.value === 'race' ? 'race\'s' : 'event\'s'} location.
            </p>
          </div>
        )}

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-un1t-border">
          <div>
            <div className="text-sm text-un1t-text">Members only</div>
            <div className="text-[11px] text-un1t-subtle">Refuse signups containing any unverified members. Independent of pricing — a free members-only {meta.value === 'race' ? 'race' : 'event'} is valid.</div>
          </div>
          <button
            type="button"
            onClick={() => setMembersOnly(v => !v)}
            className={`shrink-0 w-10 h-5 rounded-full ${membersOnly ? 'bg-amber-500' : 'bg-un1t-border'}`}
          >
            <div className={`w-4 h-4 rounded-full bg-white transition-transform ${membersOnly ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 pt-2 border-t border-un1t-border">
          <div>
            <div className="text-sm text-un1t-text">Shared across all locations</div>
            <div className="text-[11px] text-un1t-subtle">Show this {meta.value === 'race' ? 'race' : 'event'} in every studio&apos;s events list, not just its own location.</div>
          </div>
          <button
            type="button"
            onClick={() => setShared(v => !v)}
            className={`shrink-0 w-10 h-5 rounded-full ${shared ? 'bg-indigo-500' : 'bg-un1t-border'}`}
          >
            <div className={`w-4 h-4 rounded-full bg-white transition-transform ${shared ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </button>
        </div>
      </div>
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

      {/* TV-display logos. Race-only — non-race kinds don't have a
          TV display board. Within race, only shown after the event
          exists because the upload route needs an id to namespace
          the storage path. */}
      {meta.showLogos && (
        <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
          <div className="flex items-start gap-3">
            <Tv size={18} className="text-un1t-subtle mt-0.5 shrink-0" />
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle">TV display logos</h3>
              <p className="text-[11px] text-un1t-subtle mt-1">
                Up to 3 logos rendered centred in the header of <code>/event/&lt;slug&gt;/display</code>. Use the same height across logos for the cleanest look. PNG/JPEG/WebP/SVG, max 2MB each.
              </p>
            </div>
          </div>

          {!isEditing ? (
            <div className="bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-[11px] text-un1t-subtle">
              Save the race first — you&apos;ll be able to add logos after it&apos;s created.
            </div>
          ) : (
            <>
              {logoError && (
                <div className="bg-red-500/10 border border-red-500/30 text-red-700 text-xs rounded-md px-3 py-2">
                  {logoError}
                </div>
              )}
              <div className="grid grid-cols-3 gap-3">
                {[0, 1, 2].map((slot) => (
                  <LogoSlot
                    key={slot}
                    slot={slot}
                    url={logos[slot]}
                    busy={logoBusy === slot}
                    onPick={(file) => handleLogoUpload(slot, file)}
                    onRemove={() => handleLogoRemove(slot)}
                  />
                ))}
              </div>
              <p className="text-[11px] text-un1t-muted">
                Logo bytes save immediately. The slot order doesn&apos;t persist until you click <strong>Save Changes</strong> below.
              </p>
            </>
          )}
        </div>
      )}

      {/* Public-page hero image + accent colour. Shown for every kind —
          every public event page has a hero. The upload UX mirrors the
          TV-logo slot but as a single hero: it needs a saved event
          first (the /hero route namespaces storage by id), whereas the
          accent colour persists via the main save payload and so is
          always editable. */}
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
        <div className="flex items-start gap-3">
          <ImageIcon size={18} className="text-un1t-subtle mt-0.5 shrink-0" />
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle">Hero image</h3>
            <p className="text-[11px] text-un1t-subtle mt-1">
              A wide banner shown at the top of the public {meta.value === 'race' ? 'race' : 'event'} page. PNG/JPEG/WebP, max 5MB.
            </p>
          </div>
        </div>

        {!isEditing ? (
          <div className="bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-[11px] text-un1t-subtle">
            Save the {meta.value === 'race' ? 'race' : 'event'} first — you&apos;ll be able to add a hero image after it&apos;s created.
          </div>
        ) : (
          <>
            {heroError && (
              <div className="bg-red-500/10 border border-red-500/30 text-red-700 text-xs rounded-md px-3 py-2">
                {heroError}
              </div>
            )}
            {heroUrl ? (
              <div className="relative bg-un1t-bg border border-un1t-border rounded-md overflow-hidden">
                { }
                <img src={heroUrl} alt="Event hero" className="w-full max-h-56 object-cover" />
                <button
                  type="button"
                  onClick={handleHeroRemove}
                  disabled={heroBusy}
                  className="absolute top-2 right-2 bg-un1t-surface/90 border border-un1t-border rounded-full p-1 text-un1t-subtle hover:text-red-500 disabled:opacity-50"
                  title="Remove hero image"
                >
                  {heroBusy ? <Loader2 size={14} className="animate-spin" /> : <XIcon size={14} />}
                </button>
              </div>
            ) : (
              <label
                htmlFor="event-hero-input"
                className={`bg-un1t-bg border-2 border-dashed border-un1t-border hover:border-un1t-muted rounded-md h-40 flex flex-col items-center justify-center text-un1t-subtle cursor-pointer ${heroBusy ? 'opacity-50 pointer-events-none' : ''}`}
              >
                {heroBusy ? <Loader2 size={24} className="animate-spin" /> : <ImagePlus size={24} />}
                <span className="text-[11px] mt-1">{heroBusy ? 'Uploading…' : 'Add hero image'}</span>
                <input
                  id="event-hero-input"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0]
                    if (f) handleHeroUpload(f)
                    e.target.value = '' // reset so re-picking the same file fires onChange
                  }}
                />
              </label>
            )}
            <p className="text-[11px] text-un1t-muted">
              Image bytes save immediately.
            </p>
          </>
        )}

        {/* Accent colour — optional, clearable. Persisted via the main
            save payload, so it's editable on create and edit. */}
        <div className="pt-3 border-t border-un1t-border">
          <label className="block text-sm text-un1t-subtle mb-1">Accent colour</label>
          <div className="flex items-center gap-3">
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(accentHex) ? accentHex : '#000000'}
              onChange={e => setAccentHex(e.target.value)}
              aria-label="Accent colour picker"
              className="h-9 w-12 bg-un1t-bg border border-un1t-border rounded-md cursor-pointer p-0.5"
            />
            <input
              type="text"
              value={accentHex}
              onChange={e => setAccentHex(e.target.value.trim())}
              placeholder="#000000"
              pattern="^#[0-9a-fA-F]{6}$"
              className="w-32 bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text font-mono"
            />
            {accentHex && (
              <button
                type="button"
                onClick={() => setAccentHex('')}
                className="text-xs text-un1t-subtle hover:text-red-700"
              >
                Clear
              </button>
            )}
          </div>
          <p className="text-[11px] text-un1t-muted mt-1">
            Optional brand colour for the public {meta.value === 'race' ? 'race' : 'event'} page. Leave blank to use the default.
          </p>
        </div>
      </div>

      {/* EVENTS-EMAILCFG.1 — per-event email styling. Configures the two
          live transactional emails this event sends: the signup
          confirmation and the pre-event reminder. Blank fields keep the
          current default copy, wrapped in the branded shell that the accent
          colour + hero image above already tint. Hidden for lead_gen — a
          capture form sends neither a confirmation nor a reminder. */}
      {!meta.isLeadGen && (
        <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-5">
          <div className="flex items-start gap-3">
            <Mail size={18} className="text-un1t-subtle mt-0.5 shrink-0" />
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle">Emails</h3>
              <p className="text-[11px] text-un1t-subtle mt-1">
                Style the signup confirmation, the pre-event reminder, the entry-moved notice and the waitlist offer this {meta.value === 'race' ? 'race' : 'event'} sends.
                Leave a field blank to keep the current default. The accent colour + hero image set above already brand these emails.
              </p>
            </div>
          </div>

          {/* EVENT-COMMS-LOC (mig 553) — host events sit on a sender-less
              per-host anchor location, so their texts/emails need a real
              studio location's identity to send from. Hidden for internal
              events (hostId empty) — those already send from their
              own location. */}
          {hostId && (
            <div className="pb-1">
              <label className="block text-sm text-un1t-subtle mb-1">Send comms from</label>
              <select
                value={sendingLocationId}
                onChange={(e) => setSendingLocationId(e.target.value)}
                className="w-full max-w-md bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
              >
                {locationOptions.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}{o.is_master ? ' (default)' : ''}</option>
                ))}
              </select>
              <p className="text-[11px] text-un1t-muted mt-1">
                Which {brand ? `${brand} ` : ''}location&apos;s email identity this event&apos;s emails use.
              </p>
            </div>
          )}

          <EventEmailFields
            title="Signup confirmation"
            description="Sent as soon as a signup is confirmed. The default copy ends with a link where the customer can change their date; custom copy keeps it only if it includes {{manage_url}}."
            subject={confirmationSubject}
            onSubject={setConfirmationSubject}
            subjectPlaceholder="{{event_name}} — you're in!"
            intro={confirmationIntro}
            onIntro={setConfirmationIntro}
            introPlaceholder="What's next: arrive 10-15 minutes early, bring water + a towel…"
            templateId={confirmationTemplateId}
            onTemplateId={setConfirmationTemplateId}
            templates={emailTemplates}
            extraTags={['{{manage_url}}', '{{amount}}', '{{amount_per_person}}']}
          />

          <div className="pt-4 border-t border-un1t-border">
            <EventEmailFields
              title="Pre-event reminder"
              description="Sent automatically 3 days and 1 day before the event."
              subject={reminderSubject}
              onSubject={setReminderSubject}
              subjectPlaceholder="Reminder: {{event_name}} is tomorrow"
              intro={reminderIntro}
              onIntro={setReminderIntro}
              introPlaceholder="Before you arrive: get here 10-15 minutes early, bring water + a towel…"
              templateId={reminderTemplateId}
              onTemplateId={setReminderTemplateId}
              templates={emailTemplates}
            />
          </div>

          <div className="pt-4 border-t border-un1t-border">
            <EventEmailFields
              title="Entry moved"
              description="Sent when an entry is moved onto this event from another one, by staff or by the customer from their own entry page. Carries the new date, time and fresh QR codes. The default copy ends with the change-your-date link; custom copy keeps it only if it includes {{manage_url}}."
              subject={movedSubject}
              onSubject={setMovedSubject}
              subjectPlaceholder="Your entry has moved to {{event_name}}"
              intro={movedIntro}
              onIntro={setMovedIntro}
              introPlaceholder="What's next: arrive 10-15 minutes before your start, bring water and a towel. Your old tickets no longer work."
              showTemplate={false}
              extraTags={['{{old_event_name}}', '{{old_when}}', '{{manage_url}}']}
            />
          </div>

          <div className="pt-4 border-t border-un1t-border">
            <EventEmailFields
              title="Pay the difference"
              description="The payment-link email staff send for a moved entry's price difference. The pay button and the 24-hour note are always included. The receipt sent once it is paid uses fixed wording."
              subject={gapSubject}
              onSubject={setGapSubject}
              subjectPlaceholder="The price difference for {{event_name}}"
              intro={gapIntro}
              onIntro={setGapIntro}
              introPlaceholder="Questions about the difference? Reply to this email."
              showTemplate={false}
              extraTags={['{{difference}}', '{{old_event_name}}']}
            />
          </div>

          <div className="pt-4 border-t border-un1t-border">
            <EventEmailFields
              title="Waitlist offer"
              description="Sent to everyone on the waitlist at once when a spot opens up. The Book now button and the link are always included; the first to book gets the place."
              subject={waitlistSubject}
              onSubject={setWaitlistSubject}
              subjectPlaceholder="A spot opened up for {{event_name}}"
              intro={waitlistIntro}
              onIntro={setWaitlistIntro}
              introPlaceholder="It goes to the first person to book. If it's gone by the time you look, you stay on the list."
              showTemplate={false}
              extraTags={['{{claim_url}}']}
            />
          </div>
        </div>
      )}

      {/* Glofox sync (GLOFOX3.3 / mig 145). Operator opts each event
          in. When on, every confirmed public registration on this
          event pushes the registrant + every team_member with a
          contact to Glofox in create-and-trial mode after the
          registration lands. For race kinds this means every team
          member (captain + others); for non-race kinds, the single
          registrant. */}
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
            <UserPlus size={14} /> Glofox sync
          </h3>
          <button
            type="button"
            onClick={() => setCreateInGlofox(v => !v)}
            className={`shrink-0 w-10 h-5 rounded-full ${createInGlofox ? 'bg-emerald-500' : 'bg-un1t-border'}`}
          >
            <div className={`w-4 h-4 rounded-full bg-white transition-transform ${createInGlofox ? 'translate-x-5' : 'translate-x-0.5'}`} />
          </button>
        </div>
        <p className="text-[11px] text-un1t-subtle">
          When on, every confirmed registration on this {meta.value === 'race' ? 'race' : 'event'} pushes
          the registrant
          {meta.value === 'race' ? ' AND every team member ' : ' '}
          to Glofox: first we search by email and link if a Glofox account already
          exists; if not, we create a fresh Glofox account, attach this location&apos;s
          trial membership, and tag the contact for the welcome sequence. The member
          sets their own password with Forgot password? in the Glofox app: no password
          is saved or emailed.
        </p>
        {createInGlofox && (
          <p className="text-[11px] text-amber-700">
            Make sure the trial membership picker is set on
            <span className="text-un1t-text"> Settings → Locations → Glofox Integration</span>
            {' '}for this location, otherwise pushes will land in the Review tab as
            <em> needs_review</em>.
          </p>
        )}
      </div>

      {/* PUBLISHCHECK.1 — shown on create too: an event saved Active is on
          sale at once and is checked first, so a new event that is not ready
          can be saved with Active off. */}
      <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 flex items-center justify-between">
        <div>
          <div className="text-sm text-un1t-text">Active</div>
          <div className="text-[11px] text-un1t-subtle">Inactive {meta.value === 'race' ? 'races' : 'events'} are hidden from public signup but kept for history.</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={active}
          aria-label="Active"
          onClick={() => setActive(v => !v)}
          className={`shrink-0 w-10 h-5 rounded-full ${active ? 'bg-emerald-500' : 'bg-un1t-border'}`}
        >
          <div className={`w-4 h-4 rounded-full bg-white transition-transform ${active ? 'translate-x-5' : 'translate-x-0.5'}`} />
        </button>
      </div>

      <button
        type="submit"
        disabled={saving}
        className="w-full inline-flex items-center justify-center gap-2 bg-un1t-text text-un1t-bg font-medium text-sm py-2.5 rounded-md hover:bg-un1t-accent disabled:opacity-50"
      >
        {saving ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
        {saving ? 'Saving…' : isEditing ? 'Save Changes' : meta.submitLabel}
      </button>
    </form>
  )
}

// Mig 092: a single TV-logo slot. Empty state shows a dashed
// dropzone-style button; populated state shows the image with a
// remove (X) button. Clicking the slot opens the file picker.
function LogoSlot({ slot, url, busy, onPick, onRemove }) {
  const inputId = `race-logo-input-${slot}`
  if (url) {
    return (
      <div className="relative bg-un1t-bg border border-un1t-border rounded-md aspect-video flex items-center justify-center p-3 group">
        { }
        <img src={url} alt={`Logo ${slot + 1}`} className="max-h-full max-w-full object-contain" />
        <button
          type="button"
          onClick={onRemove}
          disabled={busy}
          className="absolute top-1 right-1 bg-un1t-surface/90 border border-un1t-border rounded-full p-1 text-un1t-subtle hover:text-red-500 disabled:opacity-50"
          title="Remove logo"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <XIcon size={12} />}
        </button>
        <span className="absolute bottom-1 left-2 text-[10px] text-un1t-muted">Slot {slot + 1}</span>
      </div>
    )
  }
  return (
    <label
      htmlFor={inputId}
      className={`bg-un1t-bg border-2 border-dashed border-un1t-border hover:border-un1t-muted rounded-md aspect-video flex flex-col items-center justify-center text-un1t-subtle cursor-pointer ${busy ? 'opacity-50 pointer-events-none' : ''}`}
    >
      {busy ? <Loader2 size={20} className="animate-spin" /> : <ImagePlus size={20} />}
      <span className="text-[11px] mt-1">{busy ? 'Uploading…' : `Add logo ${slot + 1}`}</span>
      <input
        id={inputId}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/svg+xml"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          if (f) onPick(f)
          e.target.value = '' // reset so re-picking the same file fires onChange
        }}
      />
    </label>
  )
}

// EVENTS-EMAILCFG.1 — one email's operator controls: a subject line, an
// intro/body textarea (with a merge-tag hint), and an "Advanced" full-template
// picker. Presentation only — all state lives in RaceEventForm. A blank
// subject/intro falls back to the default copy server-side; the picker's empty
// option keeps the branded shell (tinted by the event's accent + hero image).
function EventEmailFields({
  title,
  description,
  subject,
  onSubject,
  subjectPlaceholder,
  intro,
  onIntro,
  introPlaceholder,
  templateId,
  onTemplateId,
  templates,
  showTemplate = true,
  extraTags = [],
}) {
  return (
    <div className="space-y-3">
      <div>
        <h4 className="text-sm font-medium text-un1t-text">{title}</h4>
        <p className="text-[11px] text-un1t-subtle">{description}</p>
      </div>

      <div>
        <label className="block text-sm text-un1t-subtle mb-1">Subject</label>
        <input
          type="text"
          value={subject}
          onChange={(e) => onSubject(e.target.value)}
          placeholder={subjectPlaceholder}
          className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
        />
        <p className="text-[11px] text-un1t-muted mt-1">Blank = the default subject.</p>
      </div>

      <div>
        <label className="block text-sm text-un1t-subtle mb-1">Intro / body</label>
        <textarea
          value={intro}
          onChange={(e) => onIntro(e.target.value)}
          rows={3}
          placeholder={introPlaceholder}
          className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
        />
        <p className="text-[11px] text-un1t-muted mt-1">
          Merge tags: <code>{'{{event_name}}'}</code>, <code>{'{{team_name}}'}</code>, <code>{'{{when}}'}</code>, <code>{'{{location}}'}</code>
          {extraTags.map((t) => (<span key={t}>, <code>{t}</code></span>))}. Blank = the default copy.
        </p>
      </div>

      {showTemplate && (
        <div>
          <label className="block text-sm text-un1t-subtle mb-1">Advanced: use a full template</label>
          <select
            value={templateId}
            onChange={(e) => onTemplateId(e.target.value)}
            className="w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text"
          >
            <option value="">Branded default (uses this event&apos;s colour + hero image)</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
          <p className="text-[11px] text-un1t-muted mt-1">
            Overrides the intro/body above with a saved email template&apos;s full HTML. The subject line still applies.
          </p>
        </div>
      )}
    </div>
  )
}

// CHARITY.9 — "Charity day" copy fields: blank = omitted from the saved object
// (the schema rejects null for text), so CHARITY_DEFAULTS apply.
const CHARITY_TEXT_KEYS = [
  'name', 'heading', 'blurb', 'match_label', 'consent_label',
  'thank_you_title', 'thank_you_body', 'thank_you_body_unmatched',
  'receipt_subject', 'receipt_intro', 'video_url', 'video_file_url',
]
const centsToEuroText = (c) => (Number.isFinite(Number(c)) && c !== null && c !== undefined ? String(Number(c) / 100) : '')

/** race_events.charity (jsonb) -> the form's string state. */
function charityToForm(saved) {
  const s = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const f = {}
  for (const k of CHARITY_TEXT_KEYS) f[k] = typeof s[k] === 'string' ? s[k] : ''
  f.presets = Array.isArray(s.presets_cents) ? s.presets_cents.map(centsToEuroText).join(', ') : ''
  f.min = centsToEuroText(s.min_cents)
  f.max = centsToEuroText(s.max_cents)
  f.goal = centsToEuroText(s.goal_cents)
  // CHARITYENTRY.1 — entrants choose their entry amount.
  f.entry_choose_amount = s.entry_choose_amount === true
  f.entry_min = centsToEuroText(s.entry_min_cents)
  f.match_multiplier = s.match_multiplier != null ? String(s.match_multiplier) : ''
  f.custom_allowed = s.custom_allowed ?? CHARITY_DEFAULTS.custom_allowed
  f.show_total = s.show_total ?? CHARITY_DEFAULTS.show_total
  // CHARITYSIGNUPOFF.1 — donate + raffle only.
  f.signup_off = s.signup_off === true
  f.include_entries = s.include_entries ?? CHARITY_DEFAULTS.include_entries
  return f
}

/**
 * The form's string state -> `{ charity }` for the save payload (euros -> cents,
 * presets in the order typed, blank text omitted), or `{ error }` for the form's
 * inline error banner.
 */
function charityFromForm(f) {
  const out = {}
  for (const k of CHARITY_TEXT_KEYS) {
    const v = f[k].trim()
    if (v) out[k] = v
  }

  const parts = f.presets.split(',').map((p) => p.replace(/€/g, '').trim()).filter(Boolean)
  if (parts.length > 0) {
    const cents = []
    for (const p of parts) {
      const n = Number(p)
      if (!Number.isFinite(n) || Math.round(n * 100) < 1) {
        return { error: `Preset amounts must be positive euro amounts separated by commas, like 10, 25, 50 (got "${p}").` }
      }
      cents.push(Math.round(n * 100))
    }
    out.presets_cents = cents
  }

  for (const [key, field, label] of [['min_cents', 'min', 'Minimum amount'], ['max_cents', 'max', 'Maximum amount'], ['goal_cents', 'goal', 'Goal']]) {
    const raw = f[field].trim()
    if (!raw) continue
    const n = Number(raw)
    if (!Number.isFinite(n) || Math.round(n * 100) < 1) return { error: `${label} must be a positive number of euros (or leave it blank).` }
    out[key] = Math.round(n * 100)
  }

  const multRaw = f.match_multiplier.trim()
  if (multRaw) {
    const m = Number(multRaw)
    if (!Number.isFinite(m) || m < 1 || m > 5) return { error: 'Match multiplier must be a number between 1 and 5.' }
    out.match_multiplier = m
  }

  out.custom_allowed = !!f.custom_allowed
  // CHARITYENTRY.1 — saved whether on or off, so the minimum survives a toggle.
  out.entry_choose_amount = !!f.entry_choose_amount
  const entryMinRaw = String(f.entry_min ?? '').trim()
  if (entryMinRaw) {
    const n = Number(entryMinRaw)
    if (!Number.isFinite(n) || Math.round(n * 100) < 1 || n > 5000) return { error: 'Charity day: the minimum entry amount must be between €0.01 and €5,000 (or leave it blank for €5).' }
    out.entry_min_cents = Math.round(n * 100)
  }
  out.show_total = !!f.show_total
  out.signup_off = !!f.signup_off
  out.include_entries = !!f.include_entries

  // Name the offending amounts (the schema's rule is generic, and with a blank
  // presets field the offender is a default the operator never typed).
  const lo = out.min_cents ?? CHARITY_DEFAULTS.min_cents
  const hi = out.max_cents ?? CHARITY_DEFAULTS.max_cents
  if (lo > hi) return { error: `Charity day: the minimum ${formatCents(lo)} is above the maximum ${formatCents(hi)}.` }
  if (out.custom_allowed) {
    const typed = Array.isArray(out.presets_cents)
    const which = typed ? 'preset' : 'default preset'
    const advice = 'Enter your own presets or change the minimum/maximum.'
    for (const p of typed ? out.presets_cents : CHARITY_DEFAULTS.presets_cents) {
      if (p > hi) return { error: `Charity day: the ${which} ${formatCents(p)} is above your maximum ${formatCents(hi)}. ${advice}` }
      if (p < lo) return { error: `Charity day: the ${which} ${formatCents(p)} is below your minimum ${formatCents(lo)}. ${advice}` }
    }
  }

  const parsed = CharitySettingsSchema.safeParse(out)
  if (!parsed.success) return { error: `Charity day: ${parsed.error.issues[0]?.message || 'check the settings.'}` }
  return { charity: out }
}

// CHARITY.9 — the "Charity day" section: a switch plus every field of the
// charity settings. Presentation only; state lives in RaceEventForm.
function CharityDaySection({ enabled, onEnabled, values, onChange, eventId = null }) {
  const input = 'w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text'
  const labelCls = 'block text-sm text-un1t-subtle mb-1'
  const hintCls = 'text-[11px] text-un1t-muted mt-1'
  // CHARITY.14 — an uploaded video file (straight to Storage via the event's
  // signed-upload route; needs a saved event for the storage path).
  const [videoBusy, setVideoBusy] = useState(false)
  const [videoPct, setVideoPct] = useState(null)
  const [videoErr, setVideoErr] = useState(null)
  async function pickVideo(file) {
    if (!file || !eventId) return
    setVideoBusy(true)
    setVideoErr(null)
    setVideoPct(0)
    const r = await uploadEventVideo({ file, eventId, onProgress: (p) => setVideoPct(Number.isFinite(p?.percent) ? Math.round(p.percent) : null) })
    setVideoBusy(false)
    setVideoPct(null)
    if (r?.success && r.url) onChange('video_file_url', r.url)
    else setVideoErr(r?.error || 'Upload failed. Please try again.')
  }
  const tagHint = (
    <>Merge tags: <code>{'{{charity}}'}</code>, <code>{'{{brand}}'}</code>, <code>{'{{first_name}}'}</code>, <code>{'{{amount}}'}</code>, <code>{'{{matched}}'}</code>.</>
  )
  const text = (key, label, placeholder, { rows } = {}) => (
    <div>
      <label htmlFor={`charity-${key}`} className={labelCls}>{label}</label>
      {rows ? (
        <textarea id={`charity-${key}`} rows={rows} value={values[key]} onChange={(e) => onChange(key, e.target.value)} placeholder={placeholder} className={input} />
      ) : (
        <input id={`charity-${key}`} type="text" value={values[key]} onChange={(e) => onChange(key, e.target.value)} placeholder={placeholder} className={input} />
      )}
    </div>
  )
  const check = (key, label) => (
    <label className="flex items-center gap-2 text-sm text-un1t-text">
      <input type="checkbox" checked={!!values[key]} onChange={(e) => onChange(key, e.target.checked)} />
      {label}
    </label>
  )

  return (
    <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
        <HeartHandshake size={14} /> Charity day
      </h3>

      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm text-un1t-text">Take card donations</div>
          <div className="text-[11px] text-un1t-subtle">Adds a donation panel beside the signup on the public event page. Your settings below are kept when you switch it off.</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Charity day"
          onClick={() => onEnabled(!enabled)}
          className={`shrink-0 w-10 h-5 rounded-full ${enabled ? 'bg-emerald-500' : 'bg-un1t-border'}`}
        >
          <div className={`w-4 h-4 rounded-full bg-white transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
        </button>
      </div>

      {enabled && (
        <div className="space-y-4 pt-2 border-t border-un1t-border">
          <p className="text-[11px] text-un1t-subtle">Leave any text blank to use the default shown in grey.</p>

          {/* CHARITYSIGNUPOFF.1 — the page keeps only the donate and raffle cards. */}
          <div className="space-y-1">
            {check('signup_off', 'Donations and raffle only (hide the sign-up form)')}
            <p className={hintCls}>The event page shows the donate card and raffle tickets, with no sign-up form, and new entries are refused. Existing entries are kept.</p>
          </div>

          {text('name', 'Charity name', 'e.g. MS Ireland')}
          {text('heading', 'Heading', CHARITY_DEFAULTS.heading)}
          <div>
            {text('blurb', 'Blurb', CHARITY_DEFAULTS.blurb, { rows: 2 })}
            <p className={hintCls}>Merge tags: <code>{'{{charity}}'}</code>, <code>{'{{brand}}'}</code>.</p>
          </div>

          {/* CHARITYENTRY.1 — the entry fee becomes "pay what you like". */}
          <div className="space-y-2">
            {check('entry_choose_amount', 'Let entrants choose their entry amount')}
            <p className={hintCls}>Each person pays the amount the person registering types, at or above the minimum. The entry price above is the suggested amount the box starts on. Member pricing and price tiers do not apply while this is on.</p>
            {values.entry_choose_amount && (
              <div className="max-w-[14rem]">
                <label htmlFor="charity-entry_min" className={labelCls}>Minimum entry per person (€)</label>
                <input id="charity-entry_min" type="number" min={0} step="0.01" value={values.entry_min} onChange={(e) => onChange('entry_min', e.target.value)} placeholder="5" className={input} />
              </div>
            )}
          </div>

          <div>
            <label htmlFor="charity-presets" className={labelCls}>Preset amounts (€)</label>
            <input
              id="charity-presets"
              type="text"
              value={values.presets}
              onChange={(e) => onChange('presets', e.target.value)}
              placeholder={CHARITY_DEFAULTS.presets_cents.map((c) => c / 100).join(', ')}
              className={input}
            />
            <p className={hintCls}>Comma-separated euros, shown on the page in the order you type them. Up to 8.</p>
          </div>

          <div className="space-y-2">
            {check('custom_allowed', 'Let donors enter another amount')}
            <div className="grid grid-cols-2 gap-3 max-w-md">
              <div>
                <label htmlFor="charity-min" className={labelCls}>Minimum custom amount (€)</label>
                <input id="charity-min" type="number" min={0} step="0.01" value={values.min} onChange={(e) => onChange('min', e.target.value)} placeholder={String(CHARITY_DEFAULTS.min_cents / 100)} className={input} />
              </div>
              <div>
                <label htmlFor="charity-max" className={labelCls}>Maximum custom amount (€)</label>
                <input id="charity-max" type="number" min={0} step="0.01" value={values.max} onChange={(e) => onChange('max', e.target.value)} placeholder={String(CHARITY_DEFAULTS.max_cents / 100)} className={input} />
              </div>
            </div>
            <p className={hintCls}>With other amounts on, every preset must sit between the minimum and maximum.</p>
          </div>

          <div className="grid grid-cols-2 gap-3 max-w-md">
            <div>
              <label htmlFor="charity-match_multiplier" className={labelCls}>Match multiplier</label>
              <input id="charity-match_multiplier" type="number" min={1} max={5} step={0.5} value={values.match_multiplier} onChange={(e) => onChange('match_multiplier', e.target.value)} placeholder={String(CHARITY_DEFAULTS.match_multiplier)} className={input} />
              <p className={hintCls}>1 = no match. 2 = every euro doubled.</p>
            </div>
            <div>
              <label htmlFor="charity-goal" className={labelCls}>Goal (€)</label>
              <input id="charity-goal" type="number" min={0} step="0.01" value={values.goal} onChange={(e) => onChange('goal', e.target.value)} placeholder="No goal" className={input} />
              <p className={hintCls}>Blank = no goal bar.</p>
            </div>
          </div>
          {text('match_label', 'Match label', CHARITY_DEFAULTS.match_label)}

          <div className="space-y-2">
            {check('show_total', 'Show the running total on the page')}
            {check('include_entries', 'Count paid event entries toward the total')}
          </div>
          {text('consent_label', 'Consent checkbox label', 'Blank = the default organisation line')}
          {text('video_url', 'Video beside the event summary (YouTube or Instagram link)', 'https://youtu.be/… — blank = no video')}
          <div>
            <label htmlFor="charity-video-file" className={labelCls}>Or upload a video file</label>
            {!eventId ? (
              <p className={hintCls}>Save the event first — you can upload a video once it exists.</p>
            ) : values.video_file_url ? (
              <div className="flex items-center gap-3">
                <video src={values.video_file_url} controls preload="metadata" className="h-20 rounded-md bg-black" />
                <button type="button" onClick={() => onChange('video_file_url', '')} className="text-xs text-red-700 hover:underline">
                  Remove video
                </button>
              </div>
            ) : (
              <input
                id="charity-video-file"
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                disabled={videoBusy}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickVideo(f) }}
                className="block text-sm text-un1t-subtle"
              />
            )}
            {videoBusy && <p className={hintCls}>Uploading{videoPct != null ? ` ${videoPct}%` : '…'}</p>}
            {videoErr && <p className="text-xs text-red-700 mt-1">{videoErr}</p>}
            <p className={hintCls}>MP4, WebM or MOV up to 200MB, compressed in the browser where possible. When both a link and a file are set, the file is what plays; the hero image is its poster.</p>
          </div>

          <div className="pt-4 border-t border-un1t-border space-y-4">
            <div>
              <h4 className="text-sm font-medium text-un1t-text">Thank-you screen</h4>
              <p className="text-[11px] text-un1t-subtle">Shown after a donation is paid. {tagHint}</p>
            </div>
            {text('thank_you_title', 'Thank-you title', CHARITY_DEFAULTS.thank_you_title)}
            {text('thank_you_body', 'Thank-you body (matched)', CHARITY_DEFAULTS.thank_you_body, { rows: 3 })}
            {text('thank_you_body_unmatched', 'Thank-you body (no match)', CHARITY_DEFAULTS.thank_you_body_unmatched, { rows: 3 })}
          </div>

          <div className="pt-4 border-t border-un1t-border">
            <EventEmailFields
              title="Donation receipt"
              description="Emailed to the donor once their donation is paid."
              subject={values.receipt_subject}
              onSubject={(v) => onChange('receipt_subject', v)}
              subjectPlaceholder={CHARITY_DEFAULTS.receipt_subject}
              intro={values.receipt_intro}
              onIntro={(v) => onChange('receipt_intro', v)}
              introPlaceholder="Optional note above the receipt"
              showTemplate={false}
              extraTags={['{{charity}}', '{{amount}}', '{{matched}}', '{{brand}}', '{{first_name}}']}
            />
          </div>
        </div>
      )}
    </div>
  )
}

// FINDTEAM.6 — "Find me a team" copy fields: blank = omitted from the saved
// object, so FIND_TEAM_DEFAULTS apply (the schema takes no null for text).
const FIND_TEAM_TEXT_KEYS = ['label', 'blurb', 'confirmation_paragraph', 'placed_subject', 'placed_intro', 'closed_note']

/** race_events.find_team (jsonb) -> the form's state: a boolean and strings. */
function findTeamToForm(saved) {
  const s = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const f = { enabled: s.enabled === true }
  for (const k of FIND_TEAM_TEXT_KEYS) f[k] = typeof s[k] === 'string' ? s[k] : ''
  f.closed_wave_ids = Array.isArray(s.closed_wave_ids) ? s.closed_wave_ids : []
  return f
}

/** The form's state -> `find_team` for the save payload: `enabled` always, text only when non-blank. */
function findTeamFromForm(f) {
  const out = { enabled: f.enabled === true }
  for (const k of FIND_TEAM_TEXT_KEYS) {
    const v = String(f[k] ?? '').trim()
    if (v) out[k] = v
  }
  // FINDTEAMWAVE.1 — a save must never reopen a closed time.
  if (f.closed_wave_ids?.length) out.closed_wave_ids = f.closed_wave_ids
  return out
}

// FINDTEAM.6 — the "Find me a team" section: a switch, the choice's copy and
// the placed email. Presentation only; state lives in RaceEventForm.
function FindTeamSection({ values, onChange, waves }) {
  const input = 'w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text'
  const labelCls = 'block text-sm text-un1t-subtle mb-1'
  const enabled = values.enabled
  return (
    <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
        <UserPlus size={14} /> Find me a team
      </h3>

      <div className="flex items-center justify-between gap-3">
        <div>
          <div className="text-sm text-un1t-text">Let solo entrants ask for a team</div>
          <div className="text-[11px] text-un1t-subtle">Adds a &apos;Find me a team&apos; choice before the team sizes on the public signup. Solo entrants pay for one place and you place them from the Teams page.</div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled}
          aria-label="Find me a team"
          onClick={() => onChange('enabled', !enabled)}
          className={`shrink-0 w-10 h-5 rounded-full ${enabled ? 'bg-emerald-500' : 'bg-un1t-border'}`}
        >
          <div className={`w-4 h-4 rounded-full bg-white transition-transform ${enabled ? 'translate-x-5' : 'translate-x-0.5'}`} />
        </button>
      </div>

      {enabled && (
        <div className="space-y-4 pt-2 border-t border-un1t-border">
          <p className="text-[11px] text-un1t-subtle">Leave any text blank to use the default shown in grey.</p>

          <div>
            <label htmlFor="find-team-label" className={labelCls}>Choice label</label>
            <input id="find-team-label" type="text" value={values.label} onChange={(e) => onChange('label', e.target.value)} placeholder={FIND_TEAM_DEFAULTS.label} className={input} />
          </div>
          <div>
            <label htmlFor="find-team-blurb" className={labelCls}>Short description</label>
            <textarea id="find-team-blurb" rows={2} value={values.blurb} onChange={(e) => onChange('blurb', e.target.value)} placeholder={FIND_TEAM_DEFAULTS.blurb} className={input} />
            <p className="text-[11px] text-un1t-muted mt-1">Shown under the choice on the public signup.</p>
          </div>
          {/* FINDTEAMWAVE.1 — only saved times have an id to close. */}
          {waves.some((w) => w.id) && (
            <div>
              <div className={labelCls}>Start times closed to solo entrants</div>
              <div className="flex flex-wrap gap-3">
                {waves.filter((w) => w.id).map((w) => (
                  <label key={w.id} className="flex items-center gap-1.5 text-sm text-un1t-text">
                    <input
                      type="checkbox"
                      checked={values.closed_wave_ids.includes(w.id)}
                      onChange={(e) => onChange('closed_wave_ids', e.target.checked
                        ? [...values.closed_wave_ids, w.id]
                        : values.closed_wave_ids.filter((id) => id !== w.id))}
                    />
                    {w.start_time}
                  </label>
                ))}
              </div>
              <p className="text-[11px] text-un1t-muted mt-1">Teams can still book these times.</p>
            </div>
          )}
          <div>
            <label htmlFor="find-team-closed-note" className={labelCls}>Message when solo places are closed</label>
            <textarea id="find-team-closed-note" rows={2} value={values.closed_note} onChange={(e) => onChange('closed_note', e.target.value)} placeholder={FIND_TEAM_DEFAULTS.closed_note} className={input} />
          </div>
          <div>
            <label htmlFor="find-team-confirmation" className={labelCls}>Confirmation paragraph</label>
            <textarea id="find-team-confirmation" rows={2} value={values.confirmation_paragraph} onChange={(e) => onChange('confirmation_paragraph', e.target.value)} placeholder={FIND_TEAM_DEFAULTS.confirmation_paragraph} className={input} />
            <p className="text-[11px] text-un1t-muted mt-1">Added to the signup confirmation email a solo entrant receives.</p>
          </div>

          <div className="pt-4 border-t border-un1t-border">
            <EventEmailFields
              title="Placed email"
              description="Emailed to a solo entrant when you place them in a team."
              subject={values.placed_subject}
              onSubject={(v) => onChange('placed_subject', v)}
              subjectPlaceholder={FIND_TEAM_DEFAULTS.placed_subject}
              intro={values.placed_intro}
              onIntro={(v) => onChange('placed_intro', v)}
              introPlaceholder={FIND_TEAM_DEFAULTS.placed_intro}
              showTemplate={false}
              extraTags={['{{first_name}}']}
            />
          </div>
        </div>
      )}
    </div>
  )
}

// ENTRYPOLICY.1 — the entry policy's form state. Switches are booleans
// (default on); the two hour fields are strings so the operator can clear one
// back to the default; copy is blank = omitted (defaults apply).
/** race_events.entry_policy (jsonb) -> the form's state. */
function entryPolicyToForm(saved) {
  const s = saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  const f = {
    self_cancel_enabled: s.self_cancel_enabled !== false,
    self_reschedule_enabled: s.self_reschedule_enabled !== false,
    cutoff_hours: Number.isInteger(s.cutoff_hours) ? String(s.cutoff_hours) : '',
    unpaid_hold_hours: Number.isInteger(s.unpaid_hold_hours) ? String(s.unpaid_hold_hours) : '',
  }
  for (const k of ENTRY_POLICY_TEXT_KEYS) f[k] = typeof s[k] === 'string' ? s[k] : ''
  return f
}

/** The form's state -> `entry_policy` for the save payload: switches always, hours and text only when set. */
function entryPolicyFromForm(f) {
  const out = { self_cancel_enabled: f.self_cancel_enabled !== false, self_reschedule_enabled: f.self_reschedule_enabled !== false }
  for (const k of ['cutoff_hours', 'unpaid_hold_hours']) {
    const raw = String(f[k] ?? '').trim()
    if (raw === '') continue
    const n = Number(raw)
    if (Number.isInteger(n)) out[k] = n
  }
  for (const k of ENTRY_POLICY_TEXT_KEYS) {
    const v = String(f[k] ?? '').trim()
    if (v) out[k] = v
  }
  return out
}

function PolicySwitch({ id, label, hint, checked, onChange }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div>
        <div className="text-sm text-un1t-text">{label}</div>
        {hint && <div className="text-[11px] text-un1t-subtle">{hint}</div>}
      </div>
      <button
        type="button"
        role="switch"
        id={id}
        aria-checked={checked}
        aria-label={label}
        onClick={() => onChange(!checked)}
        className={`shrink-0 w-10 h-5 rounded-full ${checked ? 'bg-emerald-500' : 'bg-un1t-border'}`}
      >
        <div className={`w-4 h-4 rounded-full bg-white transition-transform ${checked ? 'translate-x-5' : 'translate-x-0.5'}`} />
      </button>
    </div>
  )
}

// ENTRYPOLICY.1 — the "Entry policy" section: what a customer may do with
// their own entry (cancel, change the date or time), how long before their
// start that closes, how long an unpaid entry holds its place, and the three
// refusal sentences. Presentation only; state lives in RaceEventForm.
function EntryPolicySection({ values, onChange }) {
  const input = 'w-full bg-un1t-bg border border-un1t-border rounded-md px-3 py-2 text-sm text-un1t-text'
  const labelCls = 'block text-sm text-un1t-subtle mb-1'
  return (
    <div className="bg-un1t-surface border border-un1t-border rounded-lg p-5 space-y-4">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-2">
        <Clock size={14} /> Entry policy
      </h3>
      <p className="text-[11px] text-un1t-subtle">
        What a customer may do with their own entry from their entry page or with Mia. Staff can always act. Leave a number or text blank to use the default shown in grey.
      </p>

      <PolicySwitch
        id="entry-policy-cancel"
        label="Let customers cancel their own entry"
        hint="Off: Mia and the entry page hand a cancel request to the team instead."
        checked={values.self_cancel_enabled}
        onChange={(v) => onChange('self_cancel_enabled', v)}
      />
      <PolicySwitch
        id="entry-policy-reschedule"
        label="Let customers change their date or time"
        hint="Covers the entry page's date change, Mia's time change and Mia's move to another event."
        checked={values.self_reschedule_enabled}
        onChange={(v) => onChange('self_reschedule_enabled', v)}
      />

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="entry-policy-cutoff" className={labelCls}>Self-service closes (hours before start)</label>
          <input
            id="entry-policy-cutoff"
            type="number"
            min={0}
            max={ENTRY_POLICY_HOURS_MAX}
            step={1}
            value={values.cutoff_hours}
            onChange={(e) => onChange('cutoff_hours', e.target.value)}
            placeholder={String(ENTRY_POLICY_DEFAULTS.cutoff_hours)}
            className={input}
          />
          <p className="text-[11px] text-un1t-muted mt-1">Counted back from the entrant&apos;s wave start. 0 = no cutoff.</p>
        </div>
        <div>
          <label htmlFor="entry-policy-hold" className={labelCls}>Unpaid entry holds its place for (hours)</label>
          <input
            id="entry-policy-hold"
            type="number"
            min={1}
            max={ENTRY_POLICY_HOURS_MAX}
            step={1}
            value={values.unpaid_hold_hours}
            onChange={(e) => onChange('unpaid_hold_hours', e.target.value)}
            placeholder={String(ENTRY_POLICY_DEFAULTS.unpaid_hold_hours)}
            className={input}
          />
          <p className="text-[11px] text-un1t-muted mt-1">After this an unpaid entry stops counting toward capacity and is not resumed. Nothing is deleted; a payment that completes later still confirms it.</p>
        </div>
      </div>

      <div className="space-y-4 pt-2 border-t border-un1t-border">
        <p className="text-[11px] text-un1t-subtle">Customer wording. Tags: <code>{'{{hours}}'}</code>, <code>{'{{event_name}}'}</code>.</p>
        <div>
          <label htmlFor="entry-policy-cutoff-message" className={labelCls}>Too close to the start</label>
          <textarea id="entry-policy-cutoff-message" rows={2} value={values.cutoff_message} onChange={(e) => onChange('cutoff_message', e.target.value)} placeholder={ENTRY_POLICY_DEFAULTS.cutoff_message} className={input} />
        </div>
        <div>
          <label htmlFor="entry-policy-disabled-message" className={labelCls}>Self-service switched off</label>
          <textarea id="entry-policy-disabled-message" rows={2} value={values.disabled_message} onChange={(e) => onChange('disabled_message', e.target.value)} placeholder={ENTRY_POLICY_DEFAULTS.disabled_message} className={input} />
        </div>
        <div>
          <label htmlFor="entry-policy-lapsed-message" className={labelCls}>Unpaid entry lapsed</label>
          <textarea id="entry-policy-lapsed-message" rows={2} value={values.lapsed_message} onChange={(e) => onChange('lapsed_message', e.target.value)} placeholder={ENTRY_POLICY_DEFAULTS.lapsed_message} className={input} />
        </div>
      </div>
    </div>
  )
}

// Convert ISO timestamp to the local-datetime input format
// (YYYY-MM-DDTHH:MM, no timezone) the <input type="datetime-local">
// expects.
function toLocalInput(iso) {
  if (!iso) return ''
  const d = new Date(iso)
  const pad = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}
