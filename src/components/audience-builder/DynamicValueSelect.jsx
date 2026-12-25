import { INPUT } from '../field-classes'

// FILTER-A.3 — the three value pickers whose options are fetched, extracted so
// a PENDING row (field chosen, value not yet) and a committed row render the
// identical control. Without the extraction the pending row would need its own
// copy and the two would drift.
export default function DynamicValueSelect({ type, value, disabled, onChange, tagOptions, planOptions, eventOptions, locationOptions, campaignOptions, broadcastOptions, listOptions, className }) {
  const cls = className || `${INPUT} flex-1 basis-40`
  if (type === 'tag-select') {
    return (
      <select value={value || ''} disabled={disabled} onChange={onChange} aria-label="Tag" className={cls}>
        <option value="">{tagOptions === null ? 'Loading tags…' : 'Pick a tag'}</option>
        {(tagOptions || []).map(opt => (
          // FILTER-A.3 — the count says how much reach the tag has; the
          // description is what /api/segments has always returned and the
          // builder used to throw away.
          <option key={opt.tag} value={opt.tag} title={opt.description || undefined}>
            {opt.tag} ({opt.count})
          </option>
        ))}
      </select>
    )
  }
  if (type === 'plan-select') {
    return (
      <select value={value || ''} disabled={disabled} onChange={onChange} aria-label="Membership plan" className={cls}>
        <option value="">{planOptions === null ? 'Loading plans…' : 'Pick a plan'}</option>
        {(planOptions || []).map(plan => <option key={plan} value={plan}>{plan}</option>)}
      </select>
    )
  }
  if (type === 'campaign-open-select' || type === 'campaign-click-select' || type === 'campaign-sent-select') {
    return (
      <select value={value || ''} disabled={disabled} onChange={onChange} aria-label="Campaign" className={cls}>
        <option value="">{campaignOptions === null ? 'Loading campaigns…' : 'Pick a campaign'}</option>
        {(campaignOptions || []).map(c => (
          <option key={c.id} value={c.id}>{c.name || 'Untitled'}{c.sent_at ? ` — ${String(c.sent_at).slice(0, 10)}` : ''}</option>
        ))}
      </select>
    )
  }
  if (type === 'list-select') {
    return (
      <select value={value || ''} disabled={disabled} onChange={onChange} aria-label="Saved list" className={cls}>
        <option value="">{listOptions === null ? 'Loading lists…' : (listOptions.length ? 'Pick a list' : 'No saved lists yet')}</option>
        {(listOptions || []).map(l => (
          <option key={l.id} value={l.id}>{l.name} ({l.people})</option>
        ))}
      </select>
    )
  }
  if (type === 'broadcast-sent-select') {
    return (
      <select value={value || ''} disabled={disabled} onChange={onChange} aria-label="WhatsApp broadcast" className={cls}>
        <option value="">{broadcastOptions === null ? 'Loading broadcasts…' : 'Pick a broadcast'}</option>
        {(broadcastOptions || []).map(b => (
          <option key={b.id} value={b.id}>{b.name || 'Untitled'}{b.sent_at ? ` — ${String(b.sent_at).slice(0, 10)}` : ''}</option>
        ))}
      </select>
    )
  }
  // LISTFILTER.1 — explicit, and placed BEFORE the events control on purpose:
  // that one used to be the bare fallthrough, so any dynamic type added after
  // it would have quietly rendered an events dropdown labelled "Event".
  if (type === 'location-select') {
    return (
      <select value={value || ''} disabled={disabled} onChange={onChange} aria-label="Studio" className={cls}>
        <option value="">{locationOptions === null ? 'Loading studios…' : 'Pick a studio'}</option>
        {(locationOptions || []).map(loc => <option key={loc.id} value={loc.id}>{loc.name}</option>)}
      </select>
    )
  }
  return (
    <select value={value || ''} disabled={disabled} onChange={onChange} aria-label="Event" className={cls}>
      <option value="">{eventOptions === null ? 'Loading events…' : 'Pick an event'}</option>
      {(eventOptions || []).map(ev => (
        <option key={ev.id} value={ev.id}>
          {ev.name} — {ev.kind} — {ev.race_date}
          {typeof ev.registration_count === 'number' ? ` (${ev.registration_count})` : ''}
        </option>
      ))}
    </select>
  )
}
