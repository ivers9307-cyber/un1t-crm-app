// WA-MEDIA.1 / IG-MEDIA.3 — render inbound message media inline in the mobile
// inbox, for WhatsApp AND Instagram.
//
// Fetches a short-lived signed URL from the channel's media route (which
// re-hosts the bytes into the private whatsapp-media bucket on first view) and
// shows it: images inline, everything else as a tap-to-open link. Falls back to
// a small "unavailable" note if the source expired or the fetch failed.
//
// Instagram was previously excluded, so no IG photo or story mention ever
// rendered on mobile — and once story mentions stopped carrying a text
// placeholder, that showed as an empty bubble.

import { useEffect, useState } from 'react'
import { View, Image, Pressable, Linking, ActivityIndicator } from 'react-native'
import { Text } from './ui/Text'
import { api } from '../lib/api'
import { mediaRenderKind } from 'shared/whatsapp-media'
import { voiceNoteCaption, voiceReplyLabel } from 'shared/voice-note'
import { colors } from '../lib/colors'

const MEDIA_ENDPOINT = {
  whatsapp: '/api/whatsapp/media',
  instagram: '/api/instagram/media',
}

// Our own messages sit on the green bubble, where only white words read.
const quietText = (msg) => (msg?.direction === 'outbound' ? 'text-white' : 'text-un1t-muted')

export default function WAMediaThumb({ msg, channel = 'whatsapp' }) {
  const quiet = quietText(msg)
  // VOICENOTE.1 — the transcript (or a one-line note) under a voice note, the
  // same text the web inbox shows (shared/voice-note voiceNoteCaption).
  const caption = voiceNoteCaption(msg)
  // VOICEREPLY.1 — one of Mia's voice replies: who spoke and in which voice.
  const replyLabel = voiceReplyLabel(msg)
  if (replyLabel) {
    return (
      <View>
        <MediaBody msg={msg} channel={channel} />
        <Text className={`text-[13px] ${quiet} mt-1`}>{replyLabel}</Text>
      </View>
    )
  }
  if (!caption) return <MediaBody msg={msg} channel={channel} />
  return (
    <View>
      <MediaBody msg={msg} channel={channel} />
      <View className="mt-1" style={{ maxWidth: 240 }}>
        {caption.note ? <Text className={`text-[13px] ${quiet}`}>{caption.note}</Text> : null}
        {caption.transcript ? <Text className={`text-sm ${quiet}`}>{caption.transcript}</Text> : null}
        {caption.language ? <Text className={`text-[13px] ${quiet} mt-0.5`}>Transcribed from {caption.language}</Text> : null}
      </View>
    </View>
  )
}

function MediaBody({ msg, channel }) {
  const [status, setStatus] = useState('loading') // loading | ready | error
  const [url, setUrl] = useState(null)
  // The route resolves the kind server-side from the re-hosted MIME, which is
  // authoritative: an Instagram story mention is 'file' until re-hosting has
  // fetched it, then 'image'/'video'. Preferring the response avoids rendering
  // a download link for a picture we've just stored.
  const [servedKind, setServedKind] = useState(null)
  const kind = servedKind || mediaRenderKind(msg.message_type, msg.media_mime_type)

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    setUrl(null)
    setServedKind(null)
    const base = MEDIA_ENDPOINT[channel] || MEDIA_ENDPOINT.whatsapp
    api(`${base}/${msg.id}`)
      .then(res => {
        if (cancelled) return
        if (res?.success && res.url) {
          setUrl(res.url)
          if (res.kind) setServedKind(res.kind)
          setStatus('ready')
        } else {
          setStatus('error')
        }
      })
      .catch(() => { if (!cancelled) setStatus('error') })
    return () => { cancelled = true }
  }, [msg.id, channel])

  if (!kind) return null
  if (status === 'loading') {
    return (
      <View className="py-6 items-center justify-center">
        <ActivityIndicator color={msg?.direction === 'outbound' ? colors.bg : colors.subtle} />
      </View>
    )
  }
  if (status === 'error' || !url) {
    return <Text className={`text-[13px] italic ${quietText(msg)}`}>[{kind} unavailable]</Text>
  }

  if (kind === 'image') {
    return (
      <Image
        source={{ uri: url }}
        style={{ width: 220, height: 220, borderRadius: 10 }}
        resizeMode="cover"
        accessibilityLabel="Shared image"
      />
    )
  }
  // video / audio / file — open in the OS handler
  return (
    <Pressable onPress={() => Linking.openURL(url)} hitSlop={6}>
      <Text className={`text-base underline ${msg?.direction === 'outbound' ? 'text-white' : 'text-un1t-accent'}`}>
        {kind === 'video' ? 'Play video' : kind === 'audio' ? 'Play voice note' : 'Open document'}
      </Text>
    </Pressable>
  )
}
