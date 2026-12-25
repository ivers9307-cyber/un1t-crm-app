'use client'

// UIX-P1b — the unified inbox. One queue for WhatsApp + Instagram
// (docs/UNIFIED_INBOX_2026-06.md): client-side search + the
// Needs-reply/Everything split from P1a, per-row channel badge +
// unread + resolved tick. The old channel filter chips
// (All/WhatsApp/Instagram) were dropped in INBOX-REDESIGN.5 — the
// per-row ChannelGlyph already makes the channel obvious, so the row
// was redundant. The thread pane is the EXISTING channel inbox
// rendered in `embedded` mode — WAInbox/IGInbox keep owning their
// composers, templates, 24h-window logic and Resolve buttons, so
// nothing about sending changed here.
//
// INBOX-SPLIT.1 (Richard, 2026-08-07) — EMAIL IS NOT AN INBOX CHANNEL.
// EMAIL-INBOX.1 had made it a third channel here; email now has its own
// surface — today /communications/mail (RETIRE-TICKETS.1) — and
// leaving it in both places meant the same message was workable from two
// places under two different state models (email_conversations
// resolve/unresolve vs the ticket lifecycle). That is a correctness
// problem, not a convenience one. ?ch=em deep links redirect to
// /communications/mail from the page above.

import { useState, useEffect, useCallback, useRef } from 'react'
import { createBrowserClient } from '@/lib/supabase'
import {
  DEFAULT_FOLLOWUP_CFG, QUEUES, needsReply, needsMiaHelp, filterByQueue, queueCounts, sortNeedsReply,
} from '@/lib/inbox-queues'
import { matchesSearch } from '@/lib/inbox-search'
import { createListReloader } from '@/lib/inbox-list-reload'
import { ArrowLeft, Check, CheckCircle2, Inbox as InboxIcon, MessageCircle, RefreshCw, Search, UserRound } from 'lucide-react'
import WAInbox from '@/components/WAInbox'
import IGInbox from '@/components/IGInbox'
import CommandCentre from '@/components/CommandCentre'
import { ChannelGlyph } from '@/components/inbox/ChannelBits'
import OwnerFilter from '@/components/inbox/OwnerFilter'
import OwnerTag from '@/components/inbox/OwnerTag'
import { formatTime } from '@/components/inbox/ChatList'
import { ICON_BUTTON, UNREAD, pillClasses, rowClasses } from '@/components/inbox/styles'
import { useRoomLeft } from '@/components/inbox/use-room-left'
import { Button, EmptyState, Loading, Tag, ToastProvider, useToast } from '@/components/ui'
import { WaitChip, WindowChip, StateLine, stateLineText } from '@/components/inbox/RowChips'
import { matchesOwnerFilter } from '@/lib/inbox-owner'
import { channelOf } from '../../shared/channels'

// Channel-aware display name — mirrors WAInbox.getDisplayName and
// IGInbox.displayName so rows read identically to the old per-channel
// lists.
function rowName(conv) {
  if (conv.contacts?.name) return conv.contacts.name
  if (conv.contacts?.first_name) return conv.contacts.first_name
  if (conv._ch === 'wa') return conv.wa_profile_name || conv.wa_phone
  if (conv.ig_username) return `@${conv.ig_username}`
  return 'Instagram user'
}

const HANDLED_FAILED = 'That chat could not be marked handled. Try again.'
const VALID_CHANNELS = new Set(['wa', 'ig'])
// A list fetch that has not answered in this long is aborted and treated as failed.
const LIST_FETCH_TIMEOUT_MS = 20000

// What an empty list means, and what to do about it.
const EMPTY_QUEUE = {
  needs_reply: ['Nothing needs a reply.', 'Choose Everything to see older chats.'],
  mia_help: ['No handoffs waiting.', 'Mia is handling things. A chat shows here when she needs a person.'],
  waiting: ['Nothing waiting on a customer.', null],
  pending_approval: ['No approvals waiting.', null],
  all: ['No conversations.', null],
}
function emptyWords(search, ownerFilter, queueFilter) {
  if (search) return [`No matches for "${search}"`, 'Try a name, a phone number or a word from the chat.']
  if (ownerFilter === 'mine') return ['Nothing assigned to you here.', 'Choose Anyone to see the rest of this queue.']
  if (ownerFilter !== 'any') return ['Nothing unassigned here.', 'Choose Anyone to see the rest of this queue.']
  return EMPTY_QUEUE[queueFilter] || EMPTY_QUEUE.needs_reply
}

// The app shell has no toast area of its own yet, so the inbox brings one.
export default function UnifiedInbox(props) {
  return <ToastProvider><InboxPanes {...props} /></ToastProvider>
}

function InboxPanes({ locationId, timezone = null, userId, initialConversationId, initialChannel, canEditConsent = false }) {
  const toast = useToast()
  const [frameRef, roomLeft] = useRoomLeft()
  const [waConvs, setWaConvs] = useState([])
  const [igConvs, setIgConvs] = useState([])
  const [loading, setLoading] = useState(true)
  const [queueFilter, setQueueFilter] = useState('needs_reply')
  // INBOXFOLLOW.1 — the studio's follow-up config (from the list response) and
  // a clock that ticks each minute, so threads move queues without a reload.
  const [cfg, setCfg] = useState(DEFAULT_FOLLOWUP_CFG)
  const [nowMs, setNowMs] = useState(() => Date.now())
  // INBOXASSIGN.1 — Anyone / Mine / Unassigned, on top of the queue chips.
  const [ownerFilter, setOwnerFilter] = useState('any')
  const [search, setSearch] = useState('')
  // INBOX-SEARCH.1 — server hits for the current query, or null when not
  // searching. The plain lists cap at the latest 50 per channel, so the
  // old client-only filter silently missed everything older; a 2+ char
  // query now also asks the server for the most-recent 50 MATCHES per
  // channel (contact name/phone/email + thread fields).
  const [serverHits, setServerHits] = useState(null)
  const [selected, setSelected] = useState(
    initialConversationId
      ? { ch: VALID_CHANNELS.has(initialChannel) ? initialChannel : 'wa', id: initialConversationId }
      : null
  )
  const [ccTab, setCcTab] = useState('profile')
  // Below xl the person's details take the thread's place, one at a time.
  const [showDetails, setShowDetails] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)

  // INBOXPERM.1 — a list load that never settles (a laptop that slept, a network
  // switch) must not freeze the inbox: each list fetch carries a 20 s timeout
  // (an aborted load is a failed load, the current lists stay), the reloader's
  // watchdog frees its guard after 30 s, and the result of a load that is no
  // longer current (abandoned, superseded, or for a studio that is no longer the
  // active one) is dropped instead of set. Search fetches get the same timeout.
  const locationIdRef = useRef(locationId)
  const listAbortRef = useRef(null)
  // The studio on screen. Declared before the reloader's effects below, so it is
  // current when the new studio's first load starts; the old studio's pending
  // request is aborted rather than left to finish for nobody.
  useEffect(() => {
    locationIdRef.current = locationId
    return () => { if (listAbortRef.current) listAbortRef.current.abort() }
  }, [locationId])

  const loadConversations = useCallback(async ({ isCurrent } = {}) => {
    const forLocation = locationId
    const qs = forLocation ? `?location_id=${encodeURIComponent(forLocation)}` : ''
    // A load that starts while an abandoned one is still pending cancels it.
    if (listAbortRef.current) listAbortRef.current.abort()
    const controller = new AbortController()
    listAbortRef.current = controller
    const timeout = setTimeout(() => controller.abort(), LIST_FETCH_TIMEOUT_MS)
    let waDone = null
    let wa = null
    let ig = null
    try {
      ;[wa, ig] = await Promise.all([
        fetch(`/api/whatsapp/conversations${qs}`, { signal: controller.signal }).then(r => r.json()).then(
          d => {
            if (!d.success) return null
            waDone = d
            return d.conversations || []
          },
          () => null
        ),
        fetch(`/api/instagram/conversations${qs}`, { signal: controller.signal }).then(r => r.json()).then(
          d => (d.success ? d.conversations || [] : null),
          () => null
        ),
      ])
    } finally {
      clearTimeout(timeout)
      if (listAbortRef.current === controller) listAbortRef.current = null
    }
    // Stale: another load has taken over, or the studio changed while this one
    // ran. Its rows belong to a studio that is not on screen: set nothing.
    if ((isCurrent && !isCurrent()) || locationIdRef.current !== forLocation) return
    if (waDone) {
      const f = waDone.followup
      setCfg(f && Number.isFinite(f.quietHours) ? { quietHours: f.quietHours, nudgeEnabled: !!f.nudgeEnabled } : DEFAULT_FOLLOWUP_CFG)
    }
    // Transient per-channel failures keep the prior list rather than
    // blanking part of the queue.
    if (wa) setWaConvs(wa)
    if (ig) setIgConvs(ig)
    setLoadFailed(!wa || !ig)
    setNowMs(Date.now())
    setLoading(false)
  }, [locationId])

  // INBOXPERM.1 — every list load goes through one reloader: realtime events
  // are debounced (400 ms, at most 2 s of postponement) and every path shares
  // one in-flight guard, so a burst is one request, never several at once.
  // `reloadNow` (manual refresh, the poll, the post-action callbacks) is
  // immediate; `reloadSoon` is for realtime. See src/lib/inbox-list-reload.js.
  const [reloader] = useState(() => createListReloader(() => {}))
  const reloadNow = useCallback(() => reloader.now(), [reloader])
  const reloadSoon = useCallback(() => reloader.request(), [reloader])
  // Declared before the initial load below: effects run in order, so the
  // reloader holds the current load (it changes with the studio) by then.
  useEffect(() => { reloader.setLoad(loadConversations) }, [reloader, loadConversations])
  useEffect(() => () => reloader.cancel(), [reloader])

  useEffect(() => { reloadNow() }, [loadConversations, reloadNow])

  // UIX-POLISH.3 — Realtime push for the queue. The WA tables have
  // been published since mig 042; mig 256 added the Instagram tables,
  // so every inbound/outbound/resolve change now refreshes the list
  // instantly. The poll below drops to a 60s safety net (same shape
  // as WAInbox's heartbeat).
  //
  // RLS-RESTRICTIVE.1: the IG pair below delivered nothing until mig 485 —
  // their restrictive `FOR ALL ... USING (false)` deny-writes policies also
  // denied SELECT, and realtime authorises each row through the SELECT
  // policy. Only the WA pair and agent_membership_requests ever fired; the
  // 60s poll covered the rest. (The email pair was in the same boat and is
  // no longer subscribed at all — INBOX-SPLIT.1.)
  useEffect(() => {
    if (!locationId) return
    const supabase = createBrowserClient()
    const channel = supabase.channel(`unified-inbox-${locationId}`)
    for (const table of [
      'whatsapp_conversations', 'whatsapp_messages',
      'instagram_conversations', 'instagram_messages',
      'agent_membership_requests',
    ]) {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        reloadSoon()
      })
    }
    channel.subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [locationId, reloadSoon])

  useEffect(() => {
    const t = setInterval(reloadNow, 60000)
    return () => clearInterval(t)
  }, [reloadNow])

  // INBOXFOLLOW.1 — re-render each minute so a snooze that ended, or a thread
  // that has been quiet long enough, changes queue (and its wait chip ticks)
  // between list reads.
  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 60000)
    return () => clearInterval(t)
  }, [])

  // INBOX-SEARCH.1 — debounced server search. Below 2 chars the server
  // hits clear and the queue falls back to the instant client filter
  // over the loaded lists (which also bridges the debounce gap).
  useEffect(() => {
    const q = search.trim()
    if (q.length < 2) { setServerHits(null); return undefined }
    let cancelled = false
    const t = setTimeout(async () => {
      const base = locationId ? `location_id=${encodeURIComponent(locationId)}&` : ''
      const qs = `?${base}q=${encodeURIComponent(q)}`
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), LIST_FETCH_TIMEOUT_MS)
      let wa, ig
      try {
        ;[wa, ig] = await Promise.all([
          fetch(`/api/whatsapp/conversations${qs}`, { signal: controller.signal }).then(r => r.json()).then(d => (d.success ? d.conversations || [] : null), () => null),
          fetch(`/api/instagram/conversations${qs}`, { signal: controller.signal }).then(r => r.json()).then(d => (d.success ? d.conversations || [] : null), () => null),
        ])
      } finally {
        clearTimeout(timeout)
      }
      if (cancelled) return
      // A failed channel degrades to no server hits for that channel —
      // the client filter over its loaded rows still applies via merge.
      setServerHits({ wa: wa || [], ig: ig || [] })
    }, 300)
    return () => { cancelled = true; clearTimeout(t) }
  }, [search, locationId])

  // Quick-resolve from the queue (no need to open the thread) — for
  // messages that don't need a reply, e.g. a plain acknowledgement.
  async function quickResolve(conv) {
    const url = conv._ch === 'ig'
      ? `/api/instagram/conversations/${conv.id}`
      : `/api/whatsapp/conversations/${conv.id}`
    try {
      const res = await fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolved: true }),
      })
      const data = await res.json().catch(() => ({}))
      if (!data.success) { toast.error(HANDLED_FAILED); return }
      const stamp = new Date().toISOString()
      const apply = prev => prev.map(c => (c.id === conv.id ? { ...c, resolved_at: stamp } : c))
      if (conv._ch === 'ig') setIgConvs(apply)
      else setWaConvs(apply)
    } catch { toast.error(HANDLED_FAILED) }
  }

  const merged = [
    ...waConvs.map(c => ({ ...c, _ch: 'wa' })),
    ...igConvs.map(c => ({ ...c, _ch: 'ig' })),
  ].sort((a, b) => new Date(b.last_message_at || 0) - new Date(a.last_message_at || 0))

  // INBOXFOLLOW.1 — the queue rules are shared with the badge and the phone.
  // Needs reply is longest-waiting first; the others keep newest-first (merged
  // is already in that order).
  const filtered = filterByQueue(merged, queueFilter, nowMs, cfg)
  const queueMatched = queueFilter === 'needs_reply' ? sortNeedsReply(filtered, nowMs, cfg) : filtered

  // INBOX-SEARCH.1 — while a server search is active, rows are the
  // server hits UNIONed with client matches from the loaded lists
  // (dedup by channel:id), and the queue chips are bypassed: search is
  // global, not scoped to Needs-reply. Server hits are NOT re-filtered
  // client-side — they can match on contact phone/email, which the
  // client haystack (name + preview) doesn't contain.
  const searchActive = search.trim().length >= 2 && serverHits !== null
  let visible
  if (searchActive) {
    const hits = [
      ...serverHits.wa.map(c => ({ ...c, _ch: 'wa' })),
      ...serverHits.ig.map(c => ({ ...c, _ch: 'ig' })),
    ]
    const seen = new Set(hits.map(c => `${c._ch}:${c.id}`))
    for (const conv of merged) {
      if (seen.has(`${conv._ch}:${conv.id}`)) continue
      if (matchesSearch(`${rowName(conv)} ${conv.last_message_preview || ''}`, search)) hits.push(conv)
    }
    visible = hits.sort((a, b) => new Date(b.last_message_at || 0) - new Date(a.last_message_at || 0))
  } else {
    visible = queueMatched.filter(conv => matchesSearch(`${rowName(conv)} ${conv.last_message_preview || ''}`, search))
  }
  // INBOXASSIGN.1 — the owner filter narrows the queue and search alike.
  visible = visible.filter(conv => matchesOwnerFilter(conv, ownerFilter, userId))
  const counts = queueCounts(merged, nowMs, cfg)

  // UIX-P2 — the command centre needs the selected thread's linked
  // contact. The queue rows already embed contacts!contact_id, so no
  // extra lookup: resolve from the merged list (null until the list
  // has loaded on a cold deep link — the pane shows a stub meanwhile).
  const selectedConv = selected
    ? (merged.find(c => c._ch === selected.ch && c.id === selected.id)
      || (searchActive ? visible.find(c => c._ch === selected.ch && c.id === selected.id) : null))
    : null
  const selectedContactId = selectedConv?.contacts?.id || null
  const [emptyTitle, emptyHint] = emptyWords(search.trim(), ownerFilter, queueFilter)
  const openThread = next => { setSelected(next); setShowDetails(false) }

  // When the operator resolves/replies inside the embedded thread, the
  // unified queue refreshes on the next poll tick; the refresh button
  // covers the impatient path.

  return (
    // The panes run to the edges of the page. The CSS height is only the
    // starting guess; useRoomLeft then gives the space really left.
    <div
      ref={frameRef}
      style={roomLeft ? { height: roomLeft } : undefined}
      className="-mx-6 -mb-6 flex h-[calc(100vh-4rem-var(--phone-bar,0px))] overflow-hidden border-t border-un1t-border bg-un1t-bg"
    >
      {/* ── Unified queue ── */}
      <div className={`${selected ? 'hidden lg:flex' : 'flex'} w-full shrink-0 flex-col border-r border-un1t-border bg-un1t-surface lg:w-80 2xl:w-96`}>
        <h2 className="sr-only">Inbox</h2>
        {/* Search — instant client filter over the loaded queue, plus a
            debounced server search (?q=, INBOX-SEARCH.1) so matches beyond
            each channel's latest-50 window surface too. */}
        <div className="flex items-center gap-1 px-4 pt-4">
          <label className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-lg border border-un1t-border bg-un1t-bg px-3 text-un1t-subtle focus-within:border-un1t-accent md:min-h-[38px]">
            <Search size={16} className="flex-none" aria-hidden="true" />
            <input
              type="text"
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search people & messages"
              aria-label="Search people and messages"
              className="w-full min-w-0 border-0 bg-transparent text-base text-un1t-text outline-none placeholder:text-un1t-subtle md:text-sm"
            />
          </label>
          <Button type="button" variant="ghost" size="icon" icon={RefreshCw} aria-label="Refresh" title="Refresh" onClick={reloadNow} className={ICON_BUTTON} />
        </div>

        {/* Queue filters: the five queues in the shared rules' order (INBOXFOLLOW.1). */}
        <div role="group" aria-label="Filter by queue" className="flex gap-2 overflow-x-auto px-4 pb-1 pt-3 [scrollbar-width:none] md:flex-wrap [&::-webkit-scrollbar]:hidden">
          {QUEUES.map(({ key, label }) => (
            <button key={key} type="button" aria-pressed={queueFilter === key} onClick={() => setQueueFilter(key)} className={pillClasses(queueFilter === key)}>
              {label}
              {key !== 'all' && counts[key] > 0 && <span className="tabular-nums">{` ${counts[key]}`}</span>}
            </button>
          ))}
        </div>
        <OwnerFilter
          value={ownerFilter}
          onChange={setOwnerFilter}
          className="border-b border-un1t-border px-4 pb-3 pt-2 [&>button]:px-3 [&>button]:text-sm max-md:[&>button]:min-h-[44px]"
        />

        <div className="flex-1 overflow-y-auto px-2 py-2">
          {loading && <Loading />}

          {!loading && merged.length === 0 && (loadFailed ? (
            <EmptyState
              title="The chats could not be loaded."
              description="Check your connection, then try again."
              action={<Button type="button" size="sm" variant="secondary" onClick={reloadNow}>Try again</Button>}
            />
          ) : (
            <EmptyState
              icon={<MessageCircle className="h-6 w-6" aria-hidden="true" />}
              title="No conversations yet."
              description="WhatsApp and Instagram messages show here as customers write in."
            />
          ))}

          {!loading && merged.length > 0 && visible.length === 0 && (
            <EmptyState title={emptyTitle} description={emptyHint} />
          )}

          {visible.map(conv => {
            const isSelected = selected?.id === conv.id && selected?.ch === conv._ch
            const hasStateLine = !!stateLineText({ conv, nowMs, cfg, zone: timezone })
            const needsHelp = needsMiaHelp(conv, nowMs)
            const canMarkHandled = needsReply(conv, nowMs, cfg, conv._ch) || needsHelp
            const handledLabel = needsHelp ? 'Mark handled: hand back to Mia' : 'Mark handled: no reply needed'
            return (
              <div key={`${conv._ch}:${conv.id}`} className={`${rowClasses(isSelected)} mb-1`}>
                <button
                  type="button"
                  aria-current={isSelected ? 'true' : undefined}
                  onClick={() => { openThread({ ch: conv._ch, id: conv.id }); setCcTab('profile') }}
                  className="block w-full rounded-xl px-3 py-2.5 text-left focus-visible:-outline-offset-2"
                >
                  <span className="flex items-center gap-2">
                    <ChannelGlyph channel={channelOf(conv)} />
                    <span className="min-w-0 flex-1 truncate font-semibold text-un1t-text">{rowName(conv)}</span>
                    <span className="shrink-0 text-xs text-un1t-subtle">{formatTime(conv.last_message_at)}</span>
                  </span>
                  <span className="mt-1 flex items-center gap-2">
                    <span className="flex min-w-0 flex-1">
                      {/* WAMSGSEARCH.1 — a thread found by its message text shows the matching words. */}
                      {searchActive && conv.search_snippet
                        ? <span className="truncate text-sm text-un1t-subtle" data-search-snippet>{conv.search_snippet}</span>
                        : (hasStateLine ? <StateLine conv={conv} nowMs={nowMs} cfg={cfg} zone={timezone} /> : <span className="truncate text-sm text-un1t-subtle">{conv.last_message_preview || 'No messages'}</span>)}
                    </span>
                    {conv.unread_count > 0 && <span className={UNREAD}>{conv.unread_count}<span className="sr-only"> unread</span></span>}
                  </span>
                  {/* INBOXFOLLOW.1 — how long, and how long the WhatsApp window has left. */}
                  <span className={`mt-1.5 flex flex-wrap items-center gap-1.5 empty:hidden ${canMarkHandled ? 'min-h-[44px] pr-12 md:min-h-[28px] md:pr-10' : ''}`}>
                    {needsHelp && <Tag tone="apricot">Needs human</Tag>}
                    {conv.pending_approval && <Tag tone="plum">Approval</Tag>}
                    <WaitChip conv={conv} nowMs={nowMs} cfg={cfg} />
                    <WindowChip conv={conv} nowMs={nowMs} />
                    {conv.resolved_at && <span className="inline-flex items-center gap-1 text-xs text-un1t-subtle"><CheckCircle2 size={14} aria-hidden="true" />Handled</span>}
                    <OwnerTag row={conv} userId={userId} />
                  </span>
                </button>
                {canMarkHandled && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    icon={Check}
                    title={handledLabel}
                    aria-label={`${handledLabel} (${rowName(conv)})`}
                    onClick={() => quickResolve(conv)}
                    className={`absolute bottom-1.5 right-1.5 ${ICON_BUTTON}`}
                  />
                )}
              </div>
            )
          })}
        </div>
      </div>

      {/* ── Thread (embedded channel inbox) ── */}
      <div className={`${selected ? 'flex' : 'hidden lg:flex'} ${showDetails ? 'max-xl:hidden' : ''} min-w-0 flex-1 flex-col`}>
        {!selected ? (
          <div className="grid flex-1 place-items-center">
            <EmptyState icon={<InboxIcon className="h-6 w-6" aria-hidden="true" />} title="Select a conversation" description="Pick one on the left to read it and reply." />
          </div>
        ) : (
          <>
            {/* One pane at a time: back to the queue, or on to the person. */}
            <div className="flex shrink-0 items-center justify-between border-b border-un1t-border px-2 lg:justify-end xl:hidden">
              <Button type="button" variant="ghost" size="sm" icon={ArrowLeft} onClick={() => openThread(null)} className="min-h-[44px] lg:hidden">Back to inbox</Button>
              <Button type="button" variant="ghost" size="sm" icon={UserRound} onClick={() => setShowDetails(true)} className="min-h-[44px]">Details</Button>
            </div>
            <div className="flex-1 min-h-0">
              {selected.ch === 'wa' ? (
                <WAInbox
                  embedded
                  locationId={locationId}
                  timezone={timezone}
                  userId={userId}
                  initialConversationId={selected.id}
                  onOpenBookTab={() => setCcTab('book')}
                  onThreadChanged={reloadNow}
                  onMoved={(movedId) => {
                    // WAHOMESTUDIO.1 (R7) — the thread left this inbox: drop the
                    // selection (pane, command centre, mobile back bar) and reload the queue.
                    setSelected(prev => (prev && prev.id === movedId ? null : prev))
                    reloadNow()
                  }}
                />
              ) : (
                <IGInbox
                  embedded
                  locationId={locationId}
                  timezone={timezone}
                  initialConversationId={selected.id}
                  onOpenBookTab={() => setCcTab('book')}
                  onThreadChanged={reloadNow}
                />
              )}
            </div>
          </>
        )}
      </div>

      {/* ── The person's details (UIX-P2): beside the thread from xl, in its place below ── */}
      {selected && (
        <div className={`${showDetails ? 'flex max-xl:flex-1' : 'hidden xl:flex'} min-w-0 shrink-0 flex-col border-l border-un1t-border bg-un1t-bg xl:w-80`}>
          <div className="shrink-0 border-b border-un1t-border px-2 xl:hidden">
            <Button type="button" variant="ghost" size="sm" icon={ArrowLeft} onClick={() => setShowDetails(false)} className="min-h-[44px]">Back to conversation</Button>
          </div>
          {selectedContactId ? (
            <div className="min-h-0 flex-1">
              <CommandCentre
                key={selectedContactId}
                contactId={selectedContactId}
                locationId={locationId}
                canEditConsent={canEditConsent}
                channel={selected.ch}
                conversationId={selected.id}
                tab={ccTab}
                onTabChange={setCcTab}
              />
            </div>
          ) : (
            <div className="grid flex-1 place-items-center">
              <EmptyState
                title="No linked contact yet"
                description={selected.ch === 'ig'
                  ? 'Use "Link to a contact" at the top of the conversation.'
                  : 'Use "Add to Contacts" in the conversation\'s More actions menu.'}
              />
            </div>
          )}
        </div>
      )}
    </div>
  )
}
