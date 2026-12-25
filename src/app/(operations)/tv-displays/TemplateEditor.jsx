'use client'

// TV-TEMPLATE.1 — template editor.
//
// A template is a fixed branded base image plus fixed text zones.
// The zone *layout* (position, size, style) is set here once; when
// staff later push the template they only retype the zone text.
//
// The editor canvas renders the base image at full width, so a
// zone's stored %-geometry maps 1:1 onto the canvas. Zones are
// dragged to move and corner-dragged to resize; the side panel
// edits the selected zone's text + styling.
//
// MEMBERWRITESWEEP.1f — saves go through POST/PUT /api/admin/tv-templates*
// (src/lib/tv-admin-client.js): tv_displays at the template's studio,
// created_by from the session. They used to be browser-direct writes on
// tv_templates under the membership policy (mig 190); mig 685 closes the
// table to client sessions. A base image is uploaded at the TEMPLATE's own
// studio (C118), so editing another studio's template keeps its image in
// that studio's folder, where the save route requires it.

import { useState, useRef, useEffect, useCallback } from 'react'
import { Plus, Upload, Image as ImageIcon } from 'lucide-react'
import { Button, EmptyState, Field } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import EditorFrame, { COLOUR_INPUT, EDITOR_COLUMNS, ZONE_PANEL } from './EditorFrame'
import { useFitText, segmentStyle } from '@/components/TemplateCanvas'
import { resolveZone, textSegments } from '@/lib/tv-template'
import { tvFontFamily } from '@/components/tv-font'
import { tvRequest, tvAdminPaths } from '@/lib/tv-admin-client'

const SUPA_URL = process.env.NEXT_PUBLIC_SUPABASE_URL

export function bucketPublicUrl(path) {
  return `${SUPA_URL}/storage/v1/object/public/tv-content/${path}`
}

const FONT_WEIGHTS = [
  { value: 400, label: 'Regular' },
  { value: 600, label: 'Semibold' },
  { value: 700, label: 'Bold' },
  { value: 800, label: 'Extrabold' },
  { value: 900, label: 'Black' },
]

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n))

const INPUT_CLASS = `${INPUT} w-full`

function newZone() {
  return {
    id: 'z' + crypto.randomUUID().slice(0, 8),
    label: 'Text',
    x: 12, y: 40, width: 76, height: 18,
    fontSize: 8,
    fontWeight: 800,
    color: '#FFFFFF',
    align: 'center',
    vAlign: 'middle',
    uppercase: false,
    defaultText: '',
  }
}

export default function TemplateEditor({ template, locationId, onClose, onSaved }) {
  const isEdit = !!template
  // C118 — the template's own studio, not the page's active one.
  const studioId = template?.location_id || locationId
  const [name, setName] = useState(template?.name || '')
  const [baseImagePath, setBaseImagePath] = useState(template?.base_image_path || null)
  const [zones, setZones] = useState(
    Array.isArray(template?.zones) ? template.zones : []
  )
  const [selectedId, setSelectedId] = useState(null)
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)   // busy is also true while an image uploads
  const [error, setError] = useState(null)

  const baseImageUrl = baseImagePath ? bucketPublicUrl(baseImagePath) : null
  const selected = zones.find(z => z.id === selectedId) || null

  function updateZone(id, patch) {
    setZones(zs => zs.map(z => (z.id === id ? { ...z, ...patch } : z)))
  }
  function deleteZone(id) {
    setZones(zs => zs.filter(z => z.id !== id))
    if (selectedId === id) setSelectedId(null)
  }
  function addZone() {
    const z = newZone()
    setZones(zs => [...zs, z])
    setSelectedId(z.id)
  }

  async function uploadBase(file) {
    setError(null)
    setBusy(true)
    try {
      // Server-side upload — the browser client can't write the
      // tv-content bucket (see the upload route's header note).
      const fd = new FormData()
      fd.append('file', file)
      fd.append('kind', 'template')
      fd.append('location_id', studioId)
      const res = await fetch('/api/admin/tv-displays/upload', { method: 'POST', body: fd })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error || 'Upload failed.')
      setBaseImagePath(json.path)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy(false)
    }
  }

  async function save() {
    setError(null)
    if (!name.trim()) { setError('Give the template a name.'); return }
    if (!baseImagePath) { setError('Upload a base image first.'); return }
    setBusy(true)
    setSaving(true)
    try {
      const fields = { name: name.trim(), base_image_path: baseImagePath, zones }
      const r = isEdit
        ? await tvRequest(tvAdminPaths.template(template.id), { method: 'PUT', body: fields })
        : await tvRequest(tvAdminPaths.createTemplate(), { method: 'POST', body: { location_id: studioId, ...fields } })
      if (!r.ok) throw new Error(r.error)
      await onSaved()
      onClose()
    } catch (err) {
      setError(err.message)
      setBusy(false)
      setSaving(false)
    }
  }

  return (
    <EditorFrame
      keepOpen
      wide
      onClose={onClose}
      title={isEdit ? 'Edit template' : 'New template'}
      footer={
        <>
          <Button variant="secondary" className="max-md:h-11" onClick={onClose}>Cancel</Button>
          <Button className="max-md:h-11" onClick={save} disabled={busy} loading={saving}>{isEdit ? 'Save changes' : 'Create template'}</Button>
        </>
      }
    >
      <div className="space-y-5">
        <Field id="template-name" label="Template name">
          {(props) => (
            <input {...props} value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Welcome board" className={`${INPUT} w-full max-w-sm max-md:max-w-none`} />
          )}
        </Field>

        {!baseImagePath ? (
          <EmptyState
            icon={<ImageIcon className="h-6 w-6" />}
            title="Upload the branded base image"
            description="This stays fixed for the template, and staff only change the text on top of it. Landscape, ideally 1920×1080."
            action={<ImagePicker busy={busy} label="Choose image" onPick={uploadBase} />}
          />
        ) : (
          <div className={EDITOR_COLUMNS}>
            {/* Canvas */}
            <div className="sticky top-0 z-10 min-w-0 self-start bg-un1t-bg">
              <Canvas
                baseImageUrl={baseImageUrl}
                zones={zones}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onZoneChange={updateZone}
              />
              <p className="py-1.5 text-sm text-un1t-subtle">Drag a zone to move it. Drag its corner to resize.</p>
              <div className="flex flex-wrap items-center gap-2 pb-2">
                <Button variant="secondary" size="sm" className="max-md:h-11" onClick={addZone} icon={Plus}>Add zone</Button>
                <ImagePicker busy={busy} label="Replace image" onPick={uploadBase} />
              </div>
            </div>

            {/* Properties panel */}
            <div className="min-w-0">
              {selected ? (
                <ZoneProperties
                  zone={selected}
                  onChange={patch => updateZone(selected.id, patch)}
                  onDelete={() => deleteZone(selected.id)}
                />
              ) : (
                <p className="text-sm text-un1t-subtle">
                  {zones.length === 0
                    ? 'No text zones yet. Press Add zone to drop one onto the image.'
                    : 'Select a zone on the image to edit its text and styling.'}
                </p>
              )}
            </div>
          </div>
        )}

        {error && <NoteStrip>{error}</NoteStrip>}
      </div>
    </EditorFrame>
  )
}

// ── Base-image upload ───────────────────────────────────────────

function ImagePicker({ busy, label, onPick }) {
  return (
    <label className={`inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-un1t-border px-3 text-sm font-medium text-un1t-text hover:bg-un1t-control focus-within:outline focus-within:outline-2 focus-within:outline-un1t-accent max-md:h-11 ${busy ? 'opacity-50' : ''}`}>
      <Upload className="h-4 w-4" aria-hidden="true" /> {busy ? 'Uploading' : label}
      <input
        type="file"
        accept="image/*"
        disabled={busy}
        onChange={e => { const f = e.target.files?.[0]; if (f) onPick(f) }}
        className="sr-only"
      />
    </label>
  )
}

// ── Canvas + draggable zones ────────────────────────────────────

function Canvas({ baseImageUrl, zones, selectedId, onSelect, onZoneChange }) {
  const canvasRef = useRef(null)
  const [size, setSize] = useState({ w: 0, h: 0 })

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight })
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  return (
    <div
      ref={canvasRef}
      onPointerDown={() => onSelect(null)}
      style={{ position: 'relative', width: '100%', userSelect: 'none', background: '#000' }}
      className="overflow-hidden rounded-lg border border-un1t-border"
    >
      <img
        src={baseImageUrl}
        alt=""
        draggable={false}
        style={{ display: 'block', width: '100%', height: 'auto' }}
      />
      {zones.map(z => (
        <ZoneBox
          key={z.id}
          zone={z}
          canvasSize={size}
          selected={z.id === selectedId}
          onSelect={onSelect}
          onChange={patch => onZoneChange(z.id, patch)}
        />
      ))}
    </div>
  )
}

function ZoneBox({ zone, canvasSize, selected, onSelect, onChange }) {
  const boxRef = useRef(null)
  const dragRef = useRef(null)
  const textRef = useRef(null)

  const begin = useCallback((e, mode) => {
    e.stopPropagation()
    onSelect(zone.id)
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      w: canvasSize.w || 1,
      h: canvasSize.h || 1,
      orig: { x: zone.x, y: zone.y, width: zone.width, height: zone.height },
    }
    boxRef.current?.setPointerCapture(e.pointerId)
  }, [zone, canvasSize, onSelect])

  function move(e) {
    const d = dragRef.current
    if (!d) return
    const dx = ((e.clientX - d.startX) / d.w) * 100
    const dy = ((e.clientY - d.startY) / d.h) * 100
    if (d.mode === 'move') {
      onChange({
        x: clamp(d.orig.x + dx, 0, 100 - d.orig.width),
        y: clamp(d.orig.y + dy, 0, 100 - d.orig.height),
      })
    } else {
      onChange({
        width: clamp(d.orig.width + dx, 5, 100 - d.orig.x),
        height: clamp(d.orig.height + dy, 4, 100 - d.orig.y),
      })
    }
  }
  function end(e) {
    dragRef.current = null
    boxRef.current?.releasePointerCapture?.(e.pointerId)
  }

  // Same max-size semantics as the shared renderer (TV-TEMPLATE.6):
  // fontSize is a ceiling, and useFitText shrinks the editor's own
  // preview text to match so this preview agrees with the push
  // preview and the TV instead of just showing the raw % size.
  const maxFontPx = ((zone.fontSize || 6) / 100) * (canvasSize.h || 0)
  const text = zone.defaultText || zone.label || ''
  const boxW = ((zone.width || 0) / 100) * (canvasSize.w || 0)
  const boxH = ((zone.height || 0) / 100) * (canvasSize.h || 0)
  // TV-STYLE.3 — the preview honours the zone's default style runs
  // exactly like the shared renderer (resolveZone folds legacy
  // colorRuns into styleRuns; there's no push value here).
  const { styleRuns } = resolveZone(zone, undefined)
  const fontPx = useFitText(textRef, maxFontPx, boxW, boxH, [
    // Style runs change per-segment sizes/weights → wrapping/height.
    text, maxFontPx, boxW, boxH, zone.fontWeight, zone.uppercase,
    JSON.stringify(styleRuns),
  ])

  return (
    <div
      ref={boxRef}
      onPointerDown={e => begin(e, 'move')}
      onPointerMove={move}
      onPointerUp={end}
      style={{
        position: 'absolute',
        left: `${zone.x}%`,
        top: `${zone.y}%`,
        width: `${zone.width}%`,
        height: `${zone.height}%`,
        boxSizing: 'border-box',
        border: selected ? '2px solid #4ade80' : '1px dashed rgba(255,255,255,0.6)',
        background: selected ? 'rgba(74,222,128,0.08)' : 'rgba(0,0,0,0.04)',
        cursor: 'move',
        touchAction: 'none',
        display: 'flex',
        alignItems: { top: 'flex-start', middle: 'center', bottom: 'flex-end' }[zone.vAlign] || 'center',
        justifyContent: { left: 'flex-start', center: 'center', right: 'flex-end' }[zone.align] || 'center',
        overflow: 'hidden',
      }}
    >
      {/* zone label chip */}
      <span
        style={{
          position: 'absolute', top: 0, left: 0,
          background: selected ? '#4ade80' : 'rgba(0,0,0,0.7)',
          color: selected ? '#000' : '#fff',
          fontSize: 9, lineHeight: '12px', padding: '1px 4px',
          fontWeight: 600, whiteSpace: 'nowrap', maxWidth: '100%', overflow: 'hidden',
        }}
      >
        {zone.label}
      </span>
      {/* preview text */}
      <span
        ref={textRef}
        style={{
          width: '100%',
          textAlign: zone.align || 'center',
          color: zone.color || '#fff',
          fontWeight: zone.fontWeight || 700,
          fontFamily: tvFontFamily,
          fontSize: fontPx ? `${fontPx}px` : '14px',
          lineHeight: 1.12,
          textTransform: zone.uppercase ? 'uppercase' : 'none',
          opacity: zone.defaultText ? 1 : 0.45,
          whiteSpace: 'pre-wrap',
          wordBreak: 'break-word',
          pointerEvents: 'none',
        }}
      >
        {/* Per-selection styling (TV-STYLE.3): same segment render
            as TemplateCanvas's Zone, so this preview matches the
            push preview and the TV. */}
        {textSegments(text, styleRuns, zone.color || '#fff').map((seg, i) => (
          <span key={i} style={segmentStyle(seg, zone.fontSize)}>{seg.text}</span>
        ))}
      </span>
      {/* resize handle */}
      <div
        onPointerDown={e => begin(e, 'resize')}
        onPointerMove={move}
        onPointerUp={end}
        style={{
          position: 'absolute', right: -1, bottom: -1,
          width: 14, height: 14,
          background: selected ? '#4ade80' : 'rgba(255,255,255,0.7)',
          cursor: 'nwse-resize', touchAction: 'none',
        }}
      />
    </div>
  )
}

// ── Zone property panel ─────────────────────────────────────────

function ZoneProperties({ zone, onChange, onDelete }) {
  return (
    <div className={ZONE_PANEL}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-base font-semibold text-un1t-text">Text zone</h3>
        <Button variant="danger" size="sm" className="max-md:h-11" onClick={onDelete}>Delete</Button>
      </div>

      <Field id="zone-label" label="Label (shown to staff)">
        <input id="zone-label" value={zone.label} onChange={e => onChange({ label: e.target.value })} className={INPUT_CLASS} />
      </Field>

      <Field id="zone-text" label="Default text (optional)">
        <textarea
          id="zone-text"
          value={zone.defaultText}
          onChange={e => onChange({ defaultText: e.target.value })}
          rows={2}
          placeholder="Pre-fills when staff push this template"
          className={`${INPUT_CLASS} resize-none`}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field id="zone-size" label="Size (% of height)">
          <input
            id="zone-size"
            type="number" min={2} max={40} step={0.5}
            value={zone.fontSize}
            onChange={e => onChange({ fontSize: clamp(Number(e.target.value) || 6, 2, 40) })}
            className={INPUT_CLASS}
          />
        </Field>
        <Field id="zone-weight" label="Weight">
          <select id="zone-weight" value={zone.fontWeight} onChange={e => onChange({ fontWeight: Number(e.target.value) })} className={INPUT_CLASS}>
            {FONT_WEIGHTS.map(w => <option key={w.value} value={w.value}>{w.label}</option>)}
          </select>
        </Field>
        <Field id="zone-align" label="Horizontal">
          <select id="zone-align" value={zone.align} onChange={e => onChange({ align: e.target.value })} className={INPUT_CLASS}>
            <option value="left">Left</option>
            <option value="center">Centre</option>
            <option value="right">Right</option>
          </select>
        </Field>
        <Field id="zone-valign" label="Vertical">
          <select id="zone-valign" value={zone.vAlign} onChange={e => onChange({ vAlign: e.target.value })} className={INPUT_CLASS}>
            <option value="top">Top</option>
            <option value="middle">Middle</option>
            <option value="bottom">Bottom</option>
          </select>
        </Field>
        <Field id="zone-colour" label="Colour">
          <input id="zone-colour" type="color" value={zone.color} onChange={e => onChange({ color: e.target.value })} className={COLOUR_INPUT} />
        </Field>
        <label className="flex min-h-[44px] items-center gap-2.5 self-end text-sm text-un1t-text">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-un1t-accent"
            checked={!!zone.uppercase}
            onChange={e => onChange({ uppercase: e.target.checked })}
          />
          All capitals
        </label>
      </div>
    </div>
  )
}
