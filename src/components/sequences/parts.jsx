// Small presentational pieces shared by the editor's sections: the frame, its
// folding headings, and the cards of the flow (editable in FlowEditor,
// read-only in SequenceFlowBuilder).
import { ChevronDown, ChevronRight, Zap } from 'lucide-react'
import { Tag } from '@/components/ui'
import { describeTrigger } from '@/lib/sequences/graph/view'

/** The editor's one frame: its sections sit inside it, divided by thin lines. */
export const FRAME = 'divide-y divide-un1t-border rounded-xl border border-un1t-border bg-un1t-bg green:rounded-[16px]'
export const SECTION = 'px-4 py-4 sm:px-6'
export const SECTION_TITLE = 'text-lg font-bold text-un1t-text'

/** The width of every card in the flow. */
export const STEP_WIDTH = 'w-[17.5rem] md:w-[22rem]'
export const STEP_CARD = `${STEP_WIDTH} rounded-xl border bg-un1t-surface`

/** A section heading that opens and closes what is under it. */
export function FoldHeader({ open, onToggle, icon: Icon, label, aside }) {
  const Arrow = open ? ChevronDown : ChevronRight
  return (
    <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-[56px] w-full flex-wrap items-center gap-x-2.5 gap-y-0.5 px-4 py-3 text-left sm:px-6">
      <Arrow size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
      <Icon size={18} className="shrink-0 text-un1t-subtle" aria-hidden="true" />
      <span className="text-base font-semibold text-un1t-text">{label}</span>
      <span className="ml-auto text-sm text-un1t-subtle">{aside}</span>
    </button>
  )
}

/** The vertical line connecting two stacked cards. */
export function Connector() {
  return <div className="mx-auto h-5 w-px bg-un1t-muted" aria-hidden />
}

/** The icon, kind and one-line summary at the top of a card. */
export function StepWords({ icon: Icon, chip, label, summary }) {
  return (
    <>
      <span className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${chip}`}><Icon size={18} aria-hidden="true" /></span>
      <span className="min-w-0 flex-1">
        <span className="block text-xs font-semibold text-un1t-subtle">{label}</span>
        <span className="line-clamp-2 break-words text-sm text-un1t-text">{summary}</span>
      </span>
    </>
  )
}

/** The "what starts this flow" card at the top. Read-only: the trigger is
 *  edited in SequenceSettings, which owns the webhook address too. */
export function TriggerCard({ trigger }) {
  return (
    <div className={`${STEP_CARD} flex items-center gap-3 border-un1t-border px-4 py-3`}>
      <StepWords icon={Zap} chip="bg-tone-mint text-tone-mint-ink" label="Trigger" summary={describeTrigger(trigger)} />
    </div>
  )
}

/** One path out of a branch. On a phone the two paths stack. */
export const LANES = 'flex flex-col items-center gap-4 md:flex-row md:items-start'
export function LaneFrame({ label, yes, children }) {
  return (
    <div className="shrink-0 rounded-xl border border-dashed border-un1t-muted p-2 md:p-3">
      <div className="flex justify-center"><Tag tone={yes ? 'mint' : 'neutral'}>{label}</Tag></div>
      {children}
    </div>
  )
}
