import { createServerClient } from '@/lib/supabase'
import { matchCatalogToPlan } from '@/lib/glofox-catalog'
import { notFound, redirect } from 'next/navigation'
import Link from 'next/link'
import { ArrowLeft, Mail, MessageCircle } from 'lucide-react'
import { getCurrentUser } from '@/lib/auth'
import { todayStrIn, getLocationZones, DEFAULT_TZ } from '@/lib/location-time'
import { zoneForStudio } from '@/lib/record-time'
import { canViewContact, contactStudioIds } from '@/lib/contact-crossovers'
import { canLoadContactConsultations, contactChannelFlags, contactActionGates, contactWorkGates, un1tBookingStudios } from '@/lib/contact-page-gates'
import { classifyContact, scoreMember } from '@/lib/churn-radar'
import { loadContactArrears } from '@/lib/churn-radar-data'
import { loadContactJourney } from '@/lib/onboarding-journey-data'
import { membershipSourceState } from '@/lib/membership/source'
import { glofoxCardMode } from '@/lib/contact-platforms'
import { actingStudioOptions, pickActingStudio } from '@/lib/contact-acting-studio'
import { nextBookedClass } from '@/lib/pipeline-classifier'
// WAITLIST.6 — PIPELINES.5's board resolver, reused: never hardcode a pipeline.
import { findPrimaryPipeline } from '@/lib/deal-lookup'
import ContactActions from '@/components/ContactActions'
import ContactComposer from '@/components/ContactComposer'
import ContactBookingCard from '@/components/ContactBookingCard'
import Un1tClassBookingCard from '@/components/Un1tClassBookingCard'
import ContactClassFeesCard from '@/components/ContactClassFeesCard'
import { canUseClassFees } from '@/lib/class-fees-access'
import { extractTemplateBody, isSendableUtilityTemplate } from '@/lib/radar-outreach'
import StartWhatsAppButton from '@/components/StartWhatsAppButton'
import ContactConsentHistoryCard from '@/components/ContactConsentHistoryCard'
import ContactIpLogCard from '@/components/contact/ContactIpLogCard'
import { loadContactIpLogFor } from '@/lib/contact-ip-log'
// PERSON-LINK.1 — unified person identity view (mig 270 tables).
import { getPersonGroup } from '@/lib/person-links'
import { aggregatePerson } from '@/lib/person-aggregate'
// CC.2 — command-centre sections (shared with the pipeline drawer where
// noted on each component).
import ContactHeaderBand from '@/components/contact/ContactHeaderBand'
import { latestLinkForContact } from '@/lib/cancellation-form/links'
import ContactWhoRail from '@/components/contact/ContactWhoRail'
import StudioStrip from '@/components/contact/StudioStrip'
import { studioMemberships } from '@/lib/contact-studio-memberships'
import { lensMetrics, lensRisk } from '@/lib/contact-lens'
import { loadContactStudios } from '@/lib/contact-studios-display'
// HATCHPIPE.2 — un1t.online payments + overdue, scoped to the viewer's studios.
import { loadUn1tBilling, mergeArrearsCents } from '@/lib/contact-un1t-billing'
import ContactNextRail from '@/components/contact/ContactNextRail'
import ContactTimeline from '@/components/contact/ContactTimeline'
import { PastEventsCard } from '@/components/contact/EventRegistrationsCards'
import { relativeTime, formatShortDateTime } from '@/components/contact/format'
import { mergeTimeline, deriveNeedsAttention, studioNameMap, timelineStudioIds, cardStudioIds } from '@/lib/contact-view'
import StudioTag from '@/components/contact/StudioTag'
// CONSULTATIONS SP1 — coach/web surface (mig 272 tables), permission-gated.
import ContactGoalsCard from '@/components/ContactGoalsCard'
import ConsultationsList from '@/components/ConsultationsList'
import SendKudosCard from '@/components/SendKudosCard'
import ProgressPhotos from '@/components/ProgressPhotos'
import InBodyProgress from '@/components/InBodyProgress'
import { viewerZoneOf } from '@/lib/display-zone'
import ContactTagsCard from '@/components/contact/ContactTagsCard'
import { machineTagChips } from '@/lib/contact-manual-tags'
import { TAG_RULES } from '@/lib/contact-events'
import { describeTag } from '@/lib/sequences/tag-vocabulary'

export const dynamic = 'force-dynamic'

// DRAWER.3 — the timeline's activityIcons map + both render variants
// (grouped person / single contact) moved to
// src/components/contact/ContactTimeline.jsx, shared with the pipeline
// contact drawer.

export default async function ContactDetailPage(props) {
  const params = await props.params;
  const searchParams = await props.searchParams;
  const db = createServerClient()
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  const { id } = params

  // IDOR gate (2026-06 platform audit, same lineage as the consent-log /
  // sms / whatsapp routes). This page renders via createServerClient()
  // (service role — RLS does NOT bind it), so without an app-layer check
  // any authenticated user could read any contact's full profile —
  // membership, LTV, DOB, message history — by enumerating ids. Load the
  // contact FIRST, authorise, and only THEN fetch its sub-resources, so a
  // stranger's deals / notes / bookings / WhatsApp are never queried at
  // all. canViewContact allows owned ∪ crossover (a deal, an ACTIVE
  // membership since UN1TDUAL / mig 731, or a un1t.online client row of any
  // status since UN1TDUAL.4 / mig 732, at one of the caller's studios) ∪
  // master, mirroring the contacts list so crossover rows the operator can
  // see stay openable. A crossover viewer is not a member of the contact's
  // studio, so the cards whose routes require that are hidden through
  // contactWorkGates (canBook, canReadConsent, canReadStudioCards).
  const { data: contact } = await db.from('contacts').select('*').eq('id', id).single()
  if (!contact) notFound()
  if (!(await canViewContact(db, user, contact))) notFound()

  // PERSON-LINK.1 — unified person view, best-effort. getPersonGroup
  // queries the mig-270 tables; wrap so a contact with no group (the
  // norm — ~99% of contacts) OR a not-yet-applied migration both fall
  // back cleanly to the single-account view instead of crashing the
  // page. We deliberately do NOT add person_group_id to the main contact
  // SELECT above (that column may not exist pre-migration); the try/catch
  // here is the safe path.
  // PROFILEFAST.1 — started here, awaited with the first batch below.
  const personP = (async () => {
    try {
      const pg = await getPersonGroup(db, contact.id)
      return pg?.group?.id ? await aggregatePerson(db, pg.group.id) : null
    } catch { return null }
  })()

  const [dealsRes, notesRes, activitiesRes, bookingsRes, waConvRes, contactArrears, cancellationLink, primaryPipeline, un1tBilling, contactStudios, primarySourceState, ipLog] = await Promise.all([
    db.from('deals').select('*, pipeline_stages(name, color)').eq('contact_id', id).order('created_at', { ascending: false }),
    db.from('notes').select('*').eq('contact_id', id).order('created_at', { ascending: false }),
    db.from('activities').select('*').eq('contact_id', id).order('created_at', { ascending: false }),
    db.from('bookings').select('*, event_types(name, color)').eq('contact_id', id).order('booking_date', { ascending: true }),
    db.from('whatsapp_conversations').select('id, location_id, wa_phone, last_message_at, last_message_preview, last_message_direction, unread_count, status, window_expires_at').eq('contact_id', id).order('last_message_at', { ascending: false }),
    // PROFILE-ARREARS.1 — this contact's open past-due total (netted), so the
    // profile shows the SAME arrears the Overdue chase-list flags. Previously
    // arrears were only computed for grouped contacts, so an ungrouped member
    // in arrears showed "—" and the overdue pill never lit (no pastDueIds ctx).
    loadContactArrears(db, id),
    // CANCEL-FORM.4 — latest issued cancellation-form link → header chip.
    latestLinkForContact(db, id),
    // WAITLIST.6 — which board does this contact's studio run? The header
    // band's Cold item only means anything on a DERIVED board (it stamps
    // pipeline_dismissed_at, which only the classifier reads, and mig 594's
    // `mode` fences the classifier out of a manual board). Resolved HERE, in
    // the round trip the page already makes, rather than by the component:
    // ContactHeaderBand is a server component with no fetching of its own, and
    // giving it one would put a network call on every profile render.
    //
    // .catch → null on purpose. A board we cannot read must not blank a
    // profile, and null falls through to `derived` below — the button stays,
    // exactly as it does today.
    findPrimaryPipeline(db, contact.location_id).catch(() => null),
    // HATCHPIPE.2 — un1t.online payments for the studios the VIEWER can see.
    // Never throws; an unreadable studio is dropped, never shown as zero.
    loadUn1tBilling(db, user, id),
    // ORGCONTACTS.2 — every studio the person has a relationship with
    // (contact_studios), the Studios card. Never throws; a failed read hides it.
    loadContactStudios(db, id, { primaryLocationId: contact.location_id }),
    // CARDLENS.1 — which membership system the primary studio runs, for the
    // Glofox card's mode. A failed read is null: the card behaves as before.
    membershipSourceState(db, contact.location_id).catch(() => null),
    // IPLOG.1 — the addresses this person used on the public site, for an
    // owner or manager only and only at the studios they hold that role at:
    // null for anyone else (nothing is read, no card). Never throws.
    loadContactIpLogFor(db, user, id),
  ])
  const person = await personP
  // CARDLENS.2 — short studio names for the tags; empty for a one-studio person.
  const studioNames = studioNameMap(contactStudios.rows)
  const glofoxMode = glofoxCardMode({
    contact,
    primarySource: primarySourceState?.state === 'unknown' ? null : (primarySourceState?.source ?? null),
  })

  // CARDLENS.6 — the ACTING studio: the one this viewer messages, notes and
  // books at (?studio=, else their active studio, the primary, the first
  // shared one; src/lib/contact-acting-studio.js). A viewer who shares no
  // studio with the person (a crossover viewer) acts at the primary, which
  // judges them exactly as before.
  const actingOptions = actingStudioOptions({ user, contact, studioRows: contactStudios.rows })
  const actingId = pickActingStudio({ options: actingOptions, requested: searchParams?.studio, activeLocationId: user.activeLocation?.id, primaryLocationId: contact.location_id })
    || contact.location_id

  // PROFILEFAST.1 — every read below depends only on the contact, the viewer
  // and the acting studio, so they all start NOW and each is awaited where it
  // is used. They used to run one after another (about ten round trips in a
  // row). Each keeps its own error handling: a failed read still degrades
  // exactly as before.
  const { whatsapp: canWhatsApp, email: canEmail } = contactChannelFlags(user, actingId)
  const canConsultations = canLoadContactConsultations(user, contact.location_id)
  // A supabase-js builder sends nothing until it is awaited, so each single
  // read is started with Promise.resolve() (Promise.all starts its own).
  const eventTypesP = Promise.resolve(db.from('event_types').select('id, name, slug, duration_minutes, availability, active').eq('location_id', contact.location_id).eq('active', true).order('name'))
  const catalogP = contact.glofox_membership_plan && contact.location_id
    ? Promise.resolve(db.from('glofox_memberships').select('name_clean, plan_names, description').eq('location_id', contact.location_id))
    : null
  const un1tP = (async () => {
    // UN1TWRITE.15 — the un1t.online studios this contact can be booked at
    // from here: an account there (un1t_clients), writes on, and the viewer a
    // member. Only the writes_enabled boolean leaves the settings (a JSON
    // path), never the settings object. Best-effort: no card on a failed read.
    // CARDLENS.8 — the same rows carry each studio's un1t.online counters for
    // the membership cards, kept only where the viewer holds Contacts (the rule
    // loadUn1tBilling applies to payments).
    let studios = []
    let un1tClients = []
    try {
      const { data: clientRows, error: clientErr } = await db.from('un1t_clients')
        .select('location_id, last_attended_at, bookings_30d_attended, credit_balance, credit_unlimited, ltv_cents, synced_at').eq('contact_id', contact.id).limit(50)
      const un1tVisible = new Set(contactStudioIds(user, [...new Set((user.locations || []).map((l) => l?.id).filter(Boolean))]))
      if (!clientErr) un1tClients = (clientRows || []).filter((r) => un1tVisible.has(r.location_id))
      const ids = [...new Set((clientRows || []).map((r) => r.location_id).filter(Boolean))]
      if (!clientErr && ids.length > 0) {
        const { data: locs, error: locErr } = await db.from('locations')
          .select('id, name, membership_source, writes_enabled:settings->un1t_online->writes_enabled').in('id', ids)
        if (!locErr) {
          studios = un1tBookingStudios({
            user,
            clientRows,
            locations: (locs || []).map((l) => ({ id: l.id, name: l.name, membership_source: l.membership_source, writes_enabled: l.writes_enabled === true })),
          })
        }
      }
    } catch { studios = [] }
    return { studios, clients: un1tClients }
  })()
  const tagRowsP = Promise.resolve(db.from('contact_tags')
    .select('tag, location_id, added_at')
    .eq('contact_id', contact.id)
    .is('removed_at', null)
    .order('added_at', { ascending: false })
    .limit(200))
  const journeyP = (async () => {
    try { return await loadContactJourney(db, id) } catch { return null }
  })()
  const seqEmailP = Promise.all([
    db.from('sequence_enrollments')
      .select('id, next_step_at, email_sequences(name)')
      .eq('contact_id', id)
      .eq('status', 'active')
      .order('next_step_at', { ascending: true }),
    // CONTACT-MSG.1 — email send history (campaigns + sequences) with
    // Postmark delivery/engagement state, so "what have we emailed and
    // did it land?" is answerable without leaving the contact page.
    db.from('email_sends')
      .select('id, location_id, created_at, source_type, subject, status, sent_at, delivered_at, opened_at, clicked_at, bounced_at, bounce_type, complained_at')
      .eq('contact_id', id)
      .order('sent_at', { ascending: false, nullsFirst: false })
      .limit(8),
  ])
  const templatesP = canWhatsApp
    ? Promise.resolve(db.from('whatsapp_templates')
      .select('name, language, components, status, category')
      .eq('location_id', actingId)
      .eq('category', 'UTILITY')
      .eq('status', 'APPROVED')
      .order('name', { ascending: true }))
    : null
  const consultReadsP = canConsultations
    ? Promise.all([
      db.from('consultations').select('*').eq('contact_id', contact.id).order('consulted_at', { ascending: false }),
      db.from('coaching_goals').select('*').eq('contact_id', contact.id).order('created_at', { ascending: false }),
      db.from('consultation_photos').select('*').eq('contact_id', contact.id).order('taken_at', { ascending: false }),
      db.from('inbody_scans').select('*').eq('contact_id', contact.id).order('scanned_at', { ascending: false }),
      // Location staff for the coach <select> + name resolution. The
      // permissions JSONB isn't needed here, so a slim join is fine.
      db.from('profile_locations')
        .select('profiles:profile_id ( id, full_name )')
        .eq('location_id', contact.location_id),
    ])
    : null
  // TZ.7, TIMELINEZONE.1, CONTACTDATES.1 — the zones this page writes days and
  // times in, one batched read: the contact's home studio, each booking's
  // studio, every studio a Timeline row was filed at, and every studio a card
  // dates a record at (cardStudioIds: WhatsApp, studios, un1t.online payments,
  // the cancellation form, linked accounts, consultations). It waits for the
  // consultation reads (already in flight) so their studios are in the same
  // read; the zones are cached, and the page awaits those reads first anyway.
  const studioZonesP = (async () => {
    const consultRows = canConsultations ? (await consultReadsP).slice(0, 4).map((r) => r?.data) : []
    return getLocationZones(db, [
      contact.location_id,
      ...(bookingsRes.data || []).map((b) => b.location_id),
      ...timelineStudioIds({ notes: notesRes.data, activities: activitiesRes.data, person }),
      ...cardStudioIds({ conversations: waConvRes.data, studioRows: contactStudios.rows, un1tStudios: un1tBilling.studios, cancellationLink, person, consultRows: consultRows }),
      ...(ipLog?.rows || []).map((r) => r.location_id),
    ])
  })().catch(() => new Map())

  // BOOK-ON-PROFILE.1 — bookable consultation event types for the contact's
  // studio, so the profile's Book card matches the inbox Book tab. The card
  // books at the primary studio (its routes judge it), so these are the
  // primary's even when the page acts elsewhere.
  const eventTypesRes = await eventTypesP

  // GLOFOX-CATALOG — resolve the member's plan description (pricing +
  // commitment terms) from the studio membership catalog by plan name.
  // Current-catalog plans resolve; archived/promo plans Glofox no longer
  // returns won't, and we just show the plan name without terms.
  if (catalogP) {
    const { data: catalogRows } = await catalogP
    const catMatch = matchCatalogToPlan(catalogRows || [], {
      plan: contact.glofox_membership_plan,
      planFull: contact.glofox_membership_plan_full,
    })
    if (catMatch?.description) contact.membership_description = catMatch.description
  }

  const deals = dealsRes.data || []
  const notes = notesRes.data || []
  const activities = activitiesRes.data || []
  const bookings = bookingsRes.data || []
  const waConversations = waConvRes.data || []

  const { studios: un1tStudios, clients: un1tClients } = await un1tP
  const bookableEventTypes = eventTypesRes?.data || []

  // CONTACTTAGS.1 — the automatic tags (contact_tags, mig 085) for the Tags
  // card: active rows only, named columns, and only rows with no studio or at
  // a studio where the viewer holds Contacts (the rule un1tClients uses
  // above). Display only: a failed read shows no automatic tags, never an
  // error, and the manual tags (contacts.tags) still show.
  let machineTags = []
  {
    const { data: tagRows, error: tagErr } = await tagRowsP
    if (!tagErr) {
      const tagVisible = new Set(contactStudioIds(user, [...new Set((user.locations || []).map((l) => l?.id).filter(Boolean))]))
      const ruleDescriptions = new Map(TAG_RULES.map((r) => [r.tag, r.description]))
      machineTags = machineTagChips(tagRows, {
        visible: (r) => !r.location_id || Boolean(user.isMaster) || tagVisible.has(r.location_id),
        describe: (t) => describeTag(t, ruleDescriptions.get(t)),
      })
    }
  }

  // PROFILE-ARREARS.1 — grouped contacts use the cross-account aggregate,
  // ungrouped ones the per-contact figure (the Overdue chase-list's source).
  const glofoxArrearsCents = person ? person.arrearsCents : contactArrears.arrearsCents
  // CARDLENS.8 — one membership view per studio (the strip, the left rail).
  // Fewer than two studios: the page shows its old cards.
  const memberships = studioMemberships({ contact, studioRows: contactStudios.rows, un1tClients, un1tBilling, glofoxArrearsCents })
  // "All studios" shows every studio and acts at none (Richard 2026-10-27).
  const lensAll = memberships.length >= 2 && searchParams?.studio === 'all'
  // CARDLENS.10 — the lens filters what the page lists: for a person at two or
  // more studios, looking at one, only that studio's rows (a row with no
  // studio always shows). One studio, or All studios: everything.
  // Never filter to a studio that has no membership card (its row missing).
  const filtering = memberships.length >= 2 && !lensAll && memberships.some((m) => m.locationId === actingId)
  const inLens = (row) => !filtering || !row?.location_id || row.location_id === actingId

  // CARDLENS.10 — marketing consent per studio (WhatsApp STOP / START and
  // email consent are per studio), read-only, only at studios the viewer can
  // act at. Flags only: never the unsubscribe token. null rows = a failed read.
  let studioConsent = null
  if (memberships.length >= 2 && actingOptions.length >= 2) {
    const { data: consentRows, error: consentErr } = await db.from('contact_location_preferences')
      .select('location_id, email_marketing, whatsapp_marketing')
      .eq('contact_id', contact.id)
      .in('location_id', actingOptions.map((o) => o.locationId))
    studioConsent = {
      studios: actingOptions.map((o) => ({ locationId: o.locationId, name: studioNames[o.locationId] || o.name })),
      rows: consentErr ? null : (consentRows || []),
    }
  }

  // CHURN-CONTACT.1 — make the contact page prospective, not just a
  // retrospective timeline: surface the SAME at-risk signal the radar
  // uses (so it follows the person), and what's queued to happen next.
  // classifyContact / scoreMember are pure; contacts.* carries the
  // attendance + membership fields they need.
  //
  // PERSON-LINK.1 (activity-aware) — when the contact is grouped, merge
  // the COMBINED activity across all linked accounts into the contact used
  // for classification. This ensures the at-risk/churn chip reflects the
  // person's most-recent activity (not just the primary account). The
  // primary contact itself is unchanged for outreach purposes.
  const activityContact = person
    ? { ...contact, last_attended_at: person.lastAttendedAt, total_attended_30d: person.attended }
    : contact
  // PROFILE-ARREARS.1 — supply the past-due context classifyContact needs to
  // light the "Payment overdue" pill. Without it the overdue branch (guarded on
  // ctx.pastDueIds) can never fire here, so a member the Overdue chase-list
  // flags showed no overdue signal on their own profile.
  const arrearsCtx = contactArrears.count > 0 ? { pastDueIds: new Set([activityContact.id]) } : {}
  const churnClass = classifyContact(activityContact, arrearsCtx)
  const churnScored = churnClass === 'active' ? scoreMember(activityContact, Date.now()) : null
  // CARDLENS.9 — the Glofox chips, split so the lens can pick (lensRisk,
  // below): the chase-list overdue, else the radar's at-risk score. The
  // un1t.online overdue is the lens's own (that studio, or the worst).
  const glofoxOverdue = churnClass === 'overdue'
    ? { label: 'Payment overdue', cls: 'bg-red-50 text-red-700 border-red-200', title: 'Membership locked in Glofox — on the Overdue chase-list.' }
    : null
  let glofoxChurn = null
  if (churnScored) {
    const sigs = churnScored.signals.map((s) => `${s.label}: ${s.detail}`).join(' · ')
    glofoxChurn = churnScored.tier === 'high'
      ? { label: 'At risk · High', cls: 'bg-red-50 text-red-700 border-red-200', title: sigs }
      : { label: churnScored.tier === 'medium' ? 'At risk · Medium' : 'At risk', cls: 'bg-amber-50 text-amber-700 border-amber-200', title: sigs }
  }

  // PULSE-90.4 — first-90-days journey. loadContactJourney returns null for
  // anyone not currently in their onboarding window (no joined_at, past the
  // tail, or expired without completing), so the compact block below only
  // renders for in-window members. Best-effort — a failed read (or a DB
  // without the journey data) must not blank the profile.
  const journey = await journeyP

  const [seqRes, emailRes] = await seqEmailP
  const activeSequences = seqRes.data || []
  const messages = buildMessageHistory((emailRes.data || []).filter(inLens))

  // CONTACT-COMPOSER.1 — messaging context for the unified composer.
  // DRAWER.4 — ad-hoc email channel.
  // ROLESWEEP.1c — each flag is the send route's own decision: the web OR the
  // mobile toggle at the CONTACT's location, not the active studio. canWhatsApp
  // also gates the template read below.
  // (canWhatsApp / canEmail: contactChannelFlags, computed with the reads above.)
  // CARDLENS.6 — the 24h window and the Book card's thread are the acting
  // studio's thread: a send for that studio files there (WAORGNUMBER.4).
  const latestWaConversation = waConversations.find((c) => c.location_id === actingId) || null
  const whatsappWindowOpen = latestWaConversation?.window_expires_at
    ? new Date(latestWaConversation.window_expires_at) > new Date()
    : false
  // Approved WhatsApp UTILITY templates the composer offers once the
  // 24h window has closed. Loaded only when the caller can WhatsApp.
  let composerTemplates = []
  if (templatesP) {
    const { data: rawTemplates } = await templatesP
    composerTemplates = (rawTemplates || [])
      .filter(isSendableUtilityTemplate)
      .map((t) => ({
        name: t.name,
        language: t.language || 'en',
        bodyText: extractTemplateBody(t.components).bodyText,
        sendable: true,
      }))
  }

  // CONSULTATIONS SP1 — coach/web surface. Loaded only when the caller
  // holds the `consultations` permission; otherwise the tab is omitted
  // entirely (and we never query the sub-resources). The page already
  // runs through createServerClient() (service role — RLS doesn't bind
  // it), so the permission check IS the access gate here, mirroring the
  // goals/consultations/photos API routes.
  // ROLESWEEP.1c — judged at the CONTACT's location: a caller with
  // consultations on at their active studio and off at the contact's must not
  // get this contact's consultations, goals, photos or scans loaded.
  // (canConsultations: computed with the reads above.)
  // ROLEUI.1 — the action buttons, each the decision of the route it calls,
  // judged at the CONTACT's location (never user.role, the active studio's).
  // ORGCONTACTS.4 — Edit widens to the studios the person has a relationship
  // with (contact_studios); Delete / Change primary studio stay with the
  // primary studio's admins, an organisation admin or a master.
  const actions = contactActionGates(user, contact, { relationshipStudioIds: contactStudios.rows.map((r) => r.location_id) })
  // ROLEUI.2 — the buttons that had no gate at all: same rule, same place.
  const actingWork = contactWorkGates(user, contact, { actingLocationId: actingId })
  // CARDLENS.10 — All studios acts nowhere (Richard 2026-10-27): every write
  // the page offers is off until a studio is picked.
  const work = lensAll ? { ...actingWork, canNote: false, canTask: false, canSequence: false, canCancelForm: false, canCold: false, canLinkAccounts: false, canStartWhatsApp: false } : actingWork
  // TZ.7: each booking's date is its own studio's calendar day (a contact can
  // book at more than one), falling back to the contact's studio. One batched
  // zone read; display only, so an unreadable zone splits on the default day.
  const studioZones = await studioZonesP
  const nowMs = Date.now()
  const contactZone = studioZones.get(contact.location_id) || DEFAULT_TZ
  // CONTACTDATES.1 — the same zones as a plain object, for the client
  // components (a Map does not cross to the browser); and the viewer's active
  // studio, which decides when a server-written time names its zone (TZ.16).
  const zoneObject = Object.fromEntries(studioZones)
  const viewerZone = viewerZoneOf(user)
  let consultationsTab = null
  if (canConsultations) {
    const [consultsRes, goalsRes, photosRes, scansRes, coachLinksRes] = await consultReadsP

    const consultations = consultsRes.data || []
    const contactGoals = goalsRes.data || []
    const inbodyScans = scansRes.data || []

    // De-dupe + shape the coach list ([{id, name}]). A profile can be
    // assigned to the location more than once historically; key on id.
    const coachMap = new Map()
    for (const row of coachLinksRes.data || []) {
      const p = row.profiles
      if (p?.id && !coachMap.has(p.id)) coachMap.set(p.id, { id: p.id, name: p.full_name || 'Coach' })
    }
    const coaches = [...coachMap.values()].sort((a, b) => a.name.localeCompare(b.name))

    // Generate a 600s signed URL per photo (private bucket) and attach it
    // as `url` for the gallery. Best-effort per photo — a failed sign just
    // drops that thumbnail rather than crashing the tab.
    const rawPhotos = photosRes.data || []
    const photos = await Promise.all(rawPhotos.map(async (p) => {
      let url = null
      try {
        const { data: signed } = await db.storage
          .from('consultation-photos')
          .createSignedUrl(p.storage_path, 600)
        url = signed?.signedUrl ?? null
      } catch {
        url = null
      }
      return { id: p.id, url, taken_at: p.taken_at, label: p.label, caption: p.caption, location_id: p.location_id }
    }))
    const signedPhotos = photos.filter((p) => p.url)

    // TZ.13 — a new consultation defaults to today in the contact's home
    // studio zone (`zone`). Display default only, so an unreadable zone falls
    // back. CONTACTDATES.1 — each row's day is on its own studio's clock
    // (`zones`), else the home studio's; a goal's target date is a calendar day.
    consultationsTab = (
      <div className="space-y-5">
        <SendKudosCard contactId={contact.id} />
        <ContactGoalsCard contactId={contact.id} goals={contactGoals} />
        <ConsultationsList
          contactId={contact.id}
          consultations={consultations}
          coaches={coaches}
          currentUserId={user.id}
          zone={contactZone}
          zones={zoneObject}
        />
        <ProgressPhotos contactId={contact.id} photos={signedPhotos} zones={zoneObject} timezone={contactZone} />
        <InBodyProgress scans={inbodyScans} contactId={contact.id} zones={zoneObject} timezone={contactZone} />
      </div>
    )
  }

  // The contact's own studio day (the needs-attention chips below).
  const today = todayStrIn(contactZone, nowMs)
  const todayFor = (b) => todayStrIn(studioZones.get(b.location_id) || contactZone, nowMs)
  const upcomingBookings = bookings.filter(b => b.booking_date >= todayFor(b) && b.status === 'confirmed')
  const pastBookings = bookings.filter(b => b.booking_date < todayFor(b) || b.status !== 'confirmed')

  // Build unified timeline from notes + activities, sorted by date
  // (DRAWER.1 — the merge moved to contact-view so the drawer shares it).
  const timeline = mergeTimeline(notes.filter(inLens), activities.filter(inLens))

  // PERSON-LINK.1 — at-a-glance lifetime metrics. Prefer the unified
  // person aggregate when the contact is grouped, else fall back to the
  // single-contact figures the page already loaded.
  //  - arrears (PROFILE-ARREARS.1): grouped contacts use the cross-account
  //    aggregate; ungrouped contacts use the per-contact figure (netted, same
  //    source as the Overdue chase-list) so a member in arrears shows their
  //    real total here instead of "—".
  //  - lifetime value: not aggregated cross-account (the codebase has no
  //    cross-member LTV roll-up), so we keep the primary contact's figure
  //    in both the grouped and single case.
  const ltvCents = contact.lifetime_value_cents
  const metricArrearsCents = mergeArrearsCents(glofoxArrearsCents, un1tBilling)
  const metricAttended = person ? person.attended : (Number(contact.total_attended_30d) || 0)
  const metricDeals = person ? person.dealsCount : deals.length

  // CARDLENS.9 — the header follows the lens: that studio's figures, or the
  // sum under All studios; today's figures when there are no memberships.
  const lensId = lensAll ? 'all' : actingId
  const headerMetrics = lensMetrics({ memberships, lensId, base: {
    ltvCents,
    arrearsCents: metricArrearsCents,
    glofoxArrearsCents,
    un1t: {
      overdue: un1tBilling.overdue,
      amountUnreported: un1tBilling.amountUnreported,
      amountNotEur: un1tBilling.amountNotEur,
    },
    attended: metricAttended,
    lastAttendedAt: person?.lastAttendedAt || contact.last_attended_at || null,
    deals: metricDeals,
  }, deals })
  const risk = lensRisk({ lensId, memberships, glofoxOverdue, glofoxChurn, un1tBilling, names: studioNames, zones: studioZones })
  // CONTACTDATES.1 — "Last attended" is on the clock of the studio the lens
  // reads it for; under All studios (the latest across them) or with no
  // memberships, the home studio's.
  const lastAttendedZone = lensId !== 'all' && memberships.some((m) => m.locationId === lensId) ? zoneForStudio(studioZones, lensId, contactZone) : contactZone

  // Identity contact rows (emails + phones). When grouped, render the
  // deduped cross-account lists from the aggregate; else the contact's
  // own email / phone(s).
  const identityEmails = person
    ? person.emails
    : (contact.email ? [{ value: contact.email, sourceContactId: contact.id, contactable: true }] : [])
  const identityPhones = person
    ? person.phones
    : [contact.phone, contact.wa_phone]
        .filter(Boolean)
        .filter((v, i, arr) => arr.indexOf(v) === i)
        .map((v) => ({ value: v, sourceContactId: contact.id }))

  // CC.2 — forward-looking derivations for the header chips + next
  // rail. next_class_at is derived (not a contacts column) — the same
  // helper the pipeline page uses server-side.
  const openTasks = activities.filter(a => a.kind === 'task' && !a.done)
  const nextClassAt = nextBookedClass(contact.recent_bookings)
  const attention = deriveNeedsAttention({
    contact: { ...contact, next_class_at: nextClassAt },
    arrearsCents: metricArrearsCents || 0,
    // The chase-list is Glofox's: only the Glofox part says "on the list".
    glofoxArrearsCents: glofoxArrearsCents || 0,
    openTasks,
    todayStr: today,
    overdue: un1tBilling.overdue,
  })

  // ── CC.2 — command-centre layout (tabs removed) ─────────────────────────
  // One screen, three columns: who they are / what happened / what
  // happens next. Consultations (permission-gated) + the consent-history
  // audit table render full-width below the grid.

  return (
    <div className="p-6">
      {/* Back link */}
      <Link href="/contacts" className="inline-flex items-center gap-1.5 text-sm text-un1t-subtle hover:text-un1t-text mb-5">
        <ArrowLeft size={16} /> Contacts
      </Link>

      <ContactHeaderBand
        contact={contact}
        actingLocationId={actingId}
        person={person}
        risk={risk}
        journey={journey}
        attention={attention}
        nextClassAt={nextClassAt}
        // TZ.16 — the contact's studio zone (TZ.7's read above) for the
        // next-class chip; the viewer's active studio decides the suffix.
        timezone={contactZone}
        viewerZone={viewerZone}
        // CONTACTDATES.1 — each studio's zone (the cancellation chip) and the
        // zone of the studio "Last attended" is read for.
        zones={zoneObject}
        lastAttendedZone={lastAttendedZone}
        canToggleExempt={actions.canToggleExempt}
        actionGates={work}
        cancellationLink={cancellationLink}
        // WAITLIST.6 — a location with no readable primary board resolves null
        // here, which is FALSE, which is today's behaviour (Cold shown).
        manual={primaryPipeline?.mode === 'manual'}
        metrics={{ ...headerMetrics, currency: contact.lifetime_currency }}
      />

      {/* CARDLENS.8 — the studios, and which one this page acts at (or All);
          nothing for a one-studio person. */}
      <StudioStrip memberships={memberships} options={actingOptions} actingId={actingId} lensAll={lensAll} query={searchParams} />

      <div className="grid gap-5 items-start xl:grid-cols-[280px_minmax(0,1fr)_300px]">
        {/* Who they are — stacks under the working column on small screens. */}
        <div className="space-y-5 order-3 xl:order-1 min-w-0">
          <ContactWhoRail
            contact={contact}
            person={person}
            identityEmails={identityEmails}
            identityPhones={identityPhones}
            canEditPrefs={actions.canEditPrefs}
            canLinkAccounts={work.canLinkAccounts}
            contactStudios={contactStudios.rows}
            canReadStudioCards={work.canReadStudioCards}
            canRehome={actions.admin.canRehome}
            un1tBilling={un1tBilling}
            glofoxMode={glofoxMode}
            memberships={memberships}
            actingId={actingId}
            lensAll={lensAll}
            studioConsent={studioConsent}
            zones={zoneObject}
            timezone={contactZone}
            viewerZone={viewerZone}
          />
          {/* CONTACTTAGS.1 — manual tags (editable with the Edit button's gate)
              and the automatic ones (read-only). Named fields only. */}
          <ContactTagsCard
            contactId={contact.id}
            initialTags={Array.isArray(contact.tags) ? contact.tags : []}
            machineTags={machineTags}
            canEdit={actions.admin.canEdit}
          />
        </div>

        {/* What happened — composer on top of the unified timeline, so
            reading history and acting on it live in one column. */}
        <div className="space-y-5 order-1 xl:order-2 min-w-0">
          {/* #message anchor — PersonActionBar's "Message" action
              deep-links here (/contacts/[id]#message). */}
          <div id="message" className="scroll-mt-4">
            {/* CARDLENS.10 — All studios acts nowhere: the strip picks the studio. */}
            {lensAll ? (
              <div className="bg-un1t-surface border border-un1t-border rounded-lg p-4">
                <p className="text-sm text-un1t-subtle">Viewing all studios. Pick a studio above to send a message or add a note.</p>
              </div>
            ) : (
                <ContactComposer
                  contactId={contact.id}
                  contactName={contact.first_name || contact.name}
                  contactLocationId={actingId}
                  sendLocationId={actingId}
                  contactEmail={contact.email || null}
                  canWhatsApp={canWhatsApp}
                  canEmail={canEmail}
                  hasWaPhone={!!(contact.wa_phone || contact.phone)}
                  hasEmail={!!contact.email}
                  emailBlocked={['bounced', 'complained'].includes(contact.email_status)}
                  whatsappWindowOpen={whatsappWindowOpen}
                  whatsappWindowExpiresAt={latestWaConversation?.window_expires_at || null}
                  templates={composerTemplates}
                />
            )}
          </div>

          {/* Timeline. PERSON-LINK.1 — grouped contacts render the
              cross-account aggregate, tagged by source account. */}
          <div className="bg-un1t-surface border border-un1t-border rounded-lg">
            <div className="flex items-center justify-between p-4 border-b border-un1t-border">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle">Timeline</h3>
              <ContactActions
                contactId={contact.id}
                locationId={actingId}
                canNote={work.canNote}
                canTask={work.canTask}
                canSequence={work.canSequence}
              />
            </div>
            {/* TIMELINEZONE.1 — each row's time is on the clock of the studio
                it was filed at (`zones`); a row with no studio is on the
                contact's home studio clock (`timezone`). The server and the
                browser write the same text. */}
            <ContactTimeline timeline={timeline} person={person} showFilters studioNames={studioNames} timezone={contactZone} zones={Object.fromEntries(studioZones)} />
          </div>

          {/* CONTACT-MSG.1 — Messages: what we've emailed / texted this
              contact + whether it landed. */}
          {messages.length > 0 && (
            <div className="bg-un1t-surface border border-un1t-border rounded-lg p-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle mb-3 flex items-center gap-1.5">
                <Mail size={12} /> Messages
              </h3>
              {messages.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-2 py-2 border-b border-un1t-border last:border-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <Mail size={13} className="text-un1t-subtle shrink-0" />
                    <span className="text-sm truncate">{m.label}</span>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`px-2 py-0.5 rounded-full text-[11px] border ${m.status.cls}`}>{m.status.text}</span>
                    <span className="text-xs text-un1t-muted whitespace-nowrap">{relativeTime(m.at)}</span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* WhatsApp Conversations */}
          {(waConversations.length > 0 || contact.wa_phone) && (
            <div className="bg-un1t-surface border border-un1t-border rounded-lg p-4">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle flex items-center gap-1.5">
                  <MessageCircle size={12} /> WhatsApp
                </h3>
                {work.canStartWhatsApp && (
                  <StartWhatsAppButton
                    contactId={contact.id}
                    contactPhone={contact.phone}
                    waPhone={contact.wa_phone}
                  />
                )}
              </div>
              {contact.wa_phone && (
                <p className="text-xs text-un1t-muted mb-2">{contact.wa_phone}</p>
              )}
              {waConversations.length === 0 && <p className="text-sm text-un1t-muted">No conversations</p>}
              {waConversations.filter(inLens).map(conv => (
                <Link
                  key={conv.id}
                  href={`/communications/inbox?c=${conv.id}`}
                  className="block py-2 border-b border-un1t-border last:border-0 hover:bg-un1t-border/20 -mx-1 px-1 rounded transition-colors"
                >
                  <div className="flex items-center justify-between">
                    <p className="text-sm truncate flex-1">
                      {conv.last_message_direction === 'outbound' && <span className="text-un1t-subtle">You: </span>}
                      {conv.last_message_preview || 'No messages'}
                    </p>
                    <StudioTag locationId={conv.location_id} names={studioNames} />
                    {conv.unread_count > 0 && (
                      <span className="bg-green-500 text-white text-[10px] font-bold w-5 h-5 rounded-full flex items-center justify-center shrink-0 ml-2">
                        {conv.unread_count}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-un1t-muted mt-0.5">
                    {formatShortDateTime(conv.last_message_at, zoneForStudio(studioZones, conv.location_id, contactZone), viewerZone)}
                  </p>
                </Link>
              ))}
            </div>
          )}

          {/* Past event registrations (CRM-native). */}
          <PastEventsCard bookings={pastBookings.filter(inLens)} studioNames={studioNames} />
        </div>

        {/* What happens next. */}
        <div className="space-y-5 order-2 xl:order-3 min-w-0">
          <ContactNextRail
            contact={contact}
            attention={attention}
            openTasks={openTasks}
            sequences={activeSequences}
            upcomingBookings={upcomingBookings.filter(inLens)}
            deals={deals.filter(inLens)}
            admin={actions.admin}
            canReadStudioCards={work.canReadStudioCards}
            studioNames={studioNames}
          />

          {/* BOOK-ON-PROFILE.1 — book this contact into a consultation or
              Glofox class, same engine as the inbox Book tab. */}
          {/* CARDLENS.6 — the Glofox/consultation card books at the primary
              studio (bookings/create and the Glofox book route judge it), so
              it shows while the page acts there; a un1t.online studio books
              through its own card, below, for the acting studio. */}
          {work.canBook && !lensAll && actingId === contact.location_id && (
            <ContactBookingCard
              contactId={contact.id}
              locationId={contact.location_id}
              glofoxMemberId={contact.glofox_member_id || null}
              eventTypes={bookableEventTypes}
              waConversationId={latestWaConversation?.id || null}
              waWindowOpen={whatsappWindowOpen}
            />
          )}
          {!lensAll && un1tStudios.filter((s) => s.locationId === actingId && canUseClassFees(user, s.locationId)).map((studio) => (
            <ContactClassFeesCard key={`fees-${studio.locationId}`} contactId={contact.id} locationId={studio.locationId} studioName={studio.studioName} />
          ))}
          {!lensAll && un1tStudios.filter((s) => s.locationId === actingId).map((studio) => (
            <Un1tClassBookingCard
              key={studio.locationId}
              contactId={contact.id}
              locationId={studio.locationId}
              studioName={studio.studioName}
              waConversationId={latestWaConversation?.id || null}
              waWindowOpen={whatsappWindowOpen}
            />
          ))}
        </div>
      </div>

      {/* CONSULTATIONS SP1 — full-width section (permission-gated). */}
      {canConsultations && (
        <section className="mt-8">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-un1t-subtle mb-4">Consultations</h2>
          {consultationsTab}
        </section>
      )}

      {/* CONSENT.3 — full-width consent history table (collapsed +
          lazy-loading, as before). */}
      {work.canReadConsent && (
        <div className="mt-8">
          <ContactConsentHistoryCard contactId={contact.id} />
        </div>
      )}

      {/* IPLOG.1 — the addresses this person used on the public site. Only an
          owner or manager is handed rows (loadContactIpLogFor), and only
          those recorded at their own studios. */}
      {ipLog && (
        <div className="mt-4">
          <ContactIpLogCard rows={ipLog.rows} error={ipLog.error} studioNames={studioNames} zones={zoneObject} timezone={contactZone} viewerZone={viewerZone} />
        </div>
      )}
    </div>
  )
}

// CONTACT-MSG.1 — collapse an email_sends row to its furthest-reached
// engagement state (the most informative thing to show at a glance).
function emailStatusPill(e) {
  if (e.complained_at) return { text: 'Spam report', cls: 'bg-red-50 text-red-700 border-red-200' }
  if (e.bounced_at) return { text: 'Bounced', cls: 'bg-red-50 text-red-700 border-red-200' }
  if (e.clicked_at) return { text: 'Clicked', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' }
  if (e.opened_at) return { text: 'Opened', cls: 'bg-blue-50 text-blue-700 border-blue-200' }
  if (e.delivered_at) return { text: 'Delivered', cls: 'bg-un1t-bg text-un1t-subtle border-un1t-border' }
  return { text: 'Sent', cls: 'bg-un1t-bg text-un1t-subtle border-un1t-border' }
}

// Email sends as one "what we've sent + did it land" list, newest
// first, capped. (SMS broadcast sends used to merge in here until SMS
// was retired with Twilio, TWILIO-RETIRE.1.)
function buildMessageHistory(emails) {
  const out = []
  for (const e of emails) {
    out.push({ id: `e-${e.id}`, label: e.subject || 'Email', at: e.sent_at || e.created_at, status: emailStatusPill(e) })
  }
  return out
    .filter((m) => m.at)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, 8)
}
