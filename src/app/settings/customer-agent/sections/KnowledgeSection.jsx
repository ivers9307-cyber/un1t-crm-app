'use client'

// MIASETTINGS.2c — Knowledge: the facts the agent answers from, moved from
// CustomerAgentClient as it was. Each entry saves as you go (on blur, or on a
// change of category or on/off), behind /api/agent/knowledge, so it keeps its
// own state and is outside the owner-only rule: any manager+ can edit it. A
// failed knowledge read never counts as a failed settings read.

import { useState, useEffect } from 'react'
import NoteStrip from '@/components/NoteStrip'
import ReadFailedNote from '@/components/settings/ReadFailedNote'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { ON_CARD, SwitchRow } from '@/components/staff-form/parts'
import { NOT_KNOWN } from '@/components/money/answers'
import { CARD, FULL, HINT } from '../components/look'
import { filterKnowledge } from '../knowledge-filter'

const CATEGORIES = ['sales', 'account', 'pause', 'cancellation', 'hours', 'general', 'faq']

export default function KnowledgeSection({ onCountChange } = {}) {
  const [entries, setEntries] = useState([])
  const [error, setError] = useState(null)
  const [importing, setImporting] = useState(false)
  const [importNote, setImportNote] = useState(null)
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  // The entry being typed in stays listed until its blur save, even if the edit stops it matching.
  const [editingId, setEditingId] = useState(null)

  // MIAGAPS.1 — arriving from "Write a note" on the analytics page
  // (?note=<entry id>): that entry stays listed whatever the filter says, is
  // scrolled to, and its answer box takes the cursor.
  const [noteId] = useState(() => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('note')))
  useEffect(() => {
    if (!loaded || !noteId || !entries.some(e => e.id === noteId)) return
    setEditingId(noteId)
    const el = document.getElementById(`knowledge-entry-${noteId}`)
    el?.scrollIntoView?.({ block: 'center' })
    el?.querySelector('textarea')?.focus()
  }, [loaded]) // eslint-disable-line react-hooks/exhaustive-deps

  // The menu count appears once the read has succeeded, never as 0 before it.
  useEffect(() => { if (loaded) onCountChange?.(entries.length) }, [loaded, entries.length]) // eslint-disable-line react-hooks/exhaustive-deps

  async function load(isGone = () => false) {
    let k = null
    try { k = await fetch('/api/agent/knowledge').then(r => r.json()) } catch { /* said below */ }
    if (isGone()) return
    if (k?.success) { setEntries(k.entries || []); setLoaded(true) }
    setLoadFailed(!k?.success)
  }
  useEffect(() => {
    let gone = false
    load(() => gone)
    return () => { gone = true }
  }, [])

  // KNOWLEDGE-IMPORT.1 — one click pulls the Glofox timetable's class
  // types + descriptions into knowledge. Existing titles are never
  // overwritten, so re-running after adding a class is safe.
  async function importFromGlofox() {
    setImporting(true); setError(null); setImportNote(null)
    try {
      const res = await fetch('/api/agent/knowledge/import-classes', { method: 'POST' })
      const j = await res.json()
      if (!j.success) { setError(j.error || 'Import failed'); return }
      if (j.imported?.length) setEntries(e => [...e, ...j.imported])
      const bits = []
      bits.push(`${j.imported?.length || 0} class${(j.imported?.length || 0) === 1 ? '' : 'es'} imported`)
      if (j.skipped?.length) bits.push(`${j.skipped.length} already in knowledge`)
      if (j.missing_description?.length) bits.push(`no Glofox description for: ${j.missing_description.join(', ')} (added as drafts, fill them in below)`)
      setImportNote(j.message || bits.join(' · '))
    } catch { setError(NOT_KNOWN) } finally { setImporting(false) }
  }

  async function addEntry() {
    setError(null)
    try {
      const res = await fetch('/api/agent/knowledge', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: 'sales', title: 'New entry', content: '', enabled: true }),
      })
      const j = await res.json()
      if (j.success) { setEntries(e => [...e, j.entry]); setEditingId(j.entry.id) } // stays listed under a filter until its blur save
      else setError(j.error || 'Could not add the entry')
    } catch { setError(NOT_KNOWN) }
  }
  function editLocal(id, patch) {
    setEntries(e => e.map(x => x.id === id ? { ...x, ...patch } : x))
  }
  async function persist(id, patch) {
    editLocal(id, patch)
    setEditingId(cur => (cur === id ? null : cur))
    try {
      const res = await fetch(`/api/agent/knowledge/${id}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch),
      })
      const j = await res.json()
      if (!j.success) setError(j.error || 'Could not save the entry')
    } catch { setError(NOT_KNOWN) }
  }
  async function deleteEntry(id) {
    const was = entries
    setError(null)
    setEntries(e => e.filter(x => x.id !== id))
    let problem = null
    try {
      const j = await fetch(`/api/agent/knowledge/${id}`, { method: 'DELETE' }).then(r => r.json())
      if (!j?.success) problem = j?.error || 'Could not delete the entry'
    } catch { problem = NOT_KNOWN }
    if (!problem) return
    // Still there as far as we know, so Mia may still be using it: show it.
    setError(problem)
    setEntries(e => (e.some(x => x.id === id) ? e : was.filter(x => x.id === id || e.some(y => y.id === x.id)).concat(e.filter(y => !was.some(x => x.id === y.id)))))
  }

  const matching = new Set(filterKnowledge(entries, { query, category }).map(e => e.id))
  const shown = entries.filter(e => matching.has(e.id) || e.id === editingId)

  return (
    <section className={CARD}>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <p className={`min-w-0 max-w-prose flex-[1_1_260px] ${HINT}`}>
          The facts the agent is allowed to use: prices, offers, policies, FAQs. If it isn&apos;t here,
          the agent hands off instead of guessing.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="secondary" size="sm" className={ON_CARD} onClick={importFromGlofox} loading={importing}>
            {importing ? 'Importing…' : 'Import classes from Glofox'}
          </Button>
          <Button type="button" variant="secondary" size="sm" className={ON_CARD} onClick={addEntry}>+ Add entry</Button>
        </div>
      </div>
      {error && <NoteStrip className="mb-3">{error}</NoteStrip>}
      {importNote && <p role="status" className="mb-3 rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink">{importNote}</p>}

      {loadFailed && !loaded && <ReadFailedNote what="the knowledge entries" onRetry={() => load()} />}
      {loaded && entries.length === 0 && (
        <p className={HINT}>No knowledge yet. Add your prices, trial offer, opening hours, and common questions.</p>
      )}

      {/* MIASETTINGS.3c — outside any disabled fieldset: knowledge is editable by any manager. */}
      {entries.length > 0 && (
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <input type="search" aria-label="Search knowledge" className={`${FULL} sm:col-span-2`}
            placeholder="Search titles and answers" value={query} onChange={e => setQuery(e.target.value)} />
          <select aria-label="Category" className={FULL} value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>
      )}
      {entries.length > 0 && shown.length === 0 && <p className={HINT}>No entries match.</p>}

      <div className="divide-y divide-un1t-border">
        {shown.map(entry => (
          <div key={entry.id} id={`knowledge-entry-${entry.id}`} className="space-y-2 py-4 last:pb-0">
            {entry.id === noteId && !entry.enabled && (
              <NoteStrip tone="apricot">
                A draft from a question Mia could not answer. It is switched off. Write the answer, check the title names nobody, then switch it on.
              </NoteStrip>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <input className={`${INPUT} flex-[1_1_220px] font-medium`} aria-label="Title"
                value={entry.title}
                onChange={e => { setEditingId(entry.id); editLocal(entry.id, { title: e.target.value }) }}
                onBlur={e => persist(entry.id, { title: e.target.value })}
                placeholder="Short title" maxLength={200} />
              <select value={entry.category} aria-label={`Category of ${entry.title}`}
                onChange={e => persist(entry.id, { category: e.target.value })}
                className={INPUT}>
                {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            <textarea className={FULL} aria-label={`Answer for ${entry.title}`}
              rows={3} maxLength={4000} value={entry.content}
              onChange={e => { setEditingId(entry.id); editLocal(entry.id, { content: e.target.value }) }}
              onBlur={e => persist(entry.id, { content: e.target.value })}
              placeholder="The answer / fact, in plain language." />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <SwitchRow label="Mia uses this" name={`Mia uses ${entry.title}`} checked={!!entry.enabled}
                onChange={(on) => persist(entry.id, { enabled: on })} />
              <Button type="button" variant="ghost" size="sm" className="text-un1t-danger max-md:h-11 green:text-un1t-danger" onClick={() => deleteEntry(entry.id)}
                aria-label={`Delete ${entry.title}`}>Delete</Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}
