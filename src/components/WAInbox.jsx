'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { blockConfirmMessage } from '@/lib/whatsapp-block-copy'
import Link from 'next/link'
import { createBrowserClient } from '@/lib/supabase'
import { mergeTimeline } from '@shared/approval-cards'
import { CHANNELS } from '@shared/channels'
import { Button, ConfirmDialog, EmptyState, Tag, buttonClasses, useToast } from '@/components/ui'
import { templateSendBlock, initialTemplateValues, buildTemplateSend } from '@shared/wa-template-send'
import ApprovalActionCard from '@/components/ApprovalActionCard'
import HandledByControl from '@/components/inbox/HandledByControl'
import SnoozeControl from '@/components/inbox/SnoozeControl'
import AssignControl from '@/components/inbox/AssignControl'
import MiaDecisionTrace from '@/components/inbox/MiaDecisionTrace'
import ChatList from '@/components/inbox/ChatList'
import WAMessageBubble from '@/components/inbox/WAMessageBubble'
import WAAddContactForm from '@/components/inbox/WAAddContactForm'
import WAComposer, { WACardSetRow } from '@/components/inbox/WAComposer'
import { WATemplateList, WATemplateSend } from '@/components/inbox/WATemplatePicker'
import { ASSIGN, ICON_BUTTON, MENU, MENU_ITEM, POPOVER, TOUCH } from '@/components/inbox/styles'
import WAAttachmentComposer from '@/components/inbox/WAAttachmentComposer'
import { addContactPayload, addContactErrorText } from '@/lib/add-contact-form'
import { Ban, MessageCircle, Check, UserPlus, UserCheck, LayoutTemplate, MoreHorizontal } from 'lucide-react'
import { VOICE_TRANSCRIPT_SUBSCRIPTION, handleVoiceTranscriptUpdate } from '@/components/inbox/wa-voice-realtime'
import { LIST_RELOAD_DEBOUNCE_MS } from '@/lib/inbox-list-reload'
import { createNewestOnly, chatSignature } from '@shared/live-rows'

// WAINBOXLOOP.1 — a burst of realtime changes becomes one list reload.
// INBOXPERM.1 — the value now lives in src/lib/inbox-list-reload.js, shared with
// the unified inbox; re-exported so this module's export stays.
export { LIST_RELOAD_DEBOUNCE_MS }

// WASTUDIOPICK.1 — how this thread's studio was decided (spec R9). Anything
// not covered (null, unresolved, an unknown status or `by`) renders nothing.
const FILED_BY_LABEL = { ad: 'ad', reply: 'reply', ai: 'AI', picker: 'picker', staff: 'staff' }
export function studioNote(resolution) {
  if (resolution?.status === 'asked') return 'Asked which studio'
  if (resolution?.status === 'decided' && Object.hasOwn(FILED_BY_LABEL, resolution.by)) return `Filed by: ${FILED_BY_LABEL[resolution.by]}`
  return null
}

// 'trial_booked' reads "Trial booked".
const stageWords = (slug) => slug.charAt(0).toUpperCase() + slug.slice(1).replace(/_/g, ' ')
const Dot = () => <span aria-hidden="true">·</span>

// What to ask before a move or a block.
function questionFor({ kind, conv, target }) {
  if (kind === 'move') return { title: `Move this conversation to ${target.name}?`, body: 'It will leave this inbox.', label: 'Move conversation' }
  if (conv.is_blocked) return { title: 'Unblock this sender?', body: null, label: 'Unblock sender' }
  return {
    title: 'Block this sender?',
    // WAORGNUMBER.4 (R8) — a block is on the number, shared across studios.
    body: blockConfirmMessage(conv.whatsapp_numbers?.display_phone).replace(/^Block this sender\?\s*/, ''),
    label: 'Block sender',
    danger: true,
  }
}

// Prefers the contact's name, then the WhatsApp profile name, then the number.
const getDisplayName = (conv) => conv.contacts?.name || conv.wa_profile_name || conv.wa_phone

// `embedded` (UIX-P1b): thread-pane-only mode for the unified inbox —
// the internal conversation list is hidden and selection is driven by
// the `initialConversationId` prop (synced on change, not just mount).
export default function WAInbox({ locationId, timezone = null, userId, initialConversationId, embedded = false, onOpenBookTab, onMoved, onThreadChanged }) {
  const toast = useToast()
  const [conversations, setConversations] = useState([])
  const [selectedId, setSelectedId] = useState(initialConversationId || null)
  const [messages, setMessages] = useState([])
  const [conversation, setConversation] = useState(null)
  const [newMessage, setNewMessage] = useState('')
  // INBOX-APPROVALS.7 — pending/decided agent approval requests for the
  // open conversation, merged into the message timeline below.
  const [approvals, setApprovals] = useState([])
  // C6 — emoji reactions on inbound messages. The route sends via Meta and
  // logs a thread row; no optimistic rendering (the row shows on refresh).
  const [reactingId, setReactingId] = useState(null)
  async function reactToMessage(msg, emoji) {
    if (!conversation?.id || !msg.wa_message_id) return
    setReactingId(msg.id)
    try {
      const res = await fetch(`/api/whatsapp/conversations/${conversation.id}/react`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message_id: msg.wa_message_id, emoji }),
      })
      const data = await res.json()
      // Sent, but the thread row was lost: say so rather than show nothing.
      if (data.success && data.warnings?.length) toast.error(data.warnings.join(' '))
    } catch {} finally {
      setReactingId(null)
    }
  }
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [showAddContact, setShowAddContact] = useState(false)
  const [addContactForm, setAddContactForm] = useState({
    name: '', first_name: '', email: '', add_to_pipeline: true, pipeline_stage: 'new',
  })
  const [addingContact, setAddingContact] = useState(false)
  const [addContactError, setAddContactError] = useState(null)
  // Header overflow (⋯) menu — Block/Unblock + Add to contacts/View contact.
  // No dropdown/menu primitive exists yet in src/components/ui, so this is a
  // minimal click-toggled popover (ref pattern mirrors PersonActionBar.jsx).
  const [showMoreMenu, setShowMoreMenu] = useState(false)
  // Phone only: the thread's controls are behind an Actions button.
  const [showControls, setShowControls] = useState(false)
  // WAHOMESTUDIO.1 (R7) — studios this thread can move to (null = not loaded
  // for the open thread; reset whenever the selection changes).
  const [moveTargets, setMoveTargets] = useState(null)
  const moreButtonRef = useRef(null)
  const moreMenuRef = useRef(null)
  useEffect(() => {
    if (!showMoreMenu) return
    function onClick(e) {
      if (moreButtonRef.current?.contains(e.target)) return
      if (moreMenuRef.current?.contains(e.target)) return
      setShowMoreMenu(false)
    }
    document.addEventListener('mousedown', onClick)
    return () => document.removeEventListener('mousedown', onClick)
  }, [showMoreMenu])
  const [templates, setTemplates] = useState([])
  // C4 — operator-curated card sets (settings → WhatsApp → Card sets), sent
  // as an in-session media carousel. null = not fetched yet (lazy — loaded
  // the first time an open-window composer renders, then cached).
  const [cardSets, setCardSets] = useState(null)
  const [selectedCardSetId, setSelectedCardSetId] = useState('')
  const [sendingCardSet, setSendingCardSet] = useState(false)
  // INBOX-REDESIGN.3.2 — the card-set picker row is now revealed on demand
  // from the "+" composer menu rather than always rendered.
  const [showCardSetPicker, setShowCardSetPicker] = useState(false)
  // WAATTACH.1 — the photo/PDF panel under the composer.
  const [showAttachment, setShowAttachment] = useState(false)
  // FLOW-SEND — drop the location's booking Flow into an open conversation
  // (availability comes back on the conversation GET).
  const [flowAvailable, setFlowAvailable] = useState(false)
  // C126 INBOXCONTROLS.1 — the thread GET's canUseWebControls: web `whatsapp`
  // at the thread's studio, the rule of the web-only /agent (Handled-by) and
  // /add-contact routes. The thread itself opens on web OR mobile `whatsapp`,
  // so without this those two controls were offered and then failed.
  const [canUseWebControls, setCanUseWebControls] = useState(false)
  const [sendingFlow, setSendingFlow] = useState(false)
  const [showTemplatePicker, setShowTemplatePicker] = useState(false)
  const [selectedTemplate, setSelectedTemplate] = useState(null)
  const [templateVars, setTemplateVars] = useState({})
  // WA-TPL-GROUPS — search box inside the template picker (mig 450 groups).
  const [templateSearch, setTemplateSearch] = useState('')
  const [sendingTemplate, setSendingTemplate] = useState(false)
  // A ref, not state: a second click can land before the re-render that
  // disables the button, and a template to a customer can't be unsent.
  const sendingTplRef = useRef(false)
  // INBOX-REDESIGN.3.2 — unified "+" composer menu (Template / Card set /
  // Booking Flow), open-window-only. Same click-toggled popover idiom as
  // the header's ⋯ menu above: trigger + menu refs, outside-click
  // `mousedown` listener, role="menu"/menuitem.
  const [showComposerMenu, setShowComposerMenu] = useState(false)
  const messagesEndRef = useRef(null)
  // Slow heartbeat — safety net for cases where Realtime drops a row
  // event (network blip, reconnect race). 60s is plenty given that
  // Realtime catches the live cases. Previously this was a 10s poll
  // doing all the work; mig 042 published the WhatsApp tables to
  // supabase_realtime so we get push events for free.
  const pollRef = useRef(null)
  // The selected-conversation id changes; the realtime subscription
  // needs the latest value when handling a message event without
  // re-subscribing on every selection. ref carries it across renders.
  const selectedIdRef = useRef(initialConversationId || null)
  // Signature (each message and its state) of the rendered thread — lets the
  // open-thread safety-net poll skip state churn + scroll-yank on no-op ticks.
  const threadSigRef = useRef('')
  const [startThreadLoad] = useState(createNewestOnly)

  const fetchConversations = useCallback(async () => {
    try {
      const res = await fetch(`/api/whatsapp/conversations?location_id=${locationId}`)
      const data = await res.json()
      if (data.success) setConversations(data.conversations)
    } catch (err) {
      console.error('Failed to fetch conversations:', err)
    } finally {
      setLoading(false)
    }
  }, [locationId])

  // UIX-P1 — the queue defaults to "Needs reply": last message inbound
  // and nobody has resolved the thread. Resolve stamps resolved_at via
  // PATCH (mig 255); a fresh inbound auto-clears it webhook-side so
  // replied-to threads come back to the queue.
  const [queueFilter, setQueueFilter] = useState('needs_reply')
  const needsReply = (c) => !c.resolved_at && c.last_message_direction === 'inbound'
  const visibleConversations = queueFilter === 'all' ? conversations : conversations.filter(needsReply)

  // WA-BLOCK — block/unblock the sender at Meta (spam/abuse; protects the
  // number's quality rating). Confirmed action; mirrors is_blocked locally.
  // Both steps below ask first; `asking` holds the question that is open.
  const [asking, setAsking] = useState(null) // { kind: 'block' | 'move', conv, target? }
  async function toggleBlocked(conv) {
    const next = !conv.is_blocked
    try {
      const res = await fetch(`/api/whatsapp/conversations/${conv.id}/block`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: next ? 'block' : 'unblock' }),
      })
      const j = await res.json().catch(() => ({}))
      if (!j.success) { toast.error(j.error || 'Block update failed'); return }
      setConversations(prev => prev.map(c => c.id === conv.id ? { ...c, is_blocked: next } : c))
      setConversation(prev => prev && prev.id === conv.id ? { ...prev, is_blocked: next } : prev)
    } catch { /* leave state as-is */ }
  }

  async function toggleResolved(conv) {
    const next = !conv.resolved_at
    try {
      const res = await fetch(`/api/whatsapp/conversations/${conv.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resolved: next }),
      })
      const j = await res.json().catch(() => ({}))
      if (!j.success) return
      const stamp = next ? new Date().toISOString() : null
      setConversations(prev => prev.map(c => c.id === conv.id ? { ...c, resolved_at: stamp } : c))
      setConversation(prev => prev && prev.id === conv.id ? { ...prev, resolved_at: stamp } : prev)
    } catch { /* leave state as-is */ }
  }

  // WAHOMESTUDIO.1 (R7) — "Move to <studio>": re-file the thread at another
  // studio of the same organisation. The server decides who may; this only
  // lists what GET /move offered.
  async function loadMoveTargets(conv) {
    try {
      const res = await fetch(`/api/whatsapp/conversations/${conv.id}/move`)
      const j = await res.json().catch(() => ({}))
      // The thread changed while this was in flight: drop the answer.
      if (selectedIdRef.current !== conv.id) return
      setMoveTargets(j.success ? (j.data?.targets || []) : [])
    } catch {
      if (selectedIdRef.current === conv.id) setMoveTargets([])
    }
  }

  async function moveTo(conv, target) {
    try {
      const res = await fetch(`/api/whatsapp/conversations/${conv.id}/move`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: target.id }),
      })
      const j = await res.json().catch(() => ({}))
      if (!j.success) { toast.error(j.error || 'Move failed'); return }
      setConversations(prev => prev.filter(c => c.id !== conv.id))
      // Deliberately close the thread: it no longer belongs to this inbox.
      // selectedId drives the pane, the poll and the realtime handler; a null
      // thread is handled by the effects that read it (template restore,
      // card-set, poll all guard on it).
      if (selectedIdRef.current === conv.id) {
        setSelectedId(null)
        setConversation(null)
        setMessages([])
        setMoveTargets(null)
      }
      // Embedded: the parent (UnifiedInbox) owns the queue and its own
      // selection, so tell it once our own state is clear. Standalone: no-op.
      if (typeof onMoved === 'function') onMoved(conv.id)
    } catch {
      toast.error('Move failed')
    }
  }

  const fetchTemplates = useCallback(async () => {
    try {
      const res = await fetch(`/api/whatsapp/templates?location_id=${locationId}&status=APPROVED`)
      const data = await res.json()
      if (data.success) setTemplates(data.templates || [])
    } catch (err) {
      console.error('Failed to fetch templates:', err)
    }
  }, [locationId])

  // Initial load + 60s heartbeat (a backstop for missed realtime events).
  useEffect(() => {
    fetchConversations()
    fetchTemplates()
    pollRef.current = setInterval(fetchConversations, 60000)
    return () => clearInterval(pollRef.current)
  }, [locationId, fetchConversations, fetchTemplates])

  // WAHOMESTUDIO.1 (R5) — inside a thread, ask for templates by conversation:
  // the thread's own studio's (a thread at another studio than the active one
  // lists its studio's). A separate effect keyed on the thread id, NOT a change
  // to fetchTemplates' deps: its identity must stay put or every thread click
  // would re-run the initial-load effect (fetchConversations + the 60s poll).
  // With no thread open the location list above stays as it is.
  const threadTemplatesRef = useRef(false)
  const openThreadId = conversation?.id || null
  useEffect(() => {
    if (!openThreadId) {
      // Back to no thread: restore the location list if a thread's replaced it.
      if (threadTemplatesRef.current) {
        threadTemplatesRef.current = false
        fetchTemplates()
      }
      return
    }
    let stale = false
    ;(async () => {
      try {
        const res = await fetch(`/api/whatsapp/templates?conversation_id=${openThreadId}&status=APPROVED`)
        const data = await res.json()
        // The thread changed while this was in flight: drop the answer.
        if (stale) return
        if (data.success) {
          threadTemplatesRef.current = true
          setTemplates(data.templates || [])
        }
      } catch (err) {
        if (!stale) console.error('Failed to fetch thread templates:', err)
      }
    })()
    return () => { stale = true }
  }, [openThreadId, fetchTemplates])

  // Realtime subscription — push updates instead of polling. RLS scopes
  // events to rows the user can read, so the per-location filter is
  // already enforced server-side. We listen on:
  //   - whatsapp_conversations: new conversations + assignment / status
  //     changes for the conversation list (left panel).
  //   - whatsapp_messages: new inbound + outbound messages. If the
  //     event belongs to the open conversation, refresh its message
  //     list; in either case refresh the conversation list so unread
  //     counts and last-message previews update.
  useEffect(() => {
    if (!locationId) return
    const supabase = createBrowserClient()
    // WAINBOXLOOP.1 — one inbound message updates its conversation row
    // several times in a row; coalesce a burst into one list reload instead
    // of one reload per change (audit 2026-11-15, item 7).
    let listTimer = null
    const reloadList = () => {
      if (listTimer) clearTimeout(listTimer)
      listTimer = setTimeout(() => { listTimer = null; fetchConversations() }, LIST_RELOAD_DEBOUNCE_MS)
    }
    const channel = supabase
      .channel(`wa-inbox-${locationId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'whatsapp_conversations', filter: `location_id=eq.${locationId}` },
        () => { reloadList() }
      )
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'whatsapp_messages' },
        (payload) => {
          reloadList()
          const convId = payload?.new?.conversation_id
          if (convId && convId === selectedIdRef.current) {
            fetchMessages(convId)
          }
        }
      )
      // VOICENOTE.1 — a voice note's transcript lands by UPDATE after the
      // INSERT: refresh the open thread past its unchanged signature.
      .on(
        'postgres_changes',
        VOICE_TRANSCRIPT_SUBSCRIPTION,
        (payload) => handleVoiceTranscriptUpdate(payload, {
          selectedId: selectedIdRef.current,
          forceRefetch: (convId) => { threadSigRef.current = ''; fetchMessages(convId) },
        })
      )
      // INBOX-APPROVALS.7 — refresh approval cards live (mig 363 publishes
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
    return () => {
      if (listTimer) clearTimeout(listTimer)
      supabase.removeChannel(channel)
    }
  }, [locationId, fetchConversations])

  // Load messages when conversation selected. Also mirror selectedId
  // into the ref so the realtime handler can branch on the currently
  // open conversation without re-subscribing every time the user
  // clicks a different thread.
  useEffect(() => {
    selectedIdRef.current = selectedId
    setApprovals([])
    setMoveTargets(null)
    threadSigRef.current = ''   // force a fresh load when switching threads
    if (selectedId) {
      fetchMessages(selectedId)
      fetchApprovals(selectedId)
      setShowAddContact(false)
      setShowMoreMenu(false)
      setShowControls(false)
      setShowComposerMenu(false)
      setShowCardSetPicker(false)
      setShowAttachment(false)
      // INBOX-REDESIGN.3.3 — the template picker now renders inside the
      // OPEN-window composer too (shared showTemplatePicker || selectedTemplate
      // condition), so leftover template state from a previous conversation
      // must not survive a thread switch — it would carry the wrong
      // contact's personalization into a send on the new thread.
      setShowTemplatePicker(false)
      setSelectedTemplate(null)
      setTemplateVars({})
      setTemplateSearch('')
    }
  }, [selectedId])

  // Safety-net poll for the OPEN thread. Realtime pushes new messages
  // instantly when connected; if the socket drops the thread would
  // otherwise only refresh on re-select. Mirrors the 60s list poll; 10s
  // here, skipped when the tab is hidden, and a no-op (signature guard in
  // fetchMessages) when nothing changed.
  useEffect(() => {
    if (!selectedId) return
    const check = () => {
      if (document.visibilityState === 'visible') fetchMessages(selectedId)
    }
    const t = setInterval(check, 10000)
    // LIVECHAT.1 — coming back to the tab catches up at once.
    document.addEventListener('visibilitychange', check)
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', check) }
  }, [selectedId])

  // Embedded mode — the unified inbox owns the queue; follow its selection.
  useEffect(() => {
    if (embedded) setSelectedId(initialConversationId || null)
  }, [embedded, initialConversationId])

  // Scroll to bottom on new messages (not when a delivery tick changes)
  const lastMessageId = messages[messages.length - 1]?.id
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [lastMessageId])

  // C4 — lazy card-set fetch: the first time a conversation with an open
  // 24h window renders, load the location's card sets once and cache them
  // for the session. [] (loaded-but-empty or fetch failure) hides the
  // composer control entirely.
  useEffect(() => {
    if (cardSets !== null || !locationId) return
    if (!(conversation?.window_expires_at && new Date(conversation.window_expires_at) > new Date())) return
    let cancelled = false
    fetch(`/api/whatsapp/card-sets?location_id=${locationId}`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled) setCardSets(j.success ? (j.sets || []) : []) })
      .catch(() => { if (!cancelled) setCardSets([]) })
    return () => { cancelled = true }
  }, [cardSets, locationId, conversation])

  async function fetchMessages(convId) {
    const isNewest = startThreadLoad()
    try {
      const res = await fetch(`/api/whatsapp/conversations/${convId}`)
      const data = await res.json()
      // A closed (e.g. moved) or switched thread must not repopulate the pane.
      if (convId !== selectedIdRef.current) return
      if (data.success) {
        // Two loads can finish out of order: the older must not hide a message.
        if (!isNewest()) return
        const msgs = data.messages || []
        const sig = chatSignature(msgs)
        if (sig === threadSigRef.current) return
        threadSigRef.current = sig
        setConversation(data.conversation)
        setMessages(msgs)
        setFlowAvailable(Boolean(data.flow_available))
        setCanUseWebControls(data.canUseWebControls === true)

        // Pre-fill add contact form with WA profile name
        if (!data.conversation.contact_id && data.conversation.wa_profile_name) {
          const profileName = data.conversation.wa_profile_name
          setAddContactForm(prev => ({
            ...prev,
            name: profileName,
            first_name: profileName.split(' ')[0] || '',
          }))
        }
      }
    } catch (err) {
      console.error('Failed to fetch messages:', err)
    }
  }

  // INBOX-APPROVALS.7 — approval requests tied to this conversation, for
  // the inline cards in the timeline. Never errors for a valid session
  // (returns { success:true, requests:[] } for foreign/unknown ids), so
  // failure here just means the cards silently don't render.
  async function fetchApprovals(convId) {
    try {
      const res = await fetch(`/api/agent/membership-requests?conversation_id=${convId}`)
      const data = await res.json()
      if (data.success) setApprovals(data.requests || [])
    } catch {
      /* non-fatal — cards just don't render */
    }
  }

  async function handleSend() {
    if (!newMessage.trim() || !selectedId) return

    setSending(true)
    try {
      const res = await fetch(`/api/whatsapp/conversations/${selectedId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: 'text',
          text: newMessage,
          sent_by: userId,
        }),
      })

      const data = await res.json()

      if (data.success) {
        setNewMessage('')
        // WATPLSEND.1 — sent, but the thread row or the conversation update failed.
        if (data.warnings?.length) toast.error(data.warnings.join(' '))
        await fetchMessages(selectedId)
        await fetchApprovals(selectedId)
        await fetchConversations()
      } else if (data.window_expired) {
        toast.error('The 24-hour messaging window has expired. You can only send approved template messages now.')
      } else {
        toast.error(data.error || 'Failed to send message')
      }
    } catch {
      toast.error('Failed to send message')
    } finally {
      setSending(false)
    }
  }

  async function handleAddContact() {
    if (!addContactForm.name.trim()) return

    setAddingContact(true)
    setAddContactError(null)
    try {
      const res = await fetch(`/api/whatsapp/conversations/${selectedId}/add-contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(addContactPayload(addContactForm)),
      })

      const data = await res.json().catch(() => ({}))
      if (res.ok && data.success) {
        setShowAddContact(false)
        await fetchMessages(selectedId)
        await fetchApprovals(selectedId)
        await fetchConversations()
      } else {
        // ADDCONTACTBLANK.1 — shown in the form, not a browser dialog.
        setAddContactError(addContactErrorText(data))
      }
    } catch {
      setAddContactError(addContactErrorText(null))
    } finally {
      setAddingContact(false)
    }
  }

  // WATPLSEND.1 — the same rules the phone uses (shared/wa-template-send.js):
  // a template the send route would refuse cannot be picked, and {{1}} starts
  // as the contact's first name (editable).
  function selectTemplate(template) {
    if (templateSendBlock(template)) return
    setSelectedTemplate(template)
    setTemplateVars(initialTemplateValues(template, conversation?.contacts?.first_name))
  }

  async function handleSendTemplate() {
    if (!selectedTemplate || !selectedId || sendingTplRef.current) return
    // One value per DISTINCT {{n}}, in number order (what Meta expects), the
    // row's own language, and never a blank: buildTemplateSend refuses to build
    // until every slot is filled, and the button stays disabled until then.
    const built = buildTemplateSend(selectedTemplate, templateVars)
    if (!built.ok) return

    sendingTplRef.current = true
    setSendingTemplate(true)
    try {
      const res = await fetch(`/api/whatsapp/conversations/${selectedId}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(built.payload),
      })

      const data = await res.json()
      if (data.success) {
        setShowTemplatePicker(false)
        setSelectedTemplate(null)
        setTemplateVars({})
        if (data.warnings?.length) toast.error(data.warnings.join(' '))
        await fetchMessages(selectedId)
        await fetchApprovals(selectedId)
        await fetchConversations()
      } else {
        toast.error(data.error || 'Failed to send template')
      }
    } catch {
      toast.error('Failed to send template')
    } finally {
      sendingTplRef.current = false
      setSendingTemplate(false)
    }
  }

  // C4 — send the selected card set as an in-session media carousel; the
  // route logs the thread row, so on success just clear + refresh.
  async function handleSendCardSet() {
    if (!selectedCardSetId || !selectedId) return
    setSendingCardSet(true)
    try {
      const res = await fetch(`/api/whatsapp/conversations/${selectedId}/send-carousel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ card_set_id: selectedCardSetId }),
      })
      const data = await res.json()
      if (data.success) {
        setSelectedCardSetId('')
        await fetchMessages(selectedId)
        await fetchApprovals(selectedId)
        await fetchConversations()
      } else {
        toast.error(data.error || 'Failed to send card set')
      }
    } catch {
      toast.error('Failed to send card set')
    } finally {
      setSendingCardSet(false)
    }
  }

  // FLOW-SEND — send the location's booking Flow as an in-session flow
  // message; the route logs the thread row, so on success just refresh.
  async function handleSendFlow() {
    if (!selectedId || sendingFlow) return
    setSendingFlow(true)
    try {
      const res = await fetch(`/api/whatsapp/conversations/${selectedId}/send-flow`, { method: 'POST' })
      const data = await res.json()
      if (data.success) {
        // FLOWTOKENDEDUP.1 — sent, but the thread row could not be saved.
        if (data.warnings?.length) toast.error(data.warnings.join(' '))
        await fetchMessages(selectedId)
        await fetchApprovals(selectedId)
        await fetchConversations()
      } else {
        toast.error(data.error || 'Failed to send booking Flow')
      }
    } catch {
      toast.error('Failed to send booking Flow')
    } finally {
      setSendingFlow(false)
    }
  }

  const windowOpen = conversation?.window_expires_at && new Date(conversation.window_expires_at) > new Date()
  const windowExpiry = conversation?.window_expires_at
    ? new Date(conversation.window_expires_at).toLocaleString('en-IE', { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' })
    : null
  const isUnknown = conversation && !conversation.contact_id
  const headerName = conversation?.contacts?.name || conversation?.wa_profile_name || conversation?.wa_phone || ''

  // One list and one send step for both composer states (window open or closed).
  const templateListJsx = (
    <WATemplateList
      templates={templates}
      search={templateSearch}
      onSearch={setTemplateSearch}
      onSelect={selectTemplate}
      onClose={() => { setShowTemplatePicker(false); setTemplateSearch('') }}
    />
  )
  const templateSendJsx = selectedTemplate ? (
    <WATemplateSend
      selectedTemplate={selectedTemplate}
      templateVars={templateVars}
      onVarsChange={setTemplateVars}
      onChangeTemplate={() => { setSelectedTemplate(null); setShowTemplatePicker(true) }}
      onSend={handleSendTemplate}
      sending={sendingTemplate}
    />
  ) : null

  const question = asking && questionFor(asking)
  function answerYes() {
    const { kind, conv, target } = asking
    setAsking(null)
    if (kind === 'move') moveTo(conv, target)
    else toggleBlocked(conv)
  }

  return (
    <div className={`flex ${embedded ? 'h-full' : 'h-screen'}`}>
      {/* Not in embedded mode: the unified queue replaces it. */}
      {!embedded && (
        <ChatList
          title="WhatsApp"
          backHref="/communications"
          conversations={conversations}
          visibleConversations={visibleConversations}
          needsReply={needsReply}
          selectedId={selectedId}
          onSelect={setSelectedId}
          queueFilter={queueFilter}
          onQueueFilter={setQueueFilter}
          loading={loading}
          onRefresh={fetchConversations}
          nameOf={getDisplayName}
          rowTag={conv => !conv.contact_id && !conv.contacts && <Tag tone="apricot" className="mt-1.5">Not in contacts</Tag>}
          emptyHint="Messages will appear when contacts message you on WhatsApp"
        />
      )}

      {/* min-w-0 lets this pane shrink below its content's own width, so the
          header controls cannot push it under the person's details. */}
      <div className="flex min-w-0 flex-1 flex-col">
        {!selectedId ? (
          <div className="grid flex-1 place-items-center">
            <EmptyState icon={<MessageCircle className="h-6 w-6" aria-hidden="true" />} title="No conversation open" description="Pick one on the left to read it and reply." />
          </div>
        ) : (
          <>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-un1t-border px-4 py-3 md:px-6 md:py-4">
              <div className="flex items-center gap-3 min-w-0 flex-1 basis-48">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <h2 className="truncate min-w-0 max-w-full text-lg font-bold leading-tight md:text-xl">
                      {headerName}
                    </h2>
                    {isUnknown && <Tag tone="apricot">Not in contacts</Tag>}
                    {conversation?.contacts?.pipeline_stage_slug && (
                      <Tag>{stageWords(conversation.contacts.pipeline_stage_slug)}</Tag>
                    )}
                  </div>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-sm text-un1t-subtle">
                    <span>{CHANNELS.wa.name}</span>
                    {conversation?.wa_phone && <><Dot /><span>{conversation.wa_phone}</span></>}
                    <Dot />
                    <span
                      className={windowOpen ? '' : 'font-semibold text-tone-apricot-ink'}
                      title={windowOpen ? `Window open until ${windowExpiry}` : 'Window closed: templates only'}
                    >
                      {windowOpen ? 'Window open' : 'Window closed'}
                    </span>
                    {studioNote(conversation?.studio_resolution) && <><Dot /><span>{studioNote(conversation.studio_resolution)}</span></>}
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
                {/* INBOXASSIGN.1 — who owns this thread. */}
                {conversation && (
                  <AssignControl channel="whatsapp" conversationId={conversation.id} assignedTo={conversation.assigned_to || null} className={ASSIGN} />
                )}
                {conversation && canUseWebControls && (
                  <HandledByControl
                    channel="wa"
                    conversation={conversation}
                    onChanged={() => { threadSigRef.current = ''; fetchMessages(selectedId) }}
                  />
                )}
                {conversation && (
                  <MiaDecisionTrace conversationId={conversation.id} />
                )}
                <div className="flex shrink-0 items-center gap-2">
                  {/* INBOXFOLLOW.2 — snooze until a time; a snoozed thread waits. */}
                  {conversation && !conversation.resolved_at && (
                    <SnoozeControl
                      channel="wa"
                      conversation={conversation}
                      zone={timezone}
                      onChanged={() => { threadSigRef.current = ''; fetchMessages(selectedId); fetchConversations(); onThreadChanged?.() }}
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
                {conversation && (
                  <div className="relative">
                    <button
                      ref={moreButtonRef}
                      type="button"
                      onClick={() => {
                        const opening = !showMoreMenu
                        setShowMoreMenu(opening)
                        if (opening && moveTargets === null) loadMoveTargets(conversation)
                      }}
                      className={buttonClasses({ variant: 'secondary', size: 'icon', className: ICON_BUTTON })}
                      aria-haspopup="menu"
                      aria-expanded={showMoreMenu}
                      aria-label="More actions"
                      title="More actions"
                    >
                      <MoreHorizontal size={18} aria-hidden="true" />
                    </button>
                    {showMoreMenu && (
                      <div ref={moreMenuRef} role="menu" className={`${MENU} ${POPOVER}`}>
                        {(moveTargets || []).map((t) => (
                          // WAMOVENUMBER.1 — a studio with no WhatsApp number
                          // switched on could not answer the thread: shown,
                          // disabled, saying why (the route would 409).
                          <button
                            key={t.id}
                            type="button"
                            role="menuitem"
                            disabled={t.whatsapp === false}
                            title={t.whatsapp === false ? `${t.name} has no WhatsApp number switched on, so it could not answer this conversation.` : undefined}
                            onClick={() => { setShowMoreMenu(false); setAsking({ kind: 'move', conv: conversation, target: t }) }}
                            className={MENU_ITEM}
                          >
                            <span>
                              Move to {t.name}
                              {t.whatsapp === false && <span className="block text-xs">No WhatsApp number switched on</span>}
                            </span>
                          </button>
                        ))}
                        {isUnknown ? (canUseWebControls && (
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => { setShowMoreMenu(false); setShowControls(false); setAddContactError(null); setShowAddContact(!showAddContact) }}
                            className={MENU_ITEM}
                          >
                            <UserPlus size={16} aria-hidden="true" />
                            Add to Contacts
                          </button>
                        )) : conversation?.contacts?.id && (
                          <Link
                            href={`/contacts/${conversation.contacts.id}`}
                            role="menuitem"
                            onClick={() => setShowMoreMenu(false)}
                            className={MENU_ITEM}
                          >
                            <UserCheck size={16} aria-hidden="true" />
                            View contact
                          </Link>
                        )}
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => { setShowMoreMenu(false); setAsking({ kind: 'block', conv: conversation }) }}
                          title={conversation.is_blocked ? 'Unblock this sender' : 'Block this sender (spam/abuse)'}
                          className={`${MENU_ITEM} !text-un1t-danger`}
                        >
                          <Ban size={16} aria-hidden="true" />
                          {conversation.is_blocked ? 'Blocked: unblock' : 'Block'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* UIX-P1 — STOP flipped wa_status to opted_out; marketing sends are
                blocked elsewhere, this tells staff only service replies belong here. */}
            {conversation?.contacts?.wa_status === 'opted_out' && (
              <div className="shrink-0 bg-tone-apricot px-4 py-2 text-sm text-tone-apricot-ink md:px-6">
                This contact replied STOP: unsubscribed from WhatsApp marketing. Service replies only.
              </div>
            )}

            {showAddContact && isUnknown && canUseWebControls && (
              <WAAddContactForm
                form={addContactForm}
                onChange={setAddContactForm}
                onSubmit={handleAddContact}
                onClose={() => setShowAddContact(false)}
                saving={addingContact}
                error={addContactError}
              />
            )}

            {/* Messages */}
            <div className="flex-1 space-y-2.5 overflow-auto px-4 py-5 md:px-6">
              {mergeTimeline(messages, approvals).map(item => {
                if (item.kind === 'approval') {
                  return (
                    <ApprovalActionCard
                      key={item.key}
                      request={item.request}
                      contactId={conversation?.contact_id || null}
                      locationId={locationId}
                      timezone={timezone}
                      contactFirstName={conversation?.contacts?.first_name || conversation?.wa_profile_name?.split(' ')[0] || null}
                      onDecided={updated => setApprovals(prev => prev.map(r => (r.id === updated.id ? updated : r)))}
                      onPrefillComposer={text => setNewMessage(text)}
                      onOpenBookTab={onOpenBookTab}
                    />
                  )
                }
                const msg = item.message
                return <WAMessageBubble key={item.key} msg={msg} onReact={reactToMessage} reacting={reactingId === msg.id} />
              })}
              <div ref={messagesEndRef} />
            </div>

            {/* Message input / Template picker */}
            <div className="shrink-0 px-3 pb-3 md:px-6 md:pb-5">
              {windowOpen ? (
                showTemplatePicker || selectedTemplate ? (
                  /* INBOX-REDESIGN.3.2 — Template opened from the "+" menu
                     below while the window is open. Same list/preview UI as
                     the window-closed path (shared consts above so the two
                     states can never drift apart). */
                  <div>
                    {showTemplatePicker && !selectedTemplate && templateListJsx}
                    {templateSendJsx}
                  </div>
                ) : (
                  /* Normal text input when window is open */
                  <div>
                    <WAComposer
                      value={newMessage}
                      onChange={setNewMessage}
                      onSend={handleSend}
                      sending={sending}
                      open={showComposerMenu}
                      setOpen={setShowComposerMenu}
                      onTemplate={() => setShowTemplatePicker(true)}
                      onAttachment={() => setShowAttachment(true)}
                      canCardSet={Array.isArray(cardSets) && cardSets.length > 0}
                      onCardSet={() => setShowCardSetPicker(true)}
                      canFlow={flowAvailable && !!conversation?.contact_id}
                      onFlow={handleSendFlow}
                      sendingFlow={sendingFlow}
                    />
                    {showAttachment && (
                      <WAAttachmentComposer
                        key={selectedId}
                        conversationId={selectedId}
                        windowExpiry={windowExpiry}
                        onClose={() => setShowAttachment(false)}
                        onSent={async (warnings) => {
                          if (!warnings?.length) setShowAttachment(false)
                          await fetchMessages(selectedId)
                          await fetchConversations()
                        }}
                      />
                    )}
                    {/* C4 — send a curated card set as a media carousel;
                        revealed on demand from the "+" menu above instead of
                        always-visible (dismiss via the X). */}
                    {showCardSetPicker && Array.isArray(cardSets) && cardSets.length > 0 && (
                      <WACardSetRow
                        cardSets={cardSets}
                        selectedId={selectedCardSetId}
                        onSelect={setSelectedCardSetId}
                        sending={sendingCardSet}
                        onSend={handleSendCardSet}
                        onClose={() => setShowCardSetPicker(false)}
                      />
                    )}
                  </div>
                )
              ) : (
                /* Template picker when window is closed — the only send
                   route in this state; unchanged (same shared list/preview
                   consts as the open-window "+" menu path above). */
                <div>
                  {!showTemplatePicker && !selectedTemplate && (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-[14px] bg-un1t-control p-4">
                      <p className="min-w-0 flex-1 basis-60 text-sm text-un1t-text">
                        The 24h window is closed. Send a template message to start the conversation.
                      </p>
                      <Button type="button" size="sm" icon={LayoutTemplate} onClick={() => setShowTemplatePicker(true)} className={TOUCH}>
                        Choose template
                      </Button>
                    </div>
                  )}

                  {showTemplatePicker && !selectedTemplate && templateListJsx}
                  {templateSendJsx}
                </div>
              )}
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        open={!!asking}
        title={question?.title}
        confirmLabel={question?.label || 'Continue'}
        danger={!!question?.danger}
        onConfirm={answerYes}
        onClose={() => setAsking(null)}
        restoreFocusRef={moreButtonRef}
      >
        {question?.body}
      </ConfirmDialog>
    </div>
  )
}
