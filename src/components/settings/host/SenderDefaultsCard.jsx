'use client'

// HOST-EMAIL.5 — sender defaults, editable directly: the from-address, the
// display name, and an explicit Reply-To for the host's campaign emails.
// The email-domain card also writes sender_email/sender_name when it
// provisions a dedicated domain; this one lets an operator set an interim
// from-address on an already-verified domain (e.g. host@un1tdublin.com)
// without provisioning, and control where replies land (blank Reply-To
// falls back to the host's login email).
import { useState } from 'react'
import { Save } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'
import { PLATFORM_NAME } from '@/lib/brand-name'
import { send, problem } from './requests'
import { ACTIONS, Done, FULL, Note } from './parts'

export default function SenderDefaultsCard({ hostId, host, applyHost }) {
  const [senderEmail, setSenderEmail] = useState(host?.sender_email || '')
  const [senderName, setSenderName] = useState(host?.sender_name || '')
  const [replyTo, setReplyTo] = useState(host?.reply_to_email || '')
  const [streamId, setStreamId] = useState(host?.postmark_stream_id || '')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState(null)

  async function save(e) {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setSaved(false)
    setError(null)
    try {
      applyHost(await send(`/api/hosts/${hostId}`, {
        method: 'PATCH',
        body: {
          sender_email: senderEmail.trim() || null,
          sender_name: senderName.trim() || null,
          reply_to_email: replyTo.trim() || null,
          postmark_stream_id: streamId.trim() || null,
        },
      }))
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      setError(problem(err, 'What you typed is still here. Open this host in another tab to see what is saved, or save again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <FormSection title="Sender defaults">
      <form onSubmit={save} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="host-sender-email" label="Send from email">
            {(p) => (
              <input {...p} type="email" value={senderEmail} onChange={(e) => setSenderEmail(e.target.value)} placeholder="host@un1tdublin.com" className={FULL} />
            )}
          </Field>
          <Field id="host-sender-name" label="Sender name">
            {(p) => (
              <input {...p} type="text" value={senderName} onChange={(e) => setSenderName(e.target.value)} maxLength={200} placeholder={host?.name || 'Sender name'} className={FULL} />
            )}
          </Field>
        </div>
        <Field
          id="host-reply-to"
          label="Reply-to email"
          hint={`Where replies to campaign emails land. Leave blank to use the host's login email${host?.email ? ` (${host.email})` : ''}.`}
        >
          {(p) => (
            <input {...p} type="email" value={replyTo} onChange={(e) => setReplyTo(e.target.value)} placeholder={host?.email || 'Falls back to the host login email'} className={FULL} />
          )}
        </Field>
        <Field
          id="host-stream"
          label="Postmark marketing stream"
          hint={(
            <>
              The host&apos;s own Postmark Broadcasts stream ID. Create it in Postmark (Message Streams → Create → Broadcasts, unsubscribe handling Custom), add a webhook on that stream to <code className="break-all">/api/webhooks/postmark</code> with all six events and the <code>x-webhook-token</code> header, then paste the ID here. Marketing sends are blocked until this is set; utility emails are unaffected. It must be the host&apos;s own stream, never {PLATFORM_NAME}&apos;s shared <code>broadcast</code> stream.
            </>
          )}
        >
          {(p) => (
            <input {...p} type="text" value={streamId} onChange={(e) => setStreamId(e.target.value)} maxLength={64} placeholder="colm-events" className={FULL} />
          )}
        </Field>
        <Note>
          The from-address must be on a domain that&apos;s verified for sending: a dedicated
          host domain from the section above, or an un1tdublin.com address as an interim.
        </Note>
        {error && <NoteStrip>{error}</NoteStrip>}
        <div className={ACTIONS}>
          <Button type="submit" icon={Save} loading={saving}>Save sender defaults</Button>
          {saved && <Done>Saved.</Done>}
        </div>
      </form>
    </FormSection>
  )
}
