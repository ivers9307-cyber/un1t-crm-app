'use client'

// EMAIL-TICKET.5 — the per-user email signature editor, on /account.
//
// It lives here rather than in a ticket-inbox setting because a signature is a
// person's name and role, not a studio's configuration: someone working two
// studios signs off the same way in both (mig 493 stores it on profiles, not
// per location). /account is where every other self-service preference lives.
//
// Saves via PATCH /api/me/preferences — the same route AccountForm uses, and
// the same authorisation model: there is no `id` parameter, so the server
// writes profiles.id = getCurrentUser().id and nothing else. A user cannot
// rewrite what a colleague's replies go out signed as.
//
// PLAIN TEXT. The textarea is plain, the column is plain, and the reply route
// escapes it with the same three replacements it uses on the reply body.
// Anything HTML-shaped typed in here goes out as literal characters, which is
// the point: it is the one path where an operator's own text reaches outbound
// mail, so it must not be a markup path.

import { useState } from 'react'
import NoteStrip from '@/components/NoteStrip'
import { Button, Field } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { changeProblem } from '@/components/money/answers'
import { HINT, LABEL, PREVIEW, Panel, SavedTag } from './account/parts'
import { MAX_SIGNATURE_LENGTH, SIGNATURE_SEPARATOR, normalizeSignature } from '@/lib/email-signature'
import RichSignatureEditor from '@/components/account/RichSignatureEditor'
import { markSignatureUpdated } from '@/components/mail/SignatureHint'

// MAIL-SIG.1 adds the structured rich signature as a section of this card
// (RichSignatureEditor — toggle, fields, photo, links, sandboxed preview).
// The plain-text editor above it is UNCHANGED on purpose: it is the fallback
// whenever the rich signature is off or can't render. The two sections save
// independently — the plain path's behaviour is byte-for-byte what shipped
// with EMAIL-TICKET.5.
//
// MAILFIX-SIGTRUTH.1 — this card is the ONLY editor for both signatures.
// There is no mobile editor (an earlier comment here claimed the mobile app
// edited the plain column — it never did); on a phone, this same page at
// crm.repset.ie/account is the way to change either one.
//
// MAIL-SIGDEFAULT.1 — the STUDIO block (the sending studio's name, phone and
// links, set on its Email settings card) now goes out on every send, opted
// in or not. Everything on this card is the PERSON'S part: the plain text is
// their own sign-off (it rides ABOVE the studio block), and the rich toggle
// below adds name/role/photo. The live plain value is handed to the rich
// editor so its preview can show the plain-over-studio send while the toggle
// is off — the same resolver the send routes run.

export default function EmailSignatureForm({ initialSignature = '', initialRich = null }) {
  const [signature, setSignature] = useState(initialSignature || '')
  const [saved, setSaved] = useState(normalizeSignature(initialSignature))
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState(null) // 'saved' | 'error'
  const [error, setError] = useState(null)

  const normalized = normalizeSignature(signature)
  const dirty = normalized !== saved

  async function handleSave() {
    setSaving(true); setStatus(null); setError(null)
    try {
      const res = await fetch('/api/me/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email_signature: normalized }),
      })
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'Failed to save')
      setSaved(normalized)
      // A composer left open in another tab refetches on this signal
      // (SignatureHint listens for the storage event).
      markSignatureUpdated()
      setStatus('saved')
      setTimeout(() => setStatus(null), 2500)
    } catch (e) {
      setStatus('error')
      setError(changeProblem(e))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Panel
      title="Email signature"
      hint="Added to the end of every email you send from the inbox, never to internal notes. Your studio’s signature block (its name, phone and links, set on the studio’s Email settings) is added for everyone automatically. What you write here is your own sign-off, added above it."
    >
      <Field id="email-signature" label="Email signature" hint={`Plain text only, ${normalized.length}/${MAX_SIGNATURE_LENGTH} characters.`}>
        {(props) => (
          <textarea
            {...props}
            value={signature}
            onChange={(e) => setSignature(e.target.value)}
            rows={4}
            maxLength={MAX_SIGNATURE_LENGTH}
            disabled={saving}
            // Role-only, like the rich Title placeholder: the studio's name and
            // phone follow the account you send from and are added underneath,
            // so inviting them here would double them on a real send.
            placeholder={'Sarah Doyle\nHead Coach'}
            className={`${INPUT} w-full`}
          />
        )}
      </Field>

      {normalized && (
        <div className={PREVIEW}>
          {/* MAIL-FOLLOWUPS.1 — "Your sign-off", not "How it lands": this
              box previews the PERSON'S part alone, while the studio block
              that goes out underneath it is shown in the rich editor's own
              "How it lands" frame below. Two boxes with the same label
              showed two different things. */}
          <div className={LABEL}>Your sign-off</div>
          <pre className={`mt-1 whitespace-pre-wrap break-words font-sans ${HINT}`}>
            {`…your reply\n\n${SIGNATURE_SEPARATOR}\n${normalized}`}
          </pre>
        </div>
      )}
      {status === 'error' && <NoteStrip>{error}</NoteStrip>}
      <div className="flex items-center gap-3">
        <Button type="button" onClick={handleSave} loading={saving} disabled={!dirty}>{saving ? 'Saving…' : 'Save'}</Button>
        <SavedTag show={status === 'saved'} />
      </div>

      <RichSignatureEditor initialRich={initialRich} plainSignature={normalized} />
    </Panel>
  )
}
