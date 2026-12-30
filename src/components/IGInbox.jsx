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
import { handledLine } from '@shared/inbox-row-text'
import ChatHeader, { MoreControls, MoreFacts } from '@/components/inbox/ChatHeader'
import { BUBBLE_TEXT, ChatBubble, ChatTimeline } from '@/components/inbox/ChatTimeline'
import { ChatField, SendButton } from '@/components/inbox/ChatField'
import { useNow } from '@/components/inbox/use-now'
import ChatList from '@/components/inbox/ChatList'
import HandledByControl from '@/components/inbox/HandledByControl'
import SnoozeControl from '@/components/inbox/SnoozeControl'
import AssignControl from '@/components/inbox/AssignControl'
import MiaDecisionTrace from '@/components/inbox/MiaDecisionTrace'
import { createNewestOnly, chatSignature } from '@shared/live-rows'
import { ASSIGN, MENU_ITEM } from '@/components/inbox/styles'
import { EmptyState, Tag } from '@/components/ui'
import WAMediaContent from '@/components/WAMediaContent'
import { isServableInstagramMedia as igHasMedia } from '@shared/whatsapp-media'
import { AlertCircle, Check, Link2, Link2Off, UserCheck } from 'lucide-react'
import { Instagram } from '@/components/icons/InstagramIcon'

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
  const moreButtonRef = useRef(null)
  const [showMore, setShowMore] = useState(false)
  const nowMs = useNow()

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
    setShowMore(false)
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

  const firstName = conversation?.contacts?.first_name || conversation?.contacts?.name?.split(' ')[0] || null
  const refreshThread = () => { threadSigRef.current = ''; loadThread(selectedId) }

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
            <ChatHeader
              name={displayName(conversation)}
              line={conversation ? handledLine({ ...conversation, _ch: 'ig' }) : ''}
              onBack={embedded ? null : () => setSelectedId(null)}
              snooze={conversation && !conversation.resolved_at && (
                // INBOXFOLLOW.2 — snooze until a time; a snoozed thread waits.
                <SnoozeControl
                  channel="ig"
                  conversation={conversation}
                  zone={timezone}
                  onChanged={() => { refreshThread(); loadConversations(); onThreadChanged?.() }}
                />
              )}
              done={!!conversation?.resolved_at}
              onDone={conversation ? () => toggleResolved(conversation) : null}
              moreOpen={showMore}
              onMoreOpen={setShowMore}
              moreButtonRef={moreButtonRef}
              more={conversation && (
                <>
                  <MoreFacts facts={[CHANNELS.ig.name, conversation.contacts && conversation.ig_username && `@${conversation.ig_username}`]} />
                  <MoreControls>
                    {/* INBOXASSIGN.1 — who owns this thread (same control as WhatsApp). */}
                    <div className="flex items-start justify-between gap-3">
                      <span className="pt-1 text-sm text-un1t-subtle" aria-hidden="true">Assigned to</span>
                      <AssignControl channel="instagram" conversationId={conversation.id} assignedTo={conversation.assigned_to || null} onChanged={refreshThread} className={ASSIGN} />
                    </div>
                    <HandledByControl
                      channel="ig"
                      conversation={conversation}
                      onChanged={() => { refreshThread(); fetchApprovals(selectedId) }}
                    />
                  </MoreControls>
                  <MiaDecisionTrace conversationId={conversation.id} />
                  {/* IG-LINK.1 — Instagram has no phone/email to match on, so
                      an unlinked thread needs a human to say who this is (once). */}
                  <div role="menu" aria-label="Actions">
                    {conversation.contacts?.id ? (
                      <>
                        <Link href={`/contacts/${conversation.contacts.id}`} role="menuitem" onClick={() => setShowMore(false)} className={MENU_ITEM}>
                          <UserCheck size={16} aria-hidden="true" />
                          View contact
                        </Link>
                        <button type="button" role="menuitem" onClick={() => { setShowMore(false); unlinkContact() }} className={MENU_ITEM}>
                          <Link2Off size={16} aria-hidden="true" />
                          Unlink from this contact
                        </button>
                      </>
                    ) : (
                      <button type="button" role="menuitem" onClick={() => { setShowMore(false); setLinkOpen(true) }} className={MENU_ITEM}>
                        <Link2 size={16} aria-hidden="true" />
                        Link to a contact
                      </button>
                    )}
                  </div>
                </>
              )}
            />

            <ChatTimeline
              items={mergeTimeline(messages, approvals)}
              nowMs={nowMs}
              zone={timezone}
              endRef={endRef}
              renderApproval={request => (
                <ApprovalActionCard
                  request={request}
                  contactId={conversation?.contact_id || null}
                  locationId={locationId}
                  timezone={timezone}
                  contactFirstName={conversation?.contacts?.first_name || conversation?.ig_username || null}
                  onDecided={updated => setApprovals(prev => prev.map(r => (r.id === updated.id ? updated : r)))}
                  onPrefillComposer={text => setNewMessage(text)}
                  onOpenBookTab={onOpenBookTab}
                />
              )}
              renderMessage={(m, { by, sender }) => (
                <ChatBubble
                  by={by}
                  sender={sender}
                  zone={timezone}
                  at={m.sent_at || m.created_at}
                  // Instagram reports no delivery or read, so a sent message says only that.
                  status={by && <span className="inline-flex items-center gap-1"><Check size={14} aria-hidden="true" />Sent</span>}
                >
                  {igHasMedia(m) && <WAMediaContent message={m} endpoint="/api/instagram/media" />}
                  {m.body && <p className={`${BUBBLE_TEXT} ${igHasMedia(m) ? 'mt-1' : ''}`}>{m.body}</p>}
                </ChatBubble>
              )}
            />

            {error && (
              <div role="alert" className="mx-3 mb-2 flex items-start gap-2 rounded-xl bg-tone-rose px-3 py-2.5 text-sm text-tone-rose-ink md:mx-6">
                <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" /> {error}
              </div>
            )}

            <form onSubmit={handleSend} className="flex shrink-0 items-center gap-2 border-t border-un1t-border px-3 py-3 md:px-6">
              <ChatField
                value={newMessage}
                onChange={(e) => setNewMessage(e.target.value)}
                placeholder={firstName ? `Message ${firstName}` : 'Write a message'}
                maxLength={1000}
              />
              <SendButton type="submit" sending={sending} disabled={!newMessage.trim()} />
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
