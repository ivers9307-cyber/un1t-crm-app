'use client'

// MAIL-SIG.1 — the rich-signature editor section of the /account card.
//
// Structured FIELDS, never markup: the operator types name/title/phone,
// uploads a headshot, and lists up to MAX_SIGNATURE_LINKS http(s) links. The
// shared renderer (renderRichSignature, src/lib/email-signature.js) is the
// ONLY thing that turns those fields into HTML — the preview here calls the
// exact same function the send path calls, inside a fully sandboxed iframe
// (sandbox="", srcDoc — no scripts, no same-origin). The rendered HTML is
// never written into the page's own DOM: it exists only as the iframe's
// srcDoc attribute, so nothing an operator types can execute in the CRM.
//
// MAILFIX-SIGTRUTH.1 — the preview renders the EFFECTIVE signature, not the
// typed one. Every real send resolves through effectiveRichSignature() with
// the SENDING studio's context: the note line is always the studio name, and
// phone/links are the studio's own whenever its card defines them. The old
// preview showed exactly what was typed, so a coach could see (and believe)
// text that never sends. Now:
//   • the studio context rides GET /api/me/preferences (fetched here on
//     mount). UNTIL IT SETTLES THE PREVIEW SHOWS A PLACEHOLDER, never the
//     un-resolved draft — a first paint of the typed values is a preview of
//     an email that will never exist. Settled but UNRESOLVED (the GET
//     failed, or it offered no studio at all) shows ONE LINE saying the
//     preview is unavailable — no frame, no plain-text pane. The studio
//     line is never absent at send (loadSignatureContext reads the studio
//     name for any location), so there is no truthful "no-studio" preview
//     to fall back to; a frame of the person's own values would be a
//     picture of an email that never goes out;
//   • the preview runs the send's own exported resolver over the LIVE draft,
//     defaulting to the active location, with a small per-studio switch
//     across the studios the caller can SEND from (has_mailbox; if none has
//     a mailbox, every permitted studio is offered so the preview still
//     resolves for a real one);
//   • the NOTE input is gone — the studio line always wins at send, so a
//     typed note cannot survive any send. The field stays accepted
//     server-side (back-compat), a STORED note is stripped from the preview
//     payload unconditionally, so it can never render here again, AND the
//     save always sends note:'' — a legacy value must not reach the wire,
//     since on a blipped locations read at send it is the one value no
//     surface can show or edit;
//   • a successful save marks localStorage (markSignatureUpdated) so a
//     composer left open in another tab refetches — the hint's own "Edit
//     signature" link opens this page in a new tab, so that IS the flow.
//
// The toggle maps to email_signature_rich.enabled — and since
// MAIL-SIGDEFAULT.1 it governs ONLY the personal part of the signature
// (name, title, photo, own phone/links as the studio's fallback). The STUDIO
// block — the sending studio's name, phone and links off its Email settings
// card — goes out on every send whether the toggle is on or off, so the
// preview below renders in BOTH states through resolveSendSignature, the
// exact function the send routes call: toggle off at a configured studio
// shows the studio block with the plain-text sign-off above it; toggle off at
// a studio with no card shows nothing here (the plain pane above already
// shows that send). This section holds the drafted personal fields for
// later while off. (Both are edited HERE, at /account — there is no mobile
// editor; this page works fine in a phone browser.)
//
// photo_url is only ever set from POST /api/me/signature-photo's response —
// /api/me/preferences refuses any other origin, so hand-typing a URL is not
// offered at all.
//
// All branchable logic lives in ./rich-signature-draft.js (tested there) and
// src/lib/signature-context.js; this file is the shell.

import { useEffect, useRef, useState } from 'react'
import { Plus, X, Upload, ImageOff } from 'lucide-react'
import NoteStrip from '@/components/NoteStrip'
import { Button, Field } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import { SwitchRow } from '@/components/staff-form/parts'
import { changeProblem } from '@/components/money/answers'
import { HINT, LABEL, ON_CARD, PREVIEW, SavedTag } from './parts'
import { resolveSendSignature } from '@/lib/email-signature'
import { signatureContextFor, signatureStudiosToOffer } from '@/lib/signature-context'
import { markSignatureUpdated } from '@/components/mail/SignatureHint'
import { compressImageForUpload, parseUploadResponse } from '@/lib/landing-media-upload'
import {
  RICH_FIELD_CAPS,
  PHOTO_ACCEPT,
  richDraftFromSaved,
  canAddLink,
  richDraftErrors,
  buildRichPayload,
  payloadsEqual,
  photoFileError,
  previewSrcDocFromHtml,
} from './rich-signature-draft'

const FULL = `${INPUT} w-full`
const PROBLEM = 'mt-1 text-sm text-un1t-danger'

// The note never reaches the wire from here (header). Applied to the save
// payload AND the saved baseline, so a legacy stored note is not a spurious
// "unsaved change" on load — it is simply gone at the next save.
const withoutNote = (p) => ({ ...p, note: '' })

/**
 * @param {object|null} initialRich  the saved profiles.email_signature_rich
 * @param {string} plainSignature  the LIVE, normalised plain-text column from
 *        the textarea above (MAIL-SIGDEFAULT.1) — it rides above the studio
 *        block at send when the toggle is off, so the preview needs it
 */
export default function RichSignatureEditor({ initialRich = null, plainSignature = '' }) {
  const [draft, setDraft] = useState(() => richDraftFromSaved(initialRich))
  const [savedPayload, setSavedPayload] = useState(() => withoutNote(buildRichPayload(richDraftFromSaved(initialRich))))
  const [saving, setSaving] = useState(false)
  const [status, setStatus] = useState(null) // 'saved' | 'error'
  const [error, setError] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState(null)
  const fileRef = useRef(null)

  // MAILFIX-SIGTRUTH.1 — the per-studio signature context, off the same GET
  // the composers' hint reads. `contextsLoaded` flips on settle (success OR
  // failure); until then the preview shows a placeholder, never the draft.
  const [contexts, setContexts] = useState([])
  const [contextsLoaded, setContextsLoaded] = useState(false)
  const [previewLocationId, setPreviewLocationId] = useState(null)
  useEffect(() => {
    let cancelled = false
    fetch('/api/me/preferences')
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return
        if (j?.success && j.data) {
          const list = Array.isArray(j.data.signature_contexts) ? j.data.signature_contexts : []
          setContexts(list)
          // Chips = studios the caller can SEND from (has_mailbox), else all.
          // Default to the ACTIVE location when it is among them; otherwise
          // the first offered studio.
          const offered = signatureStudiosToOffer(list)
          const active = j.data.active_location_id
          setPreviewLocationId(
            offered.some((c) => c.location_id === active) ? active : (offered[0]?.location_id || null)
          )
        }
        // Set in the SAME callback as the contexts so React batches them into
        // one render — the placeholder must never flash after the caption.
        setContextsLoaded(true)
      })
      .catch(() => { if (!cancelled) setContextsLoaded(true) })
    return () => { cancelled = true }
  }, [])

  const payload = withoutNote(buildRichPayload(draft))
  const errors = richDraftErrors(draft)
  const dirty = !payloadsEqual(payload, savedPayload)

  const offeredStudios = signatureStudiosToOffer(contexts)
  const previewStudioNames = offeredStudios.map((c) => c.location_name).filter(Boolean)
  // Settled, and nothing to resolve against: the GET failed, or it offered
  // no studio. There is no truthful preview in that state (header).
  const unresolved = contextsLoaded && offeredStudios.length === 0

  // THE PREVIEW IS THE SEND, RESOLVED — through resolveSendSignature, the
  // exact function the three send routes call (MAIL-SIGDEFAULT.1), over the
  // LIVE draft and the LIVE plain column, in BOTH toggle states. The NOTE is
  // already stripped (payload above — the studio line replaces it at every
  // send, so a stored note must never render here, on any path). `payload`
  // carries the draft's own `enabled`, so the resolver applies the send's own
  // gate on the raw value: an enabled-but-empty draft is "no personal part"
  // and previews the STUDIO block (with the plain sign-off above it) —
  // precisely what would go out. Live typing re-runs this per keystroke,
  // client-side. Nothing here renders until the context has SETTLED and
  // RESOLVED (see below).
  const resolved = contextsLoaded && !unresolved
    ? resolveSendSignature(
        { email_signature: plainSignature, email_signature_rich: payload },
        signatureContextFor(contexts, previewLocationId)
      )
    : null
  const srcDoc = resolved ? previewSrcDocFromHtml(resolved.html) : null
  const previewText = resolved ? resolved.text : null
  // With the toggle ON the preview area always shows (placeholder, one-line
  // unavailable, frame, or the fill-in hint). OFF, it shows only when a block
  // actually resolves — the studio's — so a card-less studio adds no empty
  // panel under a toggle the person left alone.
  const showPreview = draft.enabled || Boolean(srcDoc)

  const set = (key) => (e) => {
    const value = e.target.value
    setDraft((d) => ({ ...d, [key]: value }))
  }
  const setLink = (i, key) => (e) => {
    const value = e.target.value
    setDraft((d) => ({
      ...d,
      links: d.links.map((row, idx) => (idx === i ? { ...row, [key]: value } : row)),
    }))
  }

  async function handleSave() {
    setSaving(true)
    setStatus(null)
    setError(null)
    try {
      const res = await fetch('/api/me/preferences', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email_signature_rich: payload }),
      })
      const j = await res.json()
      if (!j.success) {
        // A failed save keeps the draft on screen — nothing below resets
        // state — and shows the server's words, issues included.
        const issues = Array.isArray(j.issues) && j.issues.length
          ? `: ${j.issues.map((i) => i.message).join('; ')}`
          : ''
        throw new Error((j.error || 'Failed to save') + issues)
      }
      setSavedPayload(payload)
      // A composer left open in another tab refetches on this signal.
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

  async function handleFile(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // allow picking the same file again after a failure
    if (!file) return
    setUploadError(null)
    // Same helper pair every browser uploader here uses (CLAUDE.md):
    // downscale in the browser, and never bare-.json() the response.
    const toSend = await compressImageForUpload(file)
    const pre = photoFileError(toSend)
    if (pre) {
      setUploadError(pre)
      return
    }
    setUploading(true)
    try {
      const fd = new FormData()
      fd.append('file', toSend, toSend.name || file.name || 'photo')
      const res = await fetch('/api/me/signature-photo', { method: 'POST', body: fd })
      const parsed = await parseUploadResponse(res)
      if (!parsed.success || !parsed.url) throw new Error(parsed.error || 'Upload failed, try again')
      // The response url is the ONLY value photo_url is ever set from.
      setDraft((d) => ({ ...d, photo_url: parsed.url }))
    } catch (err) {
      setUploadError(changeProblem(err, 'The photo did not upload. Try again.'))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="border-t border-un1t-border pt-4">
      <SwitchRow
        label="Personal rich signature"
        hint="Your name, role and photo laid out as an email footer, with the studio’s name, phone and links underneath. While this is off the studio block still goes out on its own, with your plain-text sign-off above it if you’ve written one. Edit either one here, at crm.repset.ie/account; it works in a phone browser too."
        checked={draft.enabled}
        disabled={saving}
        onChange={(enabled) => setDraft((d) => ({ ...d, enabled }))}
      />

      {draft.enabled && (
        <div className="mt-4 space-y-4">
          {/* Photo */}
          <div>
            <div className={`mb-1 ${LABEL}`}>Photo</div>
            {draft.photo_url ? (
              <div className="flex items-center gap-3">
                <img
                  src={draft.photo_url}
                  alt="Signature photo"
                  className="h-14 w-14 rounded-full border border-un1t-border object-cover"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="max-md:h-11"
                  icon={ImageOff}
                  onClick={() => setDraft((d) => ({ ...d, photo_url: null }))}
                >
                  Remove photo
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className={ON_CARD}
                icon={Upload}
                loading={uploading}
                onClick={() => fileRef.current?.click()}
              >
                Upload photo
              </Button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept={PHOTO_ACCEPT}
              onChange={handleFile}
              className="hidden"
              aria-label="Signature photo file"
            />
            <p className="mt-1 text-sm text-un1t-subtle">JPEG, PNG or WebP, under 2MB.</p>
            {uploadError && (
              <p role="alert" className={PROBLEM}>{uploadError}</p>
            )}
          </div>

          {/* Fields. NO NOTE INPUT (MAILFIX-SIGTRUTH.1): the studio line
              always replaces the note at send, so a typed note cannot
              survive any send — offering the box was an invitation to write
              text that never leaves the building. The Title placeholder is
              role-only for the same reason: the studio name follows the
              account you send from, so baking it into the title would render
              "… UN1T Stillorgan · UN1T Stillorgan" on a real send. */}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field id="sig-rich-name" label="Name">
              {(props) => (
                <input {...props} value={draft.name} onChange={set('name')} disabled={saving}
                  maxLength={RICH_FIELD_CAPS.name} placeholder="Sarah Doyle" className={FULL} />
              )}
            </Field>
            <Field id="sig-rich-title" label="Title">
              {(props) => (
                <input {...props} value={draft.title} onChange={set('title')} disabled={saving}
                  maxLength={RICH_FIELD_CAPS.title} placeholder="Head Coach" className={FULL} />
              )}
            </Field>
            <Field id="sig-rich-phone" label="Phone">
              {(props) => (
                <input {...props} value={draft.phone} onChange={set('phone')} disabled={saving}
                  maxLength={RICH_FIELD_CAPS.phone} placeholder="01 234 5678" className={FULL} />
              )}
            </Field>
          </div>

          {/* Links */}
          <div>
            <div className={`mb-1 ${LABEL}`}>Links</div>
            <div className="space-y-2">
              {draft.links.map((row, i) => (
                <div key={i}>
                  <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <input
                      aria-label={`Link ${i + 1} label`}
                      value={row.label}
                      onChange={setLink(i, 'label')}
                      disabled={saving}
                      maxLength={RICH_FIELD_CAPS.link_label}
                      placeholder="Instagram"
                      className={`${INPUT} w-full sm:w-40 sm:shrink-0`}
                    />
                    <input
                      aria-label={`Link ${i + 1} URL`}
                      value={row.url}
                      onChange={setLink(i, 'url')}
                      disabled={saving}
                      maxLength={RICH_FIELD_CAPS.link_url}
                      placeholder="https://instagram.com/un1tdublin"
                      className={`${INPUT} min-w-0 flex-1`}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="max-md:h-11 max-md:w-11"
                      icon={X}
                      aria-label={`Remove link ${i + 1}`}
                      onClick={() => setDraft((d) => ({ ...d, links: d.links.filter((_, idx) => idx !== i) }))}
                    />
                  </div>
                  {errors.links[i] && (
                    <p role="alert" className={PROBLEM}>{errors.links[i]}</p>
                  )}
                </div>
              ))}
            </div>
            {canAddLink(draft.links) && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                icon={Plus}
                className={`mt-2 ${ON_CARD}`}
                onClick={() => setDraft((d) => ({ ...d, links: [...d.links, { label: '', url: '' }] }))}
              >
                Add link
              </Button>
            )}
          </div>

        </div>
      )}

      {/* Preview — the shared renderer inside a sandboxed iframe, resolved
          for the SENDING studio (MAILFIX-SIGTRUTH.1) through the send's own
          resolveSendSignature — in BOTH toggle states (MAIL-SIGDEFAULT.1):
          off, it shows the studio block that goes out regardless. */}
      {showPreview && (
          <div className="mt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className={LABEL}>
                How it lands
              </div>
              {/* The per-studio switch — only when there is a real choice.
                  Minimal by design: chips, no dropdown ceremony. */}
              {offeredStudios.length > 1 && (
                <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Preview sending studio">
                  {offeredStudios.map((c) => (
                    <button
                      key={c.location_id}
                      type="button"
                      onClick={() => setPreviewLocationId(c.location_id)}
                      aria-pressed={previewLocationId === c.location_id}
                      className={chipClasses(previewLocationId === c.location_id)}
                    >
                      {c.location_name || 'Studio'}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {!contextsLoaded ? (
              /* Never the un-resolved draft: until the studio context has
                 settled there is nothing truthful to show. */
              <p className={`mt-1 ${HINT}`}>Resolving your studio…</p>
            ) : unresolved ? (
              /* Settled, nothing to resolve against — one line, no frame, no
                 plain-text pane. The saved signature is unaffected: the send
                 resolves the studio for itself. */
              <p className={`mt-1 ${HINT}`}>
                Couldn&rsquo;t resolve your studio, so the preview is unavailable. Your saved signature
                still sends with the studio&rsquo;s details.
              </p>
            ) : srcDoc ? (
              <>
                <iframe
                  title="Signature preview"
                  sandbox=""
                  srcDoc={srcDoc}
                  className="mt-1 h-44 w-full rounded-lg border border-dashed border-un1t-border bg-white"
                />
                <div className={`mt-2 ${PREVIEW}`}>
                  <div className={LABEL}>
                    Plain-text version (older mail clients, and the fallback)
                  </div>
                  <pre className="mt-1 whitespace-pre-wrap break-words font-sans text-sm text-un1t-subtle">{previewText}</pre>
                </div>
              </>
            ) : (
              <p className={`mt-1 ${HINT}`}>
                Fill in a field above to see the preview.
              </p>
            )}
            {/* The one quiet caption: which parts follow the sending studio,
                and the studio names they resolve to (the has_mailbox chips —
                a grant-less coach may still be over-offered one, which is
                the smaller harm). */}
            {previewStudioNames.length > 0 && (
              <p className={`mt-2 ${HINT}`}>
                The studio name, phone and links follow the account you send from.{' '}
                {previewStudioNames.length === 1
                  ? <>Shown for the studio you can send from: <span className="text-un1t-text">{previewStudioNames[0]}</span>.</>
                  : <>Shown for the studios you can send from: <span className="text-un1t-text">{previewStudioNames.join(' or ')}</span>, whichever you send from.</>}
              </p>
            )}
          </div>
      )}

      {status === 'error' && <NoteStrip className="mt-4">{error}</NoteStrip>}
      <div className="mt-4 flex items-center gap-3">
        <Button type="button" onClick={handleSave} loading={saving} disabled={!dirty || !errors.valid}>
          Save rich signature
        </Button>
        <SavedTag show={status === 'saved'} />
      </div>
    </div>
  )
}
