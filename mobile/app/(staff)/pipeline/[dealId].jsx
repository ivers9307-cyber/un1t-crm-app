// Deal detail screen. iOS-feeling sectioned layout:
//   1. Contact card (avatar, name, lead status, contact actions)
//   2. Stage — depends on the BOARD this card sits on (WAITLIST-M.1):
//      · derived board → read-only, plus the FUNNEL.4 Cold toggle. The
//        classifier (webhook + nightly cron) owns every column here, so
//        a hand move is reverted by the next sync — FUNNEL.1 removed
//        the old tap-to-move selector for exactly that reason.
//      · manual board (pipelines.mode='manual', mig 594) → a picker of
//        that board's live columns, current one ticked. Nothing derives
//        these columns, so a hand move is the ONLY way a card moves,
//        and it is the operator's decision to keep.
//   3. Won / Lost actions
//   4. Activity timeline (notes + activities, newest first)
//   5. Quick add: log call / log note
//
// READS hit Supabase directly via lib/pipeline-api.js — RLS at the DB
// layer enforces multi-tenancy. The mobile JWT carries the user's
// auth.uid() so private.auth_is_in_location() works as it does on web.
// The stage MOVE does not: it goes through POST /api/deals/[id]/stage,
// which is the only path that checks the `pipeline` permission, guards
// the location, validates the target stage against the deal's own
// board, fires the sequence trigger and writes the audit row.
//
// Deliberately NOT drag-and-drop. Dragging a card between
// horizontally-scrolling columns on a phone is a poor interaction; the
// web board stays the working surface and this is the phone's answer to
// "I'm standing at the desk and this person just said no".

import { useEffect, useState, useCallback } from 'react'
import {
  View, ScrollView, Pressable, Linking,
  ActivityIndicator, Alert, KeyboardAvoidingView, Platform,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import { useLocalSearchParams, useRouter, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'

// Explicit headerLeft so the back chevron is visible even when this is
// the only screen in the pipeline/ sub-stack. iOS's auto back-button
// only appears when the *current* navigator has a previous screen, but
// here the previous screen lives in the (tabs) navigator one level up.
function BackHeaderLeft({ router, label = 'Back' }) {
  return (
    <Pressable
      onPress={() => router.back()}
      hitSlop={12}
      className="flex-row items-center -ml-1"
    >
      <Ionicons name="chevron-back" size={26} color={colors.text} />
      <Text className="text-base text-un1t-text">{label}</Text>
    </Pressable>
  )
}
import { useAuth } from '../../../lib/auth-context'
import {
  getDeal, setDealStatus, setPipelineCold,
  getPipeline, listStagesForPipeline, moveDealToStage,
  listActivitiesForContact, listNotesForContact,
  logActivity, createNote,
} from '../../../lib/pipeline-api'
import { canMobile } from '../../../lib/permissions'
import { canLogActivityHere } from '../../../lib/tasks-access'
import ContactComposer from '../../../components/ContactComposer'
import { colors } from '../../../lib/colors'

function ContactActions({ contact }) {
  const items = []
  if (contact?.phone) items.push({ icon: 'call-outline', label: 'Call', url: `tel:${contact.phone}` })
  if (contact?.wa_phone) items.push({ icon: 'logo-whatsapp', label: 'WhatsApp', url: `https://wa.me/${contact.wa_phone.replace(/[^0-9]/g, '')}` })
  if (contact?.email) items.push({ icon: 'mail-outline', label: 'Email', url: `mailto:${contact.email}` })
  if (!items.length) return null
  return (
    <View className="flex-row mt-3">
      {items.map(it => (
        <Pressable
          key={it.label}
          onPress={() => Linking.openURL(it.url).catch(() => {})}
          className="flex-1 mr-2 py-2.5 rounded-xl bg-un1t-border/40 flex-row items-center justify-center active:opacity-70"
        >
          <Ionicons name={it.icon} size={16} color={colors.text} />
          <Text className="text-sm font-medium text-un1t-text ml-1.5">{it.label}</Text>
        </Pressable>
      ))}
    </View>
  )
}

function Section({ title, children, action }) {
  return (
    <View className="mb-5">
      <View className="flex-row items-center justify-between mb-2 px-1">
        <Text className="text-[13px] font-semibold text-un1t-subtle">
          {title}
        </Text>
        {action}
      </View>
      {children}
    </View>
  )
}

export default function DealDetail() {
  const { dealId } = useLocalSearchParams()
  const { activeLocation, profile } = useAuth()
  const router = useRouter()
  const [deal, setDeal] = useState(null)
  const [activities, setActivities] = useState([])
  const [notes, setNotes] = useState([])
  const [loading, setLoading] = useState(true)
  const [logText, setLogText] = useState('')
  const [logKind, setLogKind] = useState('note')   // 'note' | 'call' | 'email' | 'meeting'
  // C146 TASKSNEEDCONTACTS.1 — Call / Email / Meeting are a direct
  // `activities` insert that reads its row back, refused since mig 700 at a
  // studio where this person cannot read Contacts. Note posts to the notes
  // route and stays. Derived every render, so a studio switch re-decides
  // (and a kind picked before the switch falls back to Note).
  const canLogActivity = canLogActivityHere(profile, activeLocation)
  const effectiveLogKind = canLogActivity ? logKind : 'note'
  const [submittingLog, setSubmittingLog] = useState(false)
  const [coldSaving, setColdSaving] = useState(false)
  // WAITLIST-M.1 — the board this card sits on, and its live columns.
  // null / [] is the read-only shape, which is what this screen was.
  const [board, setBoard] = useState(null)
  const [boardStages, setBoardStages] = useState([])
  const [movingStageId, setMovingStageId] = useState(null)

  const refresh = useCallback(async () => {
    const dealRes = await getDeal(dealId)
    if (dealRes.success) setDeal(dealRes.data)

    if (dealRes.success && dealRes.data?.contact_id) {
      const [actRes, noteRes] = await Promise.all([
        listActivitiesForContact(dealRes.data.contact_id),
        listNotesForContact(dealRes.data.contact_id),
      ])
      setActivities(actRes.success ? actRes.data || [] : [])
      setNotes(noteRes.success ? noteRes.data || [] : [])
    }

    // WAITLIST-M.1 — resolve the board from the DEAL's own pipeline_id,
    // never from the location's primary board: a location can run more
    // than one, and this card belongs to exactly one of them.
    //
    // Fails CLOSED in both directions — an unreadable pipelines row, or
    // a deal with no pipeline_id, leaves no board and no columns, so the
    // picker is not drawn and the screen behaves exactly as it did
    // before this change. The stage list is only fetched for a manual
    // board, so a derived board (Stillorgan) pays one small select and
    // renders identically.
    const pipelineId = dealRes.success ? dealRes.data?.pipeline_id : null
    const pipeRes = pipelineId ? await getPipeline(pipelineId) : null
    const resolved = pipeRes?.success ? pipeRes.data : null
    setBoard(resolved)
    if (resolved?.mode === 'manual') {
      const stageRes = await listStagesForPipeline(pipelineId)
      setBoardStages(stageRes.success ? stageRes.data || [] : [])
    } else {
      setBoardStages([])
    }
    // activeLocation is deliberately NOT a dependency: unlike the other detail
    // screens (whatsapp/instagram/email), none of these three fetchers take a
    // location — getDeal(dealId) resolves a deal by primary key, so a location
    // switch cannot change the result. Keeping it here only re-ran the effect
    // for nothing.
  }, [dealId])

  useEffect(() => {
    setLoading(true)
    refresh().finally(() => setLoading(false))
  }, [refresh])

  async function markStatus(status) {
    Alert.alert(
      `Mark as ${status}?`,
      status === 'won' ? 'This will close the deal as won.' : 'This will close the deal as lost.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: status === 'won' ? 'Mark won' : 'Mark lost',
          style: status === 'lost' ? 'destructive' : 'default',
          onPress: async () => {
            const res = await setDealStatus(dealId, status)
            if (!res.success) Alert.alert('Couldn’t update', res.error)
            else router.back()
          },
        },
      ]
    )
  }

  // WAITLIST-M.1 — move this card to another column on a manual board.
  //
  // Nothing is written locally before the server answers, and that is the
  // point: on a refusal (the route says pipeline_is_derived, or the stage
  // belongs to another board, or the phone dropped the call) the card is
  // still drawn in the column it is actually in. A screen that paints the
  // move first and rolls back on failure spends the interval asserting
  // something untrue, which on a shared board is how two people end up
  // disagreeing about where a lead is.
  async function moveToStage(stage) {
    if (movingStageId || !stage?.id) return
    if (stage.id === deal?.stage_id) return   // already here; the route no-ops too
    setMovingStageId(stage.id)
    const res = await moveDealToStage(dealId, stage.id)
    setMovingStageId(null)
    if (!res.success) {
      Alert.alert(
        'Couldn’t move this card',
        `${res.error || 'The move was not saved.'}\n\nThe card is still in ${deal?.pipeline_stages?.name || 'its column'}.`,
      )
      return
    }
    refresh()
  }

  // FUNNEL.4 Cold toggle (FUNNEL-M.1) — mirrors the web PersonActionBar
  // semantics: POST /api/contacts/[id]/pipeline-status. cold=true takes
  // the lead off the funnel; cold=false returns them. The route re-runs
  // the classifier server-side so the deal's stage moves immediately —
  // refresh() picks the new placement up. A cold lead also auto-rejoins
  // the moment they attend a class after the dismissal, so "Return to
  // pipeline" is only needed when they haven't trained yet.
  function toggleCold(isCold) {
    if (coldSaving || !deal?.contact_id) return
    const marking = !isCold
    Alert.alert(
      marking ? 'Mark as Cold?' : 'Return to pipeline?',
      marking
        ? 'Takes this lead off the funnel. They rejoin automatically if they attend a class.'
        : 'Puts this lead back on the funnel now.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: marking ? 'Mark as Cold' : 'Return to pipeline',
          style: marking ? 'destructive' : 'default',
          onPress: async () => {
            setColdSaving(true)
            const res = await setPipelineCold(deal.contact_id, marking, deal.location_id)
            setColdSaving(false)
            if (!res.success) {
              Alert.alert('Couldn’t update', res.error || 'Could not update pipeline status')
              return
            }
            refresh()
          },
        },
      ]
    )
  }

  // Save the typed log entry as either a Note (free-form) or an
  // Activity (call/email/meeting with the typed text as the body).
  // The user picks the kind via the segmented buttons above the
  // input — the row no longer fires-and-forgets, so they get a
  // chance to write what was discussed before saving.
  async function saveLog() {
    if (!logText.trim()) return
    setSubmittingLog(true)

    let res
    if (effectiveLogKind === 'note') {
      res = await createNote({
        contactId: deal.contact_id,
        dealId: deal.id,
        content: logText.trim(),
        locationId: activeLocation?.id,
      })
    } else {
      // First line (or first 100 chars) of the body becomes the
      // activity subject so the timeline preview is meaningful;
      // full body lives on `note`.
      const trimmed = logText.trim()
      const subject = trimmed.split('\n')[0].slice(0, 120)
      res = await logActivity({
        contactId: deal.contact_id,
        dealId: deal.id,
        type: effectiveLogKind,
        subject,
        note: trimmed,
        locationId: activeLocation?.id,
      })
    }

    setSubmittingLog(false)
    if (!res.success) {
      Alert.alert('Couldn’t save', res.error)
      return
    }
    setLogText('')
    setLogKind('note')
    refresh()
  }

  if (loading || !deal) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <Stack.Screen
          options={{
            title: 'Deal',
            headerLeft: () => <BackHeaderLeft router={router} label="Pipeline" />,
          }}
        />
        <ActivityIndicator />
      </View>
    )
  }

  const contact = deal.contacts
  const name = contact?.name
    || [contact?.first_name, contact?.last_name].filter(Boolean).join(' ')
    || 'Unknown'
  // Same signal the web DealCard uses for the toggle label: the
  // classifier-maintained slug, not pipeline_dismissed_at (a stale
  // dismissal is auto-revoked once the lead trains again).
  // HATCHCOLD.2 — this deal's own stage first: the contact's slug is its
  // home studio's, which differs for a deal on another studio's board.
  const isCold = (deal.pipeline_stages?.slug ?? contact?.pipeline_stage_slug) === 'cold_lead'
  // WAITLIST-M.1 — a manual board only when we positively read one. Any
  // failure to resolve leaves this false, i.e. today's read-only screen.
  const manualBoard = board?.mode === 'manual' && boardStages.length > 0

  // Merge & sort activities + notes for the timeline.
  const timeline = [
    ...activities.map(a => ({ kind: 'activity', ...a })),
    ...notes.map(n => ({ kind: 'note', subject: 'Note', note: n.content, ...n })),
  ].sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''))

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      className="flex-1 bg-un1t-bg"
    >
      <Stack.Screen
        options={{
          title: deal.title || 'Deal',
          headerLeft: () => <BackHeaderLeft router={router} label="Pipeline" />,
        }}
      />

      <ScrollView
        contentContainerClassName="p-4"
        keyboardShouldPersistTaps="handled"
      >
        {/* Contact */}
        <Section title="Contact">
          <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-4">
            <View className="flex-row items-center">
              <View className="w-12 h-12 rounded-full bg-un1t-border/40 items-center justify-center mr-3">
                <Text className="text-lg font-semibold text-un1t-text">
                  {(name[0] || '?').toUpperCase()}
                </Text>
              </View>
              <View className="flex-1">
                <Text className="text-base font-semibold text-un1t-text">{name}</Text>
                {contact?.pipeline_stage_slug && (
                  <Text className="text-[13px] text-un1t-subtle capitalize">
                    {contact.pipeline_stage_slug.replace(/_/g, ' ')}
                    {contact.lead_source ? ` · ${contact.lead_source}` : ''}
                  </Text>
                )}
              </View>
            </View>
            <ContactActions contact={contact} />
          </View>
        </Section>

        {/* CONTACT-COMPOSER.1 — in-CRM WhatsApp composer (free text
            while the 24h window is open, utility template once it's
            closed). Gated on the mobile whatsapp permission + the
            contact actually having a number to send to. */}
        {canMobile(profile, 'whatsapp', activeLocation) && (contact?.wa_phone || contact?.phone) && (
          <ContactComposer
            contactId={deal.contact_id}
            contactName={contact?.first_name || name}
            onSent={refresh}
          />
        )}

        {/* Stage. Two shapes, decided by the board (WAITLIST-M.1):
            · MANUAL (pipelines.mode='manual') — a picker of that board's
              live columns. Nothing derives them, so a tap IS the move.
            · DERIVED — read-only + the FUNNEL.4 Cold toggle, exactly as
              before. FUNNEL.1 removed tap-to-move here because the
              classifier (webhook + nightly cron) reverts a hand move on
              its next pass, and that has not changed. */}
        <Section
          title="Stage"
          action={manualBoard && board?.name ? (
            <Text className="text-[13px] text-un1t-subtle">{board.name}</Text>
          ) : null}
        >
          {manualBoard ? (
            <>
              <View className="bg-un1t-surface border border-un1t-border rounded-2xl overflow-hidden">
                {boardStages.map((s, i) => {
                  const current = s.id === deal.stage_id
                  const busy = movingStageId === s.id
                  return (
                    <Pressable
                      key={s.id}
                      onPress={() => moveToStage(s)}
                      disabled={current || !!movingStageId}
                      className={`px-4 py-3 flex-row items-center active:opacity-70 ${
                        i > 0 ? 'border-t border-un1t-border ' : ''
                      }${current ? 'bg-un1t-border/30 ' : ''}${
                        movingStageId && !busy ? 'opacity-50' : ''
                      }`}
                    >
                      <View
                        className="w-2 h-2 rounded-full mr-2.5"
                        style={{ backgroundColor: s.color || colors.subtle }}
                      />
                      <Text className={`text-sm flex-1 ${
                        current ? 'font-semibold text-un1t-text' : 'text-un1t-text'
                      }`}>
                        {s.name}
                      </Text>
                      {busy ? (
                        <ActivityIndicator size="small" />
                      ) : current ? (
                        <Ionicons name="checkmark-circle" size={18} color={colors.text} />
                      ) : (
                        <Ionicons name="chevron-forward" size={16} color={colors.subtle} />
                      )}
                    </Pressable>
                  )
                })}
              </View>
              <Text className="text-[13px] text-un1t-subtle mt-2 px-1">
                Tap a column to move this card. Staff move these by hand.
              </Text>
            </>
          ) : (
            /* Derived board — unchanged. The ONE allowed stage action is
               the FUNNEL.4 Cold toggle: it goes through the
               pipeline-status route, which persists the dismissal and
               re-classifies. It sits inside this branch on purpose
               (WAITLIST.6, same defect as the web menu item): Cold only
               stamps contacts.pipeline_dismissed_at, and the classifier
               is the only reader of that stamp — on a manual board it
               would be a button that looks like a decision and changes
               nothing an operator can see, right beside a picker that
               really does move the card. */
            <>
              {deal.pipeline_stages && (
                <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-4 flex-row items-center">
                  <View
                    className="w-2 h-2 rounded-full mr-2"
                    style={{ backgroundColor: deal.pipeline_stages.color || colors.subtle }}
                  />
                  <Text className="text-sm font-semibold text-un1t-text">
                    {deal.pipeline_stages.name}
                  </Text>
                  <Text className="text-[13px] text-un1t-subtle ml-auto">
                    Set automatically from activity
                  </Text>
                </View>
              )}
              <Pressable
                onPress={() => toggleCold(isCold)}
                disabled={coldSaving}
                className={`mt-2 py-3 rounded-xl border flex-row items-center justify-center active:opacity-70 ${
                  coldSaving ? 'opacity-50 ' : ''
                }${isCold
                  ? 'bg-un1t-surface border-un1t-border'
                  : 'bg-un1t-selected border-un1t-selected'
                }`}
              >
                {coldSaving ? (
                  <ActivityIndicator size="small" />
                ) : (
                  <>
                    <Ionicons
                      name={isCold ? 'refresh-outline' : 'snow-outline'}
                      size={15}
                      color={isCold ? colors.text : colors.accent}
                    />
                    <Text className={`text-sm font-semibold ml-1.5 ${
                      isCold ? 'text-un1t-text' : 'text-un1t-accent-hover'
                    }`}>
                      {isCold ? 'Return to pipeline' : 'Mark as Cold'}
                    </Text>
                  </>
                )}
              </Pressable>
            </>
          )}
        </Section>

        {/* Close actions */}
        <Section title="Close">
          <View className="flex-row">
            <Pressable
              onPress={() => markStatus('won')}
              className="flex-1 mr-2 py-3 rounded-xl bg-tone-mint border border-tone-mint items-center active:opacity-70"
            >
              <Text className="text-sm font-semibold text-tone-mint-ink">Mark won</Text>
            </Pressable>
            <Pressable
              onPress={() => markStatus('lost')}
              className="flex-1 py-3 rounded-xl bg-tone-rose border border-tone-rose items-center active:opacity-70"
            >
              <Text className="text-sm font-semibold text-un1t-danger">Mark lost</Text>
            </Pressable>
          </View>
        </Section>

        {/* Log activity — type picker + composer. The 4 buttons act
            as a segmented control: tapping one selects that kind, but
            nothing saves until the user taps the Save button below.
            The placeholder text + save-button label both reflect the
            current selection so it's obvious what's about to happen. */}
        <Section title="Log activity">
          <View className="flex-row mb-2">
            {[
              { kind: 'note',    icon: 'document-text-outline', label: 'Note' },
              { kind: 'call',    icon: 'call-outline',          label: 'Call' },
              { kind: 'email',   icon: 'mail-outline',          label: 'Email' },
              { kind: 'meeting', icon: 'people-outline',        label: 'Meeting' },
            ].filter(t => canLogActivity || t.kind === 'note').map(t => {
              const sel = effectiveLogKind === t.kind
              return (
                <Pressable
                  key={t.kind}
                  onPress={() => setLogKind(t.kind)}
                  className={`flex-1 mr-2 py-2.5 rounded-xl flex-row items-center justify-center border active:opacity-70 ${
                    sel ? 'bg-un1t-accent border-un1t-accent' : 'bg-un1t-surface border-un1t-border'
                  }`}
                >
                  <Ionicons name={t.icon} size={14} color={sel ? colors.bg : colors.text} />
                  <Text className={`text-[13px] font-medium ml-1 ${sel ? 'text-un1t-bg' : 'text-un1t-text'}`}>
                    {t.label}
                  </Text>
                </Pressable>
              )
            })}
          </View>
          <View className="bg-un1t-surface border border-un1t-border rounded-xl">
            <TextInput
              value={logText}
              onChangeText={setLogText}
              multiline
              placeholder={
                effectiveLogKind === 'note'    ? 'Add a note…' :
                effectiveLogKind === 'call'    ? 'What was discussed on the call?' :
                effectiveLogKind === 'email'   ? 'Summary of the email…' :
                                        'Summary of the meeting…'
              }
              placeholderTextColor={colors.subtle}
              className="px-4 py-3 text-base text-un1t-text min-h-[80px]"
              textAlignVertical="top"
            />
            <Pressable
              onPress={saveLog}
              disabled={!logText.trim() || submittingLog}
              className={`m-2 py-2.5 rounded-lg items-center ${
                logText.trim() && !submittingLog ? 'bg-un1t-accent' : 'bg-un1t-border'
              }`}
            >
              {submittingLog ? (
                <ActivityIndicator />
              ) : (
                <Text className="text-un1t-bg font-semibold text-sm">
                  Save {effectiveLogKind === 'note' ? 'note' : effectiveLogKind}
                </Text>
              )}
            </Pressable>
          </View>
        </Section>

        {/* Timeline */}
        <Section title="History">
          {timeline.length === 0 && (
            <Text className="text-sm text-un1t-subtle text-center py-4">
              No activity yet.
            </Text>
          )}
          {timeline.map(t => (
            <View key={`${t.kind}-${t.id}`} className="bg-un1t-surface border border-un1t-border rounded-xl p-3 mb-2">
              <View className="flex-row items-center mb-1">
                <Ionicons
                  name={
                    t.kind === 'note' ? 'document-text-outline'
                    : t.type === 'call' ? 'call-outline'
                    : t.type === 'email' ? 'mail-outline'
                    : t.type === 'meeting' ? 'people-outline'
                    : 'ellipse-outline'
                  }
                  size={14}
                  color={colors.subtle}
                />
                <Text className="text-[13px] text-un1t-subtle ml-1.5 capitalize">
                  {t.kind === 'note' ? 'Note' : t.type || 'activity'}
                </Text>
                <Text className="text-[13px] text-un1t-muted ml-auto">
                  {t.created_at ? new Date(t.created_at).toLocaleDateString() : ''}
                </Text>
              </View>
              <Text className="text-sm text-un1t-text">
                {t.subject || t.note || ''}
              </Text>
              {t.note && t.subject !== t.note && (
                <Text className="text-sm text-un1t-subtle mt-1">{t.note}</Text>
              )}
            </View>
          ))}
        </Section>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
