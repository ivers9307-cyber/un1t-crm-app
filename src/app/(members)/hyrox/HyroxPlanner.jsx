'use client'

// HYROX-TC.2 — /admin/hyrox planner client. Mirrors TVAdmin.jsx's shape:
// props seed local state; createBrowserClient() re-reads after any mutation.
// All WRITES go through the service-role /api/hyrox/* routes (the tables
// are SELECT-only for browsers per the estate's route-skeleton rule) — this
// component never inserts/updates hyrox_blocks/hyrox_sessions directly.
//
// Renders:
//   - the "generate a block" form when there's no active block (canManage only)
//   - a weeks x slots grid of the active block's sessions, status-chipped
//   - a review drawer (Modal) for one session: full_session + board, with
//     editable focus + station values, approve / send-back-to-draft / regenerate
//   - a per-week "approve all drafts" batch action
// Deep-links from the approvals inbox (?focus=<sessionId>) auto-open the drawer.

import { useState, useCallback, useEffect, useMemo, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { createBrowserClient } from '@/lib/supabase'
import { Dumbbell, RotateCcw } from 'lucide-react'
import { Button, Loading, PageHeader } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { formatRecordDay } from '@/lib/record-time'
import HouseStylePanel from './HouseStylePanel'
import GenerateBlockForm from './GenerateBlockForm'
import BlockGrid from './BlockGrid'
import SessionReview from './SessionReview'
import RegenerateBlockDialog from './RegenerateBlockDialog'
import BoardPreview from './BoardPreview'
import { DIAL_LABELS } from './session-status'

export default function HyroxPlanner({ initialBlock, initialSessions, initialSettings, locationId, canManage, nextUpId = null, settingsUnreadable = false }) {
  const db = createBrowserClient()
  const searchParams = useSearchParams()

  const [block, setBlock] = useState(initialBlock)
  const [sessions, setSessions] = useState(initialSessions || [])
  const [error, setError] = useState(null)

  // ── House style & examples panel ────────────────────────────────────
  const [houseStyle, setHouseStyle] = useState(initialSettings?.houseStyle || '')
  const [settingsCharter, setSettingsCharter] = useState(initialSettings?.charter || '')
  const [examples, setExamples] = useState(initialSettings?.styleExamples || [])
  // C32 HYROXSTAR.1 — every example id this page has seen (loaded, added,
  // starred, or removed). Sent with Save so the server keeps a stored example
  // the page never saw instead of deleting it with a whole-array write.
  const knownExampleIds = useRef(new Set((initialSettings?.styleExamples || []).map((e) => e?.id).filter(Boolean)))
  const [savingSettings, setSavingSettings] = useState(false)
  const [settingsSaved, setSettingsSaved] = useState(false)
  const [settingsError, setSettingsError] = useState(null)

  function addExample(label, text) {
    const id = crypto.randomUUID()
    knownExampleIds.current.add(id)
    setExamples((rows) => [
      ...rows,
      {
        id,
        source: 'pasted',
        label: label.trim() || undefined,
        text: text.trim(),
        added_at: new Date().toISOString(),
      },
    ])
  }

  function removeExample(index) {
    setExamples((rows) => rows.filter((_, i) => i !== index))
  }

  async function handleSaveSettings() {
    setSavingSettings(true)
    setSettingsError(null)
    setSettingsSaved(false)
    try {
      const res = await fetch('/api/hyrox/settings', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          location_id: locationId,
          charter: settingsCharter,
          house_style: houseStyle,
          style_examples: examples,
          known_example_ids: [...knownExampleIds.current],
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error((json.error || 'Failed to save settings.') + (Array.isArray(json.issues) && json.issues.length ? ': ' + json.issues.map((i) => i.message || (i.path || []).join('.')).join('; ') : ''))
      // Show what was stored: it can include an example starred elsewhere
      // since this page loaded, which the server kept.
      const stored = json.data?.hyrox?.style_examples
      if (Array.isArray(stored)) {
        for (const e of stored) if (e?.id) knownExampleIds.current.add(e.id)
        setExamples(stored)
      }
      setSettingsSaved(true)
    } catch (err) {
      setSettingsError(err.message)
    } finally {
      setSavingSettings(false)
    }
  }

  const refresh = useCallback(async () => {
    const { data: freshBlock } = await db
      .from('hyrox_blocks')
      .select('*')
      .eq('location_id', locationId)
      .eq('status', 'active')
      .order('starts_on', { ascending: false })
      .limit(1)
      .maybeSingle()
    setBlock(freshBlock || null)
    if (freshBlock) {
      const { data: freshSessions } = await db
        .from('hyrox_sessions')
        .select('*')
        .eq('block_id', freshBlock.id)
        .order('week_no', { ascending: true })
        .order('slot', { ascending: true })
      setSessions(freshSessions || [])
    } else {
      setSessions([])
    }
  }, [db, locationId])

  // ── Generate-a-block form ────────────────────────────────────────────
  const [genForm, setGenForm] = useState({
    starts_on: '',
    session_weekdays: [3, 7], // default Wed + Sun
    difficulty_dial: 'mixed',
    auto_tune_enabled: false,
    charter: '',
    expand_weeks: 2,
  })
  const [generating, setGenerating] = useState(false)
  const [genError, setGenError] = useState(null)
  const [expandProgress, setExpandProgress] = useState(null)
  const [expandingWeek, setExpandingWeek] = useState(null)
  const [regenOpen, setRegenOpen] = useState(false)
  const [regenerating, setRegenerating] = useState(false)

  async function handleGenerate(e) {
    e.preventDefault()
    setGenError(null)
    if (!genForm.starts_on) { setGenError('Pick a start date.'); return }
    if (!genForm.session_weekdays.length) { setGenError('Pick at least one session day.'); return }
    setGenerating(true)
    try {
      const res = await fetch('/api/hyrox/blocks', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          location_id: locationId,
          starts_on: genForm.starts_on,
          session_weekdays: genForm.session_weekdays,
          difficulty_dial: genForm.difficulty_dial,
          auto_tune_enabled: genForm.auto_tune_enabled,
          ...(genForm.charter.trim() ? { charter: genForm.charter.trim() } : {}),
          expand_weeks: genForm.expand_weeks,
        }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to generate the block.')
      const newBlock = json.data?.block
      setBlock(newBlock || null)
      setSessions([])
      // The block exists immediately. Now fill the first weeks one bounded
      // request at a time (each is its own short job, so nothing times out);
      // sessions appear in the grid as they land.
      if (newBlock) {
        const target = Math.min(genForm.expand_weeks || 2, newBlock.weeks || 12)
        for (let w = 1; w <= target; w += 1) {
          setExpandProgress(`Generating week ${w} of ${target}…`)
          try {
            await callExpand(newBlock.id, w)
          } catch (err) {
            setError(`Week ${w}: ${err.message}`)
          }
          await refresh()
        }
        setExpandProgress(null)
      }
    } catch (err) {
      setGenError(err.message)
    } finally {
      setGenerating(false)
    }
  }

  async function callExpand(blockId, weekNo) {
    const res = await fetch(`/api/hyrox/blocks/${blockId}/expand`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ week_no: weekNo }),
    })
    const json = await res.json().catch(() => ({}))
    if (!res.ok || !json.success) throw new Error(json.error || 'generation failed')
    return json.data
  }

  async function expandWeek(blockId, weekNo) {
    setExpandingWeek(weekNo)
    setError(null)
    try {
      await callExpand(blockId, weekNo)
      await refresh()
    } catch (err) {
      setError(`Week ${weekNo}: ${err.message}`)
    } finally {
      setExpandingWeek(null)
    }
  }

  // ── Weeks x slots grid ────────────────────────────────────────────────
  const sessionMap = useMemo(() => {
    const m = new Map()
    for (const s of sessions) m.set(`${s.week_no}:${s.slot}`, s)
    return m
  }, [sessions])

  const weekRows = block ? Array.from({ length: block.weeks }, (_, i) => i + 1) : []
  const slotCols = block ? Array.from({ length: block.sessions_per_week }, (_, i) => i + 1) : []

  async function generateRemaining() {
    setError(null)
    // Any week missing ANY of its slots — this fills partial weeks too, not just
    // untouched ones, so a week that failed halfway gets its gap filled.
    const weeksToDo = weekRows.filter((w) => !slotCols.every((slot) => sessionMap.has(`${w}:${slot}`)))
    for (let i = 0; i < weeksToDo.length; i += 1) {
      const w = weeksToDo[i]
      setExpandProgress(`Generating week ${w} (${i + 1} of ${weeksToDo.length})…`)
      try { await callExpand(block.id, w) } catch (err) { setError(`Week ${w}: ${err.message}`) }
      await refresh()
    }
    setExpandProgress(null)
  }

  // Start the whole block over: a fresh arc + wipe of every non-published
  // session (the route keeps published ones live). Destructive, so confirm-gated.
  async function handleRegenerateBlock() {
    if (!block) return
    setRegenerating(true)
    setError(null)
    try {
      const res = await fetch(`/api/hyrox/blocks/${block.id}/regenerate`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to regenerate the block.')
      setRegenOpen(false)
      await refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setRegenerating(false)
    }
  }

  const [batchApprovingWeek, setBatchApprovingWeek] = useState(null)

  async function approveWeek(weekNo) {
    const drafts = sessions.filter((s) => s.week_no === weekNo && s.status === 'draft')
    if (!drafts.length) return
    setBatchApprovingWeek(weekNo)
    setError(null)
    try {
      const results = await Promise.all(drafts.map((s) => fetch(`/api/hyrox/sessions/${s.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'approved' }),
      })))
      if (results.some((r) => !r.ok)) setError('Some sessions in that week failed to approve. Open them individually to check.')
      await refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setBatchApprovingWeek(null)
    }
  }

  // ── Review drawer ─────────────────────────────────────────────────────
  const [focusedId, setFocusedId] = useState(null)
  const [previewOpen, setPreviewOpen] = useState(false)
  const focusedSession = useMemo(() => sessions.find((s) => s.id === focusedId) || null, [sessions, focusedId])
  const [editFocus, setEditFocus] = useState('')
  const [editStations, setEditStations] = useState([])
  const [sessionBusy, setSessionBusy] = useState(null)
  const [drawerError, setDrawerError] = useState(null)
  const [exemplarNote, setExemplarNote] = useState(null)
  const [pushNote, setPushNote] = useState(null)

  // Auto-open from the approvals-inbox deep link (?focus=<id>).
  useEffect(() => {
    const f = searchParams.get('focus')
    if (f) setFocusedId(f)
  }, [searchParams])

  // Seed the editable fields whenever the drawer opens on a (new) session.
  useEffect(() => {
    if (!focusedId) return
    const s = sessions.find((x) => x.id === focusedId)
    if (!s) return
    setEditFocus(s.focus || '')
    setEditStations(Array.isArray(s.board?.stations) ? s.board.stations.map((st) => ({ ...st, target: st.target ?? st.performance ?? st.elite ?? '' })) : [])
    setDrawerError(null)
    setExemplarNote(null)
    setPushNote(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusedId])

  function closeDrawer() {
    setFocusedId(null)
    setPreviewOpen(false)
    setDrawerError(null)
    setExemplarNote(null)
    setPushNote(null)
  }

  function updateStation(index, field, value) {
    setEditStations((rows) => rows.map((r, i) => (i === index ? { ...r, [field]: value } : r)))
  }

  async function submitSession(statusOverride) {
    if (!focusedSession) return
    setSessionBusy(statusOverride || 'save')
    setDrawerError(null)
    try {
      const body = {
        focus: editFocus,
        board: { ...focusedSession.board, stations: editStations },
      }
      if (statusOverride) body.status = statusOverride
      const res = await fetch(`/api/hyrox/sessions/${focusedSession.id}`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error || 'Save failed.')
      await refresh()
    } catch (err) {
      setDrawerError(err.message)
    } finally {
      setSessionBusy(null)
    }
  }

  async function handleRegenerate() {
    if (!focusedSession) return
    setSessionBusy('regenerate')
    setDrawerError(null)
    try {
      const res = await fetch(`/api/hyrox/sessions/${focusedSession.id}/regenerate`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error || 'Regeneration failed.')
      await refresh()
      setEditFocus(json.data?.focus || '')
      setEditStations(Array.isArray(json.data?.board?.stations) ? json.data.board.stations.map((st) => ({ ...st, target: st.target ?? st.performance ?? st.elite ?? '' })) : [])
    } catch (err) {
      setDrawerError(err.message)
    } finally {
      setSessionBusy(null)
    }
  }

  async function handleSaveExample() {
    if (!focusedSession) return
    setSessionBusy('exemplar')
    setDrawerError(null)
    setExemplarNote(null)
    try {
      const res = await fetch(`/api/hyrox/sessions/${focusedSession.id}/exemplar`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to save example.')
      // C32 HYROXSTAR.1 — add it to this page's list too, so a house-style
      // Save in the same page load keeps it rather than deleting it.
      const example = json.data?.example
      if (example?.id) {
        knownExampleIds.current.add(example.id)
        setExamples((rows) => (rows.some((r) => r?.id === example.id) ? rows : [example, ...rows]))
      }
      setExemplarNote(json.data?.added ? 'Saved as example' : 'Already saved')
    } catch (err) {
      setDrawerError(err.message)
    } finally {
      setSessionBusy(null)
    }
  }

  async function handlePushToTv() {
    if (!focusedSession) return
    setSessionBusy('push')
    setDrawerError(null)
    setPushNote(null)
    try {
      const res = await fetch(`/api/hyrox/sessions/${focusedSession.id}/push`, { method: 'POST' })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json.success) throw new Error(json.error || 'Failed to push to the TV.')
      const n = json.data?.pushed || 1
      setPushNote(`Live on the TV (${n} screen${n === 1 ? '' : 's'})`)
    } catch (err) {
      setDrawerError(err.message)
    } finally {
      setSessionBusy(null)
    }
  }

  // A week is "remaining" if it is missing ANY slot (empty OR partially failed).
  const remainingWeeks = weekRows.filter((w) => !slotCols.every((slot) => sessionMap.has(`${w}:${slot}`)))

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="Hyrox Training Club"
        context={block ? (
          <>
            {block.title || 'Active block'} · {block.weeks} weeks · {block.sessions_per_week} a week · starts {formatRecordDay(block.starts_on, null) || block.starts_on} · {DIAL_LABELS[block.difficulty_dial] || block.difficulty_dial}
            {block.auto_tune_enabled ? ' · auto-tune on' : ''}
          </>
        ) : (
          <>No active block for this studio yet.{canManage ? ' Generate one below to start coach review.' : ' Ask a manager to generate one.'}</>
        )}
        action={block && canManage && (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              icon={RotateCcw}
              className="max-md:h-11"
              disabled={Boolean(expandProgress) || generating || regenerating}
              onClick={() => setRegenOpen(true)}
            >
              Regenerate block
            </Button>
            {remainingWeeks.length > 0 && (
              <Button
                icon={Dumbbell}
                className="max-md:h-11"
                loading={Boolean(expandProgress)}
                disabled={Boolean(expandProgress) || generating}
                onClick={generateRemaining}
              >
                Generate remaining weeks ({remainingWeeks.length})
              </Button>
            )}
          </div>
        )}
      />

      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}
      {expandProgress && <Loading label={expandProgress} inline className="mb-4" />}

      {canManage && (
        <HouseStylePanel
          unreadable={settingsUnreadable}
          houseStyle={houseStyle}
          onHouseStyle={setHouseStyle}
          charter={settingsCharter}
          onCharter={setSettingsCharter}
          examples={examples}
          onAddExample={addExample}
          onRemoveExample={removeExample}
          saving={savingSettings}
          saved={settingsSaved}
          error={settingsError}
          onSave={handleSaveSettings}
        />
      )}

      {!block && canManage && (
        <GenerateBlockForm form={genForm} setForm={setGenForm} error={genError} generating={generating} onSubmit={handleGenerate} />
      )}

      {block && (
        <BlockGrid
          weekRows={weekRows}
          slotCols={slotCols}
          sessions={sessions}
          sessionMap={sessionMap}
          nextUpId={nextUpId}
          canManage={canManage}
          expandingWeek={expandingWeek}
          expandDisabled={Boolean(expandProgress) || generating}
          batchApprovingWeek={batchApprovingWeek}
          onOpen={setFocusedId}
          onExpandWeek={(week) => expandWeek(block.id, week)}
          onApproveWeek={approveWeek}
        />
      )}

      {focusedSession && (
        <SessionReview
          session={focusedSession}
          canManage={canManage}
          focus={editFocus}
          onFocusText={setEditFocus}
          stations={editStations}
          onStation={updateStation}
          busy={sessionBusy}
          error={drawerError}
          exemplarNote={exemplarNote}
          pushNote={pushNote}
          onClose={closeDrawer}
          onSubmit={submitSession}
          onRegenerate={handleRegenerate}
          onSaveExample={handleSaveExample}
          onPreview={() => setPreviewOpen(true)}
          onPush={handlePushToTv}
        />
      )}

      {regenOpen && (
        <RegenerateBlockDialog busy={regenerating} onConfirm={handleRegenerateBlock} onClose={() => setRegenOpen(false)} />
      )}

      {previewOpen && focusedSession?.board && (
        <BoardPreview board={focusedSession.board} onClose={() => setPreviewOpen(false)} />
      )}
    </div>
  )
}
