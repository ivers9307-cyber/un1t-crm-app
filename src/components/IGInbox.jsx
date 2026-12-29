'use client'

// Operator Instagram inbox. Mirrors WAInbox but simpler: no 24h-window
// templates or broadcasts. Inbound media (images/video/audio) received via
// DM renders inline (IG-MEDIA.1); outbound is still text-only. Staff can
// read threads the agent is handling, send a manual reply (which takes the
// thread OVER from the agent), and hand it back.

// IG-MEDIA.3 — the "does this row carry servable media" rule now lives in
// shared/ (isServableInstagramMedia) so this inbox and the mobile app agree.
// Mobile had no such rule at all, which is why IG media never rendered there.

import { useState, useEffect, useRef, useCallback } from 'react'
import Link from 'next/link'
import { createBrowserClient } from '@/lib/supabase'
import { mergeTimeline } from '@shared/approval-cards'
import { CHANNELS } from '@shared/channels'
import LinkInstagramContactModal from '@/components/communications/LinkInstagramContactModal'
import ApprovalActionCard from '@/components/ApprovalActionCard'
import ChatList, { formatTime } from '@/components/inbox/ChatList'
import HandledByControl from '@/components/inbox/HandledByControl'
import SnoozeControl from '@/components/inbox/SnoozeControl'
import AssignControl from '@/components/inbox/AssignControl'
import MiaDecisionTrace from '@/components/inbox/MiaDecisionTrace'
import { createNewestOnly, chatSignature } from '@shared/live-rows'
import { ASSIGN, BUBBLE_META, TOUCH, bubbleClasses } from '@/components/inbox/styles'
import { Button, EmptyState, Tag, buttonClasses } from '@/components/ui'
import WAMediaContent from '@/components/WAMediaContent'
import { isServableInstagramMedia as igHasMedia } from '@shared/whatsapp-media'
import { ArrowLeft, Send, Check, AlertCircle, Sparkles } from 'lucide-react'
import { Instagram } from '@/components/icons/InstagramIcon'

const LINK = 'font-semibold text-un1t-text underline underline-offset-4 hover:no-underline max-md:min-h-[44px] max-md:inline-flex max-md:items-center'

function displayName(conv) {
  if (!conv) return ''
  if (conv.contacts?.name) return conv.contacts.name
  if (conv.contacts?.first_name) return conv.contacts.first_name
  if (conv.ig_username) return `@${conv.ig_username}`
  return 'Instagram user'
}

// `embedded` (UIX-P1b): thread-pane-only mode for the unified inbox —
// the internal list is hidden and selection follows initialConversationId.
export default function IGInbox({ locationId, timezone = null, initialConversationId, embedded = false, onOpenBookTab, onThreadChanged }) {
  const [conversations, setConversations] = useState([])
  const [selectedId, setSelectedId] = useState(initialConversationId || null)
  const [conversation, setConversation] = useState(null)
  const [messages, setMessages] = useState([])
  const [newMessage, setNewMessage] = useState('')
  // INBOX-APPROVALS.8 — pending/decided agent approval requests for the
  // open conversation, merged into the message timeline below.
  const [approvals, setApprovals] = useState([])
  const [linkOpen, setLinkOpen] = useState(false)
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const endRef = useRef(null)
  // Phone only: the thread's controls are behind an Actions button.
  const [showControls, setShowControls] = useState(false)

  const listUrl = locationId
    ? `/api/instagram/conversations?location_id=${encodeURIComponent(locationId)}`
    : '/api/instagram/conversations'

  const loadConversations = useCallback(async () => {
    try {
      const res = await fetch(listUrl)
      const data = await res.json()
      if (data.success) setConversations(data.conversations || [])
    } catch {
      /* transient — keep prior list */
    } finally {
      setLoading(false)
    }
  }, [listUrl])

  // UIX-P1 — same Needs-reply/Everything queue split as WAInbox.
  // Resolve PATCHes resolved_at; a new inbound clears it in the
  // agent's webhook handler so the thread re-enters the queue.
  const [queueFilter, setQueueFilter] = useState('needs_reply')
  const needsReply = (c) => !c.resolved_at && c.last_message_direction === 'inbound'
  const visibleConversations = queueFilter === 'all' ? conversations : conversations.filter(needsReply)

  async function toggleResolved(conv) {
    const next = !conv.resolved_at
    try {
      const res = await fetch(`/api/instagram/conversations/${conv.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolved: next }),
      })
      const data = await res.json().catch(() => ({}))
      if (!data.success) return
      const stamp = next ? new Date().toISOString() : null
      setConversations(prev => prev.map(c => c.id === conv.id ? { ...c, resolved_at: stamp } : c))
      setConversation(prev => prev && prev.id === conv.id ? { ...prev, resolved_at: stamp } : prev)
    } catch { /* leave state as-is */ }
  }

  // Realtime needs the current selection without re-subscribing per
  // click — same ref pattern as WAInbox.
  const selectedIdRef = useRef(initialConversationId || null)
  useEffect(() => { selectedIdRef.current = selectedId }, [selectedId])

  // Signature of the currently-rendered thread (its messages and their state).
  // Lets the safety-net poll below skip all state churn — and the
  // scroll-to-bottom yank — when a poll returns nothing new.
  const threadSigRef = useRef('')
  const [startThreadLoad] = useState(createNewestOnly)
  const loadThread = useCallback(async (id) => {
    if (!id) return
    const isNewest = startThreadLoad()
    try {
      const res = await fetch(`/api/instagram/conversations/${id}`)
      const data = await res.json()
      // A switched thread, or an older load that finished late, changes nothing.
      if (id !== selectedIdRef.current) return
      if (data.success && isNewest()) {
        const msgs = data.messages || []
        const sig = chatSignature(msgs)
        if (sig === threadSigRef.current) return
        threadSigRef.current = sig
        setConversation(data.conversation)
        setMessages(msgs)
      }
    } catch {
      /* ignore */
    }
  }, [startThreadLoad])

  // IG-LINK.1 — after linking/unlinking, the CONVERSATION changed but the
  // message list didn't, so the signature guard in loadThread would skip the
  // refresh and the header would keep showing the old state. Clear it first.
  const refreshThreadHard = useCallback(async (id) => {
    threadSigRef.current = ''
    await loadThread(id)
    await loadConversations()
  }, [loadThread, loadConversations])

  const unlinkContact = useCallback(async () => {
    if (!selectedId) return
    try {
      await fetch(`/api/instagram/conversations/${selectedId}/link`, { method: 'DELETE' })
      await refreshThreadHard(selectedId)
    } catch { /* header stays as-is; staff can retry */ }
  }, [selectedId, refreshThreadHard])

  // INBOX-APPROVALS.8 — approval requests tied to this conversation, for
  // the inline cards in the timeline. Never errors for a valid session
  // (returns { success:true, requests:[] } for foreign/unknown ids), so
  // failure here just means the cards silently don't render. The GET
  // route filters by conversation_id only — channel-agnostic, so IG rows
  // (channel='instagram') resolve through the same endpoint as WA.
  const fetchApprovals = useCallback(async (convId) => {
    try {
      const res = await fetch(`/api/agent/membership-requests?conversation_id=${convId}`)
      const data = await res.json()
      if (data.success) setApprovals(data.requests || [])
    } catch {
      /* non-fatal — cards just don't render */
    }
  }, [])

  useEffect(() => { loadConversations() }, [loadConversations])
  useEffect(() => {
    if (embedded) setSelectedId(initialConversationId || null)
  }, [embedded, initialConversationId])

  // UIX-POLISH.3 — Realtime push (mig 256 published the Instagram
  // tables). New messages in the OPEN thread appear instantly; the
  // poll drops to a 60s safety net.
  //
  // RLS-RESTRICTIVE.1: that was only true from mig 485. Mig 231's
  // `ig_conv_deny_writes` / `ig_msg_deny_writes` were `AS RESTRICTIVE
  // FOR ALL USING (false)`, and FOR ALL includes SELECT — so the
  // permissive SELECT policy was folded away and realtime, which
  // authorises each row through it, delivered nothing. Publishing the
  // tables in mig 256 could not help. The 60s poll masked it.
  useEffect(() => {
    if (!locationId) return
    const supabase = createBrowserClient()
    const channel = supabase
      .channel(`ig-inbox-${locationId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'instagram_conversations' },
        () => { loadConversations() }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'instagram_messages' },
        (payload) => {
          loadConversations()
          const convId = payload?.new?.conversation_id
          if (convId && convId === selectedIdRef.current) {
            loadThread(convId)
          }
        }
      )
      // INBOX-APPROVALS.8 — refresh approval cards live (mig 363 publishes
      // this table to supabase_realtime). Until that migration lands in
      // prod this listener simply never fires; fetch-on-open still works.
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'agent_membership_requests' },
        (payload) => {
          const convId = payload?.new?.conversation_id || payload?.old?.conversation_id
          if (convId && convId === selectedIdRef.current) fetchApprovals(convId)
        }
      )
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [locationId, loadConversations, loadThread, fetchApprovals])

  useEffect(() => {
    const t = setInterval(loadConversations, 60000)
    return () => clearInterval(t)
  }, [loadConversations])
  useEffect(() => {
    setApprovals([])
    threadSigRef.current = ''   // force a fresh load when switching threads
    setShowControls(false)
    if (selectedId) {
      loadThread(selectedId)
      fetchApprovals(selectedId)
    }
  }, [selectedId, loadThread, fetchApprovals])

  // Safety-net poll for the OPEN thread. Realtime pushes new messages
  // instantly when the socket is connected, but if it drops (websocket
  // blocked, resubscribe gap) the thread would otherwise only refresh on
  // re-select — the reported bug. Mirrors the 60s conversation-list poll;
  // 10s here, skipped when the tab is hidden, and a no-op (via the
  // signature guard in loadThread) when nothing changed.
  useEffect(() => {
    if (!selectedId) return
    const check = () => {
      if (document.visibilityState === 'visible') loadThread(selectedId)
    }
    const t = setInterval(check, 10000)
    // LIVECHAT.1 — coming back to the tab catches up at once.
    document.addEventListener('visibilitychange', check)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', check) }
  }, [selectedId, loadThread])
  const lastMessageId = messages[messages.length - 1]?.id
  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth' }) }, [lastMessageId])

  async function handleSend(e) {
    e?.preventDefault()
    const text = newMessage.trim()
    if (!text || sending || !selectedId) return
    setSending(true)
    setError(null)
    try {
      const res = await fetch(`/api/instagram/conversations/${selectedId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const data = await res.json()
      if (!data.success) { setError(data.error || 'Failed to send'); return }
      setNewMessage('')
      await loadThread(selectedId)
      await fetchApprovals(selectedId)
      await loadConversations()
      // BAREWRITE.4 — the send route reports a DELIVERED message whose
      // bookkeeping failed (the thread row, or the Mia take-over stamp) as
      // `warnings`. Meta has the DM either way, so this is not an error — but
      // it is exactly the case where an operator would otherwise retype the
      // message (sending it twice) or assume Mia is paused when she is not.
      // Nothing read this array until now, so the route was warning into a
      // vacuum. Set AFTER the reloads so nothing they do can clear it.
      if (Array.isArray(data.warnings) && data.warnings.length > 0) {
        setError(data.warnings.join(' '))
      }
    } catch (err) {
      setError(err.message || 'Failed to send')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className={`flex ${embedded ? 'h-full' : 'h-[calc(100vh-4rem-var(--phone-bar,0px))]'} bg-un1t-bg`}>
      {/* Not in embedded mode: the unified queue replaces it. */}
      {!embedded && (
        <ChatList
          title="Instagram"
          conversations={conversations}
          visibleConversations={visibleConversations}
          needsReply={needsReply}
          selectedId={selectedId}
          onSelect={setSelectedId}
          queueFilter={queueFilter}
          onQueueFilter={setQueueFilter}
          loading={loading}
          onRefresh={loadConversations}
          nameOf={displayName}
          rowTag={conv => <Tag className="mt-1.5">{conv.agent_active === false ? 'Staff handling' : 'Mia'}</Tag>}
          className={selectedId ? 'max-md:hidden' : ''}
        />
      )}

      {/* Thread */}
      <div className={`${selectedId ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
        {!selectedId ? (
          <div className="grid flex-1 place-items-center">
            <EmptyState icon={<Instagram size={24} />} title="No conversation open" description="Pick one on the left to read it and reply." />
          </div>
        ) : (
          <>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-un1t-border px-4 py-3 md:px-6 md:py-4">
              <div className="flex items-center gap-3 min-w-0 flex-1 basis-48">
                {!embedded && (
                  <button type="button" onClick={() => setSelectedId(null)} className="grid h-11 w-11 shrink-0 place-items-center text-un1t-subtle md:hidden" aria-label="Back">
                    <ArrowLeft size={20} aria-hidden="true" />
                  </button>
                )}
                <div className="min-w-0 flex-1">
                  <h2 className="truncate min-w-0 max-w-full text-lg font-bold leading-tight md:text-xl">{displayName(conversation)}</h2>
                  {/* IG-LINK.1 — Instagram has no phone/email to match on, so
                      an unlinked thread needs a human to say who this is (once). */}
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-sm text-un1t-subtle">
                    <span>{CHANNELS.ig.name}</span>
                    {conversation?.contacts?.id ? (
                      <>
                        <Link href={`/contacts/${conversation.contacts.id}`} className={LINK}>View contact</Link>
                        <button type="button" onClick={unlinkContact} className={LINK}>Unlink</button>
                      </>
                    ) : (
                      <button type="button" onClick={() => setLinkOpen(true)} className={LINK}>Link to a contact</button>
                    )}
                  </p>
                </div>
                {conversation && (
                  <Button type="button" variant="secondary" size="sm" aria-expanded={showControls} onClick={() => setShowControls(v => !v)} className="min-h-[44px] shrink-0 md:hidden">
                    Actions
                  </Button>
                )}
              </div>
              {/* On a phone these sit behind Actions, so the messages keep the room. */}
              <div className={`${showControls ? 'flex' : 'hidden md:flex'} ml-auto min-w-0 max-w-full flex-wrap items-start justify-end gap-2 max-md:w-full max-md:justify-start`}>
                <div className="flex shrink-0 items-center gap-2">
                  {/* INBOXFOLLOW.2 — snooze until a time; a snoozed thread waits. */}
                  {conversation && !conversation.resolved_at && (
                    <SnoozeControl
                      channel="ig"
                      conversation={conversation}
                      zone={timezone}
                      onChanged={() => { threadSigRef.current = ''; loadThread(selectedId); loadConversations(); onThreadChanged?.() }}
                    />
                  )}
                  {conversation && (
                    <button
                      type="button"
                      onClick={() => toggleResolved(conversation)}
                      className={buttonClasses({ variant: 'secondary', size: 'sm', className: TOUCH })}
                    >
                      {!conversation.resolved_at && <Check size={16} aria-hidden="true" />}
                      {conversation.resolved_at ? 'Reopen' : 'Resolve'}
                    </button>
                  )}
                </div>
                {/* INBOXASSIGN.1 — who owns this thread (same control as WhatsApp). */}
                {conversation && (
                  <AssignControl channel="instagram" conversationId={conversation.id} assignedTo={conversation.assigned_to || null} className={ASSIGN} />
                )}
                <HandledByControl
                  channel="ig"
                  conversation={conversation}
                  onChanged={() => { loadThread(selectedId); fetchApprovals(selectedId) }}
                />
                {conversation && (
                  <MiaDecisionTrace conversationId={conversation.id} />
                )}
              </div>
            </div>

            <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-5 md:px-6">
              {mergeTimeline(messages, approvals).map(item => {
                if (item.kind === 'approval') {
                  return (
                    <ApprovalActionCard
                      key={item.key}
                      request={item.request}
                      contactId={conversation?.contact_id || null}
                      locationId={locationId}
                      timezone={timezone}
                      contactFirstName={conversation?.contacts?.first_name || conversation?.ig_username || null}
                      onDecided={updated => setApprovals(prev => prev.map(r => (r.id === updated.id ? updated : r)))}
                      onPrefillComposer={text => setNewMessage(text)}
                      onOpenBookTab={onOpenBookTab}
                    />
                  )
                }
                const m = item.message
                const outbound = m.direction === 'outbound'
                const fromAgent = outbound && m.source === 'agent'
                return (
                  <div key={item.key} className={`flex ${outbound ? 'justify-end' : 'justify-start'}`}>
                    <div className={`text-un1t-text ${bubbleClasses(fromAgent ? 'mia' : outbound ? 'staff' : 'customer')}`}>
                      {igHasMedia(m) && <WAMediaContent message={m} endpoint="/api/instagram/media" />}
                      {m.body && <div className={`whitespace-pre-wrap break-words text-[15px] leading-normal [overflow-wrap:anywhere] ${igHasMedia(m) ? 'mt-1' : ''}`}>{m.body}</div>}
                      <div className={BUBBLE_META}>
                        {fromAgent && <span className="inline-flex items-center gap-1 font-semibold text-mia"><Sparkles size={13} aria-hidden="true" />Mia</span>}
                        {outbound && !fromAgent && <span className="font-semibold">Staff</span>}
                        <span>{formatTime(m.sent_at || m.created_at)}</span>
                        {outbound && <Check size={14} aria-hidden="true" />}
                      </div>
                    </div>
                  </div>
                )
              })}
              <div ref={endRef} />
            </div>

            {error && (
              <div role="alert" className="mx-3 mb-2 flex items-start gap-2 rounded-xl bg-tone-rose px-3 py-2.5 text-sm text-tone-rose-ink md:mx-6">
                <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {error}
              </div>
            )}

            <form onSubmit={handleSend} className="shrink-0 px-3 pb-3 md:px-6 md:pb-5">
              <div className="flex items-center gap-2 rounded-[14px] border border-un1t-border bg-un1t-control p-2 focus-within:border-un1t-accent green:border-transparent green:focus-within:border-un1t-accent">
                <input
                  value={newMessage}
                  onChange={(e) => setNewMessage(e.target.value)}
                  placeholder="Reply on Instagram…"
                  aria-label="Message"
                  maxLength={1000}
                  className="min-w-0 flex-1 bg-transparent px-2 py-2 text-base text-un1t-text placeholder:text-un1t-subtle focus:outline-none"
                />
                <Button type="submit" size="sm" icon={Send} disabled={sending || !newMessage.trim()} className={TOUCH}>
                  {sending ? 'Sending…' : 'Send'}
                </Button>
              </div>
            </form>
          </>
        )}
      </div>

      <LinkInstagramContactModal
        open={linkOpen}
        onClose={() => setLinkOpen(false)}
        conversation={conversation}
        onLinked={() => refreshThreadHard(selectedId)}
      />
    </div>
  )
}
