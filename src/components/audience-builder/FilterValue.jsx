import { INPUT } from '../field-classes'
import DynamicValueSelect from './DynamicValueSelect'
import { AWAITS_A_VALUE, centsToEuroText, dateRangeParts, euroTextToCents } from './fields'

// The value control of one filter row, by the field's type. The row and every
// write stay in AudienceBuilder.
export default function FilterValue({ filter: f, fieldConfig, retiredValue, disabled, options, euroDraft, onEuroDraft, onValue }) {
  return (
    fieldConfig.type === 'select' ? (
      <select
        value={f.value}
        aria-label="Value"
        disabled={disabled} onChange={e => onValue(e.target.value)}
        className={`${INPUT} flex-1 basis-40`}
      >
        {/* FILTER-A.2 — explicit display names. The old
            replace(/_/g,' ') produced "classpass" and "pack member",
            and left `time` reading as a date field when it means
            monthly recurring — the exact value behind the 8-Aug
            mis-send. */}
        {fieldConfig.options?.map(opt => (
          <option key={opt} value={opt}>
            {fieldConfig.valueLabels?.[opt] || opt.replace(/_/g, ' ')}
          </option>
        ))}
        {retiredValue && <option value={retiredValue}>{retiredValue} (retired)</option>}
      </select>
    ) : AWAITS_A_VALUE.includes(fieldConfig.type) ? (
      <DynamicValueSelect
        type={fieldConfig.type}
        value={f.value}
        disabled={disabled}
        {...options}
        onChange={e => onValue(e.target.value)}
      />
    ) : fieldConfig.type === 'number' ? (
      <input
        type="number"
        aria-label="Value"
        value={f.value}
        disabled={disabled} onChange={e => onValue(e.target.value)}
        className={`${INPUT} w-24`}
      />
    ) : fieldConfig.type === 'money' ? (
      // FILTER-A.2 — the operator types 120, we store 12000. The
      // draft holds the literal keystrokes so a half-typed decimal
      // ("12.") survives the cents round-trip instead of being
      // rewritten to "12" on the next render.
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <span className="text-sm text-un1t-subtle" aria-hidden="true">€</span>
        {/* type=text, not number: a number input SANITISES its own
            value, so "12." reads back as '' and the euro↔cent
            round-trip wipes the decimal point the operator just
            typed. inputMode keeps the numeric keypad on mobile. */}
        <input
          type="text"
          inputMode="decimal"
          aria-label="Value in euro"
          data-testid="money-input"
          value={euroDraft ?? centsToEuroText(f.value)}
          disabled={disabled}
          onChange={e => {
            const text = e.target.value
            onEuroDraft(text)
            onValue(euroTextToCents(text))
          }}
          className={`${INPUT} w-28`}
        />
      </div>
    ) : fieldConfig.type === 'date' ? (
      ['days_since_gt', 'days_since_lt'].includes(f.op) ? (
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <input
            type="number"
            aria-label="Number of days"
            value={f.value}
            disabled={disabled} onChange={e => onValue(e.target.value)}
            placeholder="30"
            className={`${INPUT} w-20`}
          />
          <span className="text-sm text-un1t-subtle">days</span>
        </div>
      ) : (
        <input
          type="date"
          aria-label="Value"
          value={f.value}
          disabled={disabled} onChange={e => onValue(e.target.value)}
          className={INPUT}
        />
      )
    ) : fieldConfig.type === 'date-range' ? (
      // AUDFACTS.1 — two dates stored as one 'YYYY-MM-DD..YYYY-MM-DD'.
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <input
          type="date"
          aria-label="From date"
          value={dateRangeParts(f.value).from}
          max={dateRangeParts(f.value).to || undefined}
          disabled={disabled} onChange={e => onValue(`${e.target.value}..${dateRangeParts(f.value).to}`)}
          className={INPUT}
        />
        <span className="text-sm text-un1t-subtle">to</span>
        <input
          type="date"
          aria-label="To date"
          value={dateRangeParts(f.value).to}
          min={dateRangeParts(f.value).from || undefined}
          disabled={disabled} onChange={e => onValue(`${dateRangeParts(f.value).from}..${e.target.value}`)}
          className={INPUT}
        />
      </div>
    ) : fieldConfig.type === 'boolean' ? (
      <select
        value={f.value === true || f.value === 'true' ? 'true' : 'false'}
        aria-label="Value"
        disabled={disabled} onChange={e => onValue(e.target.value)}
        className={`${INPUT} flex-1 basis-40`}
      >
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    ) : (
      <input
        type="text"
        aria-label="Value"
        value={f.value}
        disabled={disabled} onChange={e => onValue(e.target.value)}
        placeholder="Value..."
        className={`${INPUT} flex-1 basis-40`}
      />
    )
  )
}
