'use client'

// VOICEREPLY.1 — "Mia's voices": which ElevenLabs voice Mia speaks with for
// each kind of voice reply at this studio. Owners and managers edit; everyone
// else who can see the customer agent page reads. Data comes from the guarded
// /api/settings/voice-replies route; samples play in the browser (a WhatsApp
// test only arrives within 24 hours of that number messaging the studio).

import { useEffect, useRef, useState } from 'react'
import NoteStrip from '@/components/NoteStrip'
import { Button, Field, Loading } from '@/components/ui'
import { FULL, HINT, ON_CARD } from '@/components/staff-form/parts'
import { NOT_KNOWN } from '@/components/money/answers'
import { VOICE_KINDS, VOICE_KIND_LABELS } from '@shared/voice-note'

export default function MiaVoicesCard({ canEdit }) {
  const [available, setAvailable] = useState([])
  const [voices, setVoices] = useState({})
  const [aiNotice, setAiNotice] = useState('')
  const [buttonsLine, setButtonsLine] = useState('')
  const [status, setStatus] = useState('loading') // loading | ready | error
  const [message, setMessage] = useState(null) // a problem, or something to know
  const [saved, setSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [playing, setPlaying] = useState(null)
  const [check, setCheck] = useState(null) // null | 'running' | result

  const audioRef = useRef(null)

  useEffect(() => {
    let cancelled = false
    fetch('/api/settings/voice-replies')
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return
        if (!j?.success) { setStatus('error'); setMessage(j?.error || 'Could not load the voices.'); return }
        setAvailable(j.data.available || [])
        setVoices(j.data.voices || {})
        setAiNotice(j.data.ai_notice || '')
        setButtonsLine(j.data.buttons_line || '')
        setStatus('ready')
        if (j.warning) setMessage(j.warning)
      })
      .catch(() => { if (!cancelled) { setStatus('error'); setMessage('Could not load the voices.') } })
    return () => { cancelled = true }
  }, [])

  const choose = (kind, voiceId) => {
    const v = available.find((x) => x.voice_id === voiceId)
    setVoices((cur) => ({ ...cur, [kind]: v ? { voice_id: v.voice_id, name: v.name } : null }))
  }

  async function play(kind) {
    const voiceId = voices[kind]?.voice_id
    if (!voiceId) return
    setPlaying(kind)
    setMessage(null)
    try {
      const res = await fetch('/api/settings/voice-replies/sample', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voice_id: voiceId }),
      })
      if (!res.ok) throw new Error('sample')
      const url = URL.createObjectURL(await res.blob())
      if (audioRef.current) audioRef.current.pause()
      audioRef.current = new Audio(url)
      await audioRef.current.play()
    } catch {
      setMessage('Could not play that sample. Try again.')
    } finally {
      setPlaying(null)
    }
  }

  // Runs the live setup check on the server with the key already in Vercel.
  async function runCheck() {
    setCheck('running')
    try {
      const res = await fetch('/api/settings/voice-replies/check', { method: 'POST' })
      const j = await res.json()
      setCheck(j?.success ? j.data : { error: j?.error || 'The check could not run.' })
    } catch {
      setCheck({ error: 'The check could not run. Try again.' })
    }
  }

  async function save(e) {
    e.preventDefault()
    setSaving(true)
    setSaved(false)
    setMessage(null)
    const body = {
      voices: Object.fromEntries(VOICE_KINDS.map((k) => [k, voices[k]?.voice_id ? { voice_id: voices[k].voice_id, name: voices[k].name } : null])),
      ai_notice: aiNotice.trim() || null,
      buttons_line: buttonsLine.trim() || null,
    }
    try {
      const res = await fetch('/api/settings/voice-replies', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const j = await res.json()
      if (j?.success) setSaved(true)
      else setMessage(j?.error || 'Could not save the voices.')
    } catch {
      setMessage(NOT_KNOWN)
    }
    setSaving(false)
  }

  return (
    <form onSubmit={save} className="mt-5 space-y-4 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0 sm:p-5">
      <div>
        <h3 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Mia&rsquo;s voices</h3>
        <p className={`mt-1 max-w-prose ${HINT}`}>
          When a customer sends a voice note, Mia replies with one. Pick the voice she uses for each kind of reply.
          A kind with no voice uses the default; with no default, she replies in text. Voice replies are switched on
          for the organisation on the usage settings page.
        </p>
      </div>
      {message && <NoteStrip tone={status === 'ready' ? 'apricot' : 'rose'}>{message}</NoteStrip>}
      {status === 'loading' && <Loading />}
      {VOICE_KINDS.map((kind) => (
        <div key={kind} className="flex flex-wrap items-end gap-2">
          <Field id={`voice-${kind}`} label={VOICE_KIND_LABELS[kind]} className="min-w-0 flex-[1_1_220px]">
            {(p) => (
              <select {...p} value={voices[kind]?.voice_id || ''} onChange={(e) => choose(kind, e.target.value)}
                disabled={!canEdit || status !== 'ready'} className={FULL}>
                <option value="">{kind === 'default' ? 'No voice (reply in text)' : 'Use the default voice'}</option>
                {/* A saved voice that is no longer on the account is still what is saved: name it, never "no voice". */}
                {voices[kind]?.voice_id && !available.some((v) => v.voice_id === voices[kind].voice_id) && (
                  <option value={voices[kind].voice_id}>{voices[kind].name || 'Saved voice'} (saved, but not on the account now)</option>
                )}
                {available.map((v) => <option key={v.voice_id} value={v.voice_id}>{v.name}</option>)}
              </select>
            )}
          </Field>
          <Button type="button" variant="secondary" className={ON_CARD} onClick={() => play(kind)}
            disabled={!voices[kind]?.voice_id || playing !== null} aria-label={`Play sample for ${VOICE_KIND_LABELS[kind]}`}>
            {playing === kind ? 'Playing…' : 'Play sample'}
          </Button>
        </div>
      ))}
      <Field id="voice-buttons-line" label="Text above the buttons">
        {(p) => <input {...p} value={buttonsLine} onChange={(e) => setButtonsLine(e.target.value)} placeholder="Tap an option:" disabled={!canEdit} maxLength={80} className={FULL} />}
      </Field>
      <Field id="voice-ai-notice" label="Notice after the first voice reply">
        {(p) => <input {...p} value={aiNotice} onChange={(e) => setAiNotice(e.target.value)} placeholder="Empty: no notice is sent" disabled={!canEdit} maxLength={300} className={FULL} />}
      </Field>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" loading={saving} disabled={status !== 'ready'}>{saving ? 'Saving…' : 'Save voices'}</Button>
          <Button type="button" variant="secondary" className={ON_CARD} onClick={runCheck} disabled={check === 'running'}>
            {check === 'running' ? 'Checking…' : 'Check voice setup'}
          </Button>
          {saved && <span role="status" className="text-sm text-tone-mint-ink">Voices saved.</span>}
        </div>
      )}
      {canEdit && check && check !== 'running' && <CheckResult result={check} />}
    </form>
  )
}

function CheckResult({ result }) {
  if (result.error) return <p role="alert" className="text-sm text-un1t-text">{result.error}</p>
  const lines = [`Key: ${result.key ? 'found' : 'not set in Vercel'}`]
  if (result.key) lines.push(result.voices?.ok ? `Voices: ${result.voices.count} on the account (tested with ${result.voices.tested})` : 'Voices: could not read the ElevenLabs voice list')
  for (const m of result.models || []) {
    lines.push(m.accepted
      ? `${m.model}: accepted, ${m.ogg ? 'WhatsApp voice-note format (Ogg)' : 'not in WhatsApp voice-note format'}`
      : `${m.model}: refused${m.status ? ` (HTTP ${m.status})` : ''}`)
  }
  return (
    <div role="status" className="text-sm">
      {lines.map((l) => <p key={l} className="text-un1t-text">{l}</p>)}
      <p className={`mt-1 ${HINT}`}>
        {result.ready
          ? `Ready: voice replies use ${result.inUse}.`
          : `Not ready: voice replies use ${result.inUse}, which needs to be accepted and in Ogg. Until then Mia replies in text.`}
      </p>
    </div>
  )
}
