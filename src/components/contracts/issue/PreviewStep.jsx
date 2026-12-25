'use client'
// Step 3: read the contract as it will be sent, countersign, and issue it.
import { Fragment } from 'react'
import { ChevronLeft, ChevronRight, FileText } from 'lucide-react'
import { Button, Field, Tag } from '@/components/ui'
import ContractBody from '@/components/ContractBody'
import { chipClasses, INPUT } from '../../field-classes'
import { CARD_NOTE } from '../../approvals/card-styles'
import { FORM_ACTIONS, PAPER, TOUCH } from '../look'
import BulkResults from './BulkResults'
import { highlightPlaceholders } from './highlight'

export default function PreviewStep({ wizard }) {
  const {
    recipients, isBulk, effectiveUnresolved, issuerSig, setIssuerSig, busy, pendingAction, error, results, goBack, handleIssue,
  } = wizard
  const blocked = !issuerSig || busy || effectiveUnresolved.length > 0
  const why = (verb) => (effectiveUnresolved.length > 0
    ? `Fill ${effectiveUnresolved.length} remaining placeholder${effectiveUnresolved.length === 1 ? '' : 's'} before ${verb}.`
    : undefined)
  return (
    <div className="space-y-6">
      {effectiveUnresolved.length > 0 && <StillEmpty wizard={wizard} />}
      <Preview wizard={wizard} />

      <Field
        id="contract-countersignature"
        label="Your countersignature"
        required
        hint="The recipient will see this name on their contract as the employer signature, alongside their own when they sign."
      >
        {(p) => (
          <input
            {...p}
            type="text"
            required
            value={issuerSig}
            onChange={(e) => setIssuerSig(e.target.value)}
            placeholder="Type your full name to countersign"
            className={`w-full font-serif !text-base ${INPUT}`}
          />
        )}
      </Field>

      {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}

      {/* CONTRACTS-BULK.1 — once a bulk run has started, its results take the
          place of the Save/Issue buttons, which would otherwise re-run the
          WHOLE batch, recipients that already succeeded included. A single
          recipient never sets `results`. */}
      {results ? <BulkResults wizard={wizard} /> : (
        <div className={`justify-between ${FORM_ACTIONS}`}>
          <Button variant="secondary" onClick={() => goBack(2)}>Back</Button>
          <div className="flex gap-2 max-md:flex-col-reverse">
            {/* CONTRACTS-DRAFT.1 — a draft passes the same checks as issuing;
                save_as_draft only skips the email and push. */}
            <Button variant="secondary" disabled={blocked} title={why('saving')} onClick={() => handleIssue(true)}>
              {busy && pendingAction === 'draft' ? 'Saving…' : isBulk ? `Save ${recipients.length} drafts` : 'Save as draft'}
            </Button>
            <Button icon={FileText} disabled={blocked} title={why('issuing')} onClick={() => handleIssue(false)}>
              {busy && pendingAction === 'issue' ? 'Issuing…' : isBulk ? `Issue ${recipients.length} contracts` : 'Issue contract'}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

// CONTRACTS-BULK.1 — for >1 recipient, name who each placeholder is still
// missing for (a key filled in from one profile can be empty on another).
function StillEmpty({ wizard: { effectiveUnresolved, unresolvedDetail, bodyOverride, isBulk } }) {
  return (
    <div className={CARD_NOTE.warn}>
      <p className="font-semibold">
        {effectiveUnresolved.length === 1
          ? 'One placeholder still has no value.'
          : `${effectiveUnresolved.length} placeholders still have no value.`}
      </p>
      <p className="mt-0.5 break-words">
        {bodyOverride != null ? 'Edit the text below to fill: ' : 'Go back and fill: '}
        {effectiveUnresolved.map((k) => {
          const detail = unresolvedDetail.find((d) => d.key === k)
          const names = bodyOverride == null && isBulk && detail
            ? ` (${detail.recipients.map((r) => r.full_name).join(', ')})`
            : ''
          return (
            <Fragment key={k}>
              <code className="mr-1 font-semibold">{`{{${k}}}`}</code>
              {names && <span className="mr-1">{names}</span>}
            </Fragment>
          )
        })}
      </p>
    </div>
  )
}

function Preview({ wizard }) {
  const {
    isBulk, previews, preview, clampedPreviewIndex, setPreviewIndex, bodyOverride, setBodyOverride, editingBody, setEditingBody,
    tabUnresolved, effectiveBody, templateUsesLocationVars,
  } = wizard
  return (
    <section aria-label="Preview">
      <div className="mb-2 flex min-h-[36px] flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-base font-semibold text-un1t-text">
          Preview {bodyOverride != null && <Tag>Edited</Tag>}
        </h2>
        {/* CONTRACTS-BULK.1 — the hand-edit only makes sense for one recipient
            (there is one body_override per contract), so a bulk selection says
            so rather than editing one copy and applying it to nobody. */}
        {isBulk ? (
          <span className="text-sm text-un1t-subtle">Manual text edits are available when issuing to a single recipient.</span>
        ) : (
          <Button
            size="sm"
            variant="secondary"
            className={TOUCH}
            onClick={() => {
              if (editingBody) {
                setEditingBody(false)
                return
              }
              setBodyOverride((prev) => (prev == null ? preview : prev))
              setEditingBody(true)
            }}
          >{editingBody ? 'Done editing' : 'Edit text'}</Button>
        )}
      </div>

      {isBulk && previews.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button size="icon" variant="secondary" icon={ChevronLeft} aria-label="Previous person" className="max-md:h-11 max-md:w-11" disabled={clampedPreviewIndex === 0} onClick={() => setPreviewIndex((i) => Math.max(0, i - 1))} />
          {previews.map((p, i) => (
            <button key={p.profileId} type="button" aria-pressed={i === clampedPreviewIndex} onClick={() => setPreviewIndex(i)} className={chipClasses(i === clampedPreviewIndex)}>{p.name}</button>
          ))}
          <Button size="icon" variant="secondary" icon={ChevronRight} aria-label="Next person" className="max-md:h-11 max-md:w-11" disabled={clampedPreviewIndex === previews.length - 1} onClick={() => setPreviewIndex((i) => Math.min(previews.length - 1, i + 1))} />
        </div>
      )}

      {editingBody ? <TextEditor wizard={wizard} /> : (
        <div tabIndex={0} role="group" aria-label="The contract" className={`max-h-[70vh] ${PAPER}`}>
          {/* While a placeholder is unfilled, the raw text with each one marked:
              ContractBody would hide {{…}} inside the formatting. */}
          {tabUnresolved.length > 0
            ? <div className="whitespace-pre-wrap text-sm leading-relaxed">{highlightPlaceholders(effectiveBody)}</div>
            : <ContractBody markdown={effectiveBody} />}
        </div>
      )}

      {/* CONTRACTS-VARS.2 — location details are only known to the server. A
          plain preview gets its brackets replaced at issue; hand-edited text is
          sent word for word, so there the brackets must be replaced by hand. */}
      {templateUsesLocationVars && bodyOverride == null && (
        <p className="mt-2 text-sm text-un1t-subtle">Location details are filled in automatically when the contract is issued.</p>
      )}
      {templateUsesLocationVars && bodyOverride != null && (
        <p className={`mt-2 ${CARD_NOTE.warn}`}>
          This text was seeded with bracketed placeholders (e.g. <code>[location name]</code>) for location details.
          Hand-edited text is sent exactly as written, with no automatic fill-in. Replace those brackets with the real values before issuing.
        </p>
      )}
    </section>
  )
}

function TextEditor({ wizard: { bodyOverride, setBodyOverride, editPreviewMode, setEditPreviewMode, resetToTemplate } }) {
  return (
    <div className="space-y-3">
      <textarea
        aria-label="Contract text"
        value={bodyOverride ?? ''}
        onChange={(e) => setBodyOverride(e.target.value)}
        rows={14}
        className={`w-full font-mono leading-relaxed ${INPUT}`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {[['formatted', 'Formatted'], ['raw', 'Raw']].map(([mode, label]) => (
            <button key={mode} type="button" aria-pressed={editPreviewMode === mode} onClick={() => setEditPreviewMode(mode)} className={chipClasses(editPreviewMode === mode)}>{label}</button>
          ))}
        </div>
        <Button size="sm" variant="ghost" className={`!text-un1t-danger ${TOUCH}`} onClick={resetToTemplate}>Reset to template</Button>
      </div>
      <div tabIndex={0} role="group" aria-label="The contract" className={`max-h-[50vh] ${PAPER}`}>
        {editPreviewMode === 'raw'
          ? <div className="whitespace-pre-wrap text-sm leading-relaxed">{highlightPlaceholders(bodyOverride || '')}</div>
          : <ContractBody markdown={bodyOverride || ''} />}
      </div>
    </div>
  )
}
