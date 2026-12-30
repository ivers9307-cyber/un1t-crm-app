// Messages tab — unified WhatsApp + Instagram inbox (MOBILE-MSG.M2/M3).
//
// Merges both chat channels into one list (client-side, like the web unified
// inbox). The four tabs (Needs reply / Follow up / Waiting / All) are the web's,
// from the same shared rules (shared/inbox-queues) and the same words
// (shared/inbox-row-text): Needs reply is newest first, with the customers it is
// too late to answer freely under "Older" (MSGLIST.1). A coach on their phone
// triages exactly what the desk sees. The studio's follow-up config comes from
// /api/whatsapp/inbox-config; a failed read falls back to the defaults. Swiping
// a row left offers Snooze and Done, with an Undo. Tapping opens the chat;
// pull-to-refresh re-fetches.
//
// EMAIL IS NOT A CHANNEL HERE (INBOX-SPLIT.M1). It was one briefly —
// INBOX-EMAIL-M.1 added it, EMAIL-TICKET-M.1 repointed it at the ticket
// system — and it is now its OWN tab (app/(tabs)/email.jsx), matching web,
// where the unified inbox is WhatsApp + Instagram and email is worked at
// /communications/tickets. A queue with a lifecycle, a subject line,
// per-account access and nothing that auto-closes does not belong
// interleaved with chat threads. Nothing on this screen should reach for
// /api/email/*, the `email_inbox` permission, or a conversation id.
//
// pending_approval: the web /api/whatsapp/conversations route annotates
// it server-side, but mobile WA reads go direct to Supabase — so we
// re-derive it here from one batched pending-requests read. IG rows
// arrive pre-annotated from /api/instagram/conversations.

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  View, ScrollView, Pressable, RefreshControl, AppState,
  ActivityIndicator,
} from 'react-native'
import { useFocusEffect, useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { snoozePresets } from 'shared/inbox-snooze'
import { Text } from '../../../components/ui/Text'
import Notice from '../../../components/ui/Notice'
import SectionTitle from '../../../components/ui/SectionTitle'
import ConversationRow from '../../../components/ConversationRow'
import { useAuth } from '../../../lib/auth-context'
import * as wa from '../../../lib/whatsapp-api'
import * as ig from '../../../lib/instagram-api'
import { listPendingApprovalConversationIds } from '../../../lib/inbox-approvals-api'
import { queueCounts, QUEUES, DEFAULT_FOLLOWUP_CFG } from '../../../lib/inbox'
import { rowsForQueue, defaultQueue } from '../../../lib/inbox-list'
import { snoozeBody, snoozeOutcome } from '../../../lib/inbox-followup'
import { createHeldAction } from '../../../lib/held-action'
import { zoneOfLocationRow } from '../../../lib/studio-zone'
import { tabItemClasses, tabTextClasses } from '../../../lib/ui-styles'
import { colors } from '../../../lib/colors'
import { useLiveRows } from '../../../lib/use-live-rows'

const EMPTY = {
  needs_reply: 'Nobody is waiting for a reply.',
  follow_up: 'Nobody to follow up.',
  waiting: 'Nothing waiting on a customer.',
  all: 'No conversations yet.',
}
const COUNTED = new Set(['needs_reply', 'follow_up'])

function nameOf(conv) {
  if (conv.channel === 'instagram') return ig.igDisplayName(conv)
  const c = conv.contacts
  return c?.name
    || [c?.first_name, c?.last_name].filter(Boolean).join(' ')
    || conv.wa_profile_name
    || conv.wa_phone
}

function routeForConversation(c) {
  if (c.channel === 'instagram') return `/instagram/${c.id}`
  return `/whatsapp/${c.id}`
}

export default function WhatsApp() {
  const { activeLocation } = useAuth()
  const router = useRouter()
  const [conversations, setConversations] = useState([])
  const [queue, setQueue] = useState(defaultQueue)
  const [cfg, setCfg] = useState(DEFAULT_FOLLOWUP_CFG)
  // A one-minute tick, so a thread whose snooze ends or whose quiet window runs
  // out moves between tabs (and its time left counts down) with the screen open.
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [igError, setIgError] = useState(null)

  const load = useCallback(async () => {
    if (!activeLocation) return
    setError(null)
    const [waRes, igRes, pendingIds, followup, lastSenders] = await Promise.all([
      wa.listConversations(activeLocation.id),
      ig.listConversations(activeLocation.id),
      listPendingApprovalConversationIds(activeLocation.id),
      wa.getInboxConfig(activeLocation.id),
      wa.getLastSenders(activeLocation.id),
    ])
    setCfg(followup)
    setNowMs(Date.now())
    if (!waRes.success) setError(waRes.error || 'Failed to load conversations')
    // An Instagram failure must never blank WhatsApp — degrade to what
    // loaded, with a soft note.
    setIgError(igRes.success ? null : igRes.error || 'Instagram couldn’t load')
    const waRows = (waRes.success ? waRes.data || [] : []).map(c => ({ ...c, channel: 'whatsapp', last_sender: lastSenders[c.id] }))
    const igRows = (igRes.success ? igRes.data || [] : []).map(c => ({ ...c, channel: 'instagram' }))
    setConversations(
      [...waRows, ...igRows]
        // WA rows come direct from Supabase without the route's
        // pending_approval annotation — backfill it from the batched
        // pending-requests read (IG rows keep their server flag).
        .map(c => ({ ...c, pending_approval: c.pending_approval ?? pendingIds.has(c.id) }))
    )
  }, [activeLocation])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load])

  // LIVECHAT.1 — new messages, replies and who is waiting update with the list
  // open; coming back from a chat loads it again.
  useLiveRows(load, {
    tables: ['whatsapp_conversations', 'instagram_conversations'],
    filter: activeLocation?.id ? `location_id=eq.${activeLocation.id}` : null,
    pollMs: 60_000, debounceMs: 1000,
  })

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60_000)
    return () => clearInterval(t)
  }, [])

  async function onRefresh() {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }

  const zone = zoneOfLocationRow(activeLocation)

  // MSGLIST.1 — Done and Snooze from a row: hidden at once, sent when the Undo
  // runs out (lib/held-action). `hidden` keeps the row away until the list has
  // loaded with the change in it.
  const [held, setHeld] = useState(null)
  const [hidden, setHidden] = useState([])
  const [actionError, setActionError] = useState(null)
  const send = async ({ kind, conv, name, until }) => {
    const channel = conv.channel === 'instagram' ? ig : wa
    const now = conversations.find(c => c.id === conv.id)
    let problem = null
    if (now && now.last_message_at !== conv.last_message_at) {
      problem = `${name} has a new message, so the chat was left as it is.`
    } else if (kind === 'snooze') {
      const outcome = snoozeOutcome(await channel.snoozeConversation(
        conv.id, snoozeBody({ until, seenLastMessageAt: conv.last_message_at ?? null }), conv.location_id))
      if (!outcome.ok) problem = `${name}: ${outcome.message}`
    } else {
      const res = await channel.resolveConversation(conv.id, true, conv.location_id)
      if (!res?.success) problem = `${name} could not be marked done. Try again.`
    }
    if (problem) setActionError(problem)
    await load()
    setHidden(h => h.filter(id => id !== conv.id))
  }
  const sendRef = useRef(send)
  useEffect(() => { sendRef.current = send })
  const [holder] = useState(() => createHeldAction({ commit: a => sendRef.current(a), onChange: setHeld }))
  function act(conv, kind) {
    setActionError(null)
    setHidden(h => [...h, conv.id])
    const tomorrow = snoozePresets(Date.now(), zone).find(p => p.key === 'tomorrow').untilIso
    holder.hold({ conv, kind, name: nameOf(conv), until: tomorrow })
  }
  function undo() {
    setHidden(h => h.filter(id => id !== held.conv.id))
    holder.undo()
  }
  useFocusEffect(useCallback(() => {
    const app = AppState.addEventListener('change', (state) => { if (state !== 'active') holder.flush() })
    return () => { app.remove(); holder.flush() }
  }, [holder]))

  // One row stands open at a time.
  const openRow = useRef(null)
  function onSwipeOpen(id, close) {
    if (openRow.current && openRow.current.id !== id) openRow.current.close()
    openRow.current = { id, close }
  }

  const listed = useMemo(() => conversations.filter(c => !hidden.includes(c.id)), [conversations, hidden])
  const counts = useMemo(() => queueCounts(listed, nowMs, cfg), [listed, nowMs, cfg])
  const { current, older } = useMemo(() => rowsForQueue(listed, queue, nowMs, cfg), [listed, queue, nowMs, cfg])
  const row = (c) => (
    <ConversationRow
      key={`${c.channel}:${c.id}`}
      conv={c}
      name={nameOf(c)}
      nowMs={nowMs}
      cfg={cfg}
      zone={zone}
      onPress={() => router.push(routeForConversation(c))}
      onAction={kind => act(c, kind)}
      onSwipeOpen={onSwipeOpen}
    />
  )

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }

  return (
    <View className="flex-1 bg-un1t-bg">
    <ScrollView
      className="flex-1"
      contentContainerClassName="pb-24"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
    >
      {error && <Notice tone="rose" className="mx-4 mb-3">{error}</Notice>}
      {igError && (
        <Notice tone="apricot" className="mx-4 mb-3">{`Instagram is unavailable. Showing WhatsApp only. ${igError}`}</Notice>
      )}

      {actionError && <Notice tone="apricot" className="mx-4 mb-3">{actionError}</Notice>}

      {/* The four fit a phone's width; large text can scroll. */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="mb-2.5"
        contentContainerClassName="flex-row gap-[3px] px-2"
      >
        {QUEUES.map(q => {
          const count = COUNTED.has(q.key) ? counts[q.key] : 0
          const active = queue === q.key
          return (
            <Pressable
              key={q.key}
              onPress={() => setQueue(q.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              className={tabItemClasses({ active, tight: true })}
            >
              <Text className={tabTextClasses({ active })}>{count > 0 ? `${q.label} ${count}` : q.label}</Text>
            </Pressable>
          )
        })}
      </ScrollView>

      {current.length + older.length === 0 ? (
        <View className="px-4 py-16 items-center">
          <Ionicons
            name={queue === 'all' ? 'chatbubbles-outline' : 'checkmark-done-circle-outline'}
            size={32}
            color={colors.subtle}
          />
          <Text className="text-[15px] text-center text-un1t-subtle mt-2">{EMPTY[queue]}</Text>
        </View>
      ) : current.map(row)}
      {older.length ? (
        <View className="border-t border-un1t-border px-4 pb-2 pt-4">
          <SectionTitle>Older</SectionTitle>
          <Text className="text-[14px] text-un1t-subtle">
            More than 24 hours since they wrote. WhatsApp only lets you send a template.
          </Text>
        </View>
      ) : null}
      {older.map(row)}
    </ScrollView>
    {held ? (
      <View className="absolute inset-x-3 bottom-3 flex-row items-center gap-3 rounded-[14px] bg-un1t-menu py-1.5 pl-4 pr-2" accessibilityLiveRegion="polite">
        <Text className="flex-1 text-[15px] text-white">
          {`${held.name} ${held.kind === 'done' ? 'marked done' : 'snoozed until tomorrow'}`}
        </Text>
        <Pressable onPress={undo} accessibilityRole="button" className="min-h-[44px] justify-center px-3">
          <Text className="text-[15px] font-semibold text-white">Undo</Text>
        </Pressable>
      </View>
    ) : null}
    </View>
  )
}
