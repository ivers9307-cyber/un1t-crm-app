// MOBILE-COMPOSER.1 — WhatsApp message composer for the Deal Detail
// Contact section. Mirrors the web ContactComposer: free text while
// the 24-hour customer-service window is open; a utility-template
// picker once it's closed.
//
// WhatsApp only by design (SMS was retired with Twilio,
// TWILIO-RETIRE.1). This composer uses the .mobile.whatsapp permission.
//
// CARDLENS-M.8 — `sendLocationId` (the contact screen's acting studio): the
// window, templates and send are that studio's (its number, its thread).
// Omitted, as on the deal screen, the contact's primary studio.

import { useState, useEffect, useCallback } from 'react'
import { View, Pressable, ActivityIndicator } from 'react-native'
import { Text, TextInput } from './ui/Text'
import { Ionicons } from '@expo/vector-icons'
import { getMessagingContext, sendContactWhatsApp } from '../lib/messaging-api'
import { colors } from '../lib/colors'

export default function ContactComposer({ contactId, contactName, onSent, sendLocationId = null }) {
  const [ctx, setCtx] = useState(null)
  const [loading, setLoading] = useState(true)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(null)
  const [flash, setFlash] = useState(null)
  // The window can lapse while the screen sits open — the send
  // endpoint is the source of truth and flips this via window_expired.
  const [windowClosed, setWindowClosed] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    const res = await getMessagingContext(contactId, { locationId: sendLocationId })
    if (res.success) {
      setCtx(res.data)
      setWindowClosed(!res.data?.whatsapp?.windowOpen)
    } else {
      setError(res.error || 'Could not load messaging')
    }
  }, [contactId, sendLocationId])

  useEffect(() => {
    setLoading(true)
    load().finally(() => setLoading(false))
  }, [load])

  function showFlash(msg) {
    setFlash(msg)
    setTimeout(() => setFlash(null), 4000)
  }

  async function send(payload) {
    setSending(true)
    setError(null)
    const res = await sendContactWhatsApp(contactId, { ...payload, locationId: sendLocationId })
    setSending(false)
    if (!res.success) {
      if (res.window_expired) setWindowClosed(true)
      setError(res.error || 'Send failed')
      return false
    }
    return true
  }

  async function sendText() {
    if (!text.trim()) return
    const ok = await send({ text: text.trim() })
    if (ok) { setText(''); showFlash('WhatsApp message sent'); onSent?.() }
  }

  async function sendTemplate(name) {
    const ok = await send({ templateName: name })
    if (ok) { showFlash('WhatsApp template sent'); onSent?.() }
  }

  const templates = ctx?.templates || []

  return (
    <View className="mb-5">
      <Text className="text-[13px] font-semibold text-un1t-subtle mb-2 px-1">
        Message {contactName || 'contact'}
      </Text>
      <View className="bg-un1t-surface border border-un1t-border rounded-2xl p-4">
        {loading ? (
          <ActivityIndicator />
        ) : windowClosed ? (
          <View>
            <Text className="text-[13px] text-un1t-subtle mb-2">
              The 24-hour WhatsApp window is closed. Send a utility template to reopen the conversation.
            </Text>
            {templates.length === 0 ? (
              <Text className="text-[13px] text-un1t-subtle">
                No approved utility templates yet. Add one on the web under WhatsApp → Templates.
              </Text>
            ) : (
              templates.map((t) => (
                <Pressable
                  key={t.name}
                  disabled={sending}
                  onPress={() => sendTemplate(t.name)}
                  accessibilityRole="button"
                  accessibilityLabel={`Send WhatsApp template ${t.name}`}
                  className="border border-un1t-border rounded-xl p-3 mb-2 active:opacity-70"
                >
                  <View className="flex-row items-center justify-between">
                    <Text className="text-sm font-medium text-un1t-text flex-1 mr-2">{t.name}</Text>
                    <Ionicons name="send-outline" size={15} color={colors.text} />
                  </View>
                  {!!t.bodyText && (
                    <Text className="text-[13px] text-un1t-subtle mt-1">{t.bodyText}</Text>
                  )}
                </Pressable>
              ))
            )}
          </View>
        ) : (
          <View>
            <TextInput
              value={text}
              onChangeText={setText}
              multiline
              placeholder={`Message ${contactName || 'the customer'} on WhatsApp…`}
              placeholderTextColor={colors.subtle}
              className="text-base text-un1t-text min-h-[72px]"
              textAlignVertical="top"
            />
            <Text className="text-[13px] text-un1t-muted mt-1">
              Free-texting is open — replies keep the 24-hour window alive.
            </Text>
            <Pressable
              onPress={sendText}
              disabled={!text.trim() || sending}
              accessibilityRole="button"
              accessibilityLabel="Send WhatsApp message"
              className={`mt-2 py-2.5 rounded-lg items-center ${
                text.trim() && !sending ? 'bg-un1t-accent' : 'bg-un1t-control'
              }`}
            >
              {sending ? (
                <ActivityIndicator />
              ) : (
                <Text className={`font-semibold text-sm ${text.trim() ? 'text-un1t-bg' : 'text-un1t-disabled-text'}`}>Send WhatsApp</Text>
              )}
            </Pressable>
          </View>
        )}

        {!!flash && <Text className="text-[13px] text-tone-mint-ink mt-2">{flash}</Text>}
        {!!error && <Text className="text-[13px] text-un1t-danger mt-2">{error}</Text>}
      </View>
    </View>
  )
}
