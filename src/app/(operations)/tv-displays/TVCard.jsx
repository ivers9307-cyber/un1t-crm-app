'use client'

import { useState } from 'react'
import { TvAddress, ComingUp, useOrigin, useTvSchedule, formatScheduleDate } from './TvSchedule'
import { tvRequest, tvAdminPaths, deletedOrGone } from '@/lib/tv-admin-client'
import { Trash2 } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { useAsk } from '@/components/use-ask'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'
import { bucketPublicUrl } from './TemplateEditor'
import TemplateCanvas from '@/components/TemplateCanvas'
import PushModal from './PushModal'

// TV-ROTATION.1 — screen-rotation options offered per display.
// Value is clockwise degrees, matched 1:1 by the CSS rotate() the
// /tv/cast page applies (see TVDisplay.jsx + migration 189).
const ORIENTATION_OPTIONS = [
  { value: 0,   label: 'Landscape' },
  { value: 90,  label: 'Portrait, rotated right' },
  { value: 270, label: 'Portrait, rotated left' },
  { value: 180, label: 'Landscape, upside down' },
]

const THUMB = 'aspect-video w-44 shrink-0 overflow-hidden rounded-lg border border-un1t-border bg-black'
const SOURCE_WORDS = { storage: 'Uploaded image', url: 'Image from a web address', template: 'Template' }

// ── Per-TV row ──────────────────────────────────────────────────

export default function TVCard({ display, templates, templatesUnread, timeZone, onError, onChange }) {
  const content = Array.isArray(display.tv_content) ? display.tv_content[0] : display.tv_content
  const tvUrl = `${useOrigin()}/tv/cast/${display.token}`
  const viewerZone = useViewerZone()
  const [ask, askDialog] = useAsk()
  // TVDATE.1 — today's dated image, when one is in force (the list route's word).
  const scheduledToday = display.scheduled_today || null

  const [pushOpen, setPushOpen] = useState(false)
  const schedule = useTvSchedule(display.id, onError)

  async function clearContent() {
    if (!(await ask({ title: `Clear ${display.label}?`, body: 'The TV will fall back to the idle screen.', confirmLabel: 'Clear it', danger: true }))) return
    onError(null)
    const r = await tvRequest(tvAdminPaths.content(display.id), { method: 'DELETE' })
    if (!r.ok) { onError(r.error); return }
    await schedule.reload()
    await onChange()
  }

  async function removeScheduled(entry) {
    if (!(await ask({ title: `Remove the image scheduled for ${entry.show_on === schedule.today ? 'today' : formatScheduleDate(entry.show_on)}?`, confirmLabel: 'Remove it', danger: true }))) return
    onError(null)
    const r = await tvRequest(tvAdminPaths.scheduleEntry(display.id, entry.id), { method: 'DELETE' })
    if (!deletedOrGone(r)) { onError(r.error); return }
    await schedule.reload()
    await onChange()
  }

  async function deleteTV() {
    if (!(await ask({
      title: `Delete ${display.label}?`,
      body: "The TV URL will stop working. You'll need to update UC Cast Pro if it's currently using this URL.",
      confirmLabel: 'Delete it',
      danger: true,
    }))) return
    onError(null)
    const r = await tvRequest(tvAdminPaths.display(display.id), { method: 'DELETE' })
    if (!deletedOrGone(r)) { onError(r.error); return }
    await onChange()
  }

  return (
    <li className="py-5">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          <h2 className="min-w-0 break-words text-lg font-semibold text-un1t-text">{display.label}</h2>
          {!display.active && <Tag tone="neutral">Inactive</Tag>}
        </div>
        <div className="flex items-center gap-2 max-md:w-full max-md:[&>button]:h-11 max-md:[&>button:not(:last-child)]:flex-1">
          <Button onClick={() => setPushOpen(true)}>Push image</Button>
          {(content || scheduledToday) && (
            <Button variant="secondary" onClick={clearContent} title="Revert to idle screen">Clear</Button>
          )}
          <Button variant="ghost" size="icon" className="max-md:w-11" onClick={deleteTV} title="Delete TV" aria-label={`Delete ${display.label}`}>
            <Trash2 className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>

      <div className="mt-3 grid gap-x-8 gap-y-5 lg:grid-cols-2">
        {/* TV-REMEMBER.2 — a small visual preview of what's actually on
            the TV right now, so staff don't have to guess from text
            alone before deciding whether to push something new. */}
        <div className="flex flex-wrap items-start gap-4">
          {scheduledToday ? (
            <div className={THUMB}>
              <img src={scheduledToday.image_url} alt="" className="h-full w-full object-cover" />
            </div>
          ) : (
            <NowShowingThumb content={content} templates={templates} />
          )}
          <div className="min-w-0 flex-[1_1_160px] space-y-0.5 text-sm">
            <h3 className="text-un1t-subtle">On now</h3>
            {scheduledToday ? (
              <>
                <p className="font-semibold text-un1t-text">Scheduled for today</p>
                {scheduledToday.label && <p className="break-words text-un1t-text">{scheduledToday.label}</p>}
              </>
            ) : content ? (
              <>
                <p className="break-words font-semibold text-un1t-text">{content.label || content.source_ref}</p>
                <p className="text-un1t-subtle">
                  {SOURCE_WORDS[content.source_type] || content.source_type}, pushed{' '}
                  {formatRecordTime(content.pushed_at, timeZone, { hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }, 'en-IE', viewerZone)}
                </p>
              </>
            ) : (
              <p className="text-un1t-text">Idle: studio brand mark and clock</p>
            )}
          </div>
        </div>
        <ComingUp today={schedule.today} entries={schedule.entries} unread={schedule.unread} onRetry={schedule.reload} onRemove={removeScheduled} />
        <TvAddress shortCode={display.short_code} longUrl={tvUrl} />
        <OrientationControl display={display} onError={onError} onChange={onChange} />
      </div>

      {pushOpen && (
        <PushModal
          onClose={() => setPushOpen(false)}
          onPush={async ({ source_type, source_ref, label, template_values }) => {
            onError(null)
            // The server stamps pushed_at / pushed_by / triggered_by, resets
            // template_values for a non-template push, and refuses a push the
            // cast page may not show (DECISION 4). A refusal throws, so the
            // push window stays open and shows the route's words.
            const r = await tvRequest(tvAdminPaths.content(display.id), {
              method: 'PUT',
              body: { source_type, source_ref, label, ...(template_values === undefined ? {} : { template_values }) },
            })
            if (!r.ok) throw new Error(r.error)
            await schedule.reload()
            await onChange()
            setPushOpen(false)
          }}
          // TVDATE.1 — a photo for a later day: the same upload, queued instead of pushed.
          onSchedule={async ({ show_on, source_ref, label }) => {
            onError(null)
            const r = await tvRequest(tvAdminPaths.schedule(display.id), { method: 'PUT', body: { show_on, source_ref, label } })
            if (!r.ok) throw new Error(r.error)
            await schedule.reload()
            await onChange()
            setPushOpen(false)
          }}
          today={schedule.today}
          locationId={display.location_id}
          templates={templates}
          templatesUnread={templatesUnread}
          content={content}
        />
      )}
      {askDialog}
    </li>
  )
}

// ── Now-showing thumbnail ────────────────────────────────────────
//
// TV-REMEMBER.2 — a compact preview of the live content: an <img>
// for storage/url pushes, or the shared TemplateCanvas (read-only)
// for a template push so the text/styling renders exactly as it
// does on the TV. No thumbnail (falls back to the text row alone)
// when there's nothing pushed, or the template behind a template
// push has since been deleted.

function NowShowingThumb({ content, templates }) {
  if (!content) return null

  if (content.source_type === 'storage') {
    return (
      <div className={THUMB}>
        <img src={bucketPublicUrl(content.source_ref)} alt="" className="w-full h-full object-cover" />
      </div>
    )
  }

  if (content.source_type === 'url') {
    return (
      <div className={THUMB}>
        <img src={content.source_ref} alt="" className="w-full h-full object-cover" />
      </div>
    )
  }

  if (content.source_type === 'template') {
    const tpl = templates?.find(t => t.id === content.source_ref)
    if (!tpl) return null
    return (
      <div className={`relative ${THUMB}`}>
        <TemplateCanvas
          content={{
            resolved_url: bucketPublicUrl(tpl.base_image_path),
            template: { zones: tpl.zones || [], values: content.template_values || {} },
          }}
          editable={false}
        />
      </div>
    )
  }

  return null
}

// ── Orientation control ─────────────────────────────────────────
//
// TV-ROTATION.1 — picks how the panel is physically hung. Writes
// tv_displays.rotation; the /tv/cast page picks the change up on
// its next 3s poll, so the operator can re-aim a TV live without
// touching the cast device.

function OrientationControl({ display, onError, onChange }) {
  const [saving, setSaving] = useState(false)
  const rotation = display.rotation ?? 0

  async function setRotation(value) {
    if (value === rotation) return
    onError(null)
    setSaving(true)
    const r = await tvRequest(tvAdminPaths.display(display.id), { method: 'PATCH', body: { rotation: value } })
    setSaving(false)
    if (!r.ok) { onError(r.error); return }
    await onChange()
  }

  return (
    <label className="flex flex-col gap-1 self-start text-sm">
      <span className="font-medium text-un1t-text">Orientation</span>
      <select
        value={rotation}
        disabled={saving}
        onChange={e => setRotation(Number(e.target.value))}
        className={`${INPUT} w-full max-w-xs max-md:max-w-none`}
      >
        {ORIENTATION_OPTIONS.map(o => (
          <option key={o.value} value={o.value}>{o.label}</option>
        ))}
      </select>
    </label>
  )
}
