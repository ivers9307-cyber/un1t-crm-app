'use client'

import { useState } from 'react'
import { WhenChoice } from './TvSchedule'
import { Upload, Link2, LayoutTemplate } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import { INPUT, chipClasses } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { bucketPublicUrl } from './TemplateEditor'
import TemplateCanvas from '@/components/TemplateCanvas'
import EditorFrame, { EDITOR_COLUMNS } from './EditorFrame'
import ZonePushEditor from './ZonePushEditor'

// ── Push modal — upload / URL / template ────────────────────────
//
// TV-REMEMBER.1 — seed each zone with its template defaults, then
// overlay any prior push values (the TV's current template_values)
// on top so an operator reopening the push screen for a recurring
// board starts from what's already live, not a blank slate. Legacy
// prior values may be a plain string (text-only) rather than an
// object — normalise the same way resolveZone() does. Zones no
// longer present in the template are dropped; zones added since the
// prior push fall back to their template defaults.
function seedZoneValues(tpl, priorValues) {
  const seed = {}
  for (const z of tpl?.zones || []) {
    const prior = priorValues?.[z.id]
    const p = prior && typeof prior === 'object' ? prior : (prior != null ? { text: prior } : null)
    // TV-STYLE.5 — per-range style overrides. Only seeded when the
    // prior push (or the zone default) actually has them: a legacy
    // colour-run-only value must keep styleRuns UNSET so the
    // editor's first style edit knows to migrate colorRuns.
    const styleRuns = Array.isArray(p?.styleRuns)
      ? p.styleRuns
      : (Array.isArray(z.styleRuns) ? z.styleRuns : null)
    seed[z.id] = {
      text: p?.text ?? z.defaultText ?? '',
      fontSize: p?.fontSize ?? z.fontSize ?? 6,
      fontWeight: p?.fontWeight ?? z.fontWeight ?? 700,
      color: p?.color || z.color || '#FFFFFF',
      align: p?.align || z.align || 'center',
      vAlign: p?.vAlign || z.vAlign || 'middle',
      uppercase: p?.uppercase ?? !!z.uppercase,
      lineHeight: p?.lineHeight ?? z.lineHeight ?? 1.15,
      // Geometry — seeded from prior push if present, else the
      // template; the operator can drag/resize on the preview.
      x: p?.x ?? z.x ?? 0,
      y: p?.y ?? z.y ?? 0,
      width: p?.width ?? z.width ?? 100,
      height: p?.height ?? z.height ?? 100,
      // Per-selection colour overrides (legacy TV-TEMPLATE.5 shape).
      colorRuns: Array.isArray(p?.colorRuns) ? p.colorRuns : (Array.isArray(z.colorRuns) ? z.colorRuns : []),
      ...(styleRuns ? { styleRuns } : {}),
    }
  }
  return seed
}

export default function PushModal({ onClose, onPush, onSchedule, today, locationId, templates, templatesUnread, content }) {
  // TV-REMEMBER.1 — if the TV is currently showing a template push,
  // reopen the modal pre-seeded from that push instead of blank
  // template defaults, so staff restyling the same recurring board
  // don't redo the same work every time.
  const initialTemplateId = (content?.source_type === 'template' && templates?.some(t => t.id === content.source_ref))
    ? content.source_ref
    : ''

  const [mode, setMode] = useState(initialTemplateId ? 'template' : 'upload')   // 'upload' | 'url' | 'template'
  const [file, setFile] = useState(null)
  const [externalUrl, setExternalUrl] = useState('')
  const [label, setLabel] = useState('')
  // TVDATE.1 — a photo goes up now or on a chosen date; the other tabs are Now only.
  const [when, setWhen] = useState('now')   // 'now' | 'date'
  const [date, setDate] = useState('')
  const [templateId, setTemplateId] = useState(initialTemplateId)
  // { zoneId: { text, fontSize, fontWeight, color, align, vAlign,
  //   uppercase, lineHeight, geometry, colorRuns, styleRuns? } }
  const [zoneText, setZoneText] = useState(() => (
    initialTemplateId
      ? seedZoneValues(templates?.find(t => t.id === initialTemplateId), content.template_values)
      : {}
  ))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const selectedTemplate = templates?.find(t => t.id === templateId) || null

  function pickTemplate(id) {
    setTemplateId(id)
    const tpl = templates?.find(t => t.id === id)
    // Only overlay the current TV's prior values when the picked
    // template is the SAME one already on the TV — switching to a
    // different template starts fresh from its own defaults.
    const priorValues = (content?.source_type === 'template' && content.source_ref === id)
      ? content.template_values
      : null
    setZoneText(seedZoneValues(tpl, priorValues))
  }

  async function submit() {
    setError(null)
    setBusy(true)
    try {
      if (mode === 'upload') {
        if (!file) { setError('Pick an image to upload.'); setBusy(false); return }
        if (when === 'date' && !date) { setError('Pick a date.'); setBusy(false); return }
        // Refuse a past day BEFORE uploading, so a refused date never leaves
        // an orphaned file in the bucket (the server refuses it too).
        if (when === 'date' && today && date < today) { setError('That date has already passed.'); setBusy(false); return }
        // Server-side upload — the browser client can't write the
        // tv-content bucket (see /api/admin/tv-displays/upload).
        const fd = new FormData()
        fd.append('file', file)
        fd.append('kind', 'content')
        fd.append('location_id', locationId)
        const res = await fetch('/api/admin/tv-displays/upload', { method: 'POST', body: fd })
        const json = await res.json().catch(() => ({}))
        if (!res.ok || !json.success) throw new Error(json.error || 'Upload failed.')
        if (when === 'date') {
          await onSchedule({ show_on: date, source_ref: json.path, label: label.trim() || file.name })
        } else {
          await onPush({
            source_type: 'storage',
            source_ref: json.path,
            label: label.trim() || file.name,
          })
        }
      } else if (mode === 'url') {
        if (!externalUrl.trim()) { setError('Paste a URL.'); setBusy(false); return }
        await onPush({
          source_type: 'url',
          source_ref: externalUrl.trim(),
          label: label.trim() || null,
        })
      } else {
        if (!selectedTemplate) { setError('Pick a template.'); setBusy(false); return }
        await onPush({
          source_type: 'template',
          source_ref: selectedTemplate.id,
          label: label.trim() || selectedTemplate.name,
          template_values: zoneText,
        })
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const isTemplate = mode === 'template'
  const previewContent = selectedTemplate
    ? {
        resolved_url: bucketPublicUrl(selectedTemplate.base_image_path),
        label: selectedTemplate.name,
        template: { zones: selectedTemplate.zones || [], values: zoneText },
      }
    : null

  const dated = mode === 'upload' && when === 'date'

  return (
    <EditorFrame
      onClose={onClose}
      title="Push to a TV"
      wide={isTemplate}
      footer={
        <>
          <Button variant="secondary" className="max-md:h-11" onClick={onClose}>Cancel</Button>
          <Button className="max-md:h-11" onClick={submit} loading={busy}>
            {busy ? (dated ? 'Scheduling' : 'Pushing') : (dated ? 'Schedule' : 'Push to TV')}
          </Button>
        </>
      }
    >
      <div className="space-y-5">
        <div role="group" aria-label="What to push" className="flex flex-wrap gap-2">
          {[
            { key: 'template', Icon: LayoutTemplate, label: 'Template' },
            { key: 'upload',   Icon: Upload,         label: 'Upload' },
            { key: 'url',      Icon: Link2,          label: 'URL' },
          ].map(({ key, Icon, label }) => (
            <button key={key} type="button" onClick={() => setMode(key)} aria-pressed={mode === key} className={chipClasses(mode === key)}>
              <Icon className="h-4 w-4" aria-hidden="true" /> {label}
            </button>
          ))}
        </div>

        {isTemplate && (
          (!templates || templates.length === 0) ? (
            <p className="text-sm text-un1t-subtle">
              {templatesUnread
                ? 'We couldn’t load the templates. Close this and press Try again in the Templates section.'
                : 'No templates yet. Create one in the Templates section to push branded messages.'}
            </p>
          ) : (
            <>
              <Field id="push-template" label="Choose one">
                {(props) => (
                  <select {...props} value={templateId} onChange={e => pickTemplate(e.target.value)} className={`${INPUT} w-full max-w-sm max-md:max-w-none`}>
                    <option value="">Choose a template…</option>
                    {templates.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </select>
                )}
              </Field>

              {!selectedTemplate ? (
                <p className="text-sm text-un1t-subtle">Choose a template to preview and edit it.</p>
              ) : (
                <div className={EDITOR_COLUMNS}>
                  {/* Live preview — identical render to the TV.
                      Editable: zones can be dragged + corner-resized. */}
                  <div className="sticky top-0 z-10 min-w-0 self-start">
                    <div className="relative aspect-video overflow-hidden rounded-lg border border-un1t-border bg-black">
                      <TemplateCanvas
                        content={previewContent}
                        editable
                        onZoneChange={(zoneId, patch) => setZoneText(v => ({
                          ...v,
                          [zoneId]: { ...v[zoneId], ...patch },
                        }))}
                      />
                    </div>
                    <p className="bg-un1t-bg py-1.5 text-sm text-un1t-subtle">Drag a zone to move it. Drag its green corner to resize.</p>
                  </div>
                  {/* Per-zone text editing */}
                  <div className="min-w-0 space-y-5">
                    {(selectedTemplate.zones || []).length === 0 ? (
                      <p className="text-sm text-un1t-subtle">This template has no text zones, so it pushes as it is.</p>
                    ) : (selectedTemplate.zones || []).map(z => (
                      <ZonePushEditor
                        key={z.id}
                        zone={z}
                        value={zoneText[z.id]}
                        onChange={patch => setZoneText(v => ({
                          ...v,
                          [z.id]: { ...v[z.id], ...patch },
                        }))}
                      />
                    ))}
                  </div>
                </div>
              )}
            </>
          )
        )}

        {mode === 'upload' && (
          <>
            <Field id="push-image" label="Image" hint={file ? `${file.name} · ${Math.round(file.size / 1024)} KB` : undefined}>
              {(props) => (
                <input
                  {...props}
                  type="file"
                  accept="image/*"
                  onChange={e => setFile(e.target.files?.[0] || null)}
                  className="block min-h-[44px] w-full text-sm text-un1t-text file:mr-3 file:h-11 file:cursor-pointer file:rounded-lg file:border file:border-solid file:border-un1t-border file:bg-un1t-control file:px-4 file:text-sm file:font-medium file:text-un1t-text"
                />
              )}
            </Field>
            <WhenChoice when={when} onWhen={setWhen} date={date} onDate={setDate} today={today} />
          </>
        )}

        {mode === 'url' && (
          <Field id="push-url" label="Image address" hint="The cast loads this address directly. Make sure it's publicly accessible.">
            {(props) => (
              <input
                {...props}
                type="url"
                value={externalUrl}
                onChange={e => setExternalUrl(e.target.value)}
                placeholder="https://…image.jpg"
                className={`${INPUT} w-full`}
              />
            )}
          </Field>
        )}

        <Field id="push-label" label="Label (optional)">
          {(props) => (
            <input {...props} value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. Welcome board" className={`${INPUT} w-full max-w-sm max-md:max-w-none`} />
          )}
        </Field>
        {error && <NoteStrip>{error}</NoteStrip>}
      </div>
    </EditorFrame>
  )
}
