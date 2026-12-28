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
      accessibilityRole="button"
      accessibilityLabel={label}
      className="min-h-[44px] flex-row items-center -ml-1"
    >
      <Ionicons name="chevron-back" size={26} color={colors.accent} />
      <Text className="text-row font-medium text-un1t-accent">{label}</Text>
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
import { prettyStage } from '../../../lib/contacts-api'
import ContactComposer from '../../../components/ContactComposer'
import ChoiceChips from '../../../components/ChoiceChips'
import { Avatar, Button, SectionTitle } from '../../../components/ui'
import { useStudioZone } from '../../../lib/use-studio-zone'
import { studioDateLabel } from '../../../lib/studio-zone'
import { colors } from '../../../lib/colors'

function ContactActions({ contact }) {
  const items = []
  if (contact?.phone) items.push({ icon: 'call-outline', label: 'Call', url: `tel:${contact.phone}` })
  if (contact?.wa_phone) items.push({ icon: 'logo-whatsapp', label: 'WhatsApp', url: `https://wa.me/${contact.wa_phone.replace(/[^0-9]/g, '')}` })
  if (contact?.email) items.push({ icon: 'mail-outline', label: 'Email', url: `mailto:${contact.email}` })
  if (!items.length) return null
  return (
    <View className="mt-4 flex-row flex-wrap gap-2">
      {items.map(it => (
        <Pressable
          key={it.label}
          onPress={() => Linking.openURL(it.url).catch(() => {})}
          accessibilityRole="button"
          accessibilityLabel={it.label}
          className="min-h-[44px] grow flex-row items-center justify-center gap-1.5 rounded-[10px] bg-un1t-bg px-2 py-2 active:opacity-70"
        >
          <Ionicons name={it.icon} size={18} color={colors.accent} />
          <Text className="text-[15px] font-semibold text-un1t-text">{it.label}</Text>
        </Pressable>
      ))}
    </View>
  )
}

function Section({ title, children, action }) {
  return (
    <View className="mb-6">
      <SectionTitle right={action} className="mb-2">{title}</SectionTitle>
      {children}
    </View>
  )
}

export default function DealDetail() {
  const { dealId } = useLocalSearchParams()
  const { activeLocation, profile } = useAuth()
  const zone = useStudioZone()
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
        <ActivityIndicator color={colors.accent} />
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
        contentContainerClassName="px-4 pt-1 pb-10"
        keyboardShouldPersistTaps="handled"
      >
        {/* Contact */}
        <View className="mb-6 rounded-2xl bg-un1t-surface p-4">
          <View className="flex-row items-center gap-3">
            <Avatar name={name} size={48} />
            <View className="flex-1">
              <Text className="text-section font-semibold text-un1t-text">{name}</Text>
              {contact?.pipeline_stage_slug && (
                <Text className="mt-0.5 text-[15px] text-un1t-subtle">
                  {prettyStage(contact.pipeline_stage_slug)}
                  {contact.lead_source ? ` · ${contact.lead_source}` : ''}
                </Text>
              )}
            </View>
          </View>
          <ContactActions contact={contact} />
        </View>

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
              <View>
                {boardStages.map((s, i) => {
                  const current = s.id === deal.stage_id
                  const busy = movingStageId === s.id
                  return (
                    <Pressable
                      key={s.id}
                      onPress={() => moveToStage(s)}
                      disabled={current || !!movingStageId}
                      accessibilityRole="button"
                      accessibilityLabel={current ? `${s.name}, where this card is now` : `Move to ${s.name}`}
                      accessibilityState={{ selected: current, disabled: current || !!movingStageId, busy }}
                      className={`min-h-[52px] flex-row items-center gap-2 px-3 py-3 active:bg-un1t-surface ${
                        current ? 'rounded-[10px] bg-un1t-selected ' : i > 0 ? 'border-t border-un1t-border ' : ''
                      }${movingStageId && !busy ? 'opacity-50' : ''}`}
                    >
                      <Text className={`flex-1 text-row ${
                        current ? 'font-semibold text-un1t-accent-hover' : 'font-medium text-un1t-text'
                      }`}>
                        {s.name}
                      </Text>
                      {busy ? (
                        <ActivityIndicator size="small" color={colors.accent} />
                      ) : current ? (
                        <Ionicons name="checkmark" size={20} color={colors.accentHover} />
                      ) : (
                        <Ionicons name="chevron-forward" size={18} color={colors.subtle} />
                      )}
                    </Pressable>
                  )
                })}
              </View>
              <Text className="mt-2 text-[13px] text-un1t-subtle">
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
                <View className="mb-3">
                  <Text className="text-row font-semibold text-un1t-text">
                    {deal.pipeline_stages.name}
                  </Text>
                  <Text className="mt-0.5 text-[15px] text-un1t-subtle">
                    Set automatically from activity
                  </Text>
                </View>
              )}
              <Button
                variant="secondary"
                label={isCold ? 'Return to pipeline' : 'Mark as Cold'}
                icon={<Ionicons name={isCold ? 'refresh-outline' : 'snow-outline'} size={18} color={colors.accent} />}
                onPress={() => toggleCold(isCold)}
                loading={coldSaving}
              />
            </>
          )}
        </Section>

        {/* Close actions */}
        <Section title="Close">
          <View className="flex-row gap-2">
            <Button variant="secondary" label="Mark won" onPress={() => markStatus('won')} className="flex-1" />
            <Button variant="quietDanger" label="Mark lost" onPress={() => markStatus('lost')} className="flex-1" />
          </View>
        </Section>

        {/* Log activity: type picker + composer. Tapping a kind only
            selects it; nothing saves until the Save button below.
            The placeholder text + save-button label both reflect the
            current selection so it's obvious what's about to happen. */}
        <Section title="Log activity">
          <View className="mb-3">
            <ChoiceChips
              options={[
                { key: 'note',    icon: 'document-text-outline', label: 'Note' },
                { key: 'call',    icon: 'call-outline',          label: 'Call' },
                { key: 'email',   icon: 'mail-outline',          label: 'Email' },
                { key: 'meeting', icon: 'people-outline',        label: 'Meeting' },
              ].filter(t => canLogActivity || t.key === 'note')}
              value={effectiveLogKind}
              onChange={setLogKind}
            />
          </View>
          <TextInput
            value={logText}
            onChangeText={setLogText}
            multiline
            accessibilityLabel={effectiveLogKind === 'note' ? 'Note' : `Notes on the ${effectiveLogKind}`}
            placeholder={
              effectiveLogKind === 'note'    ? 'Add a note…' :
              effectiveLogKind === 'call'    ? 'What was discussed on the call?' :
              effectiveLogKind === 'email'   ? 'Summary of the email…' :
                                      'Summary of the meeting…'
            }
            placeholderTextColor={colors.subtle}
            className="min-h-[96px] rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-row text-un1t-text"
            textAlignVertical="top"
          />
          <Button
            label={`Save ${effectiveLogKind === 'note' ? 'note' : effectiveLogKind}`}
            onPress={saveLog}
            disabled={!logText.trim()}
            loading={submittingLog}
            className="mt-2"
          />
        </Section>

        {/* Timeline */}
        <Section title="History">
          {timeline.length === 0 && (
            <Text className="py-2 text-[15px] text-un1t-subtle">
              No activity yet.
            </Text>
          )}
          {timeline.map((t, i) => (
            <View key={`${t.kind}-${t.id}`} className={`py-3 ${i > 0 ? 'border-t border-un1t-border' : ''}`}>
              <View className="mb-1 flex-row items-center gap-1.5">
                <Ionicons
                  name={
                    t.kind === 'note' ? 'document-text-outline'
                    : t.type === 'call' ? 'call-outline'
                    : t.type === 'email' ? 'mail-outline'
                    : t.type === 'meeting' ? 'people-outline'
                    : 'ellipse-outline'
                  }
                  size={16}
                  color={colors.subtle}
                />
                <Text className="flex-1 text-[13px] font-medium text-un1t-subtle">
                  {t.kind === 'note' ? 'Note' : prettyStage(t.type) || 'Activity'}
                </Text>
                <Text className="text-[13px] text-un1t-subtle">
                  {studioDateLabel(t.created_at, zone)}
                </Text>
              </View>
              <Text className="text-[15px] leading-[21px] text-un1t-text">
                {t.subject || t.note || ''}
              </Text>
              {t.note && t.subject !== t.note && (
                <Text className="mt-1 text-[15px] leading-[21px] text-un1t-subtle">{t.note}</Text>
              )}
            </View>
          ))}
        </Section>
      </ScrollView>
    </KeyboardAvoidingView>
  )
}
