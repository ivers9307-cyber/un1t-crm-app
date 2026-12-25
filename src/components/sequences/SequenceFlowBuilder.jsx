'use client'

// FLOW-GRAPH Phase 2 — the sequence builder. Dispatches on graph shape:
//   - pure tree (linear OR branched) → FlowEditor (editable: add / branch /
//     reorder / delete + per-type config + save draft + publish)
//   - re-convergent (paths merge back) → the read-only guided rail with YES/NO
//     lanes; edit those in the classic editor. Either way classic stays available.
import { useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, CircleDot, CornerDownRight } from 'lucide-react'
import { buildFlowLayout, describeNode, isPureTree } from '@/lib/sequences/graph'
import { PageHeader } from '@/components/ui'
import { TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { StateTag, stateSentence } from '@/components/automations/on-off'
import { styleForType } from './nodeStyles'
import { TriggerCard, Connector, LaneFrame, LANES, FRAME, SECTION, SECTION_TITLE, STEP_CARD, StepWords } from './parts'
import FlowEditor from './FlowEditor'
import SequenceSettings from './SequenceSettings'
import AgentPanel from './AgentPanel'
import DraftBanner from './DraftBanner'

// Node types that write data or reach external services — surfaced in the draft
// review banner so an operator double-checks them before publishing (esp. on an
// AI-generated draft).
const WRITE_STEP_LABELS = {
  apply_tag: 'add a tag', update_field: 'update a contact field',
  webhook: 'call an external webhook',
  glofox_provision: 'create Glofox accounts + attach trials',
}

function NodeCard({ node }) {
  const s = styleForType(node.type)
  const { typeLabel, summary } = describeNode(node)
  return (
    <div className={`${STEP_CARD} flex items-center gap-3 border-un1t-border px-4 py-3`}>
      <StepWords icon={s.icon} chip={s.chip} label={typeLabel} summary={summary} />
    </div>
  )
}

function EndCap() {
  return (
    <div className="flex items-center justify-center gap-1.5 pt-1 text-sm text-un1t-subtle">
      <CircleDot size={14} aria-hidden="true" /><span>End of this path</span>
    </div>
  )
}
function RefCap() {
  return (
    <div className="flex items-center justify-center gap-1.5 pt-1 text-sm text-un1t-subtle">
      <CornerDownRight size={14} aria-hidden="true" /><span>Joins an earlier step</span>
    </div>
  )
}

function Rail({ layout }) {
  if (!layout || layout.kind === 'end') return <EndCap />
  if (layout.kind === 'ref') return <RefCap />
  if (layout.kind === 'branch') {
    return (
      <div className="flex flex-col items-center">
        <NodeCard node={layout.node} />
        <Connector />
        <div className={LANES}>
          <LaneFrame label="Yes" yes><Connector /><Rail layout={layout.yes} /></LaneFrame>
          <LaneFrame label="No"><Connector /><Rail layout={layout.no} /></LaneFrame>
        </div>
      </div>
    )
  }
  return (
    <div className="flex flex-col items-center">
      <NodeCard node={layout.node} />
      {layout.next && layout.next.kind !== 'end' && <Connector />}
      {layout.next && layout.next.kind !== 'end' && <Rail layout={layout.next} />}
    </div>
  )
}

function ReadOnlyFlow({ graph }) {
  const layout = buildFlowLayout(graph)
  const isEmpty = !layout || layout.kind === 'end'
  return (
    <section className={SECTION} aria-labelledby="flow-steps">
      <h2 id="flow-steps" className={`${SECTION_TITLE} mb-3`}>Steps</h2>
      <NoteStrip tone="apricot">
        These steps can be read here but not edited. The paths in this flow merge back together (a “diamond”), which the
        editor can’t change yet. Rebuild it as separate branch paths to make it editable.
      </NoteStrip>
      <div className="-mx-4 mt-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6">
        <div className="mx-auto flex w-max min-w-full flex-col items-center">
          <TriggerCard trigger={graph?.trigger} />
          {isEmpty ? (
            <p className="text-center text-sm text-un1t-subtle mt-6">No steps yet.</p>
          ) : (
            <><Connector /><Rail layout={layout} /></>
          )}
        </div>
      </div>
    </section>
  )
}

export default function SequenceFlowBuilder({ graph, sequence, isDraft, isPublished, locationTimeZone = null }) {
  const editable = isPureTree(graph)
  const status = sequence?.status || 'draft'
  const writeSteps = [...new Set((graph?.nodes || []).map(n => WRITE_STEP_LABELS[n.type]).filter(Boolean))]
  // FlowEditor seeds its tree from initialGraph once (useState initializer), so a
  // changed prop alone won't re-seed it. Keying it on the graph content remounts
  // it when a new graph arrives via router.refresh() (e.g. an AI-generated draft),
  // so the canvas updates without a manual page refresh. Stable during normal
  // editing (FlowEditor's own state changes don't re-render this parent).
  const graphKey = JSON.stringify(graph)
  // Same remount trick for the settings panel (it also seeds from `sequence`
  // once) so an AI-recommended trigger + name show immediately after the agent
  // saves and we router.refresh() — no manual page refresh.
  const settingsKey = JSON.stringify({
    n: sequence?.name, s: sequence?.status, tt: sequence?.trigger_type, tc: sequence?.trigger_config,
    g: sequence?.goal_config, sw: sequence?.send_window, rc: sequence?.re_enrolment_cooldown_days,
    wt: sequence?.webhook_token, hs: sequence?.has_webhook_secret, d: sequence?.description,
    af: sequence?.audience_filter,
  })
  // SEQPAGEGATE.1: a secret saved from the panel stays on screen until it is
  // copied, but the refresh after that save changes the key above (hs, and
  // often s) and remounts the panel. Held here, it re-seeds the new panel
  // instead of vanishing; it is gone only when the page itself unloads.
  const [justSetSecret, setJustSetSecret] = useState(null)

  return (
    <div className="max-w-7xl px-4 md:px-8">
      <Link href="/automations" className={`${TEXT_LINK} mb-2 inline-flex min-h-[44px] items-center gap-1.5 text-sm`}>
        <ArrowLeft size={16} aria-hidden="true" /> All automations
      </Link>
      <PageHeader
        title={<span className="break-words">{sequence?.name || 'Automation'}</span>}
        context={(
          <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <StateTag status={status} />
            <span>{stateSentence(sequence)}</span>
          </span>
        )}
      />

      <div className={FRAME}>
        <SequenceSettings key={settingsKey} sequence={sequence} locationTimeZone={locationTimeZone} justSetSecret={justSetSecret} onJustSetSecret={setJustSetSecret} />
        <AgentPanel sequenceId={sequence?.id} />
        <DraftBanner sequenceId={sequence?.id} isDraft={isDraft} isPublished={isPublished} writeSteps={writeSteps} />
        {editable
          ? <FlowEditor key={graphKey} initialGraph={graph} sequence={sequence} />
          : <ReadOnlyFlow graph={graph} />}
      </div>
    </div>
  )
}
