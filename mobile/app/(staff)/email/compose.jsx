// MOBILE-MAIL-COMPOSE.1 — the compose sheet (approved mockup §05). The phone
// has never been able to START an email; this is a full sheet pushed from the
// Mail tab's FAB: From is the studio account picker (default = the location's
// default mailbox), To autocompletes against the CRM's own contacts (tagged
// MEMBER/LEAD) alongside free-typed addresses, and sending files it as a
// conversation like any other — POST /api/email/mail/compose via
// composeEmail(), which sends FIRST server-side, so a failed send writes
// nothing and the draft stays on this screen.
//
// THIN BY CONTRACT. Every branchable decision — pill state, validation,
// attachment size maths, refusal wording — lives in lib/mail-compose.js,
// where it is tested and mutation-tested; this file renders those decisions
// and owns nothing but React state and the wire calls.
//
// SERVER REFUSALS RENDER INLINE, DRAFT INTACT. The 25-recipient cap and the
// cross-list dedupe are the route's (deliberately not re-implemented — two
// caps drift); a refusal, including the "sent but could not be filed — do not
// resend" 500, renders as the red panel above the dock with every field
// untouched. A failed send must not cost the operator the email.
//
// MAIL-ALLLOC.1 — THE GROUPED FROM PICKER. A caller with 2+ readable studios
// gets the From options grouped by studio name (locked design); sending is
// unchanged (compose already takes mailbox_id, and the sign/send calls carry
// the CHOSEN MAILBOX'S OWN location as their header — mailboxLocationId).
// THE DATA CHOICE, documented per contract: the studio set arrives as the
// `locs` route param the Mail tab's FAB hands over (mail-digest.js
// buildScopeParams), and this sheet then fetches each studio's own listMail
// mailboxes in ONE parallel round — no digest call from compose, and the
// mailbox set is exactly what each scoped inbox would show. A deep link with
// no/broken params stays today's single-location sheet, byte-for-byte.
//
// ATTACHMENTS mirror the web picker's shape (AttachmentPicker.jsx): each file
// uploads the moment it is chosen — the waiting happens while they type, and
// Send can be honestly disabled while anything is still moving — via
// signOutboundAttachment() + uploadSignedAttachment() (lib/email-api.js), so
// the bytes go straight to Storage and never through a Vercel body limit. An
// oversize file is a RED CHIP naming the 7 MiB ceiling, not a failed send
// (mockup §05 note 4). Removing a chip only forgets it here: mobile has no
// discard helper, and the residue is one unmetered draft object under
// outbound/ — quota is charged only when a message row is filed (the web
// picker documents the same accepted race).

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  View, ScrollView, Pressable, ActivityIndicator,
  Alert, KeyboardAvoidingView, Platform, Modal,
} from 'react-native'
import { Text, TextInput } from '../../../components/ui/Text'
import { router, Stack, useLocalSearchParams } from 'expo-router'
import { Ionicons } from '@expo/vector-icons'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import { useAuth } from '../../../lib/auth-context'
import { canMobile } from '../../../lib/permissions'
import {
  listMail, composeEmail, signOutboundAttachment, uploadSignedAttachment,
} from '../../../lib/email-api'
import { searchContacts, contactDisplayName } from '../../../lib/contacts-api'
import {
  addRecipients, addContactPill, removePill, popPill, pillInitials, contactTag,
  filterContactSuggestions, shouldSearchContacts,
  classifyPickedFiles, attachmentBudget, readyAttachmentRefs,
  composeSendState, sendFailureMessage, defaultMailboxId, mailboxDisplay,
  composeIsDirty, composeCloseAction,
  groupMailboxesByLocation, groupedDefaultMailboxId, mailboxLocationId,
} from '../../../lib/mail-compose'
import { ALL_SCOPE, parseLocationsParam } from '../../../lib/mail-digest'
import { formatAttachmentSize } from '../../../lib/mail-conversations'
import Tag from '../../../components/ui/Tag'
import { colors } from '../../../lib/colors'

// How long a keystroke rests before the directory is asked. Matches the feel
// of the search screen's debounce without importing its state machine — this
// field autocompletes, it does not search mail.
const SUGGEST_DEBOUNCE_MS = 250

/** The Member/Lead tag on a suggestion row. */
function tagChip(contact) {
  return contactTag(contact) === 'member'
    ? { label: 'Member', tone: 'mint' }
    : { label: 'Lead', tone: 'plum' }
}

export default function ComposeEmail() {
  const { profile, activeLocation } = useAuth()
  const insets = useSafeAreaInsets()
  const locationId = activeLocation?.id

  // Audit C1 — same re-check as the Mail tab and search. Without it, a
  // stale deep link (or a revoked key) landed on a live form whose contact
  // autocomplete still answered — searchContacts is gated by location
  // membership, not by the email key, so this screen's gate is the only
  // thing keeping the member directory behind the permission it belongs to.
  const canEmail = canMobile(profile, 'email_inbox', activeLocation)

  // From — the caller's visible mailboxes, off the same list call as the
  // inbox. A caller with none gets the honest refusal below, not a form that
  // 404s on send.
  const [mailboxes, setMailboxes] = useState([])
  const [mailboxId, setMailboxId] = useState(null)
  const [mailboxesLoading, setMailboxesLoading] = useState(true)
  const [mailboxesError, setMailboxesError] = useState(null)
  // Audit M5 — a partial From list (one studio's fetch failed) says so.
  const [mailboxesNotice, setMailboxesNotice] = useState(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  // MAIL-ALLLOC.1 — non-null only when 2+ studios each brought a sendable
  // account: the picker then renders group headers. `mailboxes` stays the
  // flat list (each entry location-stamped) so everything reading it —
  // defaults, the From row, the attachment gate — works unchanged.
  const [mailboxGroups, setMailboxGroups] = useState(null)

  // The studio set the Mail tab handed over (see the file header for the
  // data choice). Memoised on the raw string so the fetch effect sees a
  // stable value.
  const routeParams = useLocalSearchParams()
  const locsRaw = typeof routeParams?.locs === 'string' ? routeParams.locs : ''
  const scopeRaw = typeof routeParams?.scope === 'string' ? routeParams.scope : ''
  const paramLocations = useMemo(() => parseLocationsParam(locsRaw), [locsRaw])
  const multiStudio = (paramLocations || []).length >= 2
  // The default From follows the Mail tab's scope: a scoped studio's default
  // account when scoped, the active location's otherwise (mockup §02 note 2).
  const preferredLocationId = scopeRaw && scopeRaw !== ALL_SCOPE ? scopeRaw : locationId

  // To — pills + the text being typed after them.
  const [pills, setPills] = useState([])
  const [pending, setPending] = useState('')
  const [inputError, setInputError] = useState(null)
  const [suggestions, setSuggestions] = useState([])

  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')

  // Attachments — entries shaped by classifyPickedFiles; `ref` is filled by
  // the upload flow and is what the compose body carries.
  const [files, setFiles] = useState([])
  const nextFileIndex = useRef(0)

  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)
  const [sent, setSent] = useState(false)

  const toInputRef = useRef(null)
  // Suggestion requests can resolve out of order — only the newest may paint.
  const suggestSeq = useRef(0)

  useEffect(() => {
    if (!canEmail) return
    let alive = true
    setMailboxesLoading(true)

    // MAIL-ALLLOC.1 — multi-studio: one parallel round of the SAME list call
    // per studio the Mail tab named, then group. A studio whose fetch failed
    // is dropped from the picker (a From list must never invent accounts) —
    // only every studio failing is a load error.
    if (multiStudio) {
      Promise.all(paramLocations.map(l =>
        listMail(l.id)
          .then(res => ({
            locationId: l.id,
            name: l.name,
            mailboxes: res.success ? res.mailboxes || [] : [],
            failed: !res.success,
          }))
          .catch(() => ({ locationId: l.id, name: l.name, mailboxes: [], failed: true }))
      )).then(perLocation => {
        if (!alive) return
        setMailboxesLoading(false)
        const groupedBoxes = groupMailboxesByLocation(perLocation)
        if (groupedBoxes.flat.length === 0 && groupedBoxes.anyFailed) {
          setMailboxesError('Could not load your email accounts.')
          return
        }
        setMailboxesError(null)
        // Audit M5 — one studio's mailbox fetch failing must not silently
        // shorten the From list; the picker says a studio is missing.
        setMailboxesNotice(groupedBoxes.anyFailed
          ? 'Some studios\u2019 accounts couldn\u2019t be loaded \u2014 their addresses are missing from this list.'
          : null)
        setMailboxes(groupedBoxes.flat)
        setMailboxGroups(groupedBoxes.multi ? groupedBoxes.groups : null)
        setMailboxId(prev => (groupedBoxes.multi
          ? groupedDefaultMailboxId(groupedBoxes.groups, { preferredLocationId, initialId: prev })
          : defaultMailboxId(groupedBoxes.flat, prev)))
      })
      return () => { alive = false }
    }

    if (!locationId) return () => { alive = false }
    listMail(locationId).then(res => {
      if (!alive) return
      setMailboxesLoading(false)
      if (!res.success) {
        setMailboxesError(res.error || 'Could not load your email accounts.')
        return
      }
      setMailboxesError(null)
      const boxes = res.mailboxes || []
      setMailboxes(boxes)
      setMailboxGroups(null)
      setMailboxId(prev => defaultMailboxId(boxes, prev))
    })
    return () => { alive = false }
  }, [locationId, canEmail, multiStudio, paramLocations, preferredLocationId])

  // Contact autocomplete — debounced, stale responses dropped. Filtering
  // against the current pills happens at render time so a just-added pill
  // vanishes from the list without another round trip.
  useEffect(() => {
    if (!locationId || !canEmail || !shouldSearchContacts(pending)) {
      setSuggestions([])
      return
    }
    const seq = ++suggestSeq.current
    const timer = setTimeout(() => {
      searchContacts({ locationId, query: pending.trim(), limit: 10 }).then(res => {
        if (suggestSeq.current !== seq) return
        setSuggestions(res.success ? res.data : [])
      })
    }, SUGGEST_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [pending, locationId, canEmail])

  const visibleSuggestions = filterContactSuggestions(suggestions, { pills })

  // ── Recipient input ─────────────────────────────────────────────────
  // Commit turns whatever is typed into pills; invalid tokens are SHOWN, never
  // silently dropped (mail-compose.addRecipients).
  const commitPending = useCallback((value) => {
    const { pills: next, invalid } = addRecipients(pills, value)
    setPills(next)
    setPending('')
    setInputError(invalid.length ? `Not a valid email address: ${invalid.join(', ')}` : null)
    return invalid.length === 0
  }, [pills])

  function onPendingChange(value) {
    setInputError(null)
    // A trailing comma/semicolon is the "make it a pill" gesture — NOT a
    // space (audit F3): "john s…" is how an operator reaches the contact
    // suggestions for a two-word name, and committing on space turned every
    // such search into "Not a valid email address: john" with the input
    // wiped. Web's RecipientEditor draws the same line (Enter/comma/semicolon
    // commit; whitespace only splits PASTES — addRecipients still handles
    // that, since a paste lands here as one multi-token value).
    if (/[,;]$/.test(value)) {
      commitPending(value)
      return
    }
    setPending(value)
  }

  function onPendingKeyPress({ nativeEvent }) {
    if (nativeEvent.key === 'Backspace' && pending === '') {
      const { pills: next, removed } = popPill(pills)
      if (removed) {
        setPills(next)
        // The popped address drops back into the input for editing.
        setPending(removed.address)
      }
    }
  }

  function pickSuggestion(contact) {
    const { pills: next, error: pillError } = addContactPill(pills, contact)
    setPills(next)
    setPending('')
    setSuggestions([])
    setInputError(pillError)
    toInputRef.current?.focus()
  }

  // ── Attachments ─────────────────────────────────────────────────────
  const patchFile = useCallback((key, patch) => {
    // Always the updater form — uploads finish out of order, and a stale
    // snapshot would drop whichever chip resolved second (the web picker's
    // own rule).
    setFiles(prev => prev.map(f => (f.key === key ? { ...f, ...patch } : f)))
  }, [])

  const uploadEntry = useCallback(async (entry, forMailboxId) => {
    // MAIL-ALLLOC.1 — the sign authorises against the mailbox, so the
    // location header must be the MAILBOX'S OWN studio (stamped on the flat
    // list in multi-studio mode; null → today's single-location fallback).
    const signLocationId = mailboxLocationId(mailboxes, forMailboxId) || locationId
    try {
      const signed = await signOutboundAttachment({
        filename: entry.filename,
        size: entry.size,
        mime: entry.mime,
        mailboxId: forMailboxId,
        locationId: signLocationId,
      })
      if (!signed.success) {
        patchFile(entry.key, { status: 'failed', error: signed.error || 'Could not start that upload.' })
        return
      }
      // A's actual shapes (integration fix over the pre-landing assumption):
      // sign → { success, path, token, draft }; upload takes the WHOLE signed
      // result and answers { success, draft } — the draft ref the compose
      // body carries. This screen never reshapes it (see readyAttachmentRefs).
      const up = await uploadSignedAttachment(signed, entry.uri)
      if (!up.success) {
        patchFile(entry.key, { status: 'failed', error: up.error || 'Upload failed. Check your connection.' })
        return
      }
      patchFile(entry.key, { status: 'ready', ref: up.draft, error: null })
    } catch {
      patchFile(entry.key, { status: 'failed', error: 'Upload failed. Check your connection.' })
    }
  }, [locationId, mailboxes, patchFile])

  const [pickError, setPickError] = useState(null)

  function acceptPicked(assets) {
    const { entries, error: capError, nextIndex } = classifyPickedFiles(
      files, assets, nextFileIndex.current,
    )
    nextFileIndex.current = nextIndex
    setPickError(capError)
    if (!entries.length) return
    setFiles(prev => [...prev, ...entries])
    // Files survive a later change of From — safe, not just convenient: the
    // draft key derives from the SENDER's profile, and the send re-runs the
    // full send-as gate at the mailbox finally chosen (web ComposeForm).
    for (const entry of entries) {
      if (entry.status === 'uploading') uploadEntry(entry, mailboxId)
    }
  }

  async function pickDocuments() {
    try {
      const res = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true })
      if (res.canceled || !res.assets?.length) return
      acceptPicked(res.assets)
    } catch {
      setPickError('Could not open the file picker.')
    }
  }

  async function pickPhotos() {
    try {
      const res = await ImagePicker.launchImageLibraryAsync({ allowsMultipleSelection: true, quality: 0.8 })
      if (res.canceled || !res.assets?.length) return
      // ImagePicker names its fields differently from DocumentPicker —
      // normalise to the { uri, name, size, mimeType } shape the lib reads.
      acceptPicked(res.assets.map((a, i) => ({
        uri: a.uri,
        name: a.fileName || `photo-${nextFileIndex.current + i}.jpg`,
        size: a.fileSize,
        mimeType: a.mimeType || 'image/jpeg',
      })))
    } catch {
      setPickError('Could not open the photo library.')
    }
  }

  function addFile() {
    Alert.alert('Add a file', null, [
      { text: 'Photo library', onPress: pickPhotos },
      { text: 'Browse files', onPress: pickDocuments },
      { text: 'Cancel', style: 'cancel' },
    ])
  }

  function removeFile(entry) {
    setFiles(prev => prev.filter(f => f.key !== entry.key))
    setPickError(null)
  }

  // ── Send ────────────────────────────────────────────────────────────
  const state = composeSendState({ mailboxId, pills, subject, text, files })
  const canSend = state.canSend && !sending && !sent

  async function send() {
    // Half-typed text in the To field is committed first — tapping Send with
    // "bob@x.com" still in the input means bob, not nobody.
    let toPills = pills
    if (pending.trim()) {
      const { pills: next, invalid } = addRecipients(pills, pending)
      setPills(next)
      setPending('')
      if (invalid.length) {
        setInputError(`Not a valid email address: ${invalid.join(', ')}`)
        return
      }
      toPills = next
    }
    const check = composeSendState({ mailboxId, pills: toPills, subject, text, files })
    if (!check.canSend || sending) return

    setSending(true)
    setError(null)
    const attachments = readyAttachmentRefs(files)
    const res = await composeEmail({
      mailboxId,
      to: toPills.map(p => p.address),
      cc: [],
      bcc: [],
      subject: subject.trim(),
      text,
      attachments: attachments.length ? attachments : undefined,
      // The chosen mailbox's own studio (MAIL-ALLLOC.1) — sending is
      // otherwise unchanged: the conversation files at the mailbox's
      // location, exactly as it always has.
      locationId: mailboxLocationId(mailboxes, mailboxId) || locationId,
    })
    setSending(false)
    if (!res?.success) {
      setError(sendFailureMessage(res))
      // Audit C-1 — sent-but-unfiled: the recipient already has the mail
      // (the route sends first), so Send must die with the sentence rather
      // than invite the double-mail it warns about. The draft stays on
      // screen as the only record of what went out.
      if (res?.data?.sent === true) setSent(true)
      return
    }
    // Dismiss + toast: the overlay confirms, then the sheet leaves. The new
    // conversation is already in the inbox (the route filed it before
    // answering), so the list behind this sheet shows it on its next refresh.
    setSent(true)
    setTimeout(() => router.back(), 900)
  }

  function requestClose() {
    // One derivation (composeCloseAction) decides: mid-send blocks, a SENT
    // sheet dismisses without the confirm — during the ~900ms toast window
    // the fields still hold the email, but "Nothing has been sent" would be
    // a lie and there is nothing left to discard — and only a dirty
    // pre-send sheet gets asked.
    const action = composeCloseAction({ sending, sent, pills, pending, subject, text, files })
    if (action === 'block') return
    if (action === 'confirm') {
      Alert.alert(
        'Discard this email?',
        'Nothing has been sent, and the draft is not kept.',
        [
          { text: 'Keep writing', style: 'cancel' },
          { text: 'Discard', style: 'destructive', onPress: () => router.back() },
        ],
      )
      return
    }
    router.back()
  }

  const mailbox = mailboxes.find(m => m.id === mailboxId) || null
  const budget = attachmentBudget(files)

  if (!canEmail) {
    return (
      <View className="flex-1 bg-un1t-bg items-center justify-center px-8">
        <Stack.Screen options={{ title: 'New message' }} />
        <Ionicons name="mail-outline" size={32} color={colors.subtle} />
        <Text className="text-[15px] text-un1t-subtle mt-2 text-center">
          Mail isn’t enabled for you at this location.
        </Text>
      </View>
    )
  }

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      className="flex-1 bg-un1t-bg"
    >
      {/* The sheet's header (mockup §05): Cancel, the title, Send. */}
      <Stack.Screen
        options={{
          title: 'New message',
          presentation: 'modal',
          // Off while the "sent" message shows: that already goes back by
          // itself, and a tap here too would go back twice.
          headerLeft: () => (
            <Pressable
              onPress={requestClose}
              disabled={sending || (sent && !error)}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityState={{ disabled: sending || (sent && !error) }}
              className="min-h-[44px] justify-center"
            >
              <Text className="text-base font-medium text-un1t-accent">Cancel</Text>
            </Pressable>
          ),
          // Grey until there is something to send.
          headerRight: () => (
            <Pressable
              onPress={send}
              disabled={!canSend}
              accessibilityRole="button"
              accessibilityLabel="Send"
              accessibilityState={{ disabled: !canSend, busy: sending }}
              className={`w-[44px] h-[44px] rounded-full items-center justify-center ${
                canSend ? 'bg-un1t-accent active:bg-un1t-accent-hover' : 'bg-un1t-control'
              }`}
            >
              {sending ? (
                <ActivityIndicator color={colors.disabledText} size="small" />
              ) : (
                <Ionicons name="send" size={18} color={canSend ? colors.bg : colors.disabledText} />
              )}
            </Pressable>
          ),
        }}
      />

      <ScrollView className="flex-1" keyboardShouldPersistTaps="handled">
        {/* ── From ──────────────────────────────────────────────────── */}
        <Pressable
          onPress={() => mailboxes.length > 1 && setPickerOpen(true)}
          accessibilityRole={mailboxes.length > 1 ? 'button' : undefined}
          className="min-h-[52px] flex-row items-center px-4 py-2 border-b border-un1t-border active:bg-un1t-surface"
        >
          <Text className="text-[15px] text-un1t-subtle min-w-[64px]">From</Text>
          {mailboxesLoading ? (
            <ActivityIndicator size="small" color={colors.accent} />
          ) : (
            <>
              <Text className="text-base text-un1t-text flex-1" numberOfLines={1}>
                {mailbox ? mailboxDisplay(mailbox) : 'No email account'}
              </Text>
              {mailboxes.length > 1 ? (
                <Ionicons name="chevron-down" size={18} color={colors.subtle} />
              ) : null}
            </>
          )}
        </Pressable>
        {mailboxesError ? (
          <Text className="px-4 py-2 text-[15px] text-tone-rose-ink bg-tone-rose">{mailboxesError}</Text>
        ) : null}
        {!mailboxesError && mailboxesNotice ? (
          <Text className="px-4 py-2 text-[15px] text-tone-apricot-ink bg-tone-apricot">{mailboxesNotice}</Text>
        ) : null}
        {!mailboxesLoading && !mailboxesError && mailboxes.length === 0 ? (
          <Text className="px-4 py-3 text-[15px] text-un1t-subtle">
            This studio has no email account you can send from. An owner can add one or grant
            you access to an existing one.
          </Text>
        ) : null}

        {/* ── To: pills + free typing ───────────────────────────────── */}
        <Pressable
          onPress={() => toInputRef.current?.focus()}
          className="min-h-[52px] flex-row items-start px-4 py-1 border-b border-un1t-border"
        >
          <Text className="text-[15px] text-un1t-subtle min-w-[64px] mt-3">To</Text>
          <View className="flex-1 flex-row flex-wrap items-center">
            {pills.map(p => (
              <Pressable
                key={p.address}
                onPress={() => setPills(prev => removePill(prev, p.address))}
                accessibilityLabel={`Remove ${p.address}`}
                hitSlop={{ top: 4, bottom: 4 }}
                accessibilityRole="button"
                className="max-w-full min-h-[36px] flex-row items-center bg-un1t-control rounded-full pl-1 pr-3 py-1 mr-1.5 my-1 active:bg-un1t-control-hover"
              >
                <View className="w-7 h-7 rounded-full bg-tone-mint items-center justify-center mr-1.5">
                  <Text allowFontScaling={false} className="text-[13px] font-semibold text-tone-mint-ink">
                    {pillInitials(p.name, p.address)}
                  </Text>
                </View>
                <Text className="text-[15px] font-medium text-un1t-text" style={{ flexShrink: 1 }} numberOfLines={1}>
                  {p.name || p.address}
                </Text>
              </Pressable>
            ))}
            <TextInput
              ref={toInputRef}
              value={pending}
              onChangeText={onPendingChange}
              onKeyPress={onPendingKeyPress}
              onBlur={() => { if (pending.trim()) commitPending(pending) }}
              onSubmitEditing={() => commitPending(pending)}
              placeholder={pills.length ? '' : 'Name, or any email address'}
              placeholderTextColor={colors.subtle}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              accessibilityLabel="To"
              className="flex-1 min-w-[120px] min-h-[44px] text-base text-un1t-text py-1"
            />
          </View>
        </Pressable>
        {inputError ? (
          <Text className="px-4 py-2 text-[15px] text-tone-rose-ink bg-tone-rose">{inputError}</Text>
        ) : null}

        {/* Suggestions — the CRM's contacts answer, tagged Member or Lead,
            because knowing which you are writing to changes what you say. */}
        {visibleSuggestions.length > 0 ? (
          <View className="border-b border-un1t-border px-4 py-1">
            {visibleSuggestions.map(c => {
              const tag = tagChip(c)
              return (
                <Pressable
                  key={c.id}
                  onPress={() => pickSuggestion(c)}
                  accessibilityRole="button"
                  className="min-h-[56px] flex-row items-center py-2 active:bg-un1t-surface"
                >
                  <View className="w-9 h-9 rounded-full bg-tone-mint items-center justify-center mr-3">
                    <Text allowFontScaling={false} className="text-[13px] font-semibold text-tone-mint-ink">
                      {pillInitials(c.name, c.email)}
                    </Text>
                  </View>
                  <View className="flex-1">
                    <Text className="text-base font-medium text-un1t-text" numberOfLines={1}>
                      {contactDisplayName(c)}
                    </Text>
                    <Text className="text-[15px] text-un1t-subtle" numberOfLines={1}>{c.email}</Text>
                  </View>
                  <Tag tone={tag.tone} className="ml-2 self-center">{tag.label}</Tag>
                </Pressable>
              )
            })}
          </View>
        ) : null}

        {/* ── Subject ───────────────────────────────────────────────── */}
        <View className="min-h-[52px] flex-row items-center px-4 py-1 border-b border-un1t-border">
          <Text className="text-[15px] text-un1t-subtle min-w-[64px]">Subject</Text>
          <TextInput
            value={subject}
            onChangeText={setSubject}
            placeholder="What this is about"
            placeholderTextColor={colors.subtle}
            maxLength={200}
            accessibilityLabel="Subject"
            className="flex-1 min-h-[44px] text-base font-medium text-un1t-text py-1"
          />
        </View>

        {/* ── Body ──────────────────────────────────────────────────── */}
        <TextInput
          value={text}
          onChangeText={setText}
          multiline
          placeholder="Write the email…"
          placeholderTextColor={colors.subtle}
          maxLength={10000}
          textAlignVertical="top"
          accessibilityLabel="Message"
          className="px-4 py-3 text-base text-un1t-text min-h-[160px]"
        />
      </ScrollView>

      {/* ── Inline refusal — the draft stays exactly as it was ───────── */}
      {error ? (
        <View className="mx-4 my-2 rounded-2xl bg-tone-rose p-4 flex-row items-start">
          <Ionicons name="alert-circle-outline" size={20} color={colors.tone.rose.ink} style={{ marginRight: 8 }} />
          <Text className="text-[15px] text-tone-rose-ink flex-1" accessibilityRole="alert">{error}</Text>
        </View>
      ) : null}
      {pickError ? (
        <Text className="mx-4 mb-2 text-[15px] text-tone-rose-ink">{pickError}</Text>
      ) : null}

      {/* ── Attachment strip ─────────────────────────────────────────── */}
      <View
        className="border-t border-un1t-border bg-un1t-bg px-4 pt-2"
        style={{ paddingBottom: Math.max(insets.bottom, 10) }}
      >
        <View className="flex-row flex-wrap items-center gap-x-2">
          {files.map(f => {
            const bad = f.status === 'failed' || f.status === 'oversize'
            return (
              <View
                key={f.key}
                className={`flex-row items-center rounded-[10px] border pl-3 mb-1.5 max-w-full ${
                  bad ? 'border-tone-rose bg-tone-rose' : 'border-un1t-border bg-un1t-bg'
                }`}
              >
                {f.status === 'uploading' ? (
                  <ActivityIndicator size="small" color={colors.accent} style={{ transform: [{ scale: 0.7 }], marginRight: 4 }} />
                ) : (
                  <Ionicons
                    name={bad ? 'alert-circle-outline' : 'document-outline'}
                    size={18}
                    color={bad ? colors.danger : colors.subtle}
                    style={{ marginRight: 6 }}
                  />
                )}
                <Text
                  className={`text-[15px] font-medium ${bad ? 'text-tone-rose-ink' : 'text-un1t-text'}`}
                  numberOfLines={1}
                  style={{ flexShrink: 1, maxWidth: 160 }}
                >
                  {f.filename}
                </Text>
                <Text className={`text-[13px] ml-1 ${bad ? 'text-tone-rose-ink' : 'text-un1t-subtle'}`}>
                  {f.status === 'uploading' ? 'Uploading…' : formatAttachmentSize(f.size)}
                </Text>
                <Pressable
                  onPress={() => removeFile(f)}
                  accessibilityLabel={`Remove ${f.filename}`}
                  accessibilityRole="button"
                  className="w-[44px] h-[44px] items-center justify-center"
                >
                  <Ionicons name="close" size={18} color={bad ? colors.danger : colors.subtle} />
                </Pressable>
              </View>
            )
          })}
          {/* Disabled until a From account exists — the upload is authorised
              against the mailbox it will be sent from (web AttachmentPicker's
              scope), so there is nothing to sign against yet. */}
          <Pressable
            onPress={addFile}
            disabled={!mailboxId}
            accessibilityRole="button"
            accessibilityState={{ disabled: !mailboxId }}
            className="min-h-[44px] flex-row items-center rounded-[10px] bg-un1t-control px-3 py-2 mb-1.5 active:bg-un1t-control-hover"
          >
            <Ionicons name="add" size={20} color={mailboxId ? colors.accent : colors.disabledText} style={{ marginRight: 4 }} />
            <Text className={`text-[15px] font-semibold ${mailboxId ? 'text-un1t-text' : 'text-un1t-disabled-text'}`}>Add file</Text>
          </Pressable>
          {files.length > 0 ? (
            <Text className="text-[13px] text-un1t-subtle mb-1.5">
              {formatAttachmentSize(budget.used)} of {formatAttachmentSize(budget.limit)}
            </Text>
          ) : null}
        </View>
        {/* The red chip's own sentence — the one the operator acts on. */}
        {files.filter(f => f.error).slice(0, 1).map(f => (
          <Text key={`err-${f.key}`} className="text-[13px] text-tone-rose-ink mb-1">{f.error}</Text>
        ))}
        {/* Why Send is grey, in words, once the sheet is past pristine. */}
        {!state.canSend && composeIsDirty({ pills, pending, subject, text, files }) ? (
          <Text className="text-[13px] text-un1t-subtle mb-1">{state.reason}</Text>
        ) : null}
      </View>

      {/* ── From picker ──────────────────────────────────────────────── */}
      <Modal visible={pickerOpen} transparent animationType="fade" onRequestClose={() => setPickerOpen(false)}>
        <Pressable className="flex-1 bg-black/50 justify-end" accessible={false} onPress={() => setPickerOpen(false)}>
          <View className="bg-un1t-bg rounded-t-[22px] px-4 pt-5" style={{ paddingBottom: Math.max(insets.bottom, 16) }}>
            <Text className="text-lg font-semibold text-un1t-text mb-1" accessibilityRole="header">
              Send from
            </Text>
            {/* MAIL-ALLLOC.1 — grouped by studio when 2+ studios brought a
                sendable account; the flat list otherwise (today's picker). */}
            {(mailboxGroups || [{ locationId: null, name: null, mailboxes }]).map(group => (
              <View key={group.locationId ?? 'flat'}>
                {group.name ? (
                  <Text className="text-[15px] font-semibold text-un1t-text mt-3 mb-0.5">
                    {group.name}
                  </Text>
                ) : null}
                {group.mailboxes.map(m => (
                  <Pressable
                    key={m.id}
                    onPress={() => { setMailboxId(m.id); setPickerOpen(false) }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: m.id === mailboxId }}
                    className="min-h-[56px] flex-row items-center py-3 border-b border-un1t-border active:bg-un1t-surface"
                  >
                    <View className="flex-1">
                      <Text className={`text-base text-un1t-text ${m.id === mailboxId ? 'font-semibold' : 'font-medium'}`}>
                        {mailboxDisplay(m)}
                      </Text>
                      {m.label && m.address ? (
                        <Text className="text-[15px] text-un1t-subtle">{m.label}</Text>
                      ) : null}
                    </View>
                    {m.id === mailboxId ? (
                      <Ionicons name="checkmark" size={22} color={colors.accent} />
                    ) : null}
                  </Pressable>
                ))}
              </View>
            ))}
            <Text className="text-[13px] text-un1t-subtle mt-2.5">
              The reply comes back to this account, and the conversation is filed under it.
            </Text>
          </View>
        </Pressable>
      </Modal>

      {/* ── Sent toast — confirms, then the sheet dismisses itself ───── */}
      {/* Audit M4 — the sent-but-unfiled refusal sets BOTH sent (kills Send)
          and error (the do-not-resend sentence); the toast must not sit on
          top of the one sentence that path exists to make the operator read. */}
      {sent && !error ? (
        <View className="absolute left-0 right-0 top-0 bottom-0 items-center justify-center bg-black/20">
          <View className="flex-row items-center bg-un1t-menu rounded-2xl px-5 py-4">
            <Ionicons name="checkmark-circle" size={22} color={colors.bg} style={{ marginRight: 8 }} />
            <Text className="text-base font-semibold text-white">Email sent</Text>
          </View>
        </View>
      ) : null}
    </KeyboardAvoidingView>
  )
}
