'use client'

import NoWhatsappNotice from './NoWhatsappNotice'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Plus } from 'lucide-react'
import { Button, EmptyState, Loading, PageHeader, Tag } from '@/components/ui'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { RECIPES } from '@shared/pipelines/recipes.js'

// Follow-up state -> chip ({ label, tone }, a Tag tone). Several rows can exist for a stage (a rejected one
// kept beside its replacement), so the most current one wins.
const CHIPS = {
  live: { label: 'Live', tone: 'mint' },
  awaiting_approval: { label: 'Waiting for Meta', tone: 'apricot' },
  rejected: { label: 'Rejected', tone: 'rose' },
  draft: { label: 'Off', tone: 'neutral' },
  off: { label: 'Off', tone: 'neutral' },
}
// RAILS.3 — a row's health (derived by the server from its template's and
// sequence's status) overrides the state's chip, so "Live" never hides a
// template WhatsApp paused or rejected. Any other (state, health) pair keeps
// the state's own chip: an off row is already truthful.
const PAUSED_BY_WHATSAPP = { label: 'Paused by WhatsApp', tone: 'apricot' }
const REJECTED_BY_WHATSAPP = { label: 'Rejected by WhatsApp', tone: 'rose' }
const HEALTH_CHIPS = {
  'live:template_paused': PAUSED_BY_WHATSAPP,
  'live:template_rejected': REJECTED_BY_WHATSAPP,
  'live:sequence_paused': { label: 'Paused', tone: 'apricot' },
  'awaiting_approval:template_rejected': REJECTED_BY_WHATSAPP,
}
const NONE_CHIP = { label: 'None', tone: 'neutral' }
const PRECEDENCE = ['live', 'awaiting_approval', 'draft', 'rejected', 'off']

/** The health that changes this row's chip, or null. */
const shownHealth = (row) => (row.health && HEALTH_CHIPS[`${row.state}:${row.health}`] ? row.health : null)

export function followupChip(followups, stageId) {
  const rows = (followups || []).filter((f) => f.stage_id === stageId)
  if (rows.length === 0) return NONE_CHIP
  // An unknown state ranks last, never first (indexOf gives -1).
  const rankIn = (list, v) => { const i = list.indexOf(v); return i === -1 ? list.length : i }
  // The worst health shown wins a stage: rejected, then either pause, then the state order.
  const healthRank = (r) => {
    const h = shownHealth(r)
    if (h === 'template_rejected') return 0
    return h ? 1 : 2
  }
  const best = [...rows].sort((a, b) => (healthRank(a) - healthRank(b)) || (rankIn(PRECEDENCE, a.state) - rankIn(PRECEDENCE, b.state)))[0]
  const health = shownHealth(best)
  if (health) return HEALTH_CHIPS[`${best.state}:${health}`]
  return CHIPS[best.state] || NONE_CHIP
}

// RAILS.4 — a board's first placement runs on its studio's clock: nightly
// (03:30 UTC) at a Glofox/contacts studio, hourly at a un1t.online studio.
export const placementCadence = (board) => board?.baseline_pending?.cadence
  || (board?.module === 'offer_un1t' ? 'hourly' : 'nightly')

// A run's day as a short date, in the browser's own zone (staff UI; the server
// does not send the studio's zone with the board).
export function runDateLabel(iso) {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? null : d.toLocaleDateString('en-IE', { day: 'numeric', month: 'short' })
}

export const HEALTH_UNREAD_NOTICE = 'Could not check whether WhatsApp has paused or rejected a follow-up just now. Reload the page to try again.'

export function boardStatus(board) {
  if (!board.enabled) return 'Off'
  // A built-in board has no baseline_at (it never went through the builder's
  // silent switch-on) and has been placing people and sending all along.
  if (!board.board_type) return 'On'
  if (board.baseline_at) return 'On'
  const pending = board.baseline_pending
  if (pending?.held && pending.last_run && !pending.unread) {
    const n = Number(pending.last_run.errors) || 0
    const date = runDateLabel(pending.last_run.started_at)
    const when = date ? ` (${date})` : ''
    if (n > 0) return `On: first placement held: ${n} ${n === 1 ? 'person' : 'people'} could not be checked${when}`
    // A run that failed outright (or whose exclusion read failed) skipped
    // nobody by count: never "0 people".
    return `On: first placement held: the last run could not complete${when}`
  }
  return placementCadence(board) === 'hourly'
    ? 'On: first placement within the hour, no messages'
    : 'On: first placement tonight, no messages'
}

export function Chip({ chip }) {
  return <Tag tone={chip.tone}>{chip.label}</Tag>
}

// PIPEBUILD.5p — a built-in board's follow-ups are hand-built sequences, which
// pipeline_stage_followups never holds, so its chips come from the
// stage-coverage read (the strip on the board). No coverage for the board (a
// failed read, or a board that is off) shows no chip: never a false "None".
const SEQ_CHIP = { tone: 'mint' }
export function builtInChip(coverageStages, stageId) {
  if (!coverageStages) return null
  const st = coverageStages.find((s) => s.id === stageId)
  if (!st) return null
  const n = (st.followups || []).length
  if (n === 0) return NONE_CHIP
  return { ...SEQ_CHIP, label: `${n} sequence${n === 1 ? '' : 's'}` }
}

const LINK_BUTTON = 'max-md:h-11'

function BoardCard({ board, coverageStages }) {
  const builtIn = !board.board_type
  const stages = [...(board.stages || [])].sort((a, b) => a.display_order - b.display_order)
  return (
    <section className="py-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-[1_1_260px]">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="min-w-0 break-words text-base font-semibold text-un1t-text">{board.name}</h3>
            <Tag tone={builtIn ? 'neutral' : 'plum'}>{builtIn ? 'Built in' : 'Offer'}</Tag>
          </div>
          <p className="mt-1 flex flex-wrap gap-x-3 text-sm text-un1t-subtle">
            <span>{boardStatus(board)}</span>
            {!builtIn && <span>Priority {board.priority}</span>}
          </p>
          {builtIn && <p className="mt-0.5 text-sm text-un1t-subtle">Built in code, read only</p>}
        </div>
        {!builtIn && (
          <Button as={Link} href={`/settings/pipelines/${board.id}`} variant="secondary" size="sm" className={LINK_BUTTON}>Open</Button>
        )}
      </div>
      {board.health_unread && <p className="mt-2 text-sm text-tone-apricot-ink">{HEALTH_UNREAD_NOTICE}</p>}
      <ul className="mt-3 grid gap-x-8 sm:grid-cols-2">
        {stages.map((st) => {
          const chip = builtIn ? builtInChip(coverageStages, st.id) : followupChip(board.followups, st.id)
          return (
            <li key={st.id} className="flex min-h-[36px] items-center justify-between gap-3 text-sm text-un1t-text">
              <span className="min-w-0 break-words">{st.name}</span>
              {chip && <Chip chip={chip} />}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// PIPEBUILD.6-5 — a studio with no offer boards starts from a recipe.
function RecipeCards({ hasWhatsapp }) {
  return (
    <section>
      <h2 className="mb-3 text-lg font-bold text-un1t-text">Start from a recipe</h2>
      <div className="grid gap-3 sm:grid-cols-3">
        {Object.values(RECIPES).map((r) => (
          <div key={r.key} className="flex flex-col items-start rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0">
            <h3 className="font-semibold text-un1t-text">{r.name}</h3>
            <p className="mt-1 text-sm text-un1t-subtle">{r.description}</p>
            {hasWhatsapp === false && <NoWhatsappNotice className="mt-2 text-sm text-tone-apricot-ink" />}
            <div className="mt-auto pt-3">
              <Button as={Link} href={`/settings/pipelines/new?recipe=${encodeURIComponent(r.key)}`} variant="secondary" size="sm" className={LINK_BUTTON}>Set up</Button>
            </div>
          </div>
        ))}
      </div>
    </section>
  )
}

export default function BoardList({ locationId }) {
  const [state, setState] = useState({ loading: true, error: null, boards: [], canEdit: false, hasWhatsapp: null })
  const [coverage, setCoverage] = useState(null)

  const [attempt, setAttempt] = useState(0) // Try again reads once more

  useEffect(() => {
    let cancelled = false
    async function load() {
      try {
        const res = await fetch(`/api/locations/${locationId}/pipelines`)
        const json = await res.json()
        if (!res.ok || !json.success) throw new Error(json.error || 'Could not load pipelines')
        if (!cancelled) setState({ loading: false, error: null, boards: json.data.boards || [], canEdit: !!json.data.can_edit, hasWhatsapp: json.data.has_whatsapp ?? null })
      } catch (e) {
        if (!cancelled) setState({ loading: false, error: e.message, boards: [], canEdit: false, hasWhatsapp: null })
      }
    }
    async function loadCoverage() {
      try {
        const res = await fetch(`/api/locations/${locationId}/stage-coverage`, { cache: 'no-store' })
        const json = await res.json()
        if (!res.ok || !json.success) return
        const byBoard = Object.fromEntries((json.data?.boards || []).map((b) => [b.id, b.stages || []]))
        if (!cancelled) setCoverage(byBoard)
      } catch {
        // Decoration: built-in boards then show no chips.
      }
    }
    load()
    loadCoverage()
    return () => { cancelled = true }
  }, [locationId, attempt])

  const header = (
    <PageHeader
      title="Pipelines"
      context={<>Offer boards and their follow-ups. Built-in boards are set in code and can&apos;t be changed here.</>}
      action={state.canEdit ? <Button as={Link} href="/settings/pipelines/new" icon={Plus} className={LINK_BUTTON}>New board</Button> : null}
    />
  )
  if (state.loading) return <>{header}<Loading /></>
  if (state.error) {
    return (
      <>
        {header}
        <LoadProblem what="The pipelines could not be loaded." detail={state.error}
          onRetry={() => { setState((s) => ({ ...s, loading: true, error: null })); setAttempt((n) => n + 1) }} />
      </>
    )
  }

  const builtIn = state.boards.filter((b) => !b.board_type)
  const offers = state.boards.filter((b) => b.board_type)

  return (
    <div>
      {header}
      <div className="space-y-8">
        {state.canEdit && offers.length === 0 && <RecipeCards hasWhatsapp={state.hasWhatsapp} />}
        {offers.length === 0 && <EmptyState title="No offer boards yet." />}
        {state.boards.length > 0 && (
          <div className="divide-y divide-un1t-border border-y border-un1t-border">
            {offers.map((b) => <BoardCard key={b.id} board={b} />)}
            {builtIn.map((b) => <BoardCard key={b.id} board={b} coverageStages={coverage?.[b.id] || null} />)}
          </div>
        )}
      </div>
    </div>
  )
}
