'use client'

// /challenges — operator index of engagement challenges at the active location.
// Manager-gated: requires the 'challenges' permission (manager+ by default).
// Lists challenges grouped by phase (upcoming / active / past).
// "New challenge" button + per-row Edit/Delete actions backed by ChallengeForm.

import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Trophy, Pencil, Trash2 } from 'lucide-react'
import { Button, EmptyState, Loading, Modal, PageHeader } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { formatRecordDay } from '@/lib/record-time'
import ChallengeForm from '@/components/ChallengeForm'
import { challengePhase } from '@/lib/challenges'
import { productName } from '@/lib/brand-name'

// Human-readable labels for the stored enum values.
const MODE_LABEL = {
  individual: 'Individual ranked',
  collective: 'Collective goal',
}

// W1.S1b — "{Brand} Points" for the challenge's own studio (the GET payload's
// `brands` map of short names), never a literal gym.
function metricLabel(metric, brandShort) {
  if (metric === 'points') return productName(brandShort, 'points')
  if (metric === 'classes') return 'Classes'
  if (metric === 'z4plus_minutes') return 'Z4+ minutes'
  return metric
}

const PHASE_ORDER  = ['active', 'upcoming', 'ended']
const PHASE_LABEL  = { active: 'Active', upcoming: 'Upcoming', ended: 'Past' }
const PAGE = 'max-w-6xl px-4 py-5 md:px-8'
const INTRO = 'Member engagement challenges at this location: leaderboards and collective goals tracked against HR session data.'
const day = (d) => formatRecordDay(d, null) || d

export default function ChallengesPage() {
  const router = useRouter()

  const [challenges,  setChallenges]  = useState(null)  // null = loading
  const [loadError,   setLoadError]   = useState(null)
  const [modal,       setModal]       = useState(null)  // null | 'new' | { editing: challenge }
  const [deleting,    setDeleting]    = useState(null)  // id being deleted
  const [deleteError, setDeleteError] = useState(null)
  const [ask, askDialog] = useAsk()
  const [brands,      setBrands]      = useState({})    // location_id → short brand (W1.S1b)

  // --- fetch ---
  const load = useCallback(async () => {
    setLoadError(null)
    try {
      const res  = await fetch('/api/challenges')
      const json = await res.json()
      if (!res.ok || json.success === false) {
        if (res.status === 401 || res.status === 403) {
          router.replace('/')
          return
        }
        setLoadError(json.error || `Failed to load (${res.status})`)
        return
      }
      setChallenges(json.data || [])
      setBrands(json.brands && typeof json.brands === 'object' ? json.brands : {})
    } catch (e) {
      setLoadError(e.message || 'Network error')
    }
  }, [router])

  useEffect(() => { load() }, [load])

  // --- delete ---
  async function handleDelete(c) {
    if (!(await ask({
      title: `Delete "${c.name}"?`,
      body: 'This cannot be undone.',
      confirmLabel: 'Delete the challenge',
      cancelLabel: 'Keep it',
      danger: true,
    }))) return
    setDeleteError(null)
    setDeleting(c.id)
    try {
      const res  = await fetch(`/api/challenges/${c.id}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok || json.success === false) {
        setDeleteError(json.error || `Delete failed (${res.status})`)
        return
      }
      setChallenges((prev) => prev.filter((x) => x.id !== c.id))
    } catch (e) {
      setDeleteError(e.message || 'Network error')
    } finally {
      setDeleting(null)
    }
  }

  // --- group by phase ---
  const grouped = challenges
    ? PHASE_ORDER.reduce((acc, phase) => {
        acc[phase] = challenges.filter((c) => challengePhase(c) === phase)
        return acc
      }, {})
    : {}

  const locationId =
    typeof window !== 'undefined'
      ? (() => {
          try {
            // Read from the un1t_active_location cookie (best-effort; falls
            // back to undefined so the API resolves it server-side anyway).
            const m = document.cookie.match(/un1t_active_location=([^;]+)/)
            return m ? decodeURIComponent(m[1]) : undefined
          } catch { return undefined }
        })()
      : undefined

  // --- modal helpers ---
  function openNew()          { setModal('new') }
  function openEdit(c)        { setModal({ editing: c }) }
  function closeModal()       { setModal(null) }
  function onSaved()          { closeModal(); load() }

  // --- render ---
  if (challenges === null && !loadError) {
    return (
      <div className={PAGE}>
        <PageHeader title="Challenges" context={INTRO} />
        <Loading label="Loading challenges…" />
      </div>
    )
  }

  if (loadError) {
    return (
      <div className={PAGE}>
        <PageHeader title="Challenges" context={INTRO} />
        <NoteStrip>
          <p className="font-semibold">Could not load the challenges</p>
          <p>{loadError}</p>
          <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={load}>Try again</Button>
        </NoteStrip>
      </div>
    )
  }

  const isEditing = modal && modal !== 'new'

  return (
    <div className={PAGE}>
      <PageHeader
        title="Challenges"
        context={INTRO}
        action={challenges.length > 0 && <Button icon={Plus} className="max-md:h-11" onClick={openNew}>New challenge</Button>}
      />

      {deleteError && <NoteStrip className="mb-4">{deleteError}</NoteStrip>}

      {modal && (
        <Modal open onClose={closeModal} title={isEditing ? `Edit "${modal.editing.name}"` : 'New challenge'}>
          <ChallengeForm
            challenge={isEditing ? modal.editing : undefined}
            locationId={locationId}
            onSaved={onSaved}
          />
        </Modal>
      )}

      {challenges.length === 0 && (
        <EmptyState
          icon={<Trophy size={28} aria-hidden="true" />}
          title="No challenges yet"
          description="Create one to get started."
          action={<Button icon={Plus} className="max-md:h-11" onClick={openNew}>New challenge</Button>}
        />
      )}

      {PHASE_ORDER.map((phase) => {
        const rows = grouped[phase] || []
        if (rows.length === 0) return null
        return (
          <section key={phase} className="mb-8">
            <h2 className="mb-2 text-lg font-semibold text-un1t-text green:font-bold">{PHASE_LABEL[phase]}</h2>
            <ul className="divide-y divide-un1t-border border-y border-un1t-border">
              {rows.map((c) => (
                <li key={c.id} className="flex flex-col gap-2 py-3 text-sm md:flex-row md:items-center md:gap-4">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-base font-semibold text-un1t-text">{c.name}</p>
                    <p className="text-un1t-subtle">
                      {MODE_LABEL[c.mode] || c.mode}
                      {c.mode === 'collective' && c.target != null && ` (target: ${c.target.toLocaleString()})`}
                      {' · '}{metricLabel(c.metric, brands[c.location_id])}
                    </p>
                  </div>
                  <p className="shrink-0 tabular-nums text-un1t-subtle">{day(c.starts_on)} to {day(c.ends_on)}</p>
                  <div className="flex shrink-0 gap-2">
                    <Button variant="secondary" size="sm" icon={Pencil} className="max-md:h-11" onClick={() => openEdit(c)}>Edit</Button>
                    <Button variant="ghost" size="sm" icon={Trash2} className="max-md:h-11" onClick={() => handleDelete(c)} loading={deleting === c.id}>Delete</Button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        )
      })}
      {askDialog}
    </div>
  )
}
