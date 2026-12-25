'use client'

// WA-MEDIA.1 / IG-MEDIA.1 — render inbound WhatsApp OR Instagram media
// inline in the web inbox.
//
// Fetches a short-lived signed URL from the channel's media endpoint
// (`endpoint`/[id]) — /api/whatsapp/media by default, /api/instagram/media
// for IG — which re-hosts the bytes into the private bucket on first view,
// then renders the right element for the kind. Image/video/audio play
// inline; documents show a download link. Falls back to a small
// "unavailable" note if the media expired or the fetch fails — never a
// broken-image icon.

import { useEffect, useState } from 'react'
import { Paperclip } from 'lucide-react'
import { mediaRenderKind } from '@shared/whatsapp-media'
import { voiceNoteCaption, voiceReplyLabel } from '@shared/voice-note'

export default function WAMediaContent({ message, endpoint = '/api/whatsapp/media' }) {
  // VOICENOTE.1 — the transcript (or a one-line note) under a voice note,
  // shown whether or not the audio itself could be loaded.
  const caption = voiceNoteCaption(message)
  // VOICEREPLY.1 — one of Mia's voice replies: the bubble already shows the
  // words (its body); this says who spoke and in which voice.
  const replyLabel = voiceReplyLabel(message)
  if (replyLabel) {
    return (
      <div>
        <MediaBody message={message} endpoint={endpoint} />
        <p className="mt-1 text-xs text-un1t-subtle">{replyLabel}</p>
      </div>
    )
  }
  if (!caption) return <MediaBody message={message} endpoint={endpoint} />
  return (
    <div>
      <MediaBody message={message} endpoint={endpoint} />
      <VoiceCaption caption={caption} />
    </div>
  )
}

function VoiceCaption({ caption }) {
  return (
    <div data-voice-caption className="mt-1 max-w-[260px]">
      {caption.note && <p className="text-xs text-un1t-subtle">{caption.note}</p>}
      {caption.transcript && <p className="text-sm text-un1t-text whitespace-pre-wrap">{caption.transcript}</p>}
      {caption.language && <p className="text-xs text-un1t-subtle mt-0.5">Transcribed from {caption.language}</p>}
    </div>
  )
}

function MediaBody({ message, endpoint }) {
  const kind = mediaRenderKind(message.message_type, message.media_mime_type)
  const [status, setStatus] = useState('loading') // loading | ready | error
  const [url, setUrl] = useState(null)

  useEffect(() => {
    let cancelled = false
    setStatus('loading')
    setUrl(null)
    fetch(`${endpoint}/${message.id}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled) return
        if (data?.success && data.url) {
          setUrl(data.url)
          setStatus('ready')
        } else {
          setStatus('error')
        }
      })
      .catch(() => { if (!cancelled) setStatus('error') })
    return () => { cancelled = true }
  }, [message.id, endpoint])

  if (!kind) return null

  if (status === 'loading') {
    return <div className="px-1 py-3 text-sm text-un1t-subtle">Loading {kind}…</div>
  }
  if (status === 'error' || !url) {
    return <div className="py-1 text-sm text-un1t-subtle">[{kind} unavailable]</div>
  }

  if (kind === 'image') {
    return (
      <a href={url} target="_blank" rel="noopener noreferrer" className="block">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt="Shared image"
          className="rounded-xl max-h-72 w-auto object-contain cursor-zoom-in"
        />
      </a>
    )
  }
  if (kind === 'video') {
    return <video src={url} controls className="rounded-xl max-h-72 w-auto" />
  }
  if (kind === 'audio') {
    return <audio src={url} controls className="w-full max-w-[260px]" />
  }
  // file
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-1.5 text-sm font-semibold text-un1t-text underline underline-offset-4 max-md:min-h-[44px]"
    >
      <Paperclip size={16} aria-hidden="true" /> Download document
    </a>
  )
}
