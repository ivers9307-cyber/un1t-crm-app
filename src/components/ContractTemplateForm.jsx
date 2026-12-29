'use client'

// Markdown editor for contract templates. Two-pane layout on
// desktop (editor on the left, live preview on the right with
// fake-data substitution); single-column on mobile with a tab
// toggle.
//
// Variables:
//   - Read-only list of profile-derived auto-fills (AutoFillHelp).
//   - Editable list of custom variables (key/label/type/required).
//     New ones can be added; existing ones can be removed.
//
// The preview substitutes a realistic dummy profile so the issuer
// can see what the rendered document will roughly look like
// before issuing. At issue time the actual recipient's data
// replaces the dummy values.

import { useState, useMemo } from 'react'
import { useRouter } from 'next/navigation'
import { Plus, Trash2, FileText } from 'lucide-react'
import { Button, Field } from '@/components/ui'
import { AUTO_FOR, autoForChoices } from '@/lib/contract-rules'
import { renderTemplate, profileVariables } from '@/lib/contracts'
import ContractBody from '@/components/ContractBody'
import AutoFillHelp from './contracts/AutoFillHelp'
import FormSection from './FormSection'
import { INPUT, chipClasses } from './field-classes'
import { CARD_NOTE } from './approvals/card-styles'
import { FORM_ACTIONS, PAPER, TOUCH } from './contracts/look'

const SAMPLE_PROFILE = {
  full_name: 'Sample Recipient',
  email: 'sample@un1tdublin.com',
  role: 'staff',
  employment_type: 'fte',
  annual_salary: 60000,
  hourly_rate: 28,
  overtime_rate: 42,
  contracted_hours_per_week: 37.5,
}

// What the CRM fills in from the recipient's profile (or works out) at issue
// time, grouped so the list under the editor scans quickly.
const PROFILE_VAR_HELP = [
  { group: 'Identity', key: 'full_name',           sample: 'Sarah Doe',                       desc: 'Recipient\'s full name from their profile.' },
  { group: 'Identity', key: 'email',               sample: 'sarah@un1tdublin.com',            desc: 'Recipient\'s email address.' },
  { group: 'Identity', key: 'role',                sample: 'staff',                           desc: 'Role label (master/owner/manager/head_coach/staff).' },
  { group: 'Identity', key: 'employment_type',     sample: 'fte',                             desc: 'fte or contractor.' },
  { group: 'Compensation', key: 'annual_salary',           sample: '€60,000',  desc: 'Annual salary, Irish-locale formatted (FTE).' },
  { group: 'Compensation', key: 'annual_salary_raw',       sample: '60000',    desc: 'Raw numeric for arithmetic.' },
  { group: 'Compensation', key: 'hourly_rate',             sample: '€28',      desc: 'Hourly rate (also acts as contractor rate).' },
  { group: 'Compensation', key: 'hourly_rate_raw',         sample: '28',       desc: 'Raw numeric.' },
  { group: 'Compensation', key: 'overtime_rate',           sample: '€42',      desc: 'Overtime / premium rate.' },
  { group: 'Compensation', key: 'overtime_rate_raw',       sample: '42',       desc: 'Raw numeric.' },
  { group: 'Compensation', key: 'contracted_hours_per_week', sample: '37.5',   desc: 'Contracted weekly hours.' },
  { group: 'Dates',    key: 'today',               sample: '2026-05-08',                      desc: 'Today\'s date at the issuing studio, in ISO format. Auto-filled.' },
  // CONTRACTS-VARS.2 — resolved server-side at issue time from the
  // recipient's location (public.locations) + getLocationBranding().
  // Omitted entirely from the merged map when the field isn't set on
  // the location (or its org default), same "empty means unresolved"
  // convention as every other auto-fill here.
  { group: 'Location', key: 'location_name',       sample: 'Example Studio',                  desc: 'The recipient\'s primary location\'s name.' },
  { group: 'Location', key: 'location_address',    sample: 'Stillorgan Shopping Centre, Dublin', desc: 'The location\'s address.' },
  { group: 'Location', key: 'location_phone',      sample: '01 234 5678',                     desc: 'The location\'s phone number.' },
  { group: 'Location', key: 'location_email',      sample: 'stillorgan@un1tdublin.com',        desc: 'The location\'s email address.' },
  { group: 'Location', key: 'company_name',        sample: 'Example Gym',                      desc: 'Operator-configured brand name (location, falling back to org default).' },
  { group: 'Location', key: 'legal_entity_name',   sample: 'Example Fitness Ltd (trading as Example Gym)', desc: 'The contracting COMPANY. Set it on Settings → Organisation → legal entity; falls back to the brand name if unset. Use this, not company_name, in a party clause.' },
]

// TZ follow-up — `previewZone` is the zone the preview's {{today}} renders
// in, chosen on the server (templatePreviewZoneOf: a studio of the template's
// org); never the browser's. Omitted = DEFAULT_TZ, as profileVariables does.
export default function ContractTemplateForm({ initial, isEdit = false, previewZone }) {
  const router = useRouter()
  const [name, setName] = useState(initial?.name || '')
  const [description, setDescription] = useState(initial?.description || '')
  const [employmentType, setEmploymentType] = useState(initial?.employment_type || 'both')
  const [autoFor, setAutoFor] = useState(initial?.auto_for || '')
  const autoChoices = autoForChoices(employmentType)
  const [body, setBody] = useState(initial?.body_markdown || DEFAULT_BODY)
  const [vars, setVars] = useState(initial?.variables_schema || [])
  const [active, setActive] = useState(initial?.active ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [tab, setTab] = useState('write') // mobile-only: write | preview

  // Live preview — substitute sample data so the issuer can see
  // a realistic-looking rendered document. Custom variables get
  // their key as the value if no sample is provided.
  const preview = useMemo(() => {
    const sampleCustom = {}
    for (const v of (vars || [])) {
      sampleCustom[v.key] = `[${v.label}]`
    }
    const merged = { ...profileVariables(SAMPLE_PROFILE, { zone: previewZone }), ...sampleCustom }
    return renderTemplate(body, merged)
  }, [body, vars, previewZone])

  function addVar() {
    setVars(v => [...v, { key: '', label: '', type: 'text', required: false, default: '' }])
  }

  function updateVar(idx, patch) {
    setVars(v => v.map((row, i) => (i === idx ? { ...row, ...patch } : row)))
  }

  function removeVar(idx) {
    setVars(v => v.filter((_, i) => i !== idx))
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    const payload = {
      name,
      description: description || null,
      body_markdown: body,
      // CONTRACTS-VARS.2 — omit `default` entirely when the issuer
      // left it blank rather than persisting an empty string; the
      // wizard/schemas treat "key absent" as "no default" (Zod's
      // `.optional()`, not a falsy-but-present value).
      variables_schema: vars
        .filter(v => v.key && v.label)
        .map(({ default: def, ...rest }) => (def ? { ...rest, default: def } : rest)),
      employment_type: employmentType,
      // A choice the employment type no longer allows is dropped.
      auto_for: autoChoices.includes(autoFor) ? autoFor : null,
      active,
    }
    const url = isEdit ? `/api/contract-templates/${initial.id}` : '/api/contract-templates'
    const method = isEdit ? 'PATCH' : 'POST'
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `HTTP ${res.status}`)
      router.push('/contracts/templates')
      router.refresh()
    } catch (err) {
      setError(err.message)
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <FormSection title="About this template">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="template-name" label="Template name" required>
            {(p) => (
              <input {...p} type="text" required value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Coach FTE Contract v1" className={`w-full ${INPUT}`} />
            )}
          </Field>
          <Field id="template-type" label="Employment type">
            {(p) => (
              <select {...p} value={employmentType} onChange={e => setEmploymentType(e.target.value)} className={`w-full ${INPUT}`}>
                <option value="both">FTE or contractor</option>
                <option value="fte">FTE only</option>
                <option value="contractor">Contractor only</option>
              </select>
            )}
          </Field>
        </div>
        <Field id="template-description" label="Description (optional)">
          {(p) => (
            <input {...p} type="text" value={description} onChange={e => setDescription(e.target.value)} placeholder="Internal note, not shown to the recipient" className={`w-full ${INPUT}`} />
          )}
        </Field>
        <Field id="template-auto" label="Use it for new people" hint="When someone like this is added, their contract is made from this template, ready for you to check. Nothing is sent by itself.">
          {(p) => (
            <select {...p} value={autoChoices.includes(autoFor) ? autoFor : ''} onChange={e => setAutoFor(e.target.value)} className={`w-full ${INPUT}`}>
              <option value="">Nobody, I pick it by hand</option>
              {autoChoices.map((k) => <option key={k} value={k}>New {AUTO_FOR[k]}</option>)}
            </select>
          )}
        </Field>
        {isEdit && (
          <label className="flex min-h-[44px] items-center gap-3 text-sm text-un1t-text">
            <input type="checkbox" checked={active} onChange={e => setActive(e.target.checked)} className="h-4 w-4 shrink-0 accent-un1t-accent" />
            Active (appears in the issue picker)
          </label>
        )}
      </FormSection>

      <FormSection
        title="Details to ask for"
        hint="The issuer fills these in at issue time (e.g. start_date, notice_period). What the recipient's profile already holds is filled in automatically, so it does not belong here."
        action={<Button size="sm" variant="secondary" icon={Plus} className={TOUCH} onClick={addVar}>Add</Button>}
      >
        {vars.length === 0 ? (
          <p className="text-sm text-un1t-subtle">None yet. Add one if the text needs something that is not in the profile.</p>
        ) : (
          <ul className="divide-y divide-un1t-border">
            {vars.map((v, idx) => (
              <li key={idx} className="grid grid-cols-[1fr_auto] items-center gap-2 py-3 first:pt-0 last:pb-0 sm:grid-cols-2 lg:grid-cols-[1.2fr_1.6fr_7rem_1.2fr_auto_auto]">
                <input
                  type="text"
                  aria-label={`Key, detail ${idx + 1}`}
                  value={v.key}
                  onChange={e => updateVar(idx, { key: e.target.value.replace(/[^a-zA-Z0-9_]/g, '') })}
                  placeholder="key (e.g. start_date)"
                  className={`font-mono max-sm:col-span-2 ${INPUT}`}
                />
                <input
                  type="text"
                  aria-label={`Label, detail ${idx + 1}`}
                  value={v.label}
                  onChange={e => updateVar(idx, { label: e.target.value })}
                  placeholder="label the issuer sees"
                  className={`max-sm:col-span-2 ${INPUT}`}
                />
                <select aria-label={`Type, detail ${idx + 1}`} value={v.type} onChange={e => updateVar(idx, { type: e.target.value })} className={`max-sm:col-span-2 ${INPUT}`}>
                  <option value="text">text</option>
                  <option value="number">number</option>
                  <option value="date">date</option>
                </select>
                {/* CONTRACTS-VARS.2 — optional per-variable default,
                    pre-filled into the issue wizard's input unless a
                    re-issue prefill or the issuer's own typing
                    supplies a value. Date type gets a date input to
                    match the wizard's own input rendering. */}
                <input
                  type={v.type === 'date' ? 'date' : 'text'}
                  aria-label={`Default, detail ${idx + 1}`}
                  value={v.default || ''}
                  onChange={e => updateVar(idx, { default: e.target.value })}
                  placeholder="default (optional)"
                  className={`max-sm:col-span-2 ${INPUT}`}
                />
                <label className="flex min-h-[44px] items-center gap-2 text-sm text-un1t-text">
                  <input type="checkbox" checked={!!v.required} onChange={e => updateVar(idx, { required: e.target.checked })} className="h-4 w-4 shrink-0 accent-un1t-accent" />
                  Required
                </label>
                <Button size="icon" variant="ghost" icon={Trash2} aria-label={`Remove ${v.label || v.key || `detail ${idx + 1}`}`} title="Remove" className="justify-self-end max-md:h-11 max-md:w-11" onClick={() => removeVar(idx)} />
              </li>
            ))}
          </ul>
        )}
      </FormSection>

      <section aria-label="Contract text">
        {/* A phone shows one side at a time. */}
        <div className="mb-3 flex gap-2 md:hidden">
          <button type="button" aria-pressed={tab === 'write'} onClick={() => setTab('write')} className={chipClasses(tab === 'write')}>Write</button>
          <button type="button" aria-pressed={tab === 'preview'} onClick={() => setTab('preview')} className={chipClasses(tab === 'preview')}>Preview</button>
        </div>
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className={`min-w-0 ${tab === 'preview' ? 'hidden md:block' : ''}`}>
            <Field id="template-body" label="Contract text (markdown)">
              {(p) => (
                <textarea
                  {...p}
                  value={body}
                  onChange={e => setBody(e.target.value)}
                  rows={20}
                  className={`w-full font-mono leading-relaxed ${INPUT}`}
                  placeholder="# Contract&#10;&#10;This Agreement is between {{legal_entity_name}} and {{full_name}}..."
                />
              )}
            </Field>
            <AutoFillHelp items={PROFILE_VAR_HELP} />
          </div>
          <div className={`min-w-0 ${tab === 'write' ? 'hidden md:block' : ''}`}>
            <h2 className="mb-1.5 text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Live preview</h2>
            <div className={`min-h-[400px] break-words ${PAPER}`}>
              {preview ? <ContractBody markdown={preview} /> : <span className="text-sm text-gray-500">Start typing in the text…</span>}
            </div>
            <p className="mt-2 text-sm text-un1t-subtle">
              Preview uses sample profile data ({SAMPLE_PROFILE.full_name}, salary {`{{annual_salary}}`} etc.). At issue time the recipient&apos;s real values replace these.
            </p>
          </div>
        </div>
      </section>

      {error && <p role="alert" className={CARD_NOTE.bad}>{error}</p>}

      <div className={`justify-end ${FORM_ACTIONS}`}>
        <Button variant="secondary" onClick={() => router.push('/contracts/templates')}>Cancel</Button>
        <Button type="submit" icon={FileText} disabled={busy || !name || !body}>{busy ? 'Saving…' : isEdit ? 'Save changes' : 'Create template'}</Button>
      </div>
    </form>
  )
}

// LEGALENT.1 — the party clause names the CONTRACTING COMPANY, so the
// sample seeds the {{legal_entity_name}} auto-fill (resolved at issue
// time from the org's configured legal entity, falling back to the
// brand) instead of the literal it used to carry. A literal here is
// worse than anywhere else: it is copied into every template an
// operator creates from this default, and from there frozen into every
// contract those templates issue.
const DEFAULT_BODY = `# Employment Agreement

This Agreement is made between {{legal_entity_name}} ("the Company") and {{full_name}} ("the Employee") on {{today}}.

## 1. Position
The Employee will be employed as a {{role}}, reporting to a {{company_name}} manager.

## 2. Compensation
- Annual salary: {{annual_salary}}
- Hourly rate (where applicable): {{hourly_rate}}
- Contracted hours per week: {{contracted_hours_per_week}}

## 3. Start date
{{start_date}}

## 4. Notice period
{{notice_period_weeks}} weeks.

---

By countersigning at issue and signing electronically in the {{company_name}} staff portal, both parties agree to the terms above.
`
