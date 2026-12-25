'use client'

import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2, Users, AlertTriangle, Sparkles } from 'lucide-react'
// PIPEBUILD.2d — stages of boards the code doesn't know come from the studio's rows.
import { useStudioStages } from '@/lib/use-studio-stages'
import { buttonClasses } from '@/components/ui/styles'
import { INPUT, chipClasses } from './field-classes'
// FILTER-A.1 — the verified preset definitions live in their own module so the
// counts they produce can be checked against the spec table without rendering.
import { presetFilter } from '@/lib/audience-presets'
import { isUnsetFilterRow } from '@/lib/audience-filter'
import DynamicValueSelect from './audience-builder/DynamicValueSelect'
import FieldSelect from './audience-builder/FieldSelect'
import FilterValue from './audience-builder/FilterValue'
import RowConnector from './audience-builder/RowConnector'
import SaveAsList from './audience-builder/SaveAsList'
import {
  AWAITS_A_VALUE, DAYS_SINCE_OPS, FIELDS_NOT_IN_GROUPS, baseFieldConfig, defaultDateRange,
  defaultValueForDateOp, needsValue, opsForField, withLeadSources, withStudioStages,
} from './audience-builder/fields'

export {
  FIELD_GROUPS, FIELD_OPTIONS, STAGE_LABELS, centsToEuroText, dateRangeParts, defaultDateRange,
  euroTextToCents, withLeadSources, withStudioStages,
} from './audience-builder/fields'
export { SaveAsList }

// Monotonic source of row keys. Module-level so it survives a re-render
// without a ref (refs may not be touched during render).
let ROW_KEY_SEQ = 0
function mintRowKey() { return `fr-${ROW_KEY_SEQ++}` }

// FILTER-P1.1 / FILTER-B.3 / FILTER-C.3 — the row "Add filter" used to
// hard-code for every host became opt-in via `defaultFilterRow`, and then went
// away entirely. The shared STAGE_MEMBER_DEFAULT_ROW constant that carried it
// is deleted: FILTER-B.3 removed the seed from the WhatsApp and SMS editors and
// FILTER-C.3 from its last two hosts (the unified composer and the campaign
// editor), leaving nothing to define. The argument is the same one each time —
// a guessed audience the operator never chose renders as an ordinary row,
// indistinguishable from a deliberate filter, so `Stage = member` silently
// excluded every lead from any campaign built by someone who never opened the
// builder. The `defaultFilterRow` PROP survives for a host that genuinely wants
// to seed a row; with none the row starts UNSET and inert (isUnsetFilterRow).

const REMOVE_BUTTON =
  'grid h-11 w-11 shrink-0 place-items-center rounded-lg text-un1t-subtle hover:bg-un1t-control hover:text-un1t-danger md:h-9 md:w-9 ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent disabled:opacity-50'

// FILTER-B.1 / FILTER-FOUND row 2 — `audienceCount` DEFAULTS TO NULL. The
// footer below renders on a non-null count, so a host that simply OMITTED the
// prop used to get `undefined !== null` → a dangling "undefined contacts
// match". COMMSFIX.B.6 fixed each host individually and left the trap armed
// for the next embed; the default closes it at the component. Hosts wanting a
// live number now mount the shared <AudienceCount> instead of feeding this
// footer, which survives only for CampaignEditor's own count state.
// `nested` renders a group's rows: no presets, no count, no "Add group".
export default function AudienceBuilder({ filter, onChange, audienceCount = null, disabled = false, defaultFilterRow = null, presets = null, locationId = null, timeZone = null, nested = false }) {
  const { stages: studioStages } = useStudioStages(locationId)
  // Keyed by the studio it was fetched for, so switching studio refetches.
  const [leadSourceState, setLeadSourceState] = useState({ locationId: null, sources: null })
  const leadSources = leadSourceState.locationId === locationId ? leadSourceState.sources : null
  const getFieldConfig = (v) => withLeadSources(withStudioStages(baseFieldConfig(v), studioStages), leadSources)
  const filters = filter?.filters || []
  const logic = filter?.logic || 'and'

  // FILTER-A.2/A.4 — STABLE ROW IDENTITY. Rows were keyed by array index, so
  // deleting row 2 of 5 re-keyed rows 3-5: React reused the DOM nodes for
  // different filters, focus landed on a control that now represented another
  // row, and any per-row local state (the money draft below) followed the
  // wrong row. Keys are minted once per row and spliced in lockstep with the
  // array, so a row keeps its identity for its whole life. They are UI-only
  // and never reach the saved filter JSON.
  //
  // Held in state rather than a ref because a ref may not be read or written
  // during render (react-hooks/refs). The length-mismatch branch is React's
  // sanctioned derived-state-during-render pattern: it re-renders before
  // commit, so the placeholder keys below never reach the DOM.
  const [rowKeyState, setRowKeyState] = useState(() => filters.map(() => mintRowKey()))
  if (rowKeyState.length !== filters.length) {
    setRowKeyState(filters.map((_, i) => rowKeyState[i] || mintRowKey()))
  }
  const rowKeys = rowKeyState.length === filters.length
    ? rowKeyState
    : filters.map((_, i) => rowKeyState[i] || `pending-${i}`)

  // FILTER-A.2 — money inputs are the one place the stored value and the typed
  // value differ, so the raw keystrokes need somewhere to live. Without this
  // draft the round-trip cents → euros rewrites "12." to "12" on the next
  // render and a decimal amount is literally untypeable.
  const [euroDrafts, setEuroDrafts] = useState({})

  // FILTER-FOUND row 3 — the field an operator has PICKED but not yet given a
  // value to. Held here rather than on the row so the row itself stays unset
  // (inert to validation, the count endpoint and the DB) while the operator
  // is mid-choice. Keyed by stable row key, so a delete elsewhere in the list
  // cannot transplant it onto another row.
  const [pendingFields, setPendingFields] = useState({})
  const pendingList = Object.values(pendingFields)

  // FILTER-A.4 — FOCUS MANAGEMENT. Adding a row left focus on the "Add filter"
  // button, so a keyboard user had to tab back through the whole list to reach
  // the row they had just created; deleting one dropped focus to <body>
  // entirely. The map is written from ref callbacks and read only inside the
  // effect, never during render.
  const fieldNodes = useRef(new Map())
  const addButtonRef = useRef(null)
  const [focusRowKey, setFocusRowKey] = useState(null)
  useEffect(() => {
    if (!focusRowKey) return
    const node = focusRowKey === '__add__' ? addButtonRef.current : fieldNodes.current.get(focusRowKey)
    node?.focus()
    setFocusRowKey(null)
  }, [focusRowKey])
  const registerField = (key) => (node) => {
    if (node) fieldNodes.current.set(key, node)
    else fieldNodes.current.delete(key)
  }

  // Tag options loaded once at mount from /api/segments (Phase 3,
  // mig 085). Only fetched if the user actually opens a tag-select
  // row — keeps the page free for callers that don't use tags.
  const [tagOptions, setTagOptions] = useState(null)
  const usesTagField = filters.some(f => f.field === 'tag') || pendingList.includes('tag')
  useEffect(() => {
    if (!usesTagField || tagOptions !== null) return
    let cancelled = false
    // FILTER-A.3 / finding #15 — the counts must describe the location being
    // composed for. Without this the route falls back to the operator's ACTIVE
    // location, so a send built for one gym showed another gym's tag counts.
    const url = locationId ? `/api/segments?location_id=${encodeURIComponent(locationId)}` : '/api/segments'
    fetch(url).then(r => r.json()).then(j => {
      if (!cancelled && j?.success) setTagOptions(j.data || [])
      else if (!cancelled) setTagOptions([])
    }).catch(() => { if (!cancelled) setTagOptions([]) })
    return () => { cancelled = true }
  }, [usesTagField, tagOptions, locationId])

  // WAYSIN.5 — the studio's lead-source vocabulary, loaded once the operator
  // adds a "Lead Source" row (and only with a studio to ask about). A failure
  // leaves the nine defaults.
  const usesLeadSourceField = filters.some(f => f.field === 'lead_source') || pendingList.includes('lead_source')
  useEffect(() => {
    if (!usesLeadSourceField || !locationId || leadSources !== null) return
    let cancelled = false
    fetch(`/api/locations/${encodeURIComponent(locationId)}/lead-sources`).then(r => r.json()).then(j => {
      if (!cancelled) setLeadSourceState({ locationId, sources: j?.success && Array.isArray(j.data?.sources) ? j.data.sources : [] })
    }).catch(() => { if (!cancelled) setLeadSourceState({ locationId, sources: [] }) })
    return () => { cancelled = true }
  }, [usesLeadSourceField, leadSources, locationId])

  // CHURN-PREP.2 — membership-plan options, loaded once the user
  // adds a "Membership Plan" row. The plan list is operator-defined,
  // so it's fetched live rather than hardcoded as an enum.
  const [planOptions, setPlanOptions] = useState(null)
  const usesPlanField = filters.some(f => f.field === 'glofox_membership_plan') || pendingList.includes('glofox_membership_plan')
  useEffect(() => {
    if (!usesPlanField || planOptions !== null) return
    let cancelled = false
    fetch('/api/contacts/membership-plans').then(r => r.json()).then(j => {
      if (!cancelled && j?.success) setPlanOptions(j.data || [])
      else if (!cancelled) setPlanOptions([])
    }).catch(() => { if (!cancelled) setPlanOptions([]) })
    return () => { cancelled = true }
  }, [usesPlanField, planOptions])

  // EVENT-FILTER — event options, loaded once the user adds a
  // "Registered for event" row. Mirrors the tag/plan dynamic loaders.
  const [eventOptions, setEventOptions] = useState(null)
  const usesEventField = filters.some(f => f.field === 'event_registration') || pendingList.includes('event_registration')
  useEffect(() => {
    if (!usesEventField || eventOptions !== null) return
    let cancelled = false
    fetch('/api/communications/events').then(r => r.json()).then(j => {
      if (!cancelled && j?.success) setEventOptions(j.data || [])
      else if (!cancelled) setEventOptions([])
    }).catch(() => { if (!cancelled) setEventOptions([]) })
    return () => { cancelled = true }
  }, [usesEventField, eventOptions])

  // CAMPFILTER.1 — the active studio's sent campaigns, loaded once a
  // "Opened / Clicked a campaign" row exists.
  const [campaignOptions, setCampaignOptions] = useState(null)
  const CAMPAIGN_FIELDS = ['campaign_opened', 'campaign_clicked', 'campaign_sent']
  const usesCampaignField = filters.some(f => CAMPAIGN_FIELDS.includes(f.field))
    || pendingList.some(p => CAMPAIGN_FIELDS.includes(p))
  useEffect(() => {
    if (!usesCampaignField || campaignOptions !== null) return
    let cancelled = false
    fetch('/api/communications/campaigns').then(r => r.json()).then(j => {
      if (!cancelled && j?.success) setCampaignOptions(j.data || [])
      else if (!cancelled) setCampaignOptions([])
    }).catch(() => { if (!cancelled) setCampaignOptions([]) })
    return () => { cancelled = true }
  }, [usesCampaignField, campaignOptions])

  // AUDFACTS.1 — the active studio's sent WhatsApp broadcasts, loaded once a
  // "Was sent a WhatsApp broadcast" row exists.
  const [broadcastOptions, setBroadcastOptions] = useState(null)
  const usesBroadcastField = filters.some(f => f.field === 'broadcast_sent') || pendingList.includes('broadcast_sent')
  useEffect(() => {
    if (!usesBroadcastField || broadcastOptions !== null) return
    let cancelled = false
    fetch('/api/communications/broadcasts').then(r => r.json()).then(j => {
      if (!cancelled && j?.success) setBroadcastOptions(j.data || [])
      else if (!cancelled) setBroadcastOptions([])
    }).catch(() => { if (!cancelled) setBroadcastOptions([]) })
    return () => { cancelled = true }
  }, [usesBroadcastField, broadcastOptions])

  // AUDLISTS.1 — this studio's saved lists, loaded once an "On a saved list"
  // row exists, and again after "Save as list" makes a new one.
  const [listOptions, setListOptions] = useState(null)
  const usesListField = filters.some(f => f.field === 'contact_list') || pendingList.includes('contact_list')
  useEffect(() => {
    if (!usesListField || listOptions !== null) return
    let cancelled = false
    const url = locationId ? `/api/contacts/lists?location_id=${encodeURIComponent(locationId)}` : '/api/contacts/lists'
    fetch(url).then(r => r.json()).then(j => {
      if (!cancelled && j?.success) setListOptions(j.data || [])
      else if (!cancelled) setListOptions([])
    }).catch(() => { if (!cancelled) setListOptions([]) })
    return () => { cancelled = true }
  }, [usesListField, listOptions, locationId])

  // LISTFILTER.1 — studio options, loaded once the operator adds an
  // "On another studio's list" row. Mirrors the tag/plan/event loaders.
  const [locationOptions, setLocationOptions] = useState(null)
  const usesLocationField = filters.some(f => f.field === 'location_list') || pendingList.includes('location_list')
  useEffect(() => {
    if (!usesLocationField || locationOptions !== null) return
    let cancelled = false
    fetch('/api/locations').then(r => r.json()).then(j => {
      if (!cancelled && j?.success) setLocationOptions(j.data || [])
      else if (!cancelled) setLocationOptions([])
    }).catch(() => { if (!cancelled) setLocationOptions([]) })
    return () => { cancelled = true }
  }, [usesLocationField, locationOptions])

  function updateFilter(newFilters, newLogic) {
    // COMMSFIX.B.3 — a disabled builder is read-only: belt-and-braces on top
    // of the disabled attributes below (SMSBroadcastEditor passes disabled
    // for locked/scheduled broadcasts; it used to be silently ignored).
    if (disabled) return
    onChange({ filters: newFilters, logic: newLogic || logic })
  }

  function addFilter() {
    // FILTER-P1.1 — the HOST decides the starting row. FUNNEL.1's blanket
    // `Stage = member` default was a defensible guess in a send composer and
    // actively harmful in a sequence: since SEQEXIT.1 the audience filter is a
    // CONTINUING condition re-checked before every step, so a click of "Add
    // filter" both narrowed enrolment to members and exited every non-member
    // mid-sequence. With no defaultFilterRow the row starts UNSET — inert
    // until the operator picks a field (see isUnsetFilterRow).
    if (disabled) return
    const newKey = mintRowKey()
    setRowKeyState(k => [...k, newKey])
    setFocusRowKey(newKey)
    updateFilter([
      ...filters,
      defaultFilterRow ? { ...defaultFilterRow } : { field: '', op: '', value: '' },
    ])
  }

  function removeFilter(index) {
    if (disabled) return
    const goneKey = rowKeys[index]
    setRowKeyState(k => k.filter((_, i) => i !== index))
    if (goneKey) {
      setEuroDrafts(d => { const next = { ...d }; delete next[goneKey]; return next })
      setPendingFields(p => { const next = { ...p }; delete next[goneKey]; return next })
      fieldNodes.current.delete(goneKey)
    }
    // FILTER-A.4 — land focus somewhere deterministic and MEANINGFUL: the row
    // that took this one's place if there is one, otherwise the row above,
    // otherwise "Add filter". Because rows carry stable keys, that target is
    // the filter the operator can see — not whatever inherited the index.
    const nextKey = rowKeys[index + 1] || rowKeys[index - 1] || '__add__'
    setFocusRowKey(nextKey)
    updateFilter(filters.filter((_, i) => i !== index))
  }

  // SEGGROUPS.2 — a group starts with two empty rows and ANY, the common
  // case ("members AND (lapsed OR never attended)").
  function addGroup() {
    if (disabled) return
    const newKey = mintRowKey()
    setRowKeyState(k => [...k, newKey])
    updateFilter([
      ...filters,
      { group: { logic: 'or', filters: [{ field: '', op: '', value: '' }, { field: '', op: '', value: '' }] } },
    ])
  }

  function replaceGroup(index, g) {
    updateFilter(filters.map((f, i) => (i === index ? { group: { logic: g.logic || 'and', filters: g.filters || [] } } : f)))
  }

  function updateRow(index, updates) {
    const updated = filters.map((f, i) => (i === index ? { ...f, ...updates } : f))
    updateFilter(updated)
  }

  // FILTER-P1.4 — on a date field the value's SHAPE follows the op. Moving
  // between "after <date>" and "more than X days ago" without swapping the
  // value leaves a row that cannot be saved (an ISO date is not a day count,
  // and '30' is not a timestamp) — the server now rejects both, so fix it here
  // rather than let the operator hit a 400 they did not cause.
  function handleOpChange(index, newOp) {
    const current = filters[index]
    const fieldConfig = getFieldConfig(current?.field)
    if (fieldConfig?.type === 'date'
        && DAYS_SINCE_OPS.includes(newOp) !== DAYS_SINCE_OPS.includes(current?.op)) {
      updateRow(index, { op: newOp, value: defaultValueForDateOp(newOp, timeZone) })
      return
    }
    updateRow(index, { op: newOp })
  }

  function handleFieldChange(index, newField) {
    if (disabled) return
    const rowKey = rowKeys[index]
    const clearPending = () => setPendingFields(p => {
      if (!(rowKey in p)) return p
      const next = { ...p }; delete next[rowKey]; return next
    })
    // FILTER-P1.1 — back to the placeholder: clear op + value too, or the row
    // keeps a stale predicate that no visible control explains.
    if (!newField) {
      clearPending()
      updateRow(index, { field: '', op: '', value: '' })
      return
    }
    const config = getFieldConfig(newField)
    if (!config) return // only reachable if the <select> ever carries an unknown value
    // FILTER-FOUND row 3 — a field whose value comes from a lookup is PENDING,
    // not applied. Writing the row now would seed value: '' and the count
    // endpoint would 400 the instant the field was picked, before the operator
    // touched anything else.
    if (AWAITS_A_VALUE.includes(config.type)) {
      setPendingFields(p => ({ ...p, [rowKey]: newField }))
      if (filters[index]?.field) updateRow(index, { field: '', op: '', value: '' })
      return
    }
    clearPending()
    const ops = opsForField(config)
    const defaultOp = ops[0]?.value || 'eq'
    const defaultValue = config.type === 'select' ? (config.options?.[0] || '')
      : config.type === 'boolean' ? 'true'
      // FILTER-P1.4 — never leave a fresh date row on an empty value.
      : config.type === 'date' ? defaultValueForDateOp(defaultOp, timeZone)
      // AUDFACTS.1 — a fresh range row is the last seven days, never blank.
      : config.type === 'date-range' ? defaultDateRange(timeZone)
      : ''
    updateRow(index, { field: newField, op: defaultOp, value: defaultValue })
  }

  // FILTER-A.4 — the accessible name for a row. "Filter 2 of 12" is the piece
  // a screen-reader user had NO way to get before: the row was a bare div, so
  // twelve identically-unnamed comboboxes were all the list amounted to.
  const rowLabel = (index) => (index > 0
    ? `${logic.toUpperCase()} — Filter ${index + 1} of ${filters.length}`
    : `Filter ${index + 1} of ${filters.length}`)

  // FILTER-FOUND row 3 — the pending field becomes a real row only now, once
  // it has a value the server resolvers will accept. Picking the blank option
  // leaves it pending rather than writing an empty row back.
  function commitPendingRow(index, field, value) {
    if (disabled || !value) return
    const config = getFieldConfig(field)
    if (!config) return
    setPendingFields(p => { const next = { ...p }; delete next[rowKeys[index]]; return next })
    updateRow(index, { field, op: opsForField(config)[0]?.value || 'eq', value })
  }

  function clearAllFilters() {
    if (disabled) return
    setRowKeyState([])
    setEuroDrafts({})
    setPendingFields({})
    fieldNodes.current.clear()
    setFocusRowKey('__add__')
    updateFilter([])
  }

  // FILTER-A.1 — a preset REPLACES the working filter with its rows. It is not
  // a mode: nothing is remembered, nothing is locked, and the operator is left
  // looking at ordinary editable rows. Deliberately no count on the chip — the
  // composer's count path is the only thing allowed to state a number, and it
  // states it after the rows land (see src/lib/audience-presets.js).
  function applyPreset(preset) {
    if (disabled) return
    const rows = presetFilter(preset).filters
    // A preset is a wholesale replacement, so every row is a new row.
    setRowKeyState(rows.map(() => mintRowKey()))
    setEuroDrafts({})
    updateFilter(rows, 'and')
  }

  return (
    <div className="space-y-4">
      {/* FILTER-A.1 — preset audiences. Opt-in per host: the send composer
          passes them, sequences and /contacts must not (a sequence audience is
          a CONTINUING condition, so these rows would mean something else). */}
      {!nested && presets?.length > 0 && (
        <div
          role="group"
          aria-label="Preset audiences"
          data-testid="audience-presets"
          className="flex flex-wrap items-center gap-1.5"
        >
          <span className="flex items-center gap-1.5 text-sm text-un1t-subtle">
            <Sparkles size={14} aria-hidden="true" /> Presets
          </span>
          {presets.map(preset => (
            <button
              key={preset.id}
              type="button"
              disabled={disabled}
              onClick={() => applyPreset(preset)}
              title={preset.description}
              className={`${chipClasses()} disabled:opacity-50`}
            >
              {preset.label}
            </button>
          ))}
        </div>
      )}

      {/* FILTER-A.4 — the governing ALL/ANY. It used to convey its state by
          BACKGROUND COLOUR alone with no aria-pressed and no group label, and
          at 30+ rows it scrolled off the top of the list while still governing
          every row below. Now: a named group of toggle buttons, and sticky. */}
      {filters.length > 1 && (
        <div
          role="group"
          aria-label="How these filters combine"
          data-testid="logic-toggle"
          className="sticky top-0 z-10 flex items-center gap-2 text-sm bg-un1t-bg py-1"
        >
          <span className="text-un1t-subtle">Match</span>
          <button
            type="button"
            aria-pressed={logic === 'and'}
            disabled={disabled}
            onClick={() => updateFilter(filters, 'and')}
            className={`${chipClasses(logic === 'and')} disabled:opacity-50`}
          >
            ALL filters
          </button>
          <button
            type="button"
            aria-pressed={logic === 'or'}
            disabled={disabled}
            onClick={() => updateFilter(filters, 'or')}
            className={`${chipClasses(logic === 'or')} disabled:opacity-50`}
          >
            ANY filter
          </button>
        </div>
      )}

      {/* Filter rows */}
      {filters.length === 0 && (
        <div className="rounded-xl bg-un1t-surface p-6 text-center">
          <Users size={28} className="mx-auto mb-2 text-un1t-subtle" aria-hidden="true" />
          <p className="font-semibold text-un1t-text">No filters: all opted-in contacts will receive this campaign</p>
          <p className="mt-0.5 text-sm text-un1t-subtle">Add filters to narrow your audience</p>
        </div>
      )}

      <div className={filters.length > 0 ? 'divide-y divide-un1t-border border-y border-un1t-border' : undefined}>
        {filters.map((f, index) => {
          // SEGGROUPS.2 — a group row: its own little builder, one level deep.
          if (f?.group) {
            const rowKey = rowKeys[index]
            return (
              <div key={rowKey} role="group" aria-label={`${rowLabel(index)} (group)`} className="my-3 space-y-3 rounded-xl border border-un1t-border bg-un1t-surface p-3">
                <div className="flex items-center gap-2">
                  <RowConnector index={index} logic={logic} />
                  <span className="text-sm font-semibold text-un1t-text">Group: match {f.group.logic === 'or' ? 'any' : 'all'} of these</span>
                  <button type="button" disabled={disabled} onClick={() => removeFilter(index)}
                    aria-label={`Remove group ${index + 1}`}
                    className={`${REMOVE_BUTTON} ml-auto`}>
                    <Trash2 size={16} aria-hidden="true" />
                  </button>
                </div>
                <AudienceBuilder
                  nested
                  filter={f.group}
                  onChange={(g) => replaceGroup(index, g)}
                  disabled={disabled}
                  locationId={locationId}
                  timeZone={timeZone}
                />
              </div>
            )
          }
          const fieldConfig = getFieldConfig(f.field)

          // FILTER-P1.1 — a row the operator has not given a field to yet.
          // Renders as a bare "Choose a field…" picker: no operator, no value,
          // and applyAudienceFilter compiles it to nothing, so it can neither
          // narrow an audience nor fail validation while it sits half-built.
          if (!f.field) {
            // FILTER-FOUND row 3 — the row may still be UNSET while carrying a
            // PENDING field: the operator picked "Behaviour tag" and has not
            // chosen which tag. Show the picker, keep the row inert.
            const rowKey = rowKeys[index]
            const pending = pendingFields[rowKey] || ''
            const pendingConfig = pending ? getFieldConfig(pending) : null
            return (
              <div key={rowKey} role="group" aria-label={rowLabel(index)} className="py-3">
               <div className="flex flex-wrap items-center gap-2">
                <RowConnector index={index} logic={logic} />
                <FieldSelect hideFields={nested ? FIELDS_NOT_IN_GROUPS : null}
                  value={pending}
                  disabled={disabled}
                  inputRef={registerField(rowKey)}
                  describedBy={pendingConfig?.hint ? `${rowKey}-hint` : null}
                  onChange={e => handleFieldChange(index, e.target.value)}
                  cellClassName="flex-1"
                  className={`${INPUT} w-full`}
                />
                {pendingConfig && (
                  <DynamicValueSelect
                    type={pendingConfig.type}
                    value=""
                    disabled={disabled}
                    tagOptions={tagOptions} planOptions={planOptions} eventOptions={eventOptions} locationOptions={locationOptions} campaignOptions={campaignOptions} broadcastOptions={broadcastOptions} listOptions={listOptions}
                    onChange={e => commitPendingRow(index, pending, e.target.value)}
                  />
                )}
                <button
                  type="button"
                  aria-label={`Remove filter ${index + 1}`}
                  disabled={disabled}
                  onClick={() => removeFilter(index)}
                  className={REMOVE_BUTTON}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
               </div>
               {pendingConfig?.hint && (
                 <p id={`${rowKey}-hint`} className="mt-1.5 text-sm text-un1t-subtle">{pendingConfig.hint}</p>
               )}
              </div>
            )
          }

          // COMMSFIX.B.3 — unknown/legacy saved field (lead_status, or a
          // library field not in FIELD_OPTIONS): render an inert warning row
          // instead of silently masquerading as the first field option. Only
          // the delete button is active; the count/populate side would throw
          // 'Unknown audience field' on this row anyway.
          if (!fieldConfig) {
            return (
              <div key={rowKeys[index]} role="group" aria-label={rowLabel(index)} className="py-3">
               <div className="flex flex-wrap items-center gap-2">
                <RowConnector index={index} logic={logic} />
                <AlertTriangle size={14} className="shrink-0 text-tone-apricot-ink" aria-hidden="true" />
                <span className="break-all text-sm font-semibold text-un1t-text">{f.field}</span>
                <span className="flex-1 text-sm text-tone-apricot-ink">Saved with an unsupported field: remove this row</span>
                <button
                  type="button"
                  aria-label={`Remove filter ${index + 1}`}
                  disabled={disabled}
                  onClick={() => removeFilter(index)}
                  className={REMOVE_BUTTON}
                >
                  <Trash2 size={16} aria-hidden="true" />
                </button>
               </div>
              </div>
            )
          }

          const ops = opsForField(fieldConfig)
          const showValue = needsValue(f.op)
          const rowKey = rowKeys[index]
          const hintId = fieldConfig.hint ? `${rowKey}-hint` : null
          // FILTER-A.2 — a saved value that is no longer an offered option. A
          // bare <select> whose value matches no <option> renders BLANK, so
          // three live campaigns carrying the retired `active_member` stage
          // looked like an unset row while still filtering on it. Keep the
          // value selectable and say so out loud.
          const selectedTagDescription = fieldConfig.type === 'tag-select'
            ? (tagOptions || []).find(t => t.tag === f.value)?.description || null
            : null
          const retiredValue = fieldConfig.options && showValue
            && typeof f.value === 'string' && f.value !== ''
            && !fieldConfig.options.includes(f.value)
            ? f.value : null

          return (
            <div key={rowKey} role="group" aria-label={rowLabel(index)} className="py-3">
             <div className="flex flex-wrap items-center gap-2">
              {/* Connector */}
              <RowConnector index={index} logic={logic} />

              {/* Field */}
              <FieldSelect hideFields={nested ? FIELDS_NOT_IN_GROUPS : null}
                value={f.field}
                disabled={disabled}
                inputRef={registerField(rowKey)}
                describedBy={hintId}
                onChange={e => handleFieldChange(index, e.target.value)}
                className={`${INPUT} w-full`}
              />

              {/* Operator */}
              <select
                value={f.op}
                aria-label="Condition"
                disabled={disabled}
                onChange={e => handleOpChange(index, e.target.value)}
                className={INPUT}
              >
                {ops.map(op => (
                  <option key={op.value} value={op.value}>{op.label}</option>
                ))}
              </select>

              {/* Value */}
              {showValue && (
                <FilterValue
                  filter={f}
                  fieldConfig={fieldConfig}
                  retiredValue={retiredValue}
                  disabled={disabled}
                  options={{ tagOptions, planOptions, eventOptions, locationOptions, campaignOptions, broadcastOptions, listOptions }}
                  euroDraft={euroDrafts[rowKey]}
                  onEuroDraft={text => setEuroDrafts(d => ({ ...d, [rowKey]: text }))}
                  onValue={value => updateRow(index, { value })}
                />
              )}

              {/* Remove */}
              <button
                type="button"
                aria-label={`Remove filter ${index + 1}`}
                disabled={disabled}
                onClick={() => removeFilter(index)}
                className={REMOVE_BUTTON}
              >
                <Trash2 size={16} aria-hidden="true" />
              </button>
             </div>

              {/* FILTER-A.2 — disambiguating hint. Seven pairs in this list are
                  indistinguishable from their labels alone (Stage vs raw
                  Membership Status, the four membership-shaped selects, Last
                  Booked vs Last Attended, the three creation dates, Last
                  Payment vs Last Invoice). Two of them carry a data-quality
                  warning the operator has no other way to learn:
                  lead_created_at is poisoned, and the invoice table is stale. */}
              {fieldConfig.hint && (
                <p id={hintId} className="mt-1.5 text-sm text-un1t-subtle">{fieldConfig.hint}</p>
              )}
              {/* FILTER-A.3 — the chosen tag's own description. /api/segments
                  has always returned it; the builder threw it away, leaving a
                  dropdown of bare column-like strings. A title attribute alone
                  would not reach a keyboard or screen-reader user. */}
              {fieldConfig.type === 'tag-select' && selectedTagDescription && (
                <p className="mt-1.5 text-sm text-un1t-subtle">{selectedTagDescription}</p>
              )}
              {retiredValue && (
                <p className="mt-1.5 flex items-start gap-1.5 text-sm text-tone-apricot-ink">
                  <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                  <span>
                    <span className="font-semibold">{retiredValue}</span> no longer exists as a value for this
                    field. It was saved before the option was retired and will match nobody. Pick a current value.
                  </span>
                </p>
              )}
            </div>
          )
        })}
      </div>

      {/* Add filter + count */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            ref={addButtonRef}
            disabled={disabled}
            onClick={addFilter}
            className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'max-md:min-h-[44px]' })}
          >
            <Plus size={14} aria-hidden="true" />
            Add filter
          </button>
          {!nested && (
            <button
              type="button"
              disabled={disabled}
              onClick={addGroup}
              className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'max-md:min-h-[44px]' })}
            >
              <Plus size={14} aria-hidden="true" />
              Add group
            </button>
          )}
          {/* FILTER-A.4 — at 30 rows the only way out was 30 clicks. */}
          {filters.length > 0 && (
            <button
              type="button"
              disabled={disabled}
              onClick={clearAllFilters}
              className={buttonClasses({ variant: 'ghost', size: 'sm' })}
            >
              Clear all
            </button>
          )}
          {/* AUDLISTS.1 — freeze the people these filters match as a named list. */}
          {!nested && !disabled && filters.some(f => !isUnsetFilterRow(f)) && (
            <SaveAsList filter={{ logic, filters }} locationId={locationId} onSaved={() => setListOptions(null)} />
          )}
        </div>

        {/* FILTER-A.4 — a LIVE region, and mounted unconditionally. A screen
            reader user editing a filter never heard the audience change, and a
            region that only appears once there is a number to show is not
            announced when that first number arrives. The `!= null` guard also
            covers the FILTER-B.1 omitted-prop case (now defaulted). */}
        <span aria-live="polite" aria-atomic="true" className="text-sm text-un1t-subtle">
          {!nested && audienceCount != null && (
            <>
              <Users size={14} className="inline mr-1.5" aria-hidden="true" />
              <strong className="text-un1t-text">{audienceCount}</strong> contacts match
            </>
          )}
        </span>
      </div>
    </div>
  )
}
