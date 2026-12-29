// Messages tab — unified WhatsApp + Instagram inbox (MOBILE-MSG.M2/M3).
//
// Merges both chat channels into one list (client-side, like the web
// unified inbox) with unread counts; an Instagram row carries a tag. The five queue chips (Needs reply / Mia needs help / Waiting /
// Approvals / All) are the web's, from the same shared rules
// (shared/inbox-queues) and the same words (shared/inbox-row-text): Needs
// reply is longest-waiting first, each row carries its wait chip, WhatsApp
// window chip and state line (INBOXFOLLOW.4). A coach on their phone triages
// exactly what the desk sees. The studio's follow-up config comes from
// /api/whatsapp/inbox-config; a failed read falls back to the defaults.
// Tapping opens the per-channel conversation thread.
// Pull-to-refresh re-fetches.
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

import { useState, useEffect, useCallback, useMemo } from 'react'
import {
  View, ScrollView, Pressable, RefreshControl,
  ActivityIndicator,
} from 'react-native'
import { Text } from '../../../components/ui/Text'
import Avatar from '../../../components/ui/Avatar'
import Notice from '../../../components/ui/Notice'
import Tag from '../../../components/ui/Tag'
import { useRouter } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useAuth } from '../../../lib/auth-context'
import { listConversations, getInboxConfig } from '../../../lib/whatsapp-api'
import { listConversations as listInstagram, igDisplayName } from '../../../lib/instagram-api'
import { listPendingApprovalConversationIds } from '../../../lib/inbox-approvals-api'
import { needsMiaHelp, hasPendingApproval, queueCounts, QUEUES, DEFAULT_FOLLOWUP_CFG } from '../../../lib/inbox'
import { rowsForQueue, rowDecor, defaultQueue } from '../../../lib/inbox-list'
import { zoneOfLocationRow } from '../../../lib/studio-zone'
import { tabItemClasses, tabTextClasses } from '../../../lib/ui-styles'
import { colors } from '../../../lib/colors'
import { useLiveRows } from '../../../lib/use-live-rows'

// Wait / window tags, by the tone the shared row text names.
const TAG_TONE = { amber: 'apricot', slate: 'neutral', gray: 'neutral', emerald: 'mint' }

function TextChip({ info }) {
  if (!info) return null
  return <Tag tone={TAG_TONE[info.tone] || 'neutral'}>{info.text}</Tag>
}

function ConversationRow({ conv, onPress, nowMs, cfg, zone }) {
  const ig = conv.channel === 'instagram'
  const c = conv.contacts
  const name = ig
    ? igDisplayName(conv)
    : (c?.name
      || [c?.first_name, c?.last_name].filter(Boolean).join(' ')
      || conv.wa_profile_name
      || conv.wa_phone)
  const isInbound = conv.last_message_direction === 'inbound'
  const time = conv.last_message_at
    ? new Date(conv.last_message_at).toLocaleString(undefined, {
        hour: 'numeric', minute: '2-digit',
        // If older than today, also show date
        ...(isToday(conv.last_message_at) ? {} : { month: 'short', day: 'numeric' }),
      })
    : ''
  // Wait chip, WhatsApp window chip (none for IG) and the state line that
  // replaces the preview when the thread's state matters more.
  const { wait, window: windowInfo, stateLine } = rowDecor(conv, nowMs, cfg, zone)
  const hasTags = ig || needsMiaHelp(conv) || hasPendingApproval(conv) || !!wait || !!windowInfo
  const unread = conv.unread_count > 0
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      className="flex-row items-start gap-3 border-t border-un1t-border px-4 py-3 active:bg-un1t-surface"
    >
      <Avatar name={name} />
      <View className="flex-1">
        <View className="flex-row items-center">
          <Text className="text-row font-semibold text-un1t-text flex-1" numberOfLines={1}>
            {name}
          </Text>
          <Text className="text-[13px] text-un1t-subtle ml-2">{time}</Text>
        </View>
        <View className="flex-row items-center mt-0.5">
          {isInbound ? null : (
            <Ionicons name="checkmark" accessibilityLabel="Sent" size={14} color={colors.subtle} style={{ marginRight: 4 }} />
          )}
          <Text
            className={`text-[15px] flex-1 ${stateLine || unread ? 'text-un1t-text' : 'text-un1t-subtle'}`}
            numberOfLines={1}
          >
            {stateLine || conv.last_message_preview || '—'}
          </Text>
          {unread && (
            <View className="ml-2 min-w-[22px] min-h-[22px] px-1.5 rounded-full bg-un1t-accent items-center justify-center">
              <Text className="text-[13px] text-white font-semibold" accessibilityLabel={`${conv.unread_count} unread`}>{conv.unread_count}</Text>
            </View>
          )}
        </View>
        {hasTags ? (
          <View className="flex-row flex-wrap items-center gap-1.5 mt-1.5">
            {needsMiaHelp(conv) && <Tag tone="rose">Needs human</Tag>}
            {hasPendingApproval(conv) && <Tag tone="plum">Approval</Tag>}
            <TextChip info={wait} />
            <TextChip info={windowInfo} />
            {ig && <Tag tone="plum">Instagram</Tag>}
          </View>
        ) : null}
      </View>
    </Pressable>
  )
}

function isToday(iso) {
  const d = new Date(iso)
  const now = new Date()
  return d.getFullYear() === now.getFullYear()
    && d.getMonth() === now.getMonth()
    && d.getDate() === now.getDate()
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
  // out moves between queues (and its wait chip counts up) with the screen open.
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState(null)
  const [igError, setIgError] = useState(null)

  const load = useCallback(async () => {
    if (!activeLocation) return
    setError(null)
    const [wa, ig, pendingIds, followup] = await Promise.all([
      listConversations(activeLocation.id),
      listInstagram(activeLocation.id),
      listPendingApprovalConversationIds(activeLocation.id),
      getInboxConfig(activeLocation.id),
    ])
    setCfg(followup)
    setNowMs(Date.now())
    if (!wa.success) setError(wa.error || 'Failed to load conversations')
    // An Instagram failure must never blank WhatsApp — degrade to what
    // loaded, with a soft note.
    setIgError(ig.success ? null : ig.error || 'Instagram couldn’t load')
    const waRows = (wa.success ? wa.data || [] : []).map(c => ({ ...c, channel: 'whatsapp' }))
    const igRows = (ig.success ? ig.data || [] : []).map(c => ({ ...c, channel: 'instagram' }))
    setConversations(
      [...waRows, ...igRows]
        // WA rows come direct from Supabase without the route's
        // pending_approval annotation — backfill it from the batched
        // pending-requests read (IG rows keep their server flag).
        .map(c => ({ ...c, pending_approval: c.pending_approval ?? pendingIds.has(c.id) }))
        .sort((a, b) => new Date(b.last_message_at || 0) - new Date(a.last_message_at || 0))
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
  const counts = useMemo(() => queueCounts(conversations, nowMs, cfg), [conversations, nowMs, cfg])
  const visible = useMemo(() => rowsForQueue(conversations, queue, nowMs, cfg), [conversations, queue, nowMs, cfg])

  if (loading) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center">
        <ActivityIndicator color={colors.accent} />
      </View>
    )
  }

  return (
    <ScrollView
      className="flex-1 bg-un1t-bg"
      contentContainerClassName="pb-24"
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
    >
      {error && <Notice tone="rose" className="mx-4 mb-3">{error}</Notice>}
      {igError && (
        <Notice tone="apricot" className="mx-4 mb-3">{`Instagram is unavailable. Showing WhatsApp only. ${igError}`}</Notice>
      )}

      {/* Queue chips — same triage queues as the web unified inbox.
          Horizontal scroll: the chips and their counts overflow narrow phones. */}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        className="mb-3"
        contentContainerClassName="flex-row px-2"
      >
        {QUEUES.map(q => {
          const count = counts[q.key]
          const active = queue === q.key
          return (
            <Pressable
              key={q.key}
              onPress={() => setQueue(q.key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              className={tabItemClasses({ active })}
            >
              <Text className={tabTextClasses({ active })}>
                {q.key !== 'all' && count > 0 ? `${q.label} ${count}` : q.label}
              </Text>
            </Pressable>
          )
        })}
      </ScrollView>

      {visible.length === 0 ? (
        <View className="px-4 py-16 items-center">
          <Ionicons
            name={queue === 'all' ? 'chatbubbles-outline' : 'checkmark-done-circle-outline'}
            size={32}
            color={colors.subtle}
          />
          <Text className="text-[15px] text-center text-un1t-subtle mt-2">
            {queue === 'all' ? 'No conversations yet.'
              : queue === 'mia_help' ? 'Nothing Mia needs help with.'
              : queue === 'waiting' ? 'Nothing waiting on a customer.'
              : queue === 'pending_approval' ? 'No requests waiting for approval.'
              : 'Nothing needs a reply.'}
          </Text>
        </View>
      ) : (
        visible.map(c => (
          <ConversationRow
            key={`${c.channel}:${c.id}`}
            conv={c}
            nowMs={nowMs}
            cfg={cfg}
            zone={zone}
            onPress={() => router.push(routeForConversation(c))}
          />
        ))
      )}
    </ScrollView>
  )
}
