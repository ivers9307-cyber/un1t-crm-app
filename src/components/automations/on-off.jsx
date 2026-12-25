// Whether an automation is running, always said in words: the tag on the list
// and in the editor, and the switch on each quick automation.
import { Tag } from '@/components/ui'

const STATES = {
  active: { label: 'On', tone: 'mint' },
  paused: { label: 'Off, paused', tone: 'apricot' },
  draft: { label: 'Off, draft', tone: 'neutral' },
  archived: { label: 'Off, archived', tone: 'neutral' },
}
/** The same words, for the Status menu in the editor's settings. */
export const STATE_OPTIONS = ['draft', 'active', 'paused', 'archived'].map((s) => [s, STATES[s].label])

export function StateTag({ status }) {
  const state = STATES[status] || { label: status ? `Off, ${status}` : STATES.draft.label, tone: 'neutral' }
  return <Tag tone={state.tone}>{state.label}</Tag>
}

/** What that state means for the people in it, in one sentence. */
export function stateSentence({ status, trigger_type: trigger, audience_seeded_at: started } = {}) {
  if (status === 'paused') return 'Nobody new joins and no steps are sent. People already in it carry on when you resume.'
  if (status === 'archived') return 'Put away. Nobody new joins and no steps are sent.'
  if (status !== 'active') return 'Nothing is sent until you publish it.'
  if (trigger === 'audience_match' && !started) return 'Not started yet, so it enrols nobody. Start it under Settings & trigger.'
  if (trigger === 'manual') return 'Running now. People join when you add them.'
  return 'Running now. People join by themselves when the trigger fires.'
}

/** The on/off switch, with the word beside it. */
export function OnOffSwitch({ on, onToggle, disabled, title }) {
  return (
    <div className="flex min-h-[44px] shrink-0 items-center gap-2">
      <span className={`text-sm font-semibold ${on ? 'text-tone-mint-ink' : 'text-un1t-subtle'}`}>{on ? 'On' : 'Off'}</span>
      <button
        type="button"
        onClick={onToggle}
        disabled={disabled}
        aria-pressed={on}
        aria-label={on ? 'Turn automation off' : 'Turn automation on'}
        title={title}
        className="grid h-11 w-14 place-items-center rounded-lg focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent disabled:cursor-not-allowed disabled:opacity-50"
      >
        <span className={`inline-flex h-7 w-12 items-center rounded-full transition ${on ? 'bg-un1t-accent' : 'bg-un1t-muted'}`}>
          <span className={`h-[22px] w-[22px] rounded-full bg-un1t-bg shadow-sm transition ${on ? 'translate-x-[23px]' : 'translate-x-[3px]'}`} />
        </span>
      </button>
    </div>
  )
}
