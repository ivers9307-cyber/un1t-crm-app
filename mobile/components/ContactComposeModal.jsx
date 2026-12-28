// MOBILE-CONTACT-SEND.1 — channel composer modal for the contact card.
//
// Routes the WhatsApp / Email actions through the platform's linked
// services (WhatsApp Cloud API / Postmark) so the message comes from the
// company, not the staffer's personal phone. Replaces the old wa.me /
// mailto: deep-links. (The SMS action left with Twilio, TWILIO-RETIRE.1.)
//
//   • whatsapp → reuses <ContactComposer> (24h-window free text +
//                approved-template picker).
//   • email    → subject + body. MOBILE-MAILPARITY.1 — the web card's
//                PROFILE-MAIL.1 branch, ported: with a usable studio account
//                at the CONTACT'S location the send IS a Mail compose
//                (POST /api/email/mail/compose, mailbox_id + the contact's
//                address), filed as a conversation the reply threads back
//                into; only with none does it fall back to the company
//                sender (POST /api/contacts/[id]/email), which is what the
//                phone did unconditionally before. mail-sender.js decides.

import { useState, useEffect } from 'react'
import {
  Modal, View, Pressable,
  KeyboardAvoidingView, Platform, ScrollView,
} from 'react-native'
import { Text, TextInput } from './ui/Text'
import { Button } from './ui'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Ionicons } from '@expo/vector-icons'
import ContactComposer from './ContactComposer'
import { sendContactEmail } from '../lib/messaging-api'
import { listMail, composeEmail } from '../lib/email-api'
import { defaultMailboxId, mailboxDisplay } from '../lib/mail-compose'
import { resolveContactEmailSend, contactEmailFooter, mailboxesFromListResult, MAILBOXES_UNAVAILABLE } from '../lib/mail-sender'
import { colors } from '../lib/colors'

const TITLES = { whatsapp: 'WhatsApp', email: 'Email' }

export default function ContactComposeModal({
  visible, channel, contactId, contactName, onClose,
  // MOBILE-MAILPARITY.1 — the Mail path needs the contact's own studio (to
  // load the caller's visible accounts there) and address (the compose route
  // takes recipients, not a contact id). Absent props degrade to the company
  // path, so older render sites keep working — same contract as the web card.
  contactLocationId = null,
  contactEmail = null,
  // CARDLENS-M.8 — the acting studio the sends are FOR (location_id on the
  // WhatsApp and company-email routes) and its short name for the sender
  // line. Null: no location_id is sent and the routes act at the primary.
  sendLocationId = null,
  studioName = null,
}) {
  const insets = useSafeAreaInsets()
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <View className="flex-1 bg-black/50 justify-end">
        {/* Full height, so 88% is of the screen: measured against its own content, the sheet lost its bottom. */}
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} className="flex-1 justify-end">
          <View className="bg-un1t-bg rounded-t-[22px] max-h-[88%] shrink">
            <View className="flex-row items-center justify-between px-4 pt-3">
              <Text className="flex-1 text-section font-semibold text-un1t-text" numberOfLines={1} accessibilityRole="header">
                {TITLES[channel] || 'Message'} {contactName || ''}
              </Text>
              <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Close" className="-mr-2 h-[44px] w-[44px] items-center justify-center">
                <Ionicons name="close" size={24} color={colors.subtle} />
              </Pressable>
            </View>
            {/* MOBILE-MAILPARITY.1 — the email form states its own sender
                (a studio account, or the company address) under its Send
                button, off the same inputs as the send itself. A blanket
                "company" line above it would contradict a From row. */}
            {channel !== 'email' ? (
              <Text className="px-4 pb-3 text-[15px] text-un1t-subtle">
                {studioName ? `Sends from the ${studioName} WhatsApp number, not your phone.` : 'Sends from the company, not your phone.'}
              </Text>
            ) : (
              <Text className="px-4 pb-3 text-[15px] text-un1t-subtle">Not sent from your phone. The From line below says which address.</Text>
            )}
            <ScrollView
              style={{ flexShrink: 1 }}
              contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 4, paddingBottom: insets.bottom + 16 }}
              keyboardShouldPersistTaps="handled"
            >
              {channel === 'whatsapp' && contactId ? (
                <ContactComposer contactId={contactId} contactName={contactName} onSent={onClose} sendLocationId={sendLocationId} />
              ) : null}
              {channel === 'email' && contactId ? (
                <EmailForm
                  contactId={contactId}
                  contactName={contactName}
                  contactLocationId={contactLocationId}
                  contactEmail={contactEmail}
                  sendLocationId={sendLocationId}
                  onSent={onClose}
                />
              ) : null}
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </View>
    </Modal>
  )
}

function EmailForm({ contactId, contactName, contactLocationId, contactEmail, sendLocationId, onSent }) {
  const [subject, setSubject] = useState('')
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)
  const [flash, setFlash] = useState(null)

  // MOBILE-MAILPARITY.1 — the caller's visible email accounts at the
  // CONTACT'S studio, off the same list call the compose sheet uses. Three
  // states, all decided by mail-sender.js off the same inputs the send uses:
  //   null  = asked for, not yet answered → `awaiting`: Send is DISABLED and
  //           the footer reads "Checking studio accounts…". (Review fix: a
  //           tap in this window used to go out as the company sender — the
  //           very bug this feature fixes, made timing-dependent.)
  //   []    = a successful empty list: none usable (no connected account) →
  //           the company path, permanently, exactly as before this feature.
  //   MAILBOXES_UNAVAILABLE = the list FAILED (transport blip, route 500,
  //           non-JSON) → still the company path, never blocking the
  //           operator on a blip, but the footer names the failure instead
  //           of claiming there are no accounts.
  //   MAILBOXES_FORBIDDEN = the list answered 403 (MAIL-403.1): the operator
  //           holds no Mail access at the contact's studio. A state, not a
  //           fault — company path, footer says so. listMail passes api()'s
  //           `status` through so the two can be told apart.
  // Default From = the account starred Default on the studio's Email
  // settings card, else the first.
  const [mailboxes, setMailboxes] = useState(null)
  const [mailboxId, setMailboxId] = useState(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  useEffect(() => {
    if (!contactLocationId || !contactEmail) return
    let alive = true
    listMail(contactLocationId).then(res => {
      if (!alive) return
      const boxes = mailboxesFromListResult(res)
      setMailboxes(boxes)
      setMailboxId(Array.isArray(boxes) ? defaultMailboxId(boxes) : null)
    }).catch(() => { if (alive) setMailboxes(MAILBOXES_UNAVAILABLE) })
    return () => { alive = false }
  }, [contactLocationId, contactEmail])

  const ready = subject.trim() && text.trim()
  const route = resolveContactEmailSend({ mailboxes, mailboxId, contactEmail, contactLocationId })
  const footer = contactEmailFooter({ mailboxes, mailboxId, contactEmail, contactLocationId })
  // The list is in flight: no send may leave until it answers, because the
  // path it takes is not yet known. Never true when there is nothing to await.
  const awaitingAccounts = route.path === 'awaiting'
  async function send() {
    if (!ready || sending) return
    // The path is re-resolved at tap time from the same inputs the footer
    // renders from — never a captured decision from an earlier render.
    const plan = resolveContactEmailSend({ mailboxes, mailboxId, contactEmail, contactLocationId })
    // Belt to the disabled-prop braces: an awaiting plan is not a send.
    if (plan.path === 'awaiting') return
    setSending(true)
    setError(null)
    const res = plan.path === 'mail'
      ? await composeEmail({
          mailboxId: plan.mailboxId,
          to: plan.to,
          subject: subject.trim(),
          text: text.trim(),
          locationId: plan.locationId,
        })
      : await sendContactEmail(contactId, { subject: subject.trim(), body: text.trim(), locationId: sendLocationId })
    setSending(false)
    if (!res.success) { setError(res.error || 'Send failed'); return }
    setFlash(plan.path === 'mail' ? 'Email sent. The conversation is in Mail.' : 'Email sent')
    setSubject('')
    setText('')
    setTimeout(() => onSent?.(), 800)
  }

  const canPick = Array.isArray(mailboxes) && mailboxes.length > 1

  return (
    <View>
      <TextInput
        value={subject}
        onChangeText={setSubject}
        placeholder="Subject"
        accessibilityLabel="Subject"
        placeholderTextColor={colors.subtle}
        className="min-h-[46px] rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-2 text-[16px] text-un1t-text"
      />
      <TextInput
        value={text}
        onChangeText={setText}
        multiline
        accessibilityLabel="Message"
        placeholder={`Email ${contactName || 'the contact'}…`}
        placeholderTextColor={colors.subtle}
        className="mt-3 min-h-[120px] rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-row text-un1t-text"
        textAlignVertical="top"
      />
      {/* From — the address the member hears from, or the company wording.
          Tappable only when there is a choice to make. */}
      <Pressable
        onPress={() => canPick && setPickerOpen(true)}
        disabled={!canPick}
        accessibilityRole={canPick ? 'button' : undefined}
        accessibilityLabel={canPick ? 'Choose the From account' : undefined}
        className="mt-1 min-h-[44px] flex-row items-center"
      >
        {route.path === 'mail' ? (
          <Text className="mr-1 text-[15px] text-un1t-subtle">From</Text>
        ) : null}
        <Text className="flex-1 text-[15px] text-un1t-text" numberOfLines={2}>{footer}</Text>
        {canPick ? <Ionicons name="chevron-down" size={18} color={colors.subtle} /> : null}
      </Pressable>
      <Button
        label="Send email"
        onPress={send}
        disabled={!ready || awaitingAccounts}
        loading={sending}
        className="mt-2"
      />
      {!!flash && <Text className="mt-2 text-[15px] text-tone-mint-ink">{flash}</Text>}
      {!!error && <Text className="mt-2 text-[15px] text-un1t-danger">{error}</Text>}

      {/* From picker — the compose sheet's, flat (one studio's accounts). */}
      <Modal visible={pickerOpen} transparent animationType="fade" onRequestClose={() => setPickerOpen(false)}>
        <Pressable className="flex-1 bg-black/50 justify-end" accessible={false} onPress={() => setPickerOpen(false)}>
          <View className="rounded-t-[22px] bg-un1t-bg px-4 pt-5 pb-8">
            <Text className="mb-1 text-section font-semibold text-un1t-text" accessibilityRole="header">Send from</Text>
            {(Array.isArray(mailboxes) ? mailboxes : []).filter(Boolean).map(m => (
              <Pressable
                key={m.id}
                onPress={() => { setMailboxId(m.id); setPickerOpen(false) }}
                accessibilityRole="button"
                accessibilityLabel={`Send from ${mailboxDisplay(m)}`}
                accessibilityState={{ selected: m.id === mailboxId }}
                className="min-h-[56px] flex-row items-center border-b border-un1t-border py-3 active:bg-un1t-surface"
              >
                <View className="flex-1">
                  <Text className={`text-row text-un1t-text ${m.id === mailboxId ? 'font-semibold' : 'font-medium'}`}>
                    {mailboxDisplay(m)}
                  </Text>
                  {m.label && m.address ? (
                    <Text className="text-[15px] text-un1t-subtle">{m.label}</Text>
                  ) : null}
                </View>
                {m.id === mailboxId ? <Ionicons name="checkmark" size={22} color={colors.accent} /> : null}
              </Pressable>
            ))}
            <Text className="text-[13px] text-un1t-subtle mt-2.5">
              The reply comes back to this account, and the conversation is filed under it.
            </Text>
          </View>
        </Pressable>
      </Modal>
    </View>
  )
}
