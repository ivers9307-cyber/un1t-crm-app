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
import { Button, SectionTitle } from './ui'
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
    <View className="mb-6">
      <SectionTitle className="mb-2">Message {contactName || 'contact'}</SectionTitle>
      <View>
        {loading ? (
          <ActivityIndicator color={colors.accent} />
        ) : windowClosed ? (
          <View>
            <Text className="mb-2 text-[15px] text-un1t-subtle">
              The 24-hour WhatsApp window is closed. Send a utility template to reopen the conversation.
            </Text>
            {templates.length === 0 ? (
              <Text className="text-[15px] text-un1t-subtle">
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
                  className={`mb-2 min-h-[44px] justify-center rounded-xl bg-un1t-control p-3 active:bg-un1t-control-hover ${sending ? 'opacity-50' : ''}`}
                >
                  <View className="flex-row items-center justify-between">
                    <Text className="mr-2 flex-1 text-[15px] font-semibold text-un1t-text">{t.name}</Text>
                    <Ionicons name="send-outline" size={18} color={colors.accent} />
                  </View>
                  {!!t.bodyText && (
                    <Text className="mt-1 text-[15px] text-un1t-subtle">{t.bodyText}</Text>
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
              accessibilityLabel="WhatsApp message"
              placeholder={`Message ${contactName || 'the customer'} on WhatsApp…`}
              placeholderTextColor={colors.subtle}
              className="min-h-[96px] rounded-[10px] border border-un1t-border bg-un1t-bg px-3 py-3 text-base text-un1t-text"
              textAlignVertical="top"
            />
            <Text className="mt-1 text-[13px] text-un1t-subtle">
              You can write freely now. Each reply keeps the 24-hour window open.
            </Text>
            <Button
              label="Send WhatsApp"
              accessibilityLabel="Send WhatsApp message"
              onPress={sendText}
              disabled={!text.trim()}
              loading={sending}
              className="mt-2"
            />
          </View>
        )}

        {!!flash && <Text className="mt-2 text-[15px] text-tone-mint-ink">{flash}</Text>}
        {!!error && <Text className="mt-2 text-[15px] text-un1t-danger">{error}</Text>}
      </View>
    </View>
  )
}
