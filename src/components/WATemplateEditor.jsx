'use client'

import WhatsAppTemplatePreview from '@/components/WhatsAppTemplatePreview'
import ReviewHistory from './wa-template-editor/ReviewHistory'
import DetailsFields from './wa-template-editor/DetailsFields'
import HeaderFields from './wa-template-editor/HeaderFields'
import BodyFields from './wa-template-editor/BodyFields'
import FooterField from './wa-template-editor/FooterField'
import ButtonsFields from './wa-template-editor/ButtonsFields'
import { useState, useRef, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Save, Send, Trash2 } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import TemplateEditorFrame from '@/components/template-editor/TemplateEditorFrame'
import { inWords, STATUS_TONE } from './wa-template-editor/status'
import { createBrowserClient } from '@/lib/supabase'
import { validateTemplateMedia, resubmitMediaFields } from '@/lib/template-media'
import { extractVariableIndexes, extractNamedVariables, buildBodyExample, buildNamedBodyExample, buildHeaderTextExample, missingSampleError, samplesFromExample, samplesFromNamedExample } from '@/lib/whatsapp-template-samples'
import { templateButtonsError, normalizeButtonsForMeta } from '@/lib/whatsapp-template-buttons'
import { isTemplateSubmitted } from '@/lib/whatsapp-template-fields'

import { listWaTemplateGroups } from '@shared/wa-template-groups'

// Parse a route response defensively. Infra layers answer in plain text
// (Vercel's ~4.5 MB body cap returns a literal "Request Entity Too
// Large" page) — blind res.json() on that produced the old
// `Unexpected token 'R'` mystery error.
async function readJson(res) {
  const text = await res.text()
  try {
    return JSON.parse(text)
  } catch {
    return { success: false, error: `Upload failed (HTTP ${res.status}): ${text.slice(0, 80)}` }
  }
}

// validateBody() failures return { error: 'Invalid request body',
// issues: [{ path, message }] } — without the issues, the operator sees
// a generic banner with no clue which field to fix. Fold them in.
function errorMessageFrom(result, fallback) {
  const base = result?.error || fallback
  const issues = Array.isArray(result?.issues) ? result.issues : []
  if (issues.length === 0) return base
  const detail = issues.map((i) => `${i.path || 'body'}: ${i.message}`).join('; ')
  return `${base}: ${detail}`
}

const INFO = 'rounded-lg bg-tone-neutral p-3 text-sm text-tone-neutral-ink'

// WATPLROLE.1 — `canManage` is MANAGER_ROLES at the template's location (the
// new page: the active studio), computed by the page with the routes' rule.
// Without it: no Submit/Update, no Delete, no resubmit, and a rejected
// template's fields stay read-only. The display group still self-saves.
// Defaults to false so a caller that forgets it offers nothing the route refuses.
export default function WATemplateEditor({ template, locationId, userId, events = [], canManage = false }) {
  const router = useRouter()
  const isEditing = !!template
  // WATPLPUT.1 — the PUT route's own reading (a Meta id counts too), so Update
  // is never offered for a template the route answers 409.
  const isSubmitted = isTemplateSubmitted(template)
  const isRejectedOrPaused = ['REJECTED', 'PAUSED'].includes(template?.status)
  const canResubmit = canManage && isRejectedOrPaused
  // A submitted template's fields are read-only, unless it can be sent again.
  const locked = isSubmitted && !canResubmit

  const [name, setName] = useState(template?.name || '')
  const [category, setCategory] = useState(template?.category || 'MARKETING')
  const [language, setLanguage] = useState(template?.language || 'en')
  // WA-TPL-GROUPS (mig 450) — local-only picker grouping. Editable at any
  // status: for unsubmitted templates it rides the main save payload; for
  // submitted ones (Save disabled — Meta fields are locked) it self-saves
  // on blur via its own PUT.
  const [displayGroup, setDisplayGroup] = useState(template?.display_group || '')
  const [groupSaved, setGroupSaved] = useState(false)
  const [groupSuggestions, setGroupSuggestions] = useState([])
  const [saving, setSaving] = useState(false)
  const [resubmitting, setResubmitting] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState(null)
  const [groupError, setGroupError] = useState(null)
  const [ask, askDialog] = useAsk()

  // Group suggestions for the datalist — the groups already in use at this
  // location, so naming stays consistent across staff.
  useEffect(() => {
    if (!locationId) return
    let cancelled = false
    fetch(`/api/whatsapp/templates?location_id=${locationId}`)
      .then(readJson)
      .then(data => {
        if (!cancelled && data.success) setGroupSuggestions(listWaTemplateGroups(data.templates || []))
      })
      .catch(() => { /* best-effort — suggestions only */ })
    return () => { cancelled = true }
  }, [locationId])

  async function saveGroupOnly() {
    if (!isEditing || !isSubmitted) return   // unsubmitted templates carry it in the main save payload
    const next = displayGroup.trim() || null
    if (next === (template?.display_group || null)) return
    setGroupError(null)
    try {
      const result = await fetch(`/api/whatsapp/templates/${template.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ display_group: next }),
      }).then(readJson)
      if (result.success) setGroupSaved(true)
      else setGroupError(`The group was not saved. ${errorMessageFrom(result, 'Try again.')}`)
    } catch (err) {
      setGroupError(`The group was not saved. ${err.message}`)
    }
  }

  // Component state
  const existingComponents = template?.components || []
  const existingHeader = existingComponents.find(c => c.type === 'HEADER')
  const existingBody = existingComponents.find(c => c.type === 'BODY')
  const existingFooter = existingComponents.find(c => c.type === 'FOOTER')
  const existingButtons = existingComponents.find(c => c.type === 'BUTTONS')

  const [headerFormat, setHeaderFormat] = useState(existingHeader?.format || 'NONE')
  const [headerText, setHeaderText] = useState(existingHeader?.text || '')
  const [bodyText, setBodyText] = useState(existingBody?.text || '')
  const [footerText, setFooterText] = useState(existingFooter?.text || '')
  const [buttons, setButtons] = useState(existingButtons?.buttons || [])

  // Meta requires an example (sample) value per {{n}} variable at CREATE time,
  // or the template is rejected. Seed from the existing template when editing.
  const [bodySamples, setBodySamples] = useState(() => ({
    ...samplesFromExample(existingBody?.example?.body_text?.[0]),
    ...samplesFromNamedExample(existingBody?.example?.body_text_named_params),
  }))
  const [headerSamples, setHeaderSamples] = useState(() => samplesFromExample(existingHeader?.example?.header_text))
  const bodyVars = [...extractVariableIndexes(bodyText), ...extractNamedVariables(bodyText)]
  const headerVars = headerFormat === 'TEXT' ? [...extractVariableIndexes(headerText), ...extractNamedVariables(headerText)] : []
  // Gates both submit paths; the live variant drives the inline hint, so the
  // operator sees a broken button while typing rather than after a round trip
  // to Meta (which answers with a bare, unactionable "Invalid parameter").
  const buttonError = templateButtonsError(buttons)
  const liveButtonError = templateButtonsError(buttons, { ignoreEmptyLabels: true })

  // Header media — handle is what Meta needs at template-approval time;
  // url is what we feed Meta at SEND time. Both come back from
  // /api/whatsapp/templates/upload-media in one round trip.
  const [mediaHandle, setMediaHandle] = useState(template?.header_media_handle || null)
  const [mediaUrl, setMediaUrl] = useState(template?.header_media_url || null)
  const [mediaPath, setMediaPath] = useState(template?.header_media_path || null)
  const [mediaName, setMediaName] = useState('')
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState(null)
  const fileInputRef = useRef(null)

  // Three-step upload: the file bytes go DIRECTLY from the browser to
  // Supabase Storage (signed URL) and never transit our API — Vercel
  // caps serverless request bodies at ~4.5 MB, which 413'd every real
  // video (Meta's video cap is 16 MB). See src/lib/template-media.js.
  async function handleMediaUpload(e) {
    const file = e.target.files?.[0]
    if (!file) return
    setUploading(true)
    setUploadError(null)
    try {
      // Instant pre-check against Meta's caps — same validator the
      // server enforces; saves uploading a doomed file.
      const pre = validateTemplateMedia({ format: headerFormat, mime: file.type, size: file.size, fileName: file.name })
      if (!pre.ok) {
        setUploadError(pre.error)
        return
      }

      // 1. Mint a signed direct-to-storage upload slot (tiny JSON).
      const signRes = await fetch('/api/whatsapp/templates/upload-media/sign', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          format: headerFormat,
          mime: file.type,
          size: file.size,
          file_name: file.name,
          location_id: locationId || undefined,
        }),
      })
      const sign = await readJson(signRes)
      if (!sign.success) {
        setUploadError(sign.error || 'Could not start the upload')
        return
      }

      // 2. Browser → Supabase Storage directly (bypasses Vercel).
      const supabase = createBrowserClient()
      const { error: upErr } = await supabase.storage
        .from('whatsapp-templates')
        .uploadToSignedUrl(sign.path, sign.token, file, { contentType: file.type })
      if (upErr) {
        setUploadError(`Storage upload failed: ${upErr.message}`)
        return
      }

      // 3. Finalise — the server pulls the object and pushes it through
      //    Meta's resumable upload for the approval handle.
      const res = await fetch('/api/whatsapp/templates/upload-media', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          path: sign.path,
          format: headerFormat,
          mime: file.type,
          file_name: file.name,
          location_id: locationId || undefined,
        }),
      })
      const j = await readJson(res)
      if (!j.success) {
        setUploadError(j.error || 'Upload failed')
        return
      }
      setMediaHandle(j.handle)
      setMediaUrl(j.url)
      setMediaPath(j.path)
      setMediaName(j.file_name)
      if (j.meta_error) {
        // Storage upload worked but Meta upload didn't — surface so the
        // operator knows the template won't pass approval until they
        // retry. Picker stays so they can re-upload.
        setUploadError(`Meta upload failed (handle missing): ${j.meta_error}. Try again or contact support.`)
      }
    } catch (err) {
      setUploadError(err.message || 'Network error')
    } finally {
      setUploading(false)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  function clearMedia() {
    setMediaHandle(null)
    setMediaUrl(null)
    setMediaPath(null)
    setMediaName('')
    setUploadError(null)
  }

  function buildComponents() {
    const components = []

    if (headerFormat !== 'NONE') {
      const header = { type: 'HEADER', format: headerFormat }
      if (headerFormat === 'TEXT') {
        header.text = headerText
        const headerExample = buildHeaderTextExample(headerText, headerSamples)
        if (headerExample) header.example = headerExample
      } else if (mediaHandle) {
        // Real handle from Meta's Resumable Upload API. Required for
        // IMAGE / VIDEO / DOCUMENT headers — Meta needs an actual
        // example asset to review the template, a placeholder URL
        // gets the template rejected.
        header.example = { header_handle: [mediaHandle] }
      }
      components.push(header)
    }

    if (bodyText) {
      const bodyComp = { type: 'BODY', text: bodyText }
      // Operator-entered sample values → Meta's example payload (required for
      // approval when the body has variables). NAMED {{param}} bodies use
      // body_text_named_params; classic {{n}} bodies keep body_text.
      const bodyExample = buildNamedBodyExample(bodyText, bodySamples) || buildBodyExample(bodyText, bodySamples)
      if (bodyExample) bodyComp.example = bodyExample
      components.push(bodyComp)
    }

    if (footerText) {
      components.push({ type: 'FOOTER', text: footerText })
    }

    if (buttons.length > 0) {
      // Drops a sample left behind after the operator removed the variable from
      // a link — Meta rejects an example on a static URL button.
      components.push({ type: 'BUTTONS', buttons: normalizeButtonsForMeta(buttons) })
    }

    return components
  }

  async function handleSave() {
    if (!name || !bodyText) {
      setError('Template name and body text are required')
      return
    }
    if (['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerFormat) && !mediaHandle) {
      setError(`A ${headerFormat.toLowerCase()} file must be uploaded before submitting. Meta requires a real example asset for media headers.`)
      return
    }
    // Meta answers a malformed button with a bare "Invalid parameter" that names
    // neither the button nor the rule — check the whole rule set here instead.
    if (buttonError) {
      setError(buttonError)
      return
    }
    // Meta rejects a body that mixes parameter formats — force one style.
    if (extractVariableIndexes(bodyText).length && extractNamedVariables(bodyText).length) {
      setError('Use either numbered ({{1}}) or named ({{first_name}}) variables, not both')
      return
    }
    const sampleError = missingSampleError({
      bodyText,
      headerText: headerFormat === 'TEXT' ? headerText : '',
      bodySamples,
      headerSamples,
    })
    if (sampleError) {
      setError(sampleError)
      return
    }

    // Meta requires lowercase with underscores only
    const cleanName = name.toLowerCase().replace(/[^a-z0-9_]/g, '_')

    setSaving(true)
    setError(null)

    try {
      const payload = {
        name: cleanName,
        category,
        language,
        components: buildComponents(),
        parameter_format: extractNamedVariables(bodyText).length ? 'NAMED' : 'POSITIONAL',
        location_id: locationId,
        created_by: userId,
        // Persist the upload metadata so runtime sends can reach the
        // media without operators having to re-supply a URL each time.
        header_media_handle: mediaHandle,
        header_media_url: mediaUrl,
        header_media_path: mediaPath,
        display_group: displayGroup.trim() || null,
      }

      const url = isEditing ? `/api/whatsapp/templates/${template.id}` : '/api/whatsapp/templates'
      const method = isEditing ? 'PUT' : 'POST'

      const result = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }).then(readJson)

      if (!result.success) throw new Error(errorMessageFrom(result, 'Save failed'))

      router.push('/communications/templates?channel=whatsapp')
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setSaving(false)
    }
  }

  async function handleResubmit() {
    // Resubmit edits can add/change {{n}} variables too — enforce the same
    // sample-value requirement as a fresh submit before rebuilding components.
    const sampleError = missingSampleError({
      bodyText,
      headerText: headerFormat === 'TEXT' ? headerText : '',
      bodySamples,
      headerSamples,
    })
    if (sampleError) {
      setError(sampleError)
      return
    }
    if (buttonError) {
      setError(buttonError)
      return
    }
    setResubmitting(true)
    setError(null)
    try {
      const result = await fetch(`/api/whatsapp/templates/${template.id}/resubmit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // WATPLRESUBMEDIA.1 — a newly uploaded header file goes too, or the
        // row keeps the old header_media_url and every send the old picture.
        body: JSON.stringify({
          category,
          components: buildComponents(),
          ...resubmitMediaFields(template, { handle: mediaHandle, url: mediaUrl, path: mediaPath }, headerFormat),
        }),
      }).then(readJson)
      if (!result.success) throw new Error(errorMessageFrom(result, 'Resubmit failed'))
      router.push('/communications/templates?channel=whatsapp')
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setResubmitting(false)
    }
  }

  async function handleDelete() {
    if (!(await ask({
      title: `Delete "${template.name}"?`,
      body: 'It will also be removed from your Meta account, and any automation still sending it will fail. This cannot be undone.',
      confirmLabel: 'Delete',
      danger: true,
    }))) return
    setDeleting(true)
    setError(null)
    try {
      const result = await fetch(`/api/whatsapp/templates/${template.id}`, { method: 'DELETE' }).then(readJson)
      if (!result.success) throw new Error(errorMessageFrom(result, 'Delete failed'))
      router.push('/communications/templates?channel=whatsapp')
      router.refresh()
    } catch (err) {
      setError(err.message)
      setDeleting(false)
    }
  }

  function addButton(type) {
    if (buttons.length >= 3) return
    const newButton = type === 'URL'
      ? { type: 'URL', text: '', url: '' }
      : type === 'PHONE_NUMBER'
      ? { type: 'PHONE_NUMBER', text: '', phone_number: '' }
      : type === 'FLOW'
      ? { type: 'FLOW', text: '', flow_id: '', flow_action: 'data_exchange' }
      : { type: 'QUICK_REPLY', text: '' }
    setButtons([...buttons, newButton])
  }

  function updateButton(index, updates) {
    setButtons(buttons.map((b, i) => i === index ? { ...b, ...updates } : b))
  }

  function removeButton(index) {
    setButtons(buttons.filter((_, i) => i !== index))
  }

  return (
    <TemplateEditorFrame
      // COMMSLAYOUT.4 — the list this editor is opened from, on its WhatsApp filter.
      backHref="/communications/templates?channel=whatsapp"
      title={isEditing ? 'Edit WhatsApp template' : 'New WhatsApp template'}
      tags={template?.status && <Tag tone={STATUS_TONE[template.status]}>{inWords(template.status)}</Tag>}
      actions={canManage && (
        <>
          {isEditing && (
            <Button variant="danger" icon={Trash2} loading={deleting} onClick={handleDelete}>
              {deleting ? 'Deleting…' : 'Delete'}
            </Button>
          )}
          <Button icon={isEditing ? Save : Send} loading={saving} disabled={saving || isSubmitted} onClick={handleSave}>
            {saving ? 'Submitting…' : isEditing ? 'Update' : 'Submit to Meta'}
          </Button>
        </>
      )}
      problem={error && <NoteStrip>{error}</NoteStrip>}
      notes={(
        <>
          {!canManage && (
            <p role="note" className={INFO}>
              Only a manager, head coach, owner or master at this studio can submit, resubmit or delete WhatsApp templates.
            </p>
          )}
          {template?.rejection_reason && <NoteStrip>Rejection reason: {template.rejection_reason}</NoteStrip>}
          {isSubmitted && (
            <p className={INFO}>
              {canResubmit
                ? 'This template has been submitted to Meta. Change it below, then press Edit & resubmit.'
                : 'This template has been submitted to Meta and cannot be edited. Create a new template if you need changes.'}
            </p>
          )}
        </>
      )}
      preview={(
        <WhatsAppTemplatePreview
          components={[
            { type: 'HEADER', format: headerFormat, text: headerText },
            { type: 'BODY', text: bodyText },
            { type: 'FOOTER', text: footerText },
            { type: 'BUTTONS', buttons },
          ]}
        />
      )}
    >
      <ReviewHistory
        template={template}
        events={events}
        isRejectedOrPaused={isRejectedOrPaused}
        canResubmit={canResubmit}
        resubmitting={resubmitting}
        onResubmit={handleResubmit}
      />
      <DetailsFields
        name={name} setName={setName}
        category={category} setCategory={setCategory}
        language={language} setLanguage={setLanguage}
        displayGroup={displayGroup}
        onGroupChange={(v) => { setDisplayGroup(v); setGroupSaved(false); setGroupError(null) }}
        onGroupBlur={saveGroupOnly}
        groupSaved={groupSaved}
        groupError={groupError}
        groupSuggestions={groupSuggestions}
        locked={locked}
      />
      <HeaderFields
        format={headerFormat} setFormat={setHeaderFormat}
        text={headerText} setText={setHeaderText}
        vars={headerVars} samples={headerSamples} setSamples={setHeaderSamples}
        media={{ url: mediaUrl, handle: mediaHandle, path: mediaPath, name: mediaName, uploading, error: uploadError, onUpload: handleMediaUpload, onClear: clearMedia }}
        inputRef={fileInputRef}
        locked={locked}
      />
      <BodyFields text={bodyText} setText={setBodyText} vars={bodyVars} samples={bodySamples} setSamples={setBodySamples} locked={locked} />
      <FooterField text={footerText} setText={setFooterText} locked={locked} />
      <ButtonsFields buttons={buttons} liveError={liveButtonError} addButton={addButton} updateButton={updateButton} removeButton={removeButton} locked={locked} />
      {askDialog}
    </TemplateEditorFrame>
  )
}
