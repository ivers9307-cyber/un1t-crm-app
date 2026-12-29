// WhatsApp conversation thread — message list + composer.
//
// iOS Messages-style bubbles: the customer on the left in grey; on the
// right Mia in mint and the team in green (bubbleLook). Sticky composer at the bottom; sends
// either a text (when within the 24h window) or a template (anytime,
// chosen from a sheet).
//
// The thread loads via the web /api/whatsapp/conversations/[id] GET
// (getThread) — one call for conversation + messages + booking-Flow
// availability, and it resets unread_count server-side (THREAD-M.1;
// previously three direct Supabase reads + a mark-read update).

import { useEffect, useState, useCallback, useRef } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator,
  Alert, KeyboardAvoidingView, Platform,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import { useLocalSearchParams, useRouter, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

// Explicit headerLeft so the back chevron is always visible — see the
// note in pipeline/[dealId].jsx for why this isn't auto-rendered.
function BackHeaderLeft({ router, label = 'Inbox' }) {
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
  getThread, isWindowOpen, sendText, sendTemplate, listTemplates,
  resolveConversation, rateAgentMessage, setBlocked,
  reactToInboundMessage, listCardSets, sendCardSet, sendBookingFlow, snoozeConversation,
} from '../../../lib/whatsapp-api'
import { listConversationApprovals } from '../../../lib/inbox-approvals-api'
import { sendWarningsNotice } from '../../../lib/wa-send-warnings'
import { needsReply, needsMiaHelp } from '../../../lib/inbox'
import { threadLocationId } from '../../../lib/wa-thread-location'
import { locationZoneResolver } from '../../../lib/studio-zone'
import { mergeTimeline } from 'shared/approval-cards'
import { groupWaTemplates, UNGROUPED_LABEL, templateBodyText } from 'shared/wa-template-groups'
import {
  bodyVariableSlots, templateSendBlock, SEND_BLOCK_TEXT,
  initialTemplateValues, renderTemplatePreview, buildTemplateSend, templateHeaderMedia,
} from 'shared/wa-template-send'
import MessageBubble from '../../../components/MessageBubble'
import ThreadApprovalCard from '../../../components/ThreadApprovalCard'
import ThreadFollowupBar from '../../../components/ThreadFollowupBar'
import Button from '../../../components/ui/Button'
import ListRow from '../../../components/ui/ListRow'
import { colors } from '../../../lib/colors'
import { createNewestOnly, isNearEnd, keepSame } from 'shared/live-rows'
import { useLiveRows } from '../../../lib/use-live-rows'

export default function Conversation() {
  const { conversationId } = useLocalSearchParams()
  const router = useRouter()
  const { activeLocation } = useAuth()
  const { locations } = useAuth()
  const insets = useSafeAreaInsets()
  const [conv, setConv] = useState(null)
  const [messages, setMessages] = useState([])
  const [approvals, setApprovals] = useState([])
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [showTemplates, setShowTemplates] = useState(false)
  const [templates, setTemplates] = useState([])
  // WATPLPICKER.1 — the picked template and its {{n}} values. Picking no
  // longer sends: the sheet shows the message as the customer will read it,
  // asks for every variable, and sends on an explicit Send.
  const [chosenTemplate, setChosenTemplate] = useState(null)
  const [templateValues, setTemplateValues] = useState({})
  const [resolving, setResolving] = useState(false)
  const [feedback, setFeedback] = useState({})
  // FLOW-SEND — whether this location has the booking Flow configured
  // (comes back on the thread GET, same as web).
  const [flowAvailable, setFlowAvailable] = useState(false)
  const [sendingFlow, setSendingFlow] = useState(false)
  // C4 — operator-curated card sets. null = not fetched yet (lazy —
  // loaded the first time an open-window composer renders, then cached;
  // [] on load failure hides the control, mirroring web).
  const [cardSets, setCardSets] = useState(null)
  const [showCardSets, setShowCardSets] = useState(false)
  const [sendingCardSet, setSendingCardSet] = useState(false)
  // WA-BLOCK + C6 action state.
  const [blocking, setBlocking] = useState(false)
  const [reactingId, setReactingId] = useState(null)
  const scrollRef = useRef(null)
  const sendingTplRef = useRef(false)
  // A message that arrives while someone reads back up the chat must not pull
  // them to the end; one they send does.
  const atEnd = useRef(true)
  const [startLoad] = useState(createNewestOnly)

  // INBOXLOC.1 (C37) — every call acts at the CONVERSATION's studio, not the
  // active one: a thread opened from a contact at another studio is that
  // studio's thread (its templates, card sets, Flow and number). Until the
  // thread has loaded only the active studio is known; the thread GET judges
  // the conversation's studio server-side either way. The ref lets refresh()
  // read the latest without re-creating itself (and re-fetching) per load.
  const locationId = threadLocationId(conv, activeLocation)
  const locationRef = useRef(locationId)
  locationRef.current = locationId

  // One call for conversation + messages + flow availability; the GET
  // also resets unread_count server-side (no separate mark-read).
  const refresh = useCallback(async () => {
    const isNewest = startLoad()
    const [threadRes, approvalsRes] = await Promise.all([
      getThread(conversationId, locationRef.current),
      listConversationApprovals(conversationId),
    ])
    if (!isNewest()) return
    if (threadRes.success) {
      setConv(prev => keepSame(prev, threadRes.conversation))
      setMessages(prev => keepSame(prev, threadRes.messages || []))
      setFlowAvailable(threadRes.flowAvailable)
    }
    if (approvalsRes.success) setApprovals(prev => keepSame(prev, approvalsRes.requests || []))
  }, [conversationId, startLoad])

  // LIVECHAT.1 — a colleague's reply, Mia's and the customer's all arrive with
  // the chat open.
  useLiveRows(refresh, { tables: ['whatsapp_messages'], filter: `conversation_id=eq.${conversationId}`, pollMs: 10_000 })

  useEffect(() => {
    setLoading(true)
    setApprovals([])
    refresh().finally(() => setLoading(false))
  }, [conversationId, refresh])

  const windowOpen = isWindowOpen(conv)

  // C4 — lazy card-set fetch: the first time the thread renders with an
  // open 24h window, load the location's card sets once and cache them
  // for the screen. [] (loaded-but-empty or failure) hides the control.
  useEffect(() => {
    if (cardSets !== null || !locationId || !windowOpen) return
    let cancelled = false
    listCardSets(locationId).then(res => {
      if (!cancelled) setCardSets(res.success ? res.data : [])
    })
    return () => { cancelled = true }
  }, [cardSets, locationId, windowOpen])

  async function send() {
    if (!text.trim() || !windowOpen) return
    setSending(true)
    const res = await sendText(conversationId, text.trim(), locationId)
    setSending(false)
    if (!res.success) {
      Alert.alert('Couldn’t send', res.error || 'Unknown error')
      return
    }
    setText('')
    atEnd.current = true
    // Sent, but the thread row or the conversation update failed: say so,
    // or a message missing from the thread gets sent twice.
    const notice = sendWarningsNotice(res)
    if (notice) Alert.alert(notice.title, notice.message)
    refresh()
  }

  async function pickTemplate() {
    if (!templates.length) {
      const res = await listTemplates(locationId)
      if (!res.success) {
        Alert.alert('Couldn’t load templates', res.error)
        return
      }
      setTemplates(res.data || [])
    }
    setChosenTemplate(null)
    setTemplateValues({})
    setShowTemplates(true)
  }

  function closeTemplates() {
    setShowTemplates(false)
    setChosenTemplate(null)
    setTemplateValues({})
  }

  function chooseTemplate(tpl) {
    if (templateSendBlock(tpl)) return
    setChosenTemplate(tpl)
    setTemplateValues(initialTemplateValues(tpl, contactFirstName))
  }

  async function sendChosenTemplate() {
    // A ref, not state: a second tap can land before the re-render that
    // disables the button, and a template to a customer can't be unsent.
    if (sendingTplRef.current) return
    const built = buildTemplateSend(chosenTemplate, templateValues)
    if (!built.ok || sending) return
    sendingTplRef.current = true
    closeTemplates()
    setSending(true)
    let res
    try {
      res = await sendTemplate(conversationId, built.payload, locationId)
    } finally {
      sendingTplRef.current = false
      setSending(false)
    }
    if (!res.success) {
      Alert.alert('Couldn’t send template', res.error || 'Unknown error')
      return
    }
    const notice = sendWarningsNotice(res)
    if (notice) Alert.alert(notice.title, notice.message)
    atEnd.current = true
    refresh()
  }

  // Mark the conversation handled. Server-side this also re-arms Mia on
  // a handed-off thread (AGENT-REARM.1) — the ✓ is "hand it back".
  async function resolve() {
    if (resolving) return
    setResolving(true)
    const res = await resolveConversation(conversationId, true, locationId)
    setResolving(false)
    if (!res.success) {
      Alert.alert('Couldn’t resolve', res.error || 'Unknown error')
      return
    }
    refresh()
  }

  // WA-BLOCK — block/unblock the sender at Meta (spam/abuse; protects the
  // number's quality rating). Confirmed action, mirroring the web copy.
  function toggleBlocked() {
    if (!conv || blocking) return
    const next = !conv.is_blocked
    Alert.alert(
      next ? 'Block this sender?' : 'Unblock this sender?',
      next
        ? 'They will no longer be able to message this number (and it cannot message them).'
        : undefined,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: next ? 'Block' : 'Unblock',
          style: next ? 'destructive' : 'default',
          onPress: async () => {
            setBlocking(true)
            const res = await setBlocked(conversationId, next, locationId)
            setBlocking(false)
            if (!res.success) {
              Alert.alert('Couldn’t update block state', res.error || 'Unknown error')
              return
            }
            setConv(prev => (prev ? { ...prev, is_blocked: next } : prev))
          },
        },
      ]
    )
  }

  // C6 — react to a customer message. The route logs the thread row.
  async function react(msg, emoji) {
    if (!msg.wa_message_id || reactingId) return
    setReactingId(msg.id)
    const res = await reactToInboundMessage(conversationId, msg.wa_message_id, emoji, locationId)
    setReactingId(null)
    if (!res.success) {
      Alert.alert('Couldn’t react', res.error || 'Unknown error')
      return
    }
    refresh()
  }

  // C4 — send the chosen card set as an in-session media carousel.
  async function sendChosenCardSet(set) {
    setShowCardSets(false)
    setSendingCardSet(true)
    const res = await sendCardSet(conversationId, set.id, locationId)
    setSendingCardSet(false)
    if (!res.success) {
      Alert.alert('Couldn’t send card set', res.error || 'Unknown error')
      return
    }
    atEnd.current = true
    refresh()
  }

  // FLOW-SEND — drop the booking Flow into the chat (in-session; the
  // route enforces linked-contact + configured-Flow).
  async function sendFlow() {
    if (sendingFlow) return
    setSendingFlow(true)
    const res = await sendBookingFlow(conversationId, locationId)
    setSendingFlow(false)
    if (!res.success) {
      Alert.alert('Couldn’t send booking Flow', res.error || 'Unknown error')
      return
    }
    atEnd.current = true
    refresh()
  }

  function rate(msg, rating) {
    const prev = feedback[msg.id] || null
    if (prev === rating) return
    const submit = async (note) => {
      setFeedback(f => ({ ...f, [msg.id]: rating }))
      const res = await rateAgentMessage({
        messageId: msg.id, rating, note, locationId,
      })
      if (!res.success) {
        setFeedback(f => ({ ...f, [msg.id]: prev }))
        Alert.alert('Couldn’t save feedback', res.error || 'Unknown error')
      }
    }
    if (rating === 'down' && Platform.OS === 'ios') {
      // Optional note on a thumbs-down — surfaces on the agent analytics
      // quality list. Alert.prompt is iOS-only; Android sends without.
      Alert.prompt(
        'What was wrong?',
        'Optional. It helps tune Mia.',
        [
          { text: 'Skip', onPress: () => submit(null) },
          { text: 'Send', onPress: (note) => submit(note || null) },
        ],
        'plain-text'
      )
    } else {
      submit(null)
    }
  }

  const c = conv?.contacts
  const name = c?.name
    || [c?.first_name, c?.last_name].filter(Boolean).join(' ')
    || conv?.wa_profile_name
    || conv?.wa_phone
    || 'Conversation'
  // {{1}}'s guess is the contact's first name only, as the web inbox makes it.
  const contactFirstName = conv?.contacts?.first_name || null

  return (
    <KeyboardAvoidingView
      // 'padding' on iOS reflows the layout so the composer stays
      // pinned just above the keyboard. No offset: the page starts below
      // the shared header (StaffStackHeader), so its height is already counted.
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      className="flex-1 bg-un1t-bg"
    >
      <Stack.Screen
        options={{
          title: name,
          headerLeft: () => <BackHeaderLeft router={router} label="Messages" />,
          headerRight: conv
            ? () => (
                <View className="flex-row items-center">
                  {/* WA-BLOCK — red when blocked (tap to unblock) */}
                  <Pressable
                    onPress={toggleBlocked}
                    disabled={blocking}
                    accessibilityRole="button"
                    accessibilityLabel={conv.is_blocked ? 'Unblock this sender' : 'Block this sender'}
                    accessibilityState={{ disabled: blocking, busy: blocking }}
                    className="w-[44px] h-[44px] items-center justify-center"
                  >
                    {blocking
                      ? <ActivityIndicator size="small" color={colors.accent} />
                      : (
                        <Ionicons
                          name={conv.is_blocked ? 'ban' : 'ban-outline'}
                          size={22}
                          color={conv.is_blocked ? colors.danger : colors.subtle}
                        />
                      )}
                  </Pressable>
                  {!conv.resolved_at && (needsReply(conv) || needsMiaHelp(conv)) && (
                    <Pressable
                      onPress={resolve}
                      disabled={resolving}
                      accessibilityRole="button"
                      accessibilityLabel="Mark handled"
                      accessibilityState={{ disabled: resolving, busy: resolving }}
                      className="w-[44px] h-[44px] items-center justify-center"
                    >
                      {resolving
                        ? <ActivityIndicator size="small" color={colors.accent} />
                        : <Ionicons name="checkmark-circle-outline" size={26} color={colors.accent} />}
                    </Pressable>
                  )}
                </View>
              )
            : undefined,
        }}
      />

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : (
        <>
          {/* INBOXFOLLOW.4 — who has the thread, and Snooze. The zone is
              the thread's own studio (locationId, as every call here), never
              the active one. */}
          <ThreadFollowupBar
            conv={conv}
            channel="wa"
            zone={locationZoneResolver({ locations })(locationId)}
            snooze={body => snoozeConversation(conversationId, body, locationId)}
            onChanged={refresh}
          />

          {/* Agent handoff banner — Mia escalated this thread and is
              muted until a human resolves it. */}
          {needsMiaHelp(conv) && (
            <View className="bg-tone-apricot px-4 py-2 flex-row items-center">
              <Ionicons name="hand-left-outline" size={18} color={colors.tone.apricot.ink} />
              <Text className="text-[13px] text-tone-apricot-ink flex-1 mx-2">
                Mia handed this to the team. Reply below, then mark it handled to put her back on duty.
              </Text>
              <Button size="sm" label="Mark handled" loading={resolving} onPress={resolve} />
            </View>
          )}

          {/* WA-BLOCK state chip — the sender is blocked at Meta; no
              messages can be exchanged until unblocked (header ban icon). */}
          {conv?.is_blocked && (
            <View className="bg-tone-rose px-4 py-2.5 flex-row items-center">
              <Ionicons name="ban" size={18} color={colors.tone.rose.ink} />
              <Text className="flex-1 text-[13px] text-tone-rose-ink ml-2">
                Sender blocked. Messages can’t be exchanged with this number.
              </Text>
            </View>
          )}

          {/* Window status banner */}
          {!windowOpen && (
            <View className="bg-tone-apricot px-4 py-2.5">
              <Text className="text-[13px] text-tone-apricot-ink">
                24-hour window closed. Send an approved template to re-open.
              </Text>
            </View>
          )}

          <ScrollView
            ref={scrollRef}
            className="flex-1"
            contentContainerClassName="p-4"
            onContentSizeChange={() => { if (atEnd.current) scrollRef.current?.scrollToEnd?.({ animated: false }) }}
            onScrollEndDrag={(e) => { atEnd.current = isNearEnd(e.nativeEvent) }}
            onMomentumScrollEnd={(e) => { atEnd.current = isNearEnd(e.nativeEvent) }}
          >
            {mergeTimeline(messages, approvals).map(item => (
              item.kind === 'approval' ? (
                <ThreadApprovalCard
                  key={item.key}
                  request={item.request}
                  contactFirstName={contactFirstName}
                  onDecided={merged => { setApprovals(p => p.map(r => (r.id === merged.id ? merged : r))); refresh() }}
                  onPrefillComposer={t => setText(t)}
                />
              ) : (
                <MessageBubble
                  key={item.key}
                  msg={item.message}
                  myRating={feedback[item.message.id] || null}
                  onRate={rate}
                  onReact={react}
                  reactingId={reactingId}
                  channel="whatsapp"
                />
              )
            ))}
          </ScrollView>

          {/* Composer — bottom padding accounts for the home-indicator
              safe area when the keyboard is closed, but collapses to 8
              when the keyboard is open (KeyboardAvoidingView replaces
              the inset). */}
          <View
            className="border-t border-un1t-border bg-un1t-bg px-3 pt-2"
            style={{ paddingBottom: Math.max(insets.bottom, 8) }}
          >
            {/* Composer extras — same gating as web: card sets show when
                the location has any configured (C4), the booking Flow
                when it's configured AND the sender is a linked contact
                (FLOW-SEND). Both are in-session sends → window-open only. */}
            {windowOpen && ((Array.isArray(cardSets) && cardSets.length > 0) || (flowAvailable && conv?.contact_id)) && (
              <View className="flex-row flex-wrap items-center gap-2 mb-2">
                {Array.isArray(cardSets) && cardSets.length > 0 && (
                  <Button
                    size="sm"
                    variant="secondary"
                    label={sendingCardSet ? 'Sending cards…' : 'Send cards'}
                    icon={<Ionicons name="images-outline" size={18} color={sendingCardSet ? colors.disabledText : colors.accent} />}
                    onPress={() => setShowCardSets(true)}
                    disabled={sendingCardSet}
                  />
                )}
                {flowAvailable && conv?.contact_id && (
                  <Button
                    size="sm"
                    variant="secondary"
                    label={sendingFlow ? 'Sending…' : 'Send booking Flow'}
                    icon={<Ionicons name="calendar-outline" size={18} color={sendingFlow ? colors.disabledText : colors.accent} />}
                    onPress={sendFlow}
                    disabled={sendingFlow}
                  />
                )}
              </View>
            )}
            <View className="flex-row items-end">
              <Pressable
                onPress={pickTemplate}
                accessibilityRole="button"
                accessibilityLabel="Choose a template"
                className="w-[44px] h-[44px] rounded-full bg-un1t-control items-center justify-center mr-2 active:bg-un1t-control-hover"
              >
                <Ionicons name="document-text-outline" size={20} color={colors.accent} />
              </Pressable>
              <TextInput
                value={text}
                onChangeText={setText}
                multiline
                placeholder={windowOpen ? 'Message…' : 'Send a template instead'}
                placeholderTextColor={colors.subtle}
                editable={windowOpen}
                accessibilityLabel="Message"
                className="flex-1 min-h-[44px] bg-un1t-bg border border-un1t-border rounded-[22px] px-4 py-2.5 text-row text-un1t-text max-h-32"
                textAlignVertical="top"
              />
              <Pressable
                onPress={send}
                disabled={!text.trim() || !windowOpen || sending}
                accessibilityRole="button"
                accessibilityLabel="Send message"
                accessibilityState={{ disabled: !text.trim() || !windowOpen || sending, busy: sending }}
                className={`w-[44px] h-[44px] rounded-full ml-2 items-center justify-center ${
                  text.trim() && windowOpen && !sending ? 'bg-un1t-accent' : 'bg-un1t-control'
                }`}
              >
                {sending ? (
                  <ActivityIndicator color={colors.disabledText} />
                ) : (
                  <Ionicons name="arrow-up" size={20} color={text.trim() && windowOpen ? colors.bg : colors.disabledText} />
                )}
              </Pressable>
            </View>
          </View>

          {/* Templates picker (modal-ish overlay) */}
          {showTemplates && (
            <Pressable
              accessible={false}
              className="absolute inset-0 bg-black/50 items-end"
              onPress={closeTemplates}
            >
              <Pressable
                accessible={false}
                className="bg-un1t-bg rounded-t-[22px] mt-auto w-full max-h-[60%] px-4 pt-3"
                style={{ paddingBottom: Math.max(insets.bottom, 16) }}
                onPress={() => {}}
              >
                <View className="min-h-[44px] flex-row items-center justify-between mb-1">
                  {chosenTemplate ? (
                    <Pressable
                      onPress={() => setChosenTemplate(null)}
                      accessibilityRole="button"
                      accessibilityLabel="Templates"
                      className="min-h-[44px] flex-row items-center -ml-1"
                    >
                      <Ionicons name="chevron-back" size={24} color={colors.accent} />
                      <Text className="text-row font-medium text-un1t-accent">Templates</Text>
                    </Pressable>
                  ) : (
                    <Text className="text-section font-semibold text-un1t-text" accessibilityRole="header">Send template</Text>
                  )}
                  <Pressable onPress={closeTemplates} accessibilityRole="button" accessibilityLabel="Close" className="w-[44px] h-[44px] -mr-2 items-center justify-center">
                    <Ionicons name="close" size={24} color={colors.subtle} />
                  </Pressable>
                </View>
                {chosenTemplate ? (
                  <ScrollView keyboardShouldPersistTaps="handled">
                    <Text className="text-row font-semibold text-un1t-text mb-2">{chosenTemplate.name}</Text>
                    {/* The body the customer will read; a blank {{n}} stays visible. */}
                    {templateHeaderMedia(chosenTemplate) && (
                      <Text className="text-[13px] text-un1t-subtle mb-1">{`Includes a ${templateHeaderMedia(chosenTemplate)}`}</Text>
                    )}
                    <View className="bg-un1t-surface rounded-2xl p-4 mb-3">
                      <Text className="text-row text-un1t-text">
                        {renderTemplatePreview(chosenTemplate, templateValues)}
                      </Text>
                    </View>
                    {bodyVariableSlots(chosenTemplate).map(n => (
                      <View key={n} className="flex-row items-center mb-2">
                        <Text className="text-[13px] text-un1t-subtle min-w-[40px] mr-1">{`{{${n}}}`}</Text>
                        <TextInput
                          value={templateValues[n] || ''}
                          onChangeText={v => setTemplateValues(prev => ({ ...prev, [n]: v }))}
                          placeholder={n === 1 ? 'First name' : `Value ${n}`}
                          placeholderTextColor={colors.subtle}
                          accessibilityLabel={n === 1 ? 'First name' : `Value ${n}`}
                          className="flex-1 min-h-[46px] bg-un1t-bg border border-un1t-border rounded-[10px] px-3 py-2 text-[16px] text-un1t-text"
                        />
                      </View>
                    ))}
                    <Button
                      label="Send template"
                      onPress={sendChosenTemplate}
                      disabled={!buildTemplateSend(chosenTemplate, templateValues).ok || sending}
                      className="mt-2"
                    />
                  </ScrollView>
                ) : (
                <ScrollView>
                  {templates.length === 0 && (
                    <Text className="text-[15px] text-un1t-subtle text-center py-6">
                      No approved templates available.
                    </Text>
                  )}
                  {/* WA-TPL-GROUPS — bucketed by operator-set display_group
                      (mig 450), same shared ordering as the web picker. A
                      lone Ungrouped bucket needs no header. */}
                  {groupWaTemplates(templates).map((group, _, groups) => (
                    <View key={group.label}>
                      {!(groups.length === 1 && group.label === UNGROUPED_LABEL) && (
                        <Text className="text-[15px] font-semibold text-un1t-text mb-1 mt-3">
                          {group.label}
                        </Text>
                      )}
                      {group.templates.map((t, i) => {
                        // WATPLPICKER.1 — a template the send route cannot
                        // complete (a Flow or per-message button, a media
                        // header with no file) is shown, greyed, with why.
                        const block = templateSendBlock(t)
                        const preview = templateBodyText(t)
                        return (
                          <ListRow
                            key={t.id}
                            first={i === 0}
                            onPress={() => chooseTemplate(t)}
                            disabled={!!block}
                            right={block ? null : undefined}
                            title={(
                              <Text className={`text-row font-medium ${block ? 'text-un1t-disabled-text' : 'text-un1t-text'}`}>{t.name}</Text>
                            )}
                            detail={(
                              <>
                                {!!preview && (
                                  <Text className={`mt-0.5 text-[15px] ${block ? 'text-un1t-disabled-text' : 'text-un1t-subtle'}`} numberOfLines={2}>
                                    {preview}
                                  </Text>
                                )}
                                {!!block && (
                                  <Text className="text-[13px] text-tone-apricot-ink mt-1">{SEND_BLOCK_TEXT[block]}</Text>
                                )}
                              </>
                            )}
                          />
                        )
                      })}
                    </View>
                  ))}
                </ScrollView>
                )}
              </Pressable>
            </Pressable>
          )}

          {/* C4 — card-set picker (same sheet pattern as templates);
              tapping a set sends it as an in-session media carousel. */}
          {showCardSets && (
            <Pressable
              accessible={false}
              className="absolute inset-0 bg-black/50 items-end"
              onPress={() => setShowCardSets(false)}
            >
              <Pressable
                accessible={false}
                className="bg-un1t-bg rounded-t-[22px] mt-auto w-full max-h-[60%] px-4 pt-3"
                style={{ paddingBottom: Math.max(insets.bottom, 16) }}
                onPress={() => {}}
              >
                <View className="min-h-[44px] flex-row items-center justify-between mb-1">
                  <Text className="text-section font-semibold text-un1t-text" accessibilityRole="header">Send card set</Text>
                  <Pressable onPress={() => setShowCardSets(false)} accessibilityRole="button" accessibilityLabel="Close" className="w-[44px] h-[44px] -mr-2 items-center justify-center">
                    <Ionicons name="close" size={24} color={colors.subtle} />
                  </Pressable>
                </View>
                <ScrollView>
                  {(cardSets || []).map((s, i) => (
                    <ListRow
                      key={s.id}
                      first={i === 0}
                      onPress={() => sendChosenCardSet(s)}
                      title={s.name}
                      detail={(
                        <Text className="mt-0.5 text-[15px] text-un1t-subtle" numberOfLines={2}>
                          {s.cards?.length || 0} cards{s.body_text ? ` · ${s.body_text}` : ''}
                        </Text>
                      )}
                    />
                  ))}
                </ScrollView>
              </Pressable>
            </Pressable>
          )}
        </>
      )}
    </KeyboardAvoidingView>
  )
}
