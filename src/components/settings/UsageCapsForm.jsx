'use client'

// SAAS4-M3 — the org hard-cap editor on /settings/usage. Owner/master
// only (server-enforced on the PUT; `canEdit` just hides the form).
// Empty input = no cap. Values are entered in whole currency / sends
// and stored as cents / count.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Card, Field } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { ACTIONS, Done, FULL, Note } from './host/parts'

export default function UsageCapsForm({ organizationId, canEdit, initialAiCapCents, initialEmailCapSends, initialOpsEmails, initialVoice = null, initialVoiceReplies = null }) {
  const router = useRouter()
  const [aiCap, setAiCap] = useState(initialAiCapCents != null ? String(initialAiCapCents / 100) : '')
  const [emailCap, setEmailCap] = useState(initialEmailCapSends != null ? String(initialEmailCapSends) : '')
  const [opsEmails, setOpsEmails] = useState(Array.isArray(initialOpsEmails) ? initialOpsEmails.join(', ') : '')
  // VOICENOTE.1 — WhatsApp voice-note transcription (ElevenLabs), per org.
  const [voiceOn, setVoiceOn] = useState(initialVoice?.enabled === true)
  const [voiceCap, setVoiceCap] = useState(initialVoice?.capMinutes != null ? String(initialVoice.capMinutes) : '')
  const voiceUsed = initialVoice?.usedMinutes == null ? '—' : String(initialVoice.usedMinutes)
  // VOICEREPLY.1 — Mia's voice replies, per org.
  const [replyMode, setReplyMode] = useState(initialVoiceReplies?.mode || 'off')
  const [replyPhones, setReplyPhones] = useState((initialVoiceReplies?.testPhones || []).join(', '))
  const [replyCap, setReplyCap] = useState(initialVoiceReplies?.cap != null ? String(initialVoiceReplies.cap) : '')
  const repliesUsed = initialVoiceReplies?.usedThisMonth == null ? '—' : String(initialVoiceReplies.usedThisMonth)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(false)

  if (!canEdit) {
    return (
      <Card className="text-sm text-un1t-subtle">
        Hard caps are set by an owner. Current: AI{' '}
        {initialAiCapCents != null ? `$${(initialAiCapCents / 100).toFixed(2)}/mo` : 'no cap'} · Email{' '}
        {initialEmailCapSends != null ? `${initialEmailCapSends.toLocaleString()} sends/mo` : 'no cap'}.
        {initialVoice && (
          <>
            {' '}Voice notes: {initialVoice.enabled ? 'on' : 'off'}, {initialVoice.capMinutes != null ? `${initialVoice.capMinutes} minutes/mo` : 'no limit'}, {voiceUsed} used.
          </>
        )}
      </Card>
    )
  }

  async function save(e) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    setSaved(false)

    const aiNum = aiCap.trim() === '' ? null : Number(aiCap)
    const emailNum = emailCap.trim() === '' ? null : Number(emailCap)
    if (aiNum != null && (!Number.isFinite(aiNum) || aiNum <= 0)) {
      setError('AI cap must be a positive amount, or blank for no cap.')
      setSaving(false)
      return
    }
    if (emailNum != null && (!Number.isInteger(emailNum) || emailNum <= 0)) {
      setError('Email cap must be a positive whole number of sends, or blank for no cap.')
      setSaving(false)
      return
    }
    const replyCapNum = replyCap.trim() === '' ? null : Number(replyCap)
    if (replyCapNum != null && (!Number.isInteger(replyCapNum) || replyCapNum <= 0)) {
      setError('Voice reply limit must be a positive whole number, or blank for no limit.')
      setSaving(false)
      return
    }
    const replyPhoneList = replyPhones.split(',').map((p) => p.trim()).filter(Boolean)
    const voiceNum = voiceCap.trim() === '' ? null : Number(voiceCap)
    if (voiceNum != null && (!Number.isInteger(voiceNum) || voiceNum <= 0)) {
      setError('Voice note limit must be a positive whole number of minutes, or blank for no limit.')
      setSaving(false)
      return
    }

    let json
    try {
      const res = await fetch('/api/settings/org-usage', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          organization_id: organizationId,
          ai_hard_cap_cents: aiNum == null ? null : Math.round(aiNum * 100),
          email_hard_cap_sends: emailNum,
          // SAAS4-O2 — comma string; server normalises/validates.
          ops_alert_emails: opsEmails.trim() === '' ? null : opsEmails,
          voice_transcription_enabled: voiceOn,
          voice_transcription_monthly_cap_minutes: voiceNum,
          voice_reply_mode: replyMode,
          voice_reply_test_phones: replyPhoneList,
          voice_reply_monthly_cap: replyCapNum,
        }),
      })
      json = await res.json()
    } catch {
      json = { success: false, error: 'No answer came back, so it is not known whether the caps were saved. Reload the page to check, or save again.' }
    }
    if (!json.success) {
      setError(json.error || 'Failed to save caps.')
      setSaving(false)
      return
    }
    setSaved(true)
    setSaving(false)
    router.refresh()
  }

  const number = { type: 'number', min: '1', step: '1', className: FULL }
  return (
    <form onSubmit={save} className="space-y-4">
      <FormSection
        title="Hard caps"
        hint="Optional monthly brakes. Blank = no cap. At the AI cap, Mia pauses with a human handoff. At the email cap, new campaigns are refused (sequences and reminders keep working). Managers get one heads-up at 80% of each cap."
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field id="ai-hard-cap" label="AI hard cap ($ per month, est.)">
            {(p) => <input {...p} {...number} min="0.01" step="0.01" value={aiCap} onChange={(e) => setAiCap(e.target.value)} placeholder="No cap" />}
          </Field>
          <Field id="email-hard-cap" label="Email hard cap (sends per month)">
            {(p) => <input {...p} {...number} value={emailCap} onChange={(e) => setEmailCap(e.target.value)} placeholder="No cap" />}
          </Field>
        </div>
        <Field
          id="ops-alert-emails"
          label="Ops alert emails"
          hint="Where cap warnings and sync-stale alerts go, comma-separated. Blank = platform admin only."
        >
          {(p) => <input {...p} value={opsEmails} onChange={(e) => setOpsEmails(e.target.value)} placeholder="ops@yourgym.ie, owner@yourgym.ie" className={FULL} />}
        </Field>
      </FormSection>

      <FormSection title="Voice notes">
        <label htmlFor="voice-transcription-enabled" className="flex min-h-[44px] items-center gap-3 text-sm text-un1t-text md:min-h-0">
          <input
            id="voice-transcription-enabled"
            type="checkbox"
            checked={voiceOn}
            onChange={(e) => setVoiceOn(e.target.checked)}
            className="h-5 w-5 accent-un1t-accent"
          />
          Transcribe WhatsApp voice notes
        </label>
        <Field id="voice-transcription-cap" label="Monthly limit (minutes)" className="sm:w-1/2">
          {(p) => <input {...p} {...number} value={voiceCap} onChange={(e) => setVoiceCap(e.target.value)} placeholder="No limit" />}
        </Field>
        <Note>{voiceUsed} minutes used this month</Note>
        <Note>Voice notes are sent to ElevenLabs to be transcribed.</Note>
      </FormSection>

      <FormSection
        title="Mia’s voice replies"
        hint="When a customer sends a voice note, Mia replies with one. Studios pick her voices on the customer agent page."
      >
        <Field id="voice-reply-mode" label="Voice replies" className="sm:w-1/2">
          {(p) => (
            <select {...p} value={replyMode} onChange={(e) => setReplyMode(e.target.value)} className={FULL}>
              <option value="off">Off</option>
              <option value="test">Test numbers only</option>
              <option value="on">On</option>
            </select>
          )}
        </Field>
        <Field
          id="voice-reply-phones"
          label="Test numbers"
          hint="Comma-separated. Only these numbers get voice replies while the setting is “Test numbers only”."
        >
          {(p) => <input {...p} value={replyPhones} onChange={(e) => setReplyPhones(e.target.value)} placeholder="+353 87 123 4567" className={FULL} />}
        </Field>
        <Field id="voice-reply-cap" label="Monthly limit (voice replies)" className="sm:w-1/2">
          {(p) => <input {...p} {...number} value={replyCap} onChange={(e) => setReplyCap(e.target.value)} placeholder="No limit" />}
        </Field>
        <Note>{repliesUsed} voice replies this month</Note>
        <Note>Mia&rsquo;s written reply is sent to ElevenLabs to be turned into speech.</Note>
      </FormSection>

      {error && <NoteStrip>{error}</NoteStrip>}
      <div className={ACTIONS}>
        <Button type="submit" loading={saving}>{saving ? 'Saving…' : 'Save caps'}</Button>
        {saved && !error && <Done>Caps saved.</Done>}
      </div>
    </form>
  )
}
