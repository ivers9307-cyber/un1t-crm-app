'use client'

// FLOW-GRAPH Phase 2 (PR3b) — the recursive flow editor. Handles any PURE TREE
// (linear OR branched). The flow is a tree of lanes; a branch item forks into an
// editable yes-lane and no-lane (nestable). Edits run on the tree, which
// compiles back to the graph (treeToGraph) and validates live with the same
// validateGraph the publish endpoint gates on. Re-convergent graphs aren't trees
// and stay read-only (SequenceFlowBuilder decides).
import { useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Save, Rocket, X, Pause, Play } from 'lucide-react'
import { Button } from '@/components/ui'
import {
  validateGraph, treeToGraph, graphToTree, flattenTreeIds, nextNodeId, defaultConfigForType,
} from '@/lib/sequences/graph'
import { styleForType, ADDABLE_TYPES } from './nodeStyles'
import NoteStrip from '@/components/NoteStrip'
import { TriggerCard, Connector, LaneFrame, LANES, SECTION, SECTION_TITLE, STEP_WIDTH } from './parts'
import { EditableNodeCard, IconBtn } from './nodeEditing'
import { knownTagVocabulary } from '@/lib/sequences/tag-vocabulary'

const PALETTE = [...ADDABLE_TYPES, 'branch']

const cloneLane = (lane) => (lane || []).map(it => it.type === 'branch'
  ? { ...it, config: { ...it.config, predicate: { ...(it.config?.predicate || {}) } }, yes: cloneLane(it.yes), no: cloneLane(it.no) }
  : { ...it, config: { ...(it.config || {}) } })

// Replace the lane at `path` (array of {i, lane:'yes'|'no'}) with fn(lane). Pure.
function updateLaneAt(tree, path, fn) {
  if (path.length === 0) return fn(tree)
  const [head, ...rest] = path
  return tree.map((item, idx) => idx === head.i ? { ...item, [head.lane]: updateLaneAt(item[head.lane] || [], rest, fn) } : item)
}

export default function FlowEditor({ initialGraph, sequence }) {
  const router = useRouter()
  const trigger = useMemo(() => initialGraph?.trigger || { type: 'manual', config: {} }, [initialGraph])
  const [tree, setTree] = useState(() => cloneLane(graphToTree(initialGraph).tree || []))
  const [expandedId, setExpandedId] = useState(null)
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState(null)
  const [feedback, setFeedback] = useState(null)
  const [issues, setIssues] = useState([])
  const [templates, setTemplates] = useState([])
  const [emailTemplates, setEmailTemplates] = useState([])
  // 'loading' | 'ready' | 'failed': a list we could not read is said to be
  // unread, never described as "none at this location".
  const [templatesState, setTemplatesState] = useState('loading')
  const [emailTemplatesState, setEmailTemplatesState] = useState('loading')
  const status = sequence?.status || 'draft'

  // Approved WhatsApp templates for this location, for the whatsapp-node picker.
  useEffect(() => {
    const loc = sequence?.location_id
    if (!loc) return
    let active = true
    fetch(`/api/whatsapp/templates?location_id=${loc}&status=APPROVED`)
      .then(r => r.json())
      .then(d => {
        if (!active) return
        if (d?.success) setTemplates(d.templates || [])
        setTemplatesState(d?.success ? 'ready' : 'failed')
      })
      .catch(() => { if (active) setTemplatesState('failed') })
    return () => { active = false }
  }, [sequence?.location_id])

  // FLOWEMAIL.1 — saved email templates at this location, for the email-node
  // picker. A step that names a template sends the template's designed HTML
  // (steps.js resolves template_id when html_content is empty).
  useEffect(() => {
    const loc = sequence?.location_id
    if (!loc) return
    let active = true
    fetch(`/api/templates?location_id=${loc}`)
      .then(r => r.json())
      .then(d => {
        if (!active) return
        if (d?.success) setEmailTemplates(d.templates || [])
        setEmailTemplatesState(d?.success ? 'ready' : 'failed')
      })
      .catch(() => { if (active) setEmailTemplatesState('failed') })
    return () => { active = false }
  }, [sequence?.location_id])

  const graph = useMemo(() => treeToGraph(trigger, tree), [trigger, tree])
  // SEQ-URLBUTTON.1 — the templates fetched above for the step picker are also
  // what the URL-button rule needs, so hand them over: the operator sees the
  // missing link value as a red flag on the card, instead of pressing Publish
  // and collecting a 422 that reads like a broken button. Empty until the fetch
  // lands, and the rule says nothing about an id it cannot resolve.
  const validation = useMemo(() => validateGraph(graph, { whatsappTemplates: templates }), [graph, templates])
  // SEQ-GLOFOX.2 — platform tags + tags this graph itself applies, for the
  // branch editor's phantom-tag warning (recomputes as apply_tag nodes change).
  const tagVocabulary = useMemo(() => knownTagVocabulary(graph), [graph])
  const errorsByNode = useMemo(() => {
    const m = new Map()
    for (const e of validation.errors) { if (!e.nodeId) continue; if (!m.has(e.nodeId)) m.set(e.nodeId, []); m.get(e.nodeId).push(e.message) }
    return m
  }, [validation])
  const generalErrors = validation.errors.filter(e => !e.nodeId)

  const touch = () => { setDirty(true); setFeedback(null); setIssues([]) }
  const add = (lanePath, type) => {
    const id = nextNodeId(flattenTreeIds(tree).map(x => ({ id: x })))
    const item = type === 'branch'
      ? { id, type: 'branch', config: { predicate: { type: 'has_tag', tag: '' } }, yes: [], no: [] }
      : { id, type, config: defaultConfigForType(type) }
    setTree(prev => updateLaneAt(prev, lanePath, lane => [...lane, item])); setExpandedId(id); touch()
  }
  const patch = (lanePath, i, p) => { setTree(prev => updateLaneAt(prev, lanePath, lane => lane.map((it, idx) => idx === i ? { ...it, config: { ...it.config, ...p } } : it))); touch() }
  const remove = (lanePath, i) => { setTree(prev => updateLaneAt(prev, lanePath, lane => lane.filter((_, idx) => idx !== i))); touch() }
  const move = (lanePath, i, dir) => {
    setTree(prev => updateLaneAt(prev, lanePath, lane => {
      const j = dir === 'up' ? i - 1 : i + 1
      if (j < 0 || j >= lane.length || lane[j].type === 'branch') return lane
      const copy = [...lane]; [copy[i], copy[j]] = [copy[j], copy[i]]; return copy
    })); touch()
  }
  const toggle = (id) => setExpandedId(prev => prev === id ? null : id)
  const ctx = { expandedId, errorsByNode, add, patch, remove, move, toggle, templates, emailTemplates, templatesState, emailTemplatesState, tagVocabulary, sequenceId: sequence?.id || null }

  const saveDraft = async () => {
    setBusy('save')
    try {
      const res = await fetch(`/api/sequences/${sequence.id}/graph`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ graph }) })
      const data = await res.json()
      if (data.success) { setDirty(false); setFeedback({ ok: true, text: 'Draft saved' }) } else setFeedback({ ok: false, text: data.error || 'Could not save draft' })
    } catch { setFeedback({ ok: false, text: 'Network error saving draft' }) } finally { setBusy(null) }
  }
  const publish = async () => {
    if (!validation.ok) { setFeedback({ ok: false, text: 'Fix the highlighted problems before publishing' }); return }
    setBusy('publish'); setIssues([])
    try {
      const res = await fetch(`/api/sequences/${sequence.id}/graph/publish`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ graph }) })
      const data = await res.json()
      if (res.ok && data.success) {
        setDirty(false)
        setFeedback({ ok: true, text: `Published. ${data.steps} step${data.steps === 1 ? '' : 's'} live.` })
        router.refresh() // re-read the sequence so the status badge flips to "active" + Pause appears
      }
      else { setFeedback({ ok: false, text: data.error || 'Publish failed' }); setIssues(Array.isArray(data.issues) ? data.issues : []) }
    } catch { setFeedback({ ok: false, text: 'Network error publishing' }) } finally { setBusy(null) }
  }

  // Pause / Resume a LIVE sequence. Both the enrolment triggers and the runner
  // gate on status='active', so 'paused' cleanly stops new enrolments + step
  // sends (in-flight enrolments resume when reactivated). Graph edits are
  // untouched, so a pure status change doesn't discard unsaved work.
  const setStatus = async (next) => {
    setBusy(next === 'paused' ? 'pause' : 'resume')
    try {
      const res = await fetch(`/api/sequences/${sequence.id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: next }) })
      const data = await res.json()
      if (res.ok && data.success) {
        setFeedback({ ok: true, text: next === 'paused' ? 'Paused. Nobody new joins and no steps are sent.' : 'Resumed. It is on again.' })
        router.refresh()
      } else setFeedback({ ok: false, text: data.error || 'Could not update status' })
    } catch { setFeedback({ ok: false, text: 'Network error' }) } finally { setBusy(null) }
  }

  return (
    <section className={SECTION} aria-labelledby="flow-steps">
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-[1_1_240px]">
          <h2 id="flow-steps" className={SECTION_TITLE}>Steps</h2>
          <p className="text-sm text-un1t-subtle">Add steps, split into yes and no paths, reorder, then publish.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-md:w-full max-md:[&>button]:flex-auto">
          <Button onClick={saveDraft} variant="secondary" className="max-md:h-11" icon={Save} loading={busy === 'save'} disabled={!dirty || busy !== null}>Save draft</Button>
          <Button onClick={publish} variant="primary" className="max-md:h-11" icon={Rocket} loading={busy === 'publish'} disabled={busy !== null || !validation.ok}>{status === 'active' || status === 'paused' ? 'Republish' : 'Publish'}</Button>
          {status === 'active' && (
            <Button onClick={() => setStatus('paused')} variant="secondary" className="max-md:h-11" icon={Pause} loading={busy === 'pause'} disabled={busy !== null}>Pause</Button>
          )}
          {status === 'paused' && (
            <Button onClick={() => setStatus('active')} variant="secondary" className="max-md:h-11" icon={Play} loading={busy === 'resume'} disabled={busy !== null}>Resume</Button>
          )}
        </div>
      </div>

      <div className="mt-3 space-y-2">
        {dirty && <p className="text-sm font-medium text-tone-apricot-ink">Unsaved changes</p>}
        {feedback?.ok && <p role="status" className="text-sm font-medium text-tone-mint-ink">{feedback.text}</p>}
        {feedback && !feedback.ok && (
          <NoteStrip>
            <p>{feedback.text}</p>
            {issues.length > 0 && <ul className="mt-1 list-disc pl-4">{issues.map((iss, i) => <li key={i}>{iss.message || String(iss)}</li>)}</ul>}
          </NoteStrip>
        )}
        {generalErrors.length > 0 && (
          <NoteStrip><ul className="space-y-0.5">{generalErrors.map((e, i) => <li key={i}>{e.message}</li>)}</ul></NoteStrip>
        )}
        {errorsByNode.size > 0 && (
          <p className="text-sm text-tone-rose-ink">Publishing is off until the steps marked in red are fixed.</p>
        )}
      </div>

      {/* A wide flow scrolls inside this box, never the page. */}
      <div className="-mx-4 mt-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6">
        <div className="mx-auto flex w-max min-w-full flex-col items-center">
          <TriggerCard trigger={trigger} />
          <LaneView lane={tree} lanePath={[]} ctx={ctx} />
        </div>
      </div>
    </section>
  )
}

function LaneView({ lane, lanePath, ctx }) {
  const endsInBranch = lane.length > 0 && lane[lane.length - 1].type === 'branch'
  return (
    <div className="flex min-w-[17.5rem] flex-col items-center">
      {lane.map((item, i) => {
        const nextIsBranch = lane[i + 1] && lane[i + 1].type === 'branch'
        return (
          <div key={item.id}>
            <Connector />
            {item.type === 'branch'
              ? <BranchBlock item={item} lanePath={lanePath} index={i} ctx={ctx} />
              : <EditableNodeCard
                  node={item} isFirst={i === 0} isLast={i === lane.length - 1 || nextIsBranch}
                  expanded={ctx.expandedId === item.id} errors={ctx.errorsByNode.get(item.id) || []}
                  onToggle={() => ctx.toggle(item.id)} onMove={(dir) => ctx.move(lanePath, i, dir)}
                  onRemove={() => ctx.remove(lanePath, i)} onPatch={(p) => ctx.patch(lanePath, i, p)}
                  templates={ctx.templates} emailTemplates={ctx.emailTemplates}
                  templatesState={ctx.templatesState} emailTemplatesState={ctx.emailTemplatesState} sequenceId={ctx.sequenceId} />}
          </div>
        )
      })}
      {!endsInBranch && (<><Connector /><AddAffordance lanePath={lanePath} ctx={ctx} /></>)}
    </div>
  )
}

function BranchBlock({ item, lanePath, index, ctx }) {
  return (
    <div className="flex flex-col items-center">
      <EditableNodeCard
        node={item} expanded={ctx.expandedId === item.id} errors={ctx.errorsByNode.get(item.id) || []}
        onToggle={() => ctx.toggle(item.id)} onRemove={() => ctx.remove(lanePath, index)} onPatch={(p) => ctx.patch(lanePath, index, p)}
        tagVocabulary={ctx.tagVocabulary} />
      <Connector />
      <div className={LANES}>
        <LaneFrame label="Yes" yes><LaneView lane={item.yes} lanePath={[...lanePath, { i: index, lane: 'yes' }]} ctx={ctx} /></LaneFrame>
        <LaneFrame label="No"><LaneView lane={item.no} lanePath={[...lanePath, { i: index, lane: 'no' }]} ctx={ctx} /></LaneFrame>
      </div>
    </div>
  )
}

function AddAffordance({ lanePath, ctx }) {
  const [open, setOpen] = useState(false)
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${STEP_WIDTH} flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-dashed border-un1t-muted text-sm font-medium text-un1t-text transition-colors hover:border-un1t-accent hover:bg-un1t-control`}>
        <Plus size={16} aria-hidden="true" /> Add step
      </button>
    )
  }
  return (
    <div className={`${STEP_WIDTH} rounded-xl border border-un1t-border bg-un1t-surface p-3`}>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-sm font-semibold text-un1t-text">Add a step</p>
        <IconBtn icon={X} label="Close the step list" onClick={() => setOpen(false)} />
      </div>
      <div className="grid grid-cols-2 gap-2">
        {PALETTE.map(type => {
          const s = styleForType(type); const Icon = s.icon
          return (
            <button key={type} type="button" onClick={() => { ctx.add(lanePath, type); setOpen(false) }} className="flex min-h-[48px] items-center gap-2 rounded-lg border border-un1t-border bg-un1t-bg px-2 py-1.5 text-left transition-colors hover:border-un1t-accent">
              <span className={`grid h-7 w-7 shrink-0 place-items-center rounded-md ${s.chip}`}><Icon size={15} aria-hidden="true" /></span>
              <span className="min-w-0 break-words text-sm leading-tight text-un1t-text">{s.label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
