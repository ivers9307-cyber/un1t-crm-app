'use client'

// Issue a contract in three steps:
//   1. Pick the people and a template (employment-type and organisation
//      filtered).
//   2. Fill the details the template asks for. The profile's own fields are
//      merged on the server; only the rest is asked for here.
//   3. Read the finished text, countersign, and issue it or keep a draft.
//
// State and requests live in contracts/issue/useIssueWizard.js.

import { Button, Loading, EmptyState } from '@/components/ui'
import { AlertTriangle } from 'lucide-react'
import { CARD_NOTE } from './approvals/card-styles'
import NoteStrip from './NoteStrip'
import StepHeader from './contracts/issue/StepHeader'
import PeopleStep from './contracts/issue/PeopleStep'
import DetailsStep from './contracts/issue/DetailsStep'
import PreviewStep from './contracts/issue/PreviewStep'
import { useIssueWizard } from './contracts/issue/useIssueWizard'

export default function ContractIssueWizard(props) {
  const wizard = useIssueWizard(props)
  const { askDialog, step, lists, reloadLists, start, prefillNote, template, recipients } = wizard

  if (lists === 'loading') return <Loading label="Loading people and templates…" />
  if (lists === 'failed') {
    return (
      <div role="alert">
        <EmptyState
          tone="rose"
          icon={<AlertTriangle size={24} />}
          title="The people and templates did not load"
          description="Nothing has been issued."
          action={<Button variant="secondary" onClick={reloadLists}>Try again</Button>}
        />
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <StepHeader step={step} />

      {start && !start.templateId && start.words && <NoteStrip tone="apricot">{start.name}: {start.words}.</NoteStrip>}
      {start?.templateId && template?.id === start.templateId && (
        <p role="status" className={CARD_NOTE.neutral}>
          {step === 2
            ? 'Add what is missing below. If it is the same for everyone, set it as a default on the template and you will not be asked again.'
            : `Filled in from ${start.name}'s record. Nothing goes to them until you press Issue contract.`}
        </p>
      )}
      {prefillNote === 'restored' && (
        <p role="status" className={CARD_NOTE.neutral}>Details restored from the previous contract. Review before issuing.</p>
      )}
      {prefillNote === 'failed' && (
        <NoteStrip tone="apricot">The previous contract&apos;s details could not be read, so nothing is filled in from it.</NoteStrip>
      )}

      {step > 1 && template && (
        <p className="text-sm text-un1t-text">
          <span className="font-semibold">{template.name}</span> (v{template.version}) for {recipients.map((r) => r.full_name).join(', ')}
        </p>
      )}

      {step === 1 && <PeopleStep wizard={wizard} />}
      {step === 2 && <DetailsStep wizard={wizard} />}
      {step === 3 && <PreviewStep wizard={wizard} />}
      {askDialog}
    </div>
  )
}
