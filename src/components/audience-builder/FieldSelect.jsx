'use client'

import { useId, useState } from 'react'
import { INPUT } from '../field-classes'
import { FIELD_GROUPS, FIELD_OPTIONS } from './fields'

// FILTER-C.2 — does this field match what the operator typed? Label first
// (what they see) and group second, so "money" reaches the Money fields whose
// own labels never say the word. Deliberately NOT the hint text: a hint is a
// paragraph, and matching on it makes the result set look arbitrary.
function fieldMatchesSearch(opt, term) {
  if (!term) return true
  return opt.label.toLowerCase().includes(term) || opt.group.toLowerCase().includes(term)
}

// FILTER-A.2 / FILTER-C.2 — the grouped, searchable field picker.
//
// The CONTROL is still a native <select> with <optgroup>, deliberately: it
// supplies keyboard navigation, type-ahead, the mobile picker and correct
// screen-reader semantics (including group announcement) for free, and a
// hand-rolled combobox that re-earns all of that imperfectly is a worse
// outcome than the list it replaces. FILTER-A.2 added the grouping, which
// fixed the first-letter type-ahead collisions ("Membership …" ×4, "Last …"
// ×5), and recorded the gap it did not close: with 40+ fields an operator who
// does not already know a field's exact LABEL — or which of nine groups it
// lives in — can only open the list and scan.
//
// FILTER-C.2 closes it with a plain text input in FRONT of the select that
// narrows which options the select renders. Nothing about the select's
// semantics changes; the groups are re-derived from the surviving options, so
// grouping cannot regress, and an empty group simply stops rendering. Two
// details are load-bearing:
//
//  - The row's OWN saved field is always rendered, even when it does not
//    match. A <select> whose value matches no <option> renders BLANK, which
//    reads as an unset row while still filtering — the exact failure
//    FILTER-A.2 hit with the retired `active_member` stage value.
//  - Enter is swallowed. These pickers sit inside host <form>s (the campaign
//    editor), where Enter in a text input submits.
export default function FieldSelect({ value, onChange, disabled, describedBy, className, cellClassName, inputRef, hideFields = null }) {
  const uid = useId()
  const selectId = `${uid}-field`
  const [search, setSearch] = useState('')
  const term = search.trim().toLowerCase()

  // SEGGROUPS.2 — inside a group, fields the engine refuses there are hidden.
  const offered = hideFields ? FIELD_OPTIONS.filter(o => !hideFields.has(o.value)) : FIELD_OPTIONS
  const matchCount = term ? offered.filter(o => fieldMatchesSearch(o, term)).length : offered.length
  const isVisible = (opt) => (!hideFields || !hideFields.has(opt.value)) && (fieldMatchesSearch(opt, term) || opt.value === value)
  const groups = FIELD_GROUPS
    .map(group => ({ group, options: FIELD_OPTIONS.filter(o => o.group === group && isVisible(o)) }))
    .filter(g => g.options.length > 0)

  return (
    <div className={`flex flex-col gap-1 min-w-0 ${cellClassName || ''}`}>
      <input
        type="search"
        value={search}
        disabled={disabled}
        aria-label="Search fields"
        aria-controls={selectId}
        placeholder="Search fields…"
        onChange={e => setSearch(e.target.value)}
        onKeyDown={e => {
          // Enter must not submit the host form, and Escape is the expected
          // way out of a search box for a keyboard user.
          if (e.key === 'Enter') e.preventDefault()
          else if (e.key === 'Escape') setSearch('')
        }}
        className={INPUT}
      />
      <select
        id={selectId}
        ref={inputRef}
        value={value || ''}
        disabled={disabled}
        // Picking a field ends the search — the row's picker goes back to the
        // full list rather than staying silently narrowed for the next visit.
        onChange={e => { setSearch(''); onChange(e) }}
        aria-label="Field"
        aria-describedby={describedBy || undefined}
        className={className}
      >
        {/* FILTER-P1.1 — reachable "unset" so a row can be emptied without
            deleting it (and so a saved unset row round-trips). */}
        <option value="">Choose a field…</option>
        {groups.map(({ group, options }) => (
          <optgroup key={group} label={group}>
            {options.map(opt => (
              <option key={opt.value} value={opt.value}>{opt.label}</option>
            ))}
          </optgroup>
        ))}
      </select>
      {/* Mounted unconditionally, empty when idle — FILTER-A.4's lesson was
          that a live region which only appears once it has something to say is
          not announced when that first thing arrives. role="status" carries an
          implicit aria-live="polite"; the attribute is deliberately NOT spelled
          out, so the builder's ONE explicitly-polite region stays the audience
          count at the foot of the list. */}
      <span role="status" className="min-h-[1rem] text-xs text-un1t-subtle">
        {term
          ? (matchCount === 0 ? 'No fields match' : `${matchCount} field${matchCount === 1 ? '' : 's'} match`)
          : ''}
      </span>
    </div>
  )
}
