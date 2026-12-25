// A draft or scheduled WhatsApp broadcast's form: who gets it, then the
// template and its variables, with the message beside it. Every value belongs
// to WABroadcastEditor.
import { Field, EmptyState, buttonClasses } from '@/components/ui'
import Link from 'next/link'
import FormSection from '@/components/FormSection'
import { INPUT } from '@/components/field-classes'
import AudienceBuilder from '../AudienceBuilder'
import AudienceCount from '../communications/AudienceCount'
import WhatsAppTemplatePreview from '../WhatsAppTemplatePreview'
import { dynamicUrlButtonIndex, URL_BUTTON_MAPPING_KEY } from '@/lib/whatsapp-template-buttons'
import { variableValueLabel, mappingValueFromInput, isTypedValue, typedValueProblem } from '@/lib/whatsapp-variable-values'
import { groupWaTemplates, UNGROUPED_LABEL } from '@shared/wa-template-groups'

const WIDE = `${INPUT} w-full`
const VARIABLE_OPTIONS = [
  { value: 'first_name', label: 'First Name' },
  { value: 'name', label: 'Full Name' },
  { value: 'email', label: 'Email' },
  { value: 'phone', label: 'Phone' },
  { value: 'location_name', label: 'Location Name' },
  { value: 'company_name', label: 'Company Name' },
]
// MCPWABROADCAST.2 — a variable is a contact field (one of the names above) or
// TYPED text, sent as written to everyone and stored as { text } so it is never
// read as a contact column. The box shows either, so a value Claude or the send
// composer typed is visible here before Send. ("Pipeline Stage" left this list:
// `pipeline_stage` is not a column, so it sent those two words.)
const VARIABLE_FIELD_NAMES = VARIABLE_OPTIONS.map(o => o.value)

function variableNote(value) {
  if (isTypedValue(value)) return 'Sent as written to everyone.'
  if (VARIABLE_FIELD_NAMES.includes(value)) return `Filled in for each person from ${VARIABLE_OPTIONS.find(o => o.value === value).label}.`
  return value ? 'A contact field of that name if there is one, otherwise sent as written.' : 'Not set.'
}

export default function SetupForm({
  templates, templateId, setTemplateId, variableMapping, setVariableMapping, headerMediaUrl, setHeaderMediaUrl,
  audienceFilter, setAudienceFilter, locationId, locationTimeZone,
}) {
  const selectedTemplate = templates.find(t => t.id === templateId)
  const bodyComp = selectedTemplate?.components?.find(c => c.type === 'BODY')
  const headerComp = selectedTemplate?.components?.find(c => c.type === 'HEADER')
  const bodyVars = bodyComp?.text?.match(/\{\{\d+\}\}/g) || []
  // A dynamic URL button needs its per-send value or Meta rejects every message
  // (132012) — sendBroadcast refuses the send outright without one.
  const urlBtnIdx = dynamicUrlButtonIndex(selectedTemplate?.components)
  const urlBtn = urlBtnIdx >= 0
    ? selectedTemplate.components.find(c => c.type === 'BUTTONS').buttons[urlBtnIdx]
    : null

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_300px] lg:gap-10">
      <div className="min-w-0 space-y-5">
        <FormSection title="Who gets it?" hint="Only contacts with a WhatsApp number who have opted in to WhatsApp marketing will receive this broadcast.">
          {/* FILTER-B.3 — no seeded Stage = member row: the count below shows
              the audience live AND names any unfinished row, so widening is
              stated out loud. */}
          <AudienceBuilder filter={audienceFilter} onChange={setAudienceFilter} locationId={locationId} timeZone={locationTimeZone} />
          <AudienceCount locationId={locationId} filter={audienceFilter} channel="whatsapp" />
        </FormSection>

        <FormSection title="What does it say?">
          {templates.length === 0 ? (
            <EmptyState
              padding="sm"
              title="No approved templates available"
              action={<Link href="/communications/templates/whatsapp/new" className={buttonClasses({ variant: 'secondary', className: 'max-md:min-h-[44px]' })}>Create a template first</Link>}
            />
          ) : (
            <Field id="wa-template" label="Approved template">
              {(p) => (
                <select {...p} value={templateId} onChange={e => setTemplateId(e.target.value)} className={WIDE}>
                  <option value="">Select a template...</option>
                  {/* WA-TPL-GROUPS — optgroups by operator-set display_group
                      (mig 450); a lone Ungrouped bucket renders flat. */}
                  {groupWaTemplates(templates).map((group, _, groups) => {
                    const options = group.templates.map(t => (
                      <option key={t.id} value={t.id}>{t.name} ({t.category})</option>
                    ))
                    if (groups.length === 1 && group.label === UNGROUPED_LABEL) return options
                    return <optgroup key={group.label} label={group.label}>{options}</optgroup>
                  })}
                </select>
              )}
            </Field>
          )}

          {bodyVars.length > 0 && (
            <div className="space-y-3">
              <p className="text-sm text-un1t-subtle">For each variable, pick a contact field or type the text to send as written:</p>
              {bodyVars.map((v, i) => {
                const varNum = v.replace(/[{}]/g, '')
                const value = variableMapping[varNum]
                const problem = isTypedValue(value) ? typedValueProblem(value.text) : null
                return (
                  <div key={i} className="flex items-start gap-3">
                    <span className="w-12 shrink-0 pt-2.5 text-sm tabular-nums text-un1t-subtle">{v}</span>
                    <div className="min-w-0 flex-1">
                      <input
                        type="text"
                        list="wa-body-variable-fields"
                        aria-label={`Value for ${v}`}
                        data-testid={`wa-variable-${varNum}`}
                        value={variableValueLabel(value)}
                        onChange={e => setVariableMapping({ ...variableMapping, [varNum]: mappingValueFromInput(e.target.value, VARIABLE_FIELD_NAMES) })}
                        placeholder="first_name, or text to send as written"
                        className={WIDE}
                      />
                      <p className={`mt-1 text-sm ${problem ? 'text-un1t-danger' : 'text-un1t-subtle'}`} data-testid={`wa-variable-kind-${varNum}`}>
                        {problem || variableNote(value)}
                      </p>
                    </div>
                  </div>
                )
              })}
              <datalist id="wa-body-variable-fields">
                {VARIABLE_OPTIONS.map(opt => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
              </datalist>
            </div>
          )}

          {/* Dynamic URL button value — a contact field or a literal */}
          {urlBtn && (
            <>
              <Field
                id="wa-url-button"
                label={<>Link value for the &ldquo;{urlBtn.text}&rdquo; button</>}
                hint={`Goes on the end of ${urlBtn.url}. A contact field personalises it per recipient; anything else is sent as typed. Required — the send is refused without it.`}
              >
                {(p) => (
                  <input
                    {...p}
                    type="text"
                    list="wa-url-button-fields"
                    value={variableValueLabel(variableMapping[URL_BUTTON_MAPPING_KEY])}
                    onChange={e => setVariableMapping({ ...variableMapping, [URL_BUTTON_MAPPING_KEY]: e.target.value })}
                    placeholder="summer2026, or a contact field like id"
                    className={WIDE}
                  />
                )}
              </Field>
              <datalist id="wa-url-button-fields">
                {VARIABLE_OPTIONS.map(opt => <option key={opt.value} value={opt.value} />)}
              </datalist>
            </>
          )}

          {headerComp && ['IMAGE', 'VIDEO', 'DOCUMENT'].includes(headerComp.format) && (
            <Field id="wa-header-media" label="Header media URL">
              {(p) => <input {...p} type="url" value={headerMediaUrl} onChange={e => setHeaderMediaUrl(e.target.value)} placeholder="https://..." className={WIDE} />}
            </Field>
          )}
        </FormSection>
      </div>

      {selectedTemplate && (
        <aside aria-labelledby="wa-broadcast-preview">
          <div className="lg:sticky lg:top-5">
            <h2 id="wa-broadcast-preview" className="mb-3 text-base font-semibold text-un1t-text green:text-lg green:font-bold">What they&apos;ll see</h2>
            <WhatsAppTemplatePreview components={selectedTemplate.components} />
          </div>
        </aside>
      )}
    </div>
  )
}
