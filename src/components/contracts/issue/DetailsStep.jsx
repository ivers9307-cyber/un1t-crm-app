'use client'
// Step 2: the details this template asks for. What the CRM already knows about
// the person is filled in without asking.
import { Button, Field } from '@/components/ui'
import { INPUT } from '../../field-classes'
import { CARD_NOTE } from '../../approvals/card-styles'
import { FORM_ACTIONS } from '../look'

const Code = ({ name }) => <code className="ml-2 text-xs font-normal text-un1t-subtle">{`{{${name}}}`}</code>

export default function DetailsStep({ wizard }) {
  const { isBulk, recipients, recipient, customVarDefs, unmappedKeys, vars, setVar, canAdvanceStep2, goBack, setStep } = wizard
  return (
    <div className="space-y-6">
      <p className="max-w-prose text-sm text-un1t-subtle">
        {isBulk ? (
          <>
            Profile fields (full name, email, role, salary etc.) are filled in for each person from their own record.
            The details below are shared across all {recipients.length} recipients.
          </>
        ) : (
          <>
            Profile fields ({recipient?.full_name}, {recipient?.email}, role, salary etc.) are filled in from
            the recipient&apos;s record. You only add the details this template asks for.
          </>
        )}
      </p>

      {customVarDefs.length === 0 && unmappedKeys.length === 0 && (
        <p className="text-sm text-un1t-text">This template asks for nothing more. Press Next to check it.</p>
      )}

      {customVarDefs.length > 0 && (
        <div className="space-y-4">
          {customVarDefs.map((v) => (
            <Field key={v.key} id={`contract-detail-${v.key}`} label={<>{v.label}<Code name={v.key} /></>} required={v.required}>
              {(p) => (
                <input
                  {...p}
                  type={v.type === 'number' ? 'number' : v.type === 'date' ? 'date' : 'text'}
                  required={v.required}
                  value={vars[v.key] ?? ''}
                  onChange={(e) => setVar(v.key, e.target.value)}
                  className={`w-full ${INPUT}`}
                />
              )}
            </Field>
          ))}
        </div>
      )}

      {/* CONTRACT-VARS.1 — placeholders in the template body that aren't
          declared in variables_schema. Surfaced as required inputs so the
          issuer fills values before the contract goes out. The right long-term
          fix is to add the key to the template, but asking here means a bad
          template doesn't block a real send. */}
      {unmappedKeys.length > 0 && (
        <section className="space-y-4">
          <div className={CARD_NOTE.warn}>
            <p className="font-semibold">
              {unmappedKeys.length === 1
                ? 'One placeholder in this template isn\'t filled in automatically or listed.'
                : `${unmappedKeys.length} placeholders in this template aren't filled in automatically or listed.`}
            </p>
            <p className="mt-0.5">
              Fill them in here so they don&apos;t appear as they are in the contract. To be asked properly next
              time, add them to the template&apos;s own list of details.
            </p>
          </div>
          {unmappedKeys.map((k) => (
            <Field key={k} id={`contract-extra-${k}`} label={<>{k.replace(/_/g, ' ')}<Code name={k} /></>} required>
              {(p) => (
                <input
                  {...p}
                  type="text"
                  required
                  value={vars[k] ?? ''}
                  onChange={(e) => setVar(k, e.target.value)}
                  placeholder={`Value for ${k}`}
                  className={`w-full ${INPUT}`}
                />
              )}
            </Field>
          ))}
        </section>
      )}

      <div className={`justify-between ${FORM_ACTIONS}`}>
        <Button variant="secondary" onClick={() => goBack(1)}>Back</Button>
        <Button disabled={!canAdvanceStep2()} onClick={() => setStep(3)}>Next</Button>
      </div>
    </div>
  )
}
