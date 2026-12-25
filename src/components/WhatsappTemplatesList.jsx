// src/components/WhatsappTemplatesList.jsx
'use client'

import { useState, useEffect, useCallback } from 'react'
import Link from 'next/link'
import { MessageCircle, RefreshCw, Trash2 } from 'lucide-react'
import { Button, EmptyState, Loading, Tag } from '@/components/ui'
import { INPUT, TEXT_LINK } from '@/components/field-classes'
import { LIST } from '@/components/requests/row-styles'
import { useAsk } from '@/components/use-ask'
import NoteStrip from '@/components/NoteStrip'
import { createBrowserClient } from '@/lib/supabase'
import { groupWaTemplates, listWaTemplateGroups, UNGROUPED_LABEL } from '@shared/wa-template-groups'
import { inWords, MANAGER_URL, QUALITY_TONE, STATUS_TONE } from './wa-template-editor/status'

const ROW_LINK = `${TEXT_LINK} inline-flex items-center whitespace-nowrap text-sm max-md:min-h-[44px]`

// WATPLROLE.1 — `canManage` (MANAGER_ROLES at this location, computed by the
// page with the routes' rule) decides whether Delete and "Edit & resubmit" are
// offered. The group box stays for every member: a display_group-only save is
// open to them. Defaults to false so a new caller cannot forget it and offer a
// control the route refuses.
export default function WhatsappTemplatesList({ locationId, canManage = false }) {
  // null until the first answer: a list not read yet, or that could not be
  // read, is never drawn as "no templates".
  const [templates, setTemplates] = useState(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [ask, askDialog] = useAsk()
  const [deletingId, setDeletingId] = useState(null)
  const [deleteError, setDeleteError] = useState(null)
  // WA-TPL-GROUPS — per-row inline group edits (mig 450). Draft values keyed
  // by template id; saved on blur/Enter so a batch of templates can be
  // organised without opening each editor page.
  const [groupDrafts, setGroupDrafts] = useState({})
  const [groupError, setGroupError] = useState(null)
  // These rows are a CACHE of Meta's templates, and nothing refreshes them on its
  // own — so what is on screen can be months behind what Meta will actually send.
  // "Refresh from Meta" is the only trigger, and syncError is the only way a failed
  // refresh is distinguishable from a clean one.
  const [syncing, setSyncing] = useState(false)
  const [syncError, setSyncError] = useState(null)

  const fetchTemplates = useCallback(async () => {
    if (!locationId) return
    try {
      const res = await fetch(`/api/whatsapp/templates?location_id=${locationId}`)
      const data = await res.json()
      if (data.success) setTemplates(data.templates || [])
      setLoadFailed(!data.success)
    } catch {
      setLoadFailed(true)
    }
  }, [locationId])

  // Deliberately NOT folded into fetchTemplates: that one also runs on every
  // realtime template change, and syncing on each would hammer Meta's API.
  async function refreshFromMeta() {
    if (!locationId || syncing) return
    setSyncing(true)
    setSyncError(null)
    try {
      const res = await fetch(`/api/whatsapp/templates?location_id=${locationId}&sync=true`)
      const data = await res.json()
      if (!data.success) throw new Error(data.error || 'Refresh failed')
      setTemplates(data.templates || [])
      setLoadFailed(false)
      // null means the refresh genuinely landed; a string means these rows are stale.
      setSyncError(data.sync_error || null)
    } catch (err) {
      setSyncError(err.message || 'Could not refresh templates from Meta.')
    } finally {
      setSyncing(false)
    }
  }

  async function handleDelete(t) {
    if (!(await ask({
      title: `Delete "${t.name}"?`,
      body: 'It will also be removed from your Meta account, and any automation still sending it will fail. This cannot be undone.',
      confirmLabel: 'Delete',
      danger: true,
    }))) return
    setDeletingId(t.id)
    setDeleteError(null)
    try {
      const res = await fetch(`/api/whatsapp/templates/${t.id}`, { method: 'DELETE' })
      const data = await res.json()
      if (!data.success) throw new Error(data.error || 'Delete failed')
      setTemplates(prev => prev.filter(x => x.id !== t.id))
    } catch (err) {
      setDeleteError(err.message)
    } finally {
      setDeletingId(null)
    }
  }

  useEffect(() => { fetchTemplates() }, [fetchTemplates])

  // Live-update on any template change at this location (mirrors WAInbox).
  useEffect(() => {
    if (!locationId) return
    const supabase = createBrowserClient()
    const channel = supabase
      .channel(`wa-templates-${locationId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'whatsapp_templates' }, () => fetchTemplates())
      .subscribe()
    return () => { supabase.removeChannel(channel) }
  }, [locationId, fetchTemplates])

  async function saveGroup(template) {
    const draft = groupDrafts[template.id]
    if (draft === undefined) return
    const next = draft.trim()
    if (next === (template.display_group || '')) return
    setGroupError(null)
    try {
      const res = await fetch(`/api/whatsapp/templates/${template.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ display_group: next || null }),
      })
      const data = await res.json()
      if (!data.success) throw new Error(data.error || 'Save failed')
      await fetchTemplates()
      // Drop the draft so the row reflects the saved value.
      setGroupDrafts(d => { const rest = { ...d }; delete rest[template.id]; return rest })
    } catch (err) {
      // The typed group stays in its box, so it can be saved again.
      setGroupError(`The group for "${template.name}" was not saved. ${err.message}`)
    }
  }

  const header = (
    <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
      <p className="text-sm text-un1t-subtle">A copy of your templates from Meta. Refresh it to pick up edits made in WhatsApp Manager.</p>
      <Button variant="secondary" size="sm" icon={RefreshCw} loading={syncing} onClick={refreshFromMeta} disabled={!locationId} className="max-md:min-h-[44px]">
        Refresh from Meta
      </Button>
    </div>
  )

  // Rendered in BOTH the empty and populated states: a refresh that failed matters
  // most when the list looks wrong or empty, which is exactly when the old code
  // returned early and showed nothing at all.
  const syncBanner = syncError ? (
    <NoteStrip tone="apricot" className="mb-3">Not refreshed from Meta, so this may be out of date. {syncError}</NoteStrip>
  ) : null

  if (!templates?.length) {
    return (
      <div>
        {header}
        {syncBanner}
        {!locationId ? <p className="text-sm text-un1t-subtle">Pick a studio to see its WhatsApp templates.</p>
          : loadFailed ? (
            <NoteStrip>
              The WhatsApp templates could not be loaded.{' '}
              <button type="button" onClick={fetchTemplates} className="font-semibold underline underline-offset-4 max-md:min-h-[44px]">Try again</button>
            </NoteStrip>
          ) : templates === null ? <Loading inline label="Loading WhatsApp templates…" />
            : (
              <EmptyState
                icon={<MessageCircle size={24} aria-hidden="true" />}
                title="No WhatsApp templates yet."
                description="A template is a message Meta has approved, so you can start a chat or send a broadcast with it."
              />
            )}
      </div>
    )
  }

  const groups = groupWaTemplates(templates)
  const groupSuggestions = listWaTemplateGroups(templates)

  return (
    <div>
      {header}
      {syncBanner}
      {loadFailed && <NoteStrip tone="apricot" className="mb-3">The latest changes could not be loaded, so this list may be out of date.</NoteStrip>}
      <datalist id="wa-template-group-options">
        {groupSuggestions.map(g => <option key={g} value={g} />)}
      </datalist>
      {deleteError && <NoteStrip className="mb-3">Not deleted. {deleteError}</NoteStrip>}
      {groupError && <NoteStrip className="mb-3">{groupError}</NoteStrip>}
      {groups.map(group => (
        <div key={group.label} className="mb-6">
          {/* A lone Ungrouped bucket (nobody has set groups yet) needs no header. */}
          {!(groups.length === 1 && group.label === UNGROUPED_LABEL) && (
            <h3 className="mb-1.5 font-semibold text-un1t-text">{group.label}</h3>
          )}
          <ul className={LIST}>
            {group.templates.map(t => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 py-3">
                <div className="min-w-0 flex-[1_1_300px]">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <Link href={`/communications/templates/whatsapp/${t.id}`} className="inline-flex min-w-0 items-center break-all font-semibold text-un1t-text hover:underline max-md:min-h-[44px]">{t.name}</Link>
                    <Tag tone={STATUS_TONE[t.status]}>{inWords(t.status)}</Tag>
                    {t.quality_rating && QUALITY_TONE[t.quality_rating] && (
                      <Tag tone={QUALITY_TONE[t.quality_rating]}>Quality {t.quality_rating.toLowerCase()}</Tag>
                    )}
                  </div>
                  <p className="mt-0.5 text-sm text-un1t-subtle">{inWords(t.category)} · {t.language}</p>
                  {t.status === 'REJECTED' && t.rejection_reason && (
                    <p className="mt-0.5 break-words text-sm text-un1t-danger">Why it was rejected: {t.rejection_reason}</p>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2 max-md:w-full md:justify-end">
                  {['REJECTED', 'PAUSED'].includes(t.status) && (
                    <>
                      {canManage && (
                        <Link href={`/communications/templates/whatsapp/${t.id}`} className={ROW_LINK}>Edit &amp; resubmit</Link>
                      )}
                      <a href={MANAGER_URL} target="_blank" rel="noopener noreferrer" className={ROW_LINK}>Appeal ↗</a>
                    </>
                  )}
                  <input
                    type="text"
                    list="wa-template-group-options"
                    value={groupDrafts[t.id] ?? t.display_group ?? ''}
                    onChange={e => setGroupDrafts(d => ({ ...d, [t.id]: e.target.value }))}
                    onBlur={() => saveGroup(t)}
                    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }}
                    placeholder="Group…"
                    aria-label={`Group for ${t.name}`}
                    title="Picker group: templates with the same group appear together in the inbox template picker"
                    className={`${INPUT} max-md:flex-1 md:w-40`}
                  />
                  {canManage && (
                    <Button
                      variant="ghost"
                      size="icon"
                      icon={Trash2}
                      loading={deletingId === t.id}
                      onClick={() => handleDelete(t)}
                      title="Delete template"
                      className="text-un1t-subtle hover:text-un1t-danger max-md:h-11 max-md:w-11"
                    />
                  )}
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {askDialog}
    </div>
  )
}
