// Up to three buttons under the message.
import { Plus, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import FormSection from '@/components/FormSection'
import NoteStrip from '@/components/NoteStrip'

// Meta accepts one variable in a URL button, at the very end of the link.
const URL_VARIABLE_AT_END = /\{\{\s*[^{}]+\s*\}\}$/

const ADD = [['QUICK_REPLY', 'Quick reply'], ['URL', 'URL button'], ['FLOW', 'Flow button'], ['PHONE_NUMBER', 'Call button']]

export default function ButtonsFields({ buttons, liveError, addButton, updateButton, removeButton, locked }) {
  return (
    <FormSection
      title="Buttons (optional, max 3)"
      hint={buttons.length > 0 && <>Button labels are plain text only: no variables, emoji, line breaks or {'*'}formatting{'*'}. Meta rejects the whole template otherwise.</>}
    >
      {liveError && <NoteStrip>{liveError}</NoteStrip>}

      {buttons.map((btn, i) => (
        <div key={i} role="group" aria-label={`Button ${i + 1}`} className="flex items-start gap-2 border-t border-un1t-border pt-4">
          <div className="min-w-0 flex-1 space-y-2">
            <div className="flex flex-wrap gap-2">
              <select
                aria-label="What the button does"
                value={btn.type}
                onChange={e => updateButton(i, { type: e.target.value })}
                disabled={locked}
                className={INPUT}
              >
                <option value="QUICK_REPLY">Quick reply</option>
                <option value="URL">URL</option>
                <option value="PHONE_NUMBER">Phone number</option>
                <option value="FLOW">Flow</option>
              </select>
              <input
                type="text"
                value={btn.text}
                onChange={e => updateButton(i, { text: e.target.value })}
                placeholder="Button text"
                maxLength={25}
                disabled={locked}
                className={`${INPUT} flex-[1_1_180px]`}
              />
            </div>
            {btn.type === 'URL' && (
              <>
                <input
                  type="url"
                  value={btn.url || ''}
                  onChange={e => updateButton(i, { url: e.target.value })}
                  placeholder="https://... or https://un1t.com/offer?c={{1}} for a personalised link"
                  disabled={locked}
                  className={`${INPUT} w-full`}
                />
                {URL_VARIABLE_AT_END.test(btn.url || '') && (
                  <>
                    <input
                      type="text"
                      value={btn.example?.[0] || ''}
                      onChange={e => updateButton(i, { example: [e.target.value] })}
                      placeholder="Sample value for the link variable, e.g. summer2026"
                      disabled={locked}
                      className={`${INPUT} w-full`}
                    />
                    <p className="text-sm text-un1t-subtle">
                      Meta reviews the link against this sample. The real value is set per send, on the broadcast.
                    </p>
                  </>
                )}
              </>
            )}
            {btn.type === 'PHONE_NUMBER' && (
              <input
                type="tel"
                value={btn.phone_number || ''}
                onChange={e => updateButton(i, { phone_number: e.target.value })}
                placeholder="+353..."
                disabled={locked}
                className={`${INPUT} w-full`}
              />
            )}
            {btn.type === 'FLOW' && (
              <>
                <input
                  type="text"
                  value={btn.flow_id || ''}
                  onChange={e => updateButton(i, { flow_id: e.target.value })}
                  placeholder="Flow ID (from WhatsApp Manager → Flows)"
                  disabled={locked}
                  className={`${INPUT} w-full`}
                />
                <select
                  aria-label="How the Flow opens"
                  value={String(btn.flow_action || '').toLowerCase() === 'data_exchange' ? 'data_exchange' : 'navigate'}
                  onChange={e => updateButton(i, { flow_action: e.target.value })}
                  disabled={locked}
                  className={`${INPUT} w-full`}
                >
                  <option value="data_exchange">Opens through the booking endpoint (data exchange)</option>
                  <option value="navigate">Opens on a fixed screen</option>
                </select>
                {String(btn.flow_action || '').toLowerCase() !== 'data_exchange' && (
                  <input
                    type="text"
                    value={btn.navigate_screen || ''}
                    onChange={e => updateButton(i, { navigate_screen: e.target.value })}
                    placeholder="Entry screen id (e.g. PATH)"
                    disabled={locked}
                    className={`${INPUT} w-full`}
                  />
                )}
              </>
            )}
          </div>
          {!locked && (
            <Button variant="ghost" size="icon" icon={Trash2} onClick={() => removeButton(i)} title="Remove this button" aria-label="Remove this button" className="text-un1t-subtle hover:text-un1t-danger max-md:h-11 max-md:w-11" />
          )}
        </div>
      ))}

      {buttons.length < 3 && !locked && (
        <div className="flex flex-wrap gap-2 max-md:[&>button]:min-h-[44px]">
          {ADD.map(([type, label]) => (
            <Button key={type} variant="secondary" size="sm" icon={Plus} onClick={() => addButton(type)}>{label}</Button>
          ))}
        </div>
      )}
    </FormSection>
  )
}
