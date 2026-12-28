// CC-M.1 — mobile contact command-centre (was the W1 lookup card).
// Phone-sized mirror of the web /contacts/[id] command-centre page:
//
//   1. Header: name, funnel stage, live Glofox state chip (Overdue =
//      the arrears signal) + the original quick actions.
//   2. Contact fields (unchanged from W1).
//   3. Glofox membership card — plan, billing, tenure, engagement,
//      class bookings — from the denormalised contact columns.
//   4. CRM event bookings (upcoming/past), whatever RLS lets the caller
//      read (the mobile `bookings` key at each booking's location).
//   5. WhatsApp thread deep-links, whatever RLS returns (wa_conv_select:
//      mobile `whatsapp` at the thread's studio): the latest thread per
//      studio, each tagged (CARDLENS-M.3). INBOXLOC.1 moved the thread
//      screen and its routes to the thread's studio too.
//   6. Note-first composer + merged notes+activities timeline with
//      Glofox provenance chips (the drawer bundle route).
//   7. Send kudos (web-consultations-gated, same as the web card).
//
// ROLEUI.1 — every action button is judged at the CONTACT's location, by
// the server: the timeline bundle carries `permissions` (the send, cancel
// form and kudos routes' own decisions for this contact) and
// contactActionFlags turns them into buttons. Nothing here asks canMobile at
// the ACTIVE studio; see mobile/lib/contact-actions.js.
//
// CARDLENS-M.2 / M.3 — the bundle also says whether to draw the Glofox card
// (a un1t.online member with no Glofox account gets none) and the short
// studio names that tag threads, bookings and the timeline for a person at
// two or more studios (mobile/lib/contact-platform-cards.js).
//
// CARDLENS-M.8 — the studio lens: the bundle is fetched with `studio=`
// (default, then whatever the switcher picks), the server judges every button
// at that ACTING studio, and WhatsApp, email, notes and tasks are sent for it
// (location_id), the web contact page's rule. All studios acts nowhere. The
// cancellation form and kudos stay at the primary studio.
//
// Editing contact fields stays on the web — this screen adds read
// surfaces plus the note + kudos writes only.
import { useState, useCallback, useMemo, useEffect, useRef } from 'react'
import { View, ScrollView, ActivityIndicator, Pressable, Linking, Alert } from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useLocalSearchParams, useFocusEffect, useRouter, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import {
  getContact, getContactCommandCentre, listBookingsForContact,
  listWhatsAppThreadsForContact, prettyStage, contactDisplayName,
} from '../../../lib/contacts-api'
import { glofoxCardView, studioTag, latestThreadPerStudio, notePostsToGlofox } from '../../../lib/contact-platform-cards'
import { contactActionFlags } from '../../../lib/contact-actions'
import { colors } from '../../../lib/colors'
import { isoDate } from '../../../lib/dates'
import {
  glofoxStateMeta, glofoxPauseResumeLabel, splitCrmBookings, crmBookingStatusMeta, relativeTime,
} from '../../../lib/contact-command-centre'
import { formatBookingTime } from '../../../lib/bookings-api'
import { sendCancellationForm } from '../../../lib/messaging-api'
import BackHeaderLeft from '../../../components/BackHeaderLeft'
import ContactComposeModal from '../../../components/ContactComposeModal'
import ContactGlofoxCard from '../../../components/ContactGlofoxCard'
import ContactTimelineSection from '../../../components/ContactTimelineSection'
import SendKudosCard from '../../../components/SendKudosCard'
import { Button, SectionTitle, Tag } from '../../../components/ui'
import ContactChip from '../../../components/ContactChip'
import StudioTag from '../../../components/StudioTag'
import ContactStudioSwitcher from '../../../components/ContactStudioSwitcher'
import { lensView, DEFAULT_STUDIO } from '../../../lib/contact-studio-lens'

const PAST_BOOKINGS_SHOWN = 8

function digits(s) { return (s || '').replace(/[^0-9+]/g, '') }

function ActionButton({ icon, label, onPress }) {
  return (
    <Pressable onPress={onPress} className="min-h-[64px] min-w-[60px] grow items-center justify-center gap-1 rounded-xl bg-un1t-control px-1.5 py-2 active:bg-un1t-control-hover" accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={22} color={colors.accent} />
      <Text className="text-center text-[13px] font-semibold text-un1t-text">{label}</Text>
    </Pressable>
  )
}

function Field({ label, value }) {
  if (!value) return null
  return (
    <View className="flex-row justify-between gap-3 border-t border-un1t-border py-3">
      <Text className="text-[15px] text-un1t-subtle">{label}</Text>
      <Text className="flex-1 text-right text-[15px] font-medium text-un1t-text" numberOfLines={2}>{value}</Text>
    </View>
  )
}

function fmtDate(iso) {
  if (!iso) return null
  return new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
}

// booking_date is a Dublin wall-clock DATE — parse local (never `…Z`).
function fmtBookingDate(dateStr) {
  if (!dateStr) return ''
  return new Date(`${dateStr}T00:00:00`).toLocaleDateString('en-IE', { weekday: 'short', day: 'numeric', month: 'short' })
}

function BookingRow({ b, studioName }) {
  const meta = crmBookingStatusMeta(b.status)
  return (
    <View className="flex-row items-center justify-between gap-3 border-t border-un1t-border py-3">
      <View className="min-w-0 flex-1">
        <Text className="text-base font-medium text-un1t-text" numberOfLines={2}>
          {b.event_type?.name || 'Event'}
        </Text>
        <View className="mt-0.5 flex-row flex-wrap items-center gap-1.5">
          <Text className="text-[15px] text-un1t-subtle">
            {fmtBookingDate(b.booking_date)}
            {b.start_time ? ` · ${formatBookingTime(b.start_time)}` : ''}
          </Text>
          <StudioTag name={studioName} />
        </View>
      </View>
      <ContactChip meta={meta} />
    </View>
  )
}

function BookingsSection({ bookings, studioNameFor }) {
  const todayStr = isoDate(new Date())
  const { upcoming, past } = splitCrmBookings(bookings, todayStr)
  if (upcoming.length === 0 && past.length === 0) return null
  const pastShown = past.slice(0, PAST_BOOKINGS_SHOWN)
  return (
    <View>
      <SectionTitle>Event bookings</SectionTitle>
      {upcoming.length > 0 && (
        <View>
          <Text className="pb-1 text-[13px] font-medium text-un1t-subtle">Upcoming</Text>
          {upcoming.map((b) => (
            <BookingRow key={b.id} b={b} studioName={studioNameFor(b.location_id)} />
          ))}
        </View>
      )}
      {pastShown.length > 0 && (
        <View className={upcoming.length > 0 ? 'mt-3' : ''}>
          <Text className="pb-1 text-[13px] font-medium text-un1t-subtle">Past</Text>
          {pastShown.map((b) => (
            <BookingRow key={b.id} b={b} studioName={studioNameFor(b.location_id)} />
          ))}
        </View>
      )}
    </View>
  )
}

function WhatsAppThreadRow({ conversation, studioName, onPress }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={studioName ? `Open WhatsApp conversation at ${studioName}` : 'Open WhatsApp conversation'}
      className="min-h-[56px] flex-row items-center gap-3 border-t border-un1t-border py-3 active:bg-un1t-surface"
    >
      <Ionicons name="logo-whatsapp" size={22} color={colors.accent} />
      <View className="min-w-0 flex-1">
        <Text className="text-base text-un1t-text" numberOfLines={1}>
          {conversation.last_message_direction === 'outbound' ? 'You: ' : ''}
          {conversation.last_message_preview || 'No messages yet'}
        </Text>
        <View className="mt-0.5 flex-row flex-wrap items-center gap-1.5">
          <Text className="text-[13px] text-un1t-subtle">
            {conversation.last_message_at ? relativeTime(conversation.last_message_at) : ''}
          </Text>
          <StudioTag name={studioName} />
        </View>
      </View>
      {conversation.unread_count > 0 && (
        <View className="min-h-[22px] min-w-[22px] items-center justify-center rounded-full bg-un1t-accent px-1.5">
          <Text className="text-[13px] font-semibold text-white" accessibilityLabel={`${conversation.unread_count} unread`}>{conversation.unread_count}</Text>
        </View>
      )}
      <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
    </Pressable>
  )
}

function WhatsAppThreadsSection({ threads, studioNameFor, onOpen }) {
  if (!threads.length) return null
  return (
    <View>
      <SectionTitle>WhatsApp</SectionTitle>
      {threads.map((c) => (
        <WhatsAppThreadRow key={c.id} conversation={c} studioName={studioNameFor(c.location_id)} onPress={() => onOpen(c.id)} />
      ))}
    </View>
  )
}

export default function ContactDetail() {
  const params = useLocalSearchParams()
  const id = Array.isArray(params.id) ? params.id[0] : params.id
  const router = useRouter()

  const [contact, setContact] = useState(null)
  const [error, setError] = useState(null)
  // CC-M.1 — drawer bundle (notes + activities); null = still loading.
  const [notes, setNotes] = useState(null)
  const [activities, setActivities] = useState(null)
  const [bundleError, setBundleError] = useState(null)
  // ROLEUI.1 — the bundle's per-contact `permissions`; null = not loaded
  // (every action stays hidden until it is).
  const [actionPermissions, setActionPermissions] = useState(null)
  // A different contact on the same screen instance must never inherit the
  // previous contact's button flags: hide everything until its bundle lands.
  useEffect(() => { setActionPermissions(null) }, [id])
  // CARDLENS-M.2 / M.3 — the whole drawer bundle: 'loading' until it lands,
  // 'error' when the first read failed (the screen then renders as before).
  const [bundle, setBundle] = useState('loading')
  // CARDLENS-M.8 — the lens asked for; a ref so a reload reads the latest
  // pick, and a sequence so a slow answer for the previous pick never lands
  // over the current one.
  const [studio, setStudio] = useState(DEFAULT_STUDIO)
  const studioRef = useRef(DEFAULT_STUDIO)
  const bundleSeq = useRef(0)
  useEffect(() => { setBundle('loading'); setStudio(DEFAULT_STUDIO); studioRef.current = DEFAULT_STUDIO }, [id])
  const [bookings, setBookings] = useState([])
  const [waThreads, setWaThreads] = useState([])
  // MOBILE-CONTACT-SEND.1 — which channel composer (if any) is open.
  const [composeChannel, setComposeChannel] = useState(null)

  const actions = contactActionFlags(actionPermissions, contact)
  // INBOXLOC.1 (C37) — the WhatsApp THREAD row has no client gate. It used to
  // ask canMobile at the ACTIVE studio because the thread screen and its
  // routes worked there; both now act at the conversation's studio, and the
  // Supabase-direct read below returns a thread only where RLS
  // (wa_conv_select) grants mobile `whatsapp` at that studio.

  // CANCEL-FORM.6 — channel picker + send for the cancellation form link.
  function offerCancellationForm() {
    const options = []
    if (actions.cancelFormEmail) options.push({ text: 'Send by email', onPress: () => sendCancelForm('email') })
    if (actions.cancelFormWhatsApp) options.push({ text: 'Send by WhatsApp', onPress: () => sendCancelForm('whatsapp') })
    options.push({ text: 'Cancel', style: 'cancel' })
    Alert.alert('Send cancellation form', 'A private, single-use link where the member can pause or cancel. Their answer lands in Approvals.', options)
  }
  async function sendCancelForm(channel) {
    const res = await sendCancellationForm(id, { channel })
    if (res?.success) {
      Alert.alert('Sent', `The form link was sent by ${channel === 'whatsapp' ? 'WhatsApp' : 'email'}. It works once, for 30 days.`)
      load().catch(() => {})
    } else if (res?.needs_template && actions.cancelFormEmail) {
      Alert.alert('WhatsApp window closed', 'No approved template is set up for this, so WhatsApp cannot carry it right now.', [
        { text: 'Send by email instead', onPress: () => sendCancelForm('email') },
        { text: 'Cancel', style: 'cancel' },
      ])
    } else {
      Alert.alert('Could not send', res?.error || 'Please try again.')
    }
  }

  // Timeline bundle — the web drawer's one-round-trip route. Separate
  // from load() so the note composer can refresh just this slice.
  const loadTimeline = useCallback(async () => {
    const seq = ++bundleSeq.current
    try {
      const res = await getContactCommandCentre(id, { studio: studioRef.current })
      if (seq !== bundleSeq.current) return
      if (res?.success) {
        setNotes(Array.isArray(res.notes) ? res.notes : [])
        setActivities(Array.isArray(res.activities) ? res.activities : [])
        // A failed refresh keeps the last flags it read (the else below).
        setActionPermissions(res.permissions || null)
        setBundle(res)
        setBundleError(null)
      } else {
        setBundleError(res?.error || 'Could not load the timeline')
        setBundle((prev) => (prev && typeof prev === 'object' ? prev : 'error'))
      }
    } catch {
      if (seq !== bundleSeq.current) return
      setBundleError('Could not load the timeline')
      setBundle((prev) => (prev && typeof prev === 'object' ? prev : 'error'))
    }
  }, [id])

  // CARDLENS-M.8 — a new lens hides every button until its own flags land
  // (they are judged at the new studio).
  function switchStudio(next) {
    if (!next || next === studio) return
    studioRef.current = next
    setStudio(next)
    setActionPermissions(null)
    loadTimeline()
  }

  const load = useCallback(async () => {
    const res = await getContact(id)
    if (!res.success) { setError(res.error || 'Could not load contact'); setContact(null); return }
    setError(null)
    setContact(res.data)
    // Secondary sections — best-effort, never block the card.
    loadTimeline()
    // ROLEUI.1 — Supabase-direct, so RLS answers it at each booking's
    // location (the mobile `bookings` key). A refused read is an empty list
    // and the section renders nothing when empty, so no client gate: the old
    // active-studio one only hid rows RLS would have returned.
    listBookingsForContact(id).then(r => setBookings(Array.isArray(r?.data) ? r.data : [])).catch(() => {})
    listWhatsAppThreadsForContact(id).then(r => setWaThreads(r?.success ? latestThreadPerStudio(r.data) : [])).catch(() => {})
  }, [id, loadTimeline])

  useFocusEffect(useCallback(() => { load().catch(() => {}) }, [load]))

  const openUrl = (url) => Linking.openURL(url).catch(() => {})

  const stateChip = useMemo(() => glofoxStateMeta(contact?.glofox_membership_state), [contact])
  // GLOFOX-REACTIVE — "· resumes {date}" suffix on the paused state chip.
  const pauseResume = useMemo(() => glofoxPauseResumeLabel(contact), [contact])
  const glofoxView = glofoxCardView(bundle, contact)
  const studioNameFor = (locationId) => studioTag(bundle, locationId)
  const lens = lensView(bundle)
  // The studio sends and notes are FOR: the acting studio under a lens, else
  // nothing (the routes then act at the primary, as before M-B).
  const sendLocationId = lens.sendLocationId
  const sendStudioName = lens.footer && !lens.isAll ? lens.actingLabel : null

  return (
    <View className="flex-1 bg-un1t-bg">
      <Stack.Screen options={{ title: contact ? contactDisplayName(contact) : 'Contact', headerLeft: () => <BackHeaderLeft label="Contacts" fallbackHref="/contacts" /> }} />

      {error ? (
        <View className="flex-1 items-center justify-center p-6">
          <Ionicons name="alert-circle-outline" size={32} color={colors.danger} />
          <Text className="mt-2 mb-4 text-center text-[15px] text-un1t-subtle">{error}</Text>
          <Button variant="secondary" label="Try again" onPress={load} />
        </View>
      ) : !contact ? (
        <View className="flex-1 items-center justify-center"><ActivityIndicator color={colors.accent} /></View>
      ) : (
        <ScrollView contentContainerClassName="px-4 pb-12" keyboardShouldPersistTaps="handled">
          <View className="flex-row flex-wrap items-center gap-1.5">
            {contact.pipeline_stage_slug && <Tag>{prettyStage(contact.pipeline_stage_slug)}</Tag>}
            {/* Live Glofox state — 'locked' renders as Overdue, the same
                arrears signal the web header + churn radar surface. */}
            {stateChip && (
              <ContactChip meta={{ ...stateChip, label: `${stateChip.label}${pauseResume ? ` · resumes ${pauseResume}` : ''}` }} />
            )}
          </View>

          <ContactStudioSwitcher lens={lens} onChange={switchStudio} />

          {/* Quick actions. Call stays a phone dial; WhatsApp / Email
              send through the platform's linked services (company
              sender), gated per-channel by the server's per-contact flags
              (contactActionFlags, ROLEUI.1). */}
          <View className="mt-4 flex-row flex-wrap gap-1.5">
            {contact.phone && <ActionButton icon="call-outline" label="Call" onPress={() => openUrl(`tel:${digits(contact.phone)}`)} />}
            {actions.whatsapp && <ActionButton icon="logo-whatsapp" label="WhatsApp" onPress={() => setComposeChannel('whatsapp')} />}
            {actions.email && <ActionButton icon="mail-outline" label="Email" onPress={() => setComposeChannel('email')} />}
            {/* CANCEL-FORM.6 — hand the member a single-use pause/cancel form
                link. Channel choice via a native sheet; the route does the
                rest (mint, deliver, log). Web has the richer modal. */}
            {actions.task && (
              <ActionButton
                icon="checkbox-outline"
                label="Task"
                onPress={() => router.push({
                  pathname: '/tasks/new',
                  params: {
                    contactId: id,
                    contactName: contactDisplayName(contact),
                    locationId: sendLocationId || contact.location_id,
                    studioName: sendStudioName || '',
                  },
                })}
              />
            )}
            {actions.cancelForm && (
              <ActionButton icon="document-text-outline" label="Cancel form" onPress={() => offerCancellationForm()} />
            )}
          </View>

          {/* Glofox membership (plan, billing, engagement, classes) */}
          <ContactGlofoxCard contact={contact} view={glofoxView} />

          {/* Fields */}
          <SectionTitle>Details</SectionTitle>
          <View>
            <Field label="Phone" value={contact.phone} />
            <Field label="WhatsApp" value={contact.wa_phone} />
            <Field label="Email" value={contact.email} />
            <Field label="Lead source" value={contact.lead_source} />
            <Field label="Added" value={fmtDate(contact.created_at)} />
          </View>

          {/* CRM event bookings — whatever RLS returned; the section
              renders nothing when there are none. */}
          <BookingsSection bookings={bookings} studioNameFor={studioNameFor} />

          {/* WhatsApp thread deep-links (whatever RLS returned, see above) */}
          <WhatsAppThreadsSection
            threads={waThreads}
            studioNameFor={studioNameFor}
            onOpen={(conversationId) => router.push(`/whatsapp/${conversationId}`)}
          />

          {/* Note composer + merged timeline */}
          <ContactTimelineSection
            contactId={id}
            syncsToGlofox={notePostsToGlofox(bundle, contact)}
            canNote={actions.note}
            noteLocationId={sendLocationId}
            noteStudioName={sendStudioName}
            notes={notes}
            activities={activities}
            loadError={bundleError}
            onRefresh={loadTimeline}
            studioNameFor={studioNameFor}
          />

          {/* Coach kudos (web consultations gate) */}
          {actions.kudos && <SendKudosCard contactId={id} />}

          <Text className="mt-6 text-center text-[13px] text-un1t-subtle">Editing contacts stays on the web for now.</Text>
        </ScrollView>
      )}

      {contact && (
        <ContactComposeModal
          visible={!!composeChannel}
          channel={composeChannel}
          contactId={id}
          contactName={contactDisplayName(contact)}
          // MOBILE-MAILPARITY.1 — the Email action's Mail path (web
          // PROFILE-MAIL.1): the contact's own studio and address, so the
          // send goes out from a studio account there, not the company sender.
          // CARDLENS-M.8 — the acting studio's accounts under a lens.
          contactLocationId={sendLocationId || contact.location_id || null}
          contactEmail={contact.email || null}
          sendLocationId={sendLocationId}
          studioName={sendStudioName}
          onClose={() => { setComposeChannel(null); load().catch(() => {}) }}
        />
      )}
    </View>
  )
}
