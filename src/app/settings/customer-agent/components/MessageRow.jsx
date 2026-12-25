'use client'

// MIASETTINGS.3a — one message in the Messages section. Folded: the label
// (the toggle), a one-line preview (the value, or the default in muted text
// when blank) and the source tag. Open: the field itself. The toggle sits
// outside any disabled fieldset so a read-only viewer can still open a row;
// only the open field is disabled.

import AgentField from './AgentField'
import { PLAIN_SET, QUIET_BUTTON } from './look'

const resolve = (v, ctx) => (typeof v === 'function' ? v(ctx || {}) : v)

export default function MessageRow({ field, ctx, value, tag, open, onToggle, onChange, disabled }) {
  const label = resolve(field.label, ctx)
  const blank = value == null || String(value).trim() === ''
  const preview = blank ? resolve(field.placeholder, ctx) : String(value)
  return (
    <div className="py-2.5" data-testid={`message-row-${field.id}`}>
      {open ? (
        <div className="space-y-2">
          <button type="button" aria-expanded="true" onClick={onToggle}
            className={QUIET_BUTTON}>
            Fold {label}
          </button>
          <fieldset disabled={disabled} className={PLAIN_SET}>
            <AgentField field={field} ctx={ctx} value={value} onChange={onChange} tag={tag} />
          </fieldset>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button type="button" aria-expanded="false" onClick={onToggle}
            className="block min-h-[44px] min-w-0 flex-[1_1_240px] rounded-lg text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent">
            <span className="block text-sm font-medium text-un1t-text green:text-[15px]">{label}</span>
            <span className={`block truncate text-sm ${blank ? 'text-un1t-muted' : 'text-un1t-subtle'}`}
              data-testid="message-preview">
              {preview}
            </span>
          </button>
          {tag}
        </div>
      )}
    </div>
  )
}
