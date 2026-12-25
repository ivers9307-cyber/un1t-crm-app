'use client'

// ChooserEditorForm — edits the public FRONT PAGE (the un1tdublin.com
// split chooser at /welcome). Distinct from LandingPageSettingsForm,
// which edits an individual studio's marketing page.
//
// Editable (per the product spec):
//   - page-level headline + intro (optional, shown across the split)
//   - tile order (which studio is left/first)
//   - per-tile: display label, CTA button text, full-screen cover image
//
// Saves via PUT /api/chooser-settings (label/CTA/order + headline/intro)
// and POST /api/chooser-settings/tile-image (cover upload, per studio).

import { useId, useState } from 'react'
import { Loader2, Save, ImagePlus, ArrowUp, ArrowDown, ExternalLink } from 'lucide-react'
import { Button, buttonClasses } from '@/components/ui'
import { INPUT, TEXT_LINK, chipClasses } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { GROUP, GROUP_HEADING, HINT, SQUARE, TOUCH } from '@/components/landing-pages/fields'

const LABEL = 'mb-1 block text-sm font-medium text-un1t-text'
const CONTROL = `${INPUT} w-full`
const LINK = `${TEXT_LINK} inline-flex min-h-[44px] items-center gap-1.5 text-sm md:min-h-[32px]`

export default function ChooserEditorForm({ initialChooser, initialTiles }) {
  const uid = useId()
  const [headline, setHeadline] = useState(initialChooser?.headline || '')
  const [intro, setIntro]       = useState(initialChooser?.intro || '')

  // Order the tiles by the saved tile_order, appending any not listed.
  const order = Array.isArray(initialChooser?.tile_order) ? initialChooser.tile_order : []
  const sorted = [...(initialTiles || [])].sort((a, b) => {
    const ia = order.indexOf(a.public_path); const ib = order.indexOf(b.public_path)
    return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib)
  })
  const [tiles, setTiles] = useState(sorted)

  const [saving, setSaving] = useState(false)
  const [error, setError]   = useState(null)
  const [savedAt, setSavedAt] = useState(null)
  const [uploading, setUploading] = useState({})  // { location_id: bool }

  function move(idx, dir) {
    setTiles((prev) => {
      const next = [...prev]
      const j = idx + dir
      if (j < 0 || j >= next.length) return prev
      ;[next[idx], next[j]] = [next[j], next[idx]]
      return next
    })
  }

  function patchTile(locId, patch) {
    setTiles((prev) => prev.map((t) => t.location_id === locId ? { ...t, ...patch } : t))
  }

  async function uploadCover(tile, file) {
    if (!file) return
    setUploading((u) => ({ ...u, [tile.location_id]: true }))
    setError(null)
    try {
      const fd = new FormData()
      fd.append('file', file)
      fd.append('location_id', tile.location_id)
      const r = await fetch('/api/chooser-settings/tile-image', { method: 'POST', body: fd })
      const j = await r.json()
      if (!r.ok || j.success === false) { setError(j.error || 'Upload failed'); return }
      patchTile(tile.location_id, { chooser_image_url: j.data.url })
    } catch (e) {
      setError(e.message || 'Upload failed')
    } finally {
      setUploading((u) => ({ ...u, [tile.location_id]: false }))
    }
  }

  async function handleSave(e) {
    e.preventDefault()
    setSaving(true)
    setError(null)
    try {
      const r = await fetch('/api/chooser-settings', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          headline: headline.trim() || null,
          intro: intro.trim() || null,
          tile_order: tiles.map((t) => t.public_path),
          tiles: tiles.map((t) => ({
            location_id: t.location_id,
            public_path: t.public_path,
            chooser_label: (t.chooser_label || '').trim() || null,
            chooser_cta_text: (t.chooser_cta_text || '').trim() || null,
            publish_state: t.publish_state || 'hidden',
          })),
        }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) { setError(j.error || `Save failed (${r.status})`); return }
      setSavedAt(new Date())
    } catch (e) {
      setError(e.message || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSave} className="space-y-5 max-w-3xl">
      {error && (
        <NoteStrip>{error}</NoteStrip>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <a href="/welcome" target="_blank" rel="noopener noreferrer" className={LINK}>
          <ExternalLink size={16} aria-hidden="true" /> Preview front page
        </a>
        {savedAt && !saving && <span role="status" className="text-sm font-medium text-tone-mint-ink">Saved {savedAt.toLocaleTimeString('en-IE')}</span>}
      </div>

      {/* Page-level copy */}
      <section className={GROUP}>
        <h2 className={GROUP_HEADING}>Front page copy</h2>
        <div>
          <label htmlFor={`${uid}-headline`} className={LABEL}>Headline (optional)</label>
          <input id={`${uid}-headline`} type="text" value={headline} onChange={(e) => setHeadline(e.target.value)} maxLength={200}
            placeholder="Choose your studio"
            className={CONTROL} />
        </div>
        <div>
          <label htmlFor={`${uid}-intro`} className={LABEL}>Intro line (optional)</label>
          <input id={`${uid}-intro`} type="text" value={intro} onChange={(e) => setIntro(e.target.value)} maxLength={600}
            placeholder="Two Dublin studios — pick the one nearest you."
            className={CONTROL} />
        </div>
        <p className={HINT}>Both are optional — leave blank to show just the two studio tiles.</p>
      </section>

      {/* Tiles */}
      <section className="space-y-3">
        <h2 className={GROUP_HEADING}>
          Tiles <span className="text-sm font-normal text-un1t-subtle">(top = left / first)</span>
        </h2>
        {tiles.map((t, idx) => (
          <div key={t.location_id} className={GROUP}>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="break-words text-[15px] font-semibold text-un1t-text">{t.name}</h3>
                <div className="font-mono text-sm text-un1t-subtle">/{t.public_path}</div>
              </div>
              <div className="flex items-center gap-1">
                <Button size="icon" variant="ghost" className={SQUARE} icon={ArrowUp} onClick={() => move(idx, -1)} disabled={idx === 0} title="Move up / left" aria-label="Move up / left" />
                <Button size="icon" variant="ghost" className={SQUARE} icon={ArrowDown} onClick={() => move(idx, 1)} disabled={idx === tiles.length - 1} title="Move down / right" aria-label="Move down / right" />
              </div>
            </div>

            {/* Visibility — Live / Coming soon / Hidden (publish_state). */}
            <div>
              <p id={`${uid}-vis-${idx}`} className={LABEL}>Visibility</p>
              <div role="group" aria-labelledby={`${uid}-vis-${idx}`} className="flex flex-wrap gap-2">
                {[
                  { v: 'live', label: 'Live' },
                  { v: 'coming_soon', label: 'Coming soon' },
                  { v: 'hidden', label: 'Hidden' },
                ].map((opt) => {
                  const active = (t.publish_state || 'hidden') === opt.v
                  return (
                    <button
                      key={opt.v}
                      type="button"
                      onClick={() => patchTile(t.location_id, { publish_state: opt.v })}
                      aria-pressed={active}
                      className={chipClasses(active)}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
              <p className={`mt-1 ${HINT}`}>
                Live = clickable tile + page reachable. Coming soon = dimmed teaser tile, page not reachable. Hidden = removed from the front page.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor={`${uid}-label-${idx}`} className={LABEL}>Tile label</label>
                <input id={`${uid}-label-${idx}`} type="text" value={t.chooser_label || ''} maxLength={200}
                  onChange={(e) => patchTile(t.location_id, { chooser_label: e.target.value })}
                  placeholder={t.name}
                  className={CONTROL} />
                <p className={`mt-1 ${HINT}`}>Blank = the studio name.</p>
              </div>
              <div>
                <label htmlFor={`${uid}-cta-${idx}`} className={LABEL}>Button text</label>
                <input id={`${uid}-cta-${idx}`} type="text" value={t.chooser_cta_text || ''} maxLength={60}
                  onChange={(e) => patchTile(t.location_id, { chooser_cta_text: e.target.value })}
                  placeholder="Enter"
                  className={CONTROL} />
                <p className={`mt-1 ${HINT}`}>Blank = &ldquo;Enter&rdquo;.</p>
              </div>
            </div>

            <div>
              <p className={LABEL}>Cover image</p>
              <div className="flex items-center gap-3">
                {t.chooser_image_url ? (
                  <img src={t.chooser_image_url} alt="" className="h-16 w-28 rounded-lg object-cover border border-un1t-border" />
                ) : (
                  <div className="flex h-16 w-28 items-center justify-center rounded-lg border border-dashed border-un1t-muted text-sm text-un1t-subtle">No cover</div>
                )}
                <label className={buttonClasses({ variant: 'secondary', size: 'sm', className: `cursor-pointer focus-within:ring-2 focus-within:ring-un1t-accent ${TOUCH}` })}>
                  {uploading[t.location_id] ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <ImagePlus size={16} aria-hidden="true" />}
                  {uploading[t.location_id] ? 'Uploading…' : 'Upload cover'}
                  <input type="file" accept="image/png,image/jpeg,image/webp" className="hidden"
                    onChange={(e) => uploadCover(t, e.target.files?.[0])} />
                </label>
              </div>
              <p className={`mt-1 ${HINT}`}>Full-screen background for this tile. PNG/JPEG/WebP, ≤ 8MB. Saves immediately.</p>
            </div>
          </div>
        ))}
        {tiles.length === 0 && (
          <p className="text-sm text-un1t-subtle">No studio pages yet — create a studio landing page first.</p>
        )}
      </section>

      <div className="sticky bottom-4 z-20 flex items-center justify-end gap-3 rounded-xl border border-un1t-border bg-un1t-bg p-3 shadow-sm">
        <a href="/welcome" target="_blank" rel="noopener noreferrer" className={LINK}>
          <ExternalLink size={16} aria-hidden="true" /> Preview
        </a>
        <Button type="submit" className={TOUCH} icon={Save} loading={saving}>{saving ? 'Saving…' : 'Save front page'}</Button>
      </div>
    </form>
  )
}
