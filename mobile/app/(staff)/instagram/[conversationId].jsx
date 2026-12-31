// Instagram DM thread — message list + composer (MOBILE-MSG.M2).
//
// Mirrors the WhatsApp thread screen but rides the /api/instagram/*
// routes (the instagram_* tables deny direct authenticated reads).
// No template picker and no 24h-window banner: IG has no template
// mechanism — if Meta rejects a send because the messaging window
// lapsed, the send route surfaces the error and we show it.
//
// Loading the thread resets unread_count server-side (the GET does it).

import { Fragment, useEffect, useState, useCallback, useRef } from 'react'
import {
  View, ScrollView, ActivityIndicator,
  Alert, KeyboardAvoidingView, Platform,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import { useLocalSearchParams, Stack } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import {
  getThread, sendText, resolveConversation, rateAgentMessage,
  setAgentActive, igDisplayName, snoozeConversation,
} from '../../../lib/instagram-api'
import { listConversationApprovals } from '../../../lib/inbox-approvals-api'
import { needsMiaHelp } from '../../../lib/inbox'
import { zoneOfLocationRow } from '../../../lib/studio-zone'
import { mergeTimeline } from 'shared/approval-cards'
import { chatItems } from 'shared/inbox-row-text'
import MessageBubble, { ChatDay } from '../../../components/MessageBubble'
import ChatComposer from '../../../components/ChatComposer'
import ChatMenu from '../../../components/ChatMenu'
import { chatHeaderOptions } from '../../../components/ChatHeader'
import ThreadApprovalCard from '../../../components/ThreadApprovalCard'
import ThreadFollowupBar from '../../../components/ThreadFollowupBar'
import { colors } from '../../../lib/colors'
import { createNewestOnly, isNearEnd, keepSame } from 'shared/live-rows'
import { useLiveRows } from '../../../lib/use-live-rows'
import { useStayAtEnd } from '../../../lib/use-stay-at-end'
import { useNow } from '../../../lib/use-now'

export default function InstagramConversation() {
  const { conversationId } = useLocalSearchParams()
  const { activeLocation } = useAuth()
  const [conv, setConv] = useState(null)
  const [messages, setMessages] = useState([])
  const [approvals, setApprovals] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [resolving, setResolving] = useState(false)
  const [snoozeOpen, setSnoozeOpen] = useState(false)
  const [moreOpen, setMoreOpen] = useState(false)
  const nowMs = useNow()
  const [togglingAgent, setTogglingAgent] = useState(false)
  const [feedback, setFeedback] = useState({})
  // A message that arrives while someone reads back up the chat must not pull
  // them to the end; one they send does.
  const { scrollRef, atEnd, stayAtEnd } = useStayAtEnd()
  const [startLoad] = useState(createNewestOnly)
  const loadedOnce = useRef(false)

  const refresh = useCallback(async () => {
    const isNewest = startLoad()
    const [res, approvalsRes] = await Promise.all([
      getThread(conversationId, activeLocation?.id),
      listConversationApprovals(conversationId),
    ])
    if (!isNewest()) return
    if (!res.success) {
      // A chat already on show stays: the next check tries again.
      if (!loadedOnce.current) setError(res.error || 'Failed to load conversation')
      return
    }
    loadedOnce.current = true
    setError(null)
    setConv(prev => keepSame(prev, res.conversation))
    setMessages(prev => keepSame(prev, res.messages || []))
    if (approvalsRes.success) setApprovals(prev => keepSame(prev, approvalsRes.requests || []))
  }, [conversationId, activeLocation, startLoad])

  // LIVECHAT.1 — see the WhatsApp chat.
  useLiveRows(refresh, { tables: ['instagram_messages'], filter: `conversation_id=eq.${conversationId}`, pollMs: 10_000 })

  useEffect(() => {
    setLoading(true)
    setApprovals([])
    refresh().finally(() => setLoading(false))
  }, [refresh])

  async function send() {
    if (!text.trim() || sending) return
    setSending(true)
    const res = await sendText(conversationId, text.trim(), activeLocation?.id)
    setSending(false)
    if (!res.success) {
      Alert.alert('Couldn’t send', res.error || 'Unknown error')
      return
    }
    setText('')
    atEnd.current = true
    refresh()
  }

  // AGENT-TAKEOVER visibility — hand the thread to staff (silence Mia)
  // or back to her, mirroring the web IG inbox header toggle.
  async function toggleAgent(active) {
    if (togglingAgent) return
    setTogglingAgent(true)
    const res = await setAgentActive(conversationId, active, activeLocation?.id)
    setTogglingAgent(false)
    if (!res.success) {
      Alert.alert('Couldn’t update agent state', res.error || 'Unknown error')
      return
    }
    refresh()
  }

  // Done: server-side this also re-arms Mia on a handed-over chat
  // (AGENT-REARM.1). `resolved` false opens a finished chat again.
  async function setDone(resolved) {
    if (resolving) return
    setResolving(true)
    const res = await resolveConversation(conversationId, resolved, activeLocation?.id)
    setResolving(false)
    if (!res.success) {
      Alert.alert(resolved ? 'Couldn’t mark it done' : 'Couldn’t reopen it', res.error || 'Unknown error')
      return
    }
    refresh()
  }

  function rate(msg, rating) {
    const prev = feedback[msg.id] || null
    if (prev === rating) return
    const submit = async (note) => {
      setFeedback(f => ({ ...f, [msg.id]: rating }))
      const res = await rateAgentMessage({
        messageId: msg.id, rating, note, locationId: activeLocation?.id,
      })
      if (!res.success) {
        setFeedback(f => ({ ...f, [msg.id]: prev }))
        Alert.alert('Couldn’t save feedback', res.error || 'Unknown error')
      }
    }
    if (rating === 'down' && Platform.OS === 'ios') {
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

  const name = igDisplayName(conv)
  const contactFirstName = conv?.contacts?.first_name || conv?.ig_username || null
  const zone = zoneOfLocationRow(activeLocation)
  const miaOn = conv?.agent_active !== false
  const moreItems = [
    ...(conv?.resolved_at ? [{ key: 'reopen', label: 'Open this chat again', icon: 'arrow-undo-outline', busy: resolving, onPress: () => setDone(false) }] : []),
    // AGENT-TAKEOVER — a reply takes over by itself; this does it without one.
    miaOn
      ? { key: 'take', label: 'Take over from Mia', icon: 'person-outline', busy: togglingAgent, onPress: () => toggleAgent(false) }
      : { key: 'back', label: 'Hand back to Mia', icon: 'sparkles-outline', busy: togglingAgent, onPress: () => toggleAgent(true) },
  ]

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      className="flex-1 bg-un1t-bg"
    >
      <Stack.Screen
        options={chatHeaderOptions({
          conv, name, resolving,
          onSnooze: () => setSnoozeOpen(true),
          onDone: () => setDone(true),
          onMore: () => setMoreOpen(true),
        })}
      />

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator color={colors.accent} />
        </View>
      ) : error ? (
        <View className="flex-1 items-center justify-center px-8">
          <Ionicons name="alert-circle-outline" size={32} color={colors.danger} />
          <Text className="text-[15px] text-un1t-danger mt-2 text-center">{error}</Text>
        </View>
      ) : (
        <>
          <ThreadFollowupBar
            conv={conv}
            zone={zone}
            snooze={body => snoozeConversation(conversationId, body, activeLocation?.id)}
            onChanged={refresh}
            open={snoozeOpen}
            onClose={() => setSnoozeOpen(false)}
          />
          <ChatMenu open={moreOpen} onClose={() => setMoreOpen(false)} title={name} items={moreItems} />

          {needsMiaHelp(conv) && (
            <View className="bg-tone-rose px-4 py-2.5 flex-row items-center">
              <Ionicons name="hand-left-outline" size={18} color={colors.tone.rose.ink} />
              <Text className="flex-1 text-[14px] text-tone-rose-ink ml-2">
                Mia asked for a person. Reply, then press Done to put her back on.
              </Text>
            </View>
          )}

          <ScrollView
            ref={scrollRef}
            className="flex-1"
            contentContainerClassName="p-4"
            onContentSizeChange={stayAtEnd}
            onLayout={stayAtEnd}
            onScrollEndDrag={(e) => { atEnd.current = isNearEnd(e.nativeEvent) }}
            onMomentumScrollEnd={(e) => { atEnd.current = isNearEnd(e.nativeEvent) }}
          >
            {chatItems(mergeTimeline(messages, approvals), { nowMs, zone }).map(item => (
              <Fragment key={item.key}>
                {item.day ? <ChatDay>{item.day}</ChatDay> : null}
                {item.kind === 'approval' ? (
                  <ThreadApprovalCard
                    request={item.request}
                    contactFirstName={contactFirstName}
                    onDecided={merged => { setApprovals(p => p.map(r => (r.id === merged.id ? merged : r))); refresh() }}
                    onPrefillComposer={t => setText(t)}
                  />
                ) : (
                  <MessageBubble
                    msg={item.message}
                    by={item.by}
                    first={item.first}
                    sender={item.sender}
                    zone={zone}
                    myRating={feedback[item.message.id] || null}
                    onRate={rate}
                    channel="instagram"
                  />
                )}
              </Fragment>
            ))}
          </ScrollView>

          <ChatComposer
            text={text}
            onChangeText={setText}
            onSend={send}
            sending={sending}
            firstName={conv?.contacts?.first_name || null}
          />
        </>
      )}
    </KeyboardAvoidingView>
  )
}
