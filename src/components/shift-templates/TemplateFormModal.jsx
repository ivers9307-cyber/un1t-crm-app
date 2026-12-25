'use client'
// The form behind "New shift" and Edit on the shift templates screen.
import { useState } from 'react'
import { Button, Field, Modal } from '@/components/ui'
import { INPUT, TEXT_LINK, chipClasses } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { MAX_TEMPLATE_REQUIREMENTS } from '@/lib/qualifications-schemas'
import { PRESET_COLORS, COLOR_NAMES, DAY_OPTIONS, KIND_OPTIONS } from './template-format'

const CONTROL = `${INPUT} w-full`
const LEGEND = 'mb-1.5 block text-sm font-medium text-un1t-text green:font-semibold'
const HINT = 'mt-1.5 text-xs text-un1t-subtle green:text-sm'

export default function TemplateFormModal({ template, onSave, onClose, error = null, qualificationTypes = null, requiredIds = [], staffOptions = null }) {
  const [name, setName] = useState(template?.name || '')
  const [startTime, setStartTime] = useState(template?.start_time?.slice(0, 5) || '06:00')
  const [endTime, setEndTime] = useState(template?.end_time?.slice(0, 5) || '14:00')
  const [color, setColor] = useState(template?.color || '#3B82F6')
  const [roleLabel, setRoleLabel] = useState(template?.role_label || '')
  const [days, setDays] = useState(template?.days_of_week || [])
  const [maxCoaches, setMaxCoaches] = useState(template?.max_coaches || 15)
  // SHIFTMIN.1 — minimum coaches required. Default 1 on new templates;
  // existing templates default to 1 via the migration so the feature
  // delivers value on day 1 (any 0-assignment block flips amber).
  const [minCoaches, setMinCoaches] = useState(
    template?.min_coaches === 0 ? 0 : (template?.min_coaches || 1)
  )
  // SHIFTTYPE.1 — an admin template has no minimum; the API refuses one
  // (admin_has_no_minimum), so the field is locked at 0 while Admin is chosen.
  const [kind, setKind] = useState(template?.kind === 'admin' ? 'admin' : 'class')
  // The class minimum in force when Admin was chosen, so flipping back
  // restores it (a deliberate 0 included). null = none known: a template that
  // opened as admin, which gets the new-class-template default of 1.
  const [classMin, setClassMin] = useState(null)
  // QUALS.1 — null types = the catalogue did not load: no field, and the
  // save carries no requirements at all.
  // QUALS.1 review 3 — a SNAPSHOT taken once, when the form opens. If the
  // catalogue had not loaded by then, the form shows no field and sends no
  // requirements key at all for its whole life (the PUT is skipped and the
  // server keeps what it has), even if the catalogue lands while it is open:
  // a form that opened with [] would otherwise save "requires nothing".
  const [qualSnapshot] = useState(() => (Array.isArray(qualificationTypes)
    ? { types: qualificationTypes, before: [...(requiredIds || [])] }
    : null))
  const [requiredQuals, setRequiredQuals] = useState(() => qualSnapshot?.before || [])
  // USUALCOACH.1 — the same snapshot rule as the requirements: staff not
  // loaded when the form opened = no field and no usual_coach_ids in the save.
  // A saved coach who is no longer active staff here is dropped from the
  // starting selection, so the next save cleans the list up.
  // An EMPTY list is treated as not loaded: opening on [] would read every
  // saved coach as "no longer here" and the save would wipe the list.
  const [usualSnapshot] = useState(() => (Array.isArray(staffOptions) && staffOptions.length > 0
    ? { staff: staffOptions, saved: template?.usual_coach_ids || [] }
    : null))
  const [usualCoaches, setUsualCoaches] = useState(() => (usualSnapshot
    ? usualSnapshot.saved.filter((id) => usualSnapshot.staff.some((p) => p.id === id))
    : []))
  const usualChanged = usualSnapshot
    && (usualCoaches.length !== usualSnapshot.saved.length || usualCoaches.some((id, i) => usualSnapshot.saved[i] !== id))

  function chooseKind(next) {
    if (next === kind) return
    setKind(next)
    if (next === 'admin') {
      setClassMin(minCoaches)
      setMinCoaches(0)
    } else {
      // Leaving admin: the minimum this template had as a class shift, or the
      // same default a new class template gets (SHIFTMIN.1). Kept at or under
      // the maximum, which may have been lowered while Admin was chosen.
      setMinCoaches(Math.min(classMin ?? 1, maxCoaches))
    }
  }

  function toggleDay(code) {
    setDays(prev => prev.includes(code) ? prev.filter(d => d !== code) : [...prev, code])
  }

  function selectAllWeek() {
    setDays(['mon', 'tue', 'wed', 'thu', 'fri'])
  }

  function selectAll() {
    setDays(['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'])
  }

  function clearAll() {
    setDays([])
  }

  const ready = !!(name && startTime && endTime)

  function save() {
    if (!ready) return
    onSave({
      name,
      start_time: startTime,
      end_time: endTime,
      color,
      role_label: roleLabel || null,
      days_of_week: days,
      max_coaches: maxCoaches,
      min_coaches: minCoaches,
      kind,
      ...(qualSnapshot
        ? { required_qualification_type_ids: requiredQuals, required_qualification_type_ids_before: qualSnapshot.before }
        : {}),
      ...(usualChanged ? { usual_coach_ids: usualCoaches } : {}),
    })
  }

  return (
    // ROSTER-FIX.6b — a template form always holds a name, times and days,
    // so the backdrop never dismisses it. Escape and Close still do.
    <Modal
      open
      onClose={onClose}
      title={template ? 'Edit shift template' : 'New shift template'}
      dismissOnBackdrop={false}
      footer={<Button onClick={save} disabled={!ready} className="max-md:h-11">{template ? 'Save changes' : 'Create shift template'}</Button>}
    >
      <div className="space-y-5">
        {error && (
          <NoteStrip>
            <p className="font-semibold">{error.title}</p>
            <p>{error.message}</p>
          </NoteStrip>
        )}
        <Field id="template-name" label="Name" required>
          {(p) => <input {...p} type="text" value={name} onChange={e => setName(e.target.value)} placeholder="e.g. Morning, Afternoon, Evening" className={CONTROL} />}
        </Field>

        <fieldset>
          <legend className={LEGEND}>Kind</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {KIND_OPTIONS.map((k) => (
              <label
                key={k.value}
                className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 ${
                  kind === k.value ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-border bg-un1t-bg'
                }`}
              >
                <input type="radio" name="template-kind" value={k.value} checked={kind === k.value} onChange={() => chooseKind(k.value)} className="mt-0.5 h-4 w-4 accent-un1t-accent" />
                <span>
                  <span className="block text-sm font-medium text-un1t-text">{k.label}</span>
                  <span className="block text-xs text-un1t-subtle">{k.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <Field id="template-start" label="Start time" required>
            {(p) => <input {...p} type="time" value={startTime} onChange={e => setStartTime(e.target.value)} className={CONTROL} />}
          </Field>
          <Field id="template-end" label="End time" required>
            {(p) => <input {...p} type="time" value={endTime} onChange={e => setEndTime(e.target.value)} className={CONTROL} />}
          </Field>
        </div>

        <fieldset>
          <legend className={LEGEND}>Days this shift applies to</legend>
          <div className="mb-2 flex flex-wrap items-center gap-x-5 text-sm">
            <button type="button" onClick={selectAllWeek} className={`${TEXT_LINK} min-h-[44px] md:min-h-0`}>Mon–Fri</button>
            <button type="button" onClick={selectAll} className={`${TEXT_LINK} min-h-[44px] md:min-h-0`}>All</button>
            <button type="button" onClick={clearAll} className={`${TEXT_LINK} min-h-[44px] md:min-h-0`}>Clear</button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {DAY_OPTIONS.map(d => (
              <button key={d.code} type="button" aria-pressed={days.includes(d.code)} onClick={() => toggleDay(d.code)} className={chipClasses(days.includes(d.code))}>
                {d.label}
              </button>
            ))}
          </div>
          <p className={HINT}>
            When you save, blocks for the next 8 weeks are generated for these days. Existing blocks aren&apos;t touched.
          </p>
        </fieldset>

        <div className="grid grid-cols-2 gap-3">
          <Field id="template-min-coaches" label="Minimum coaches" required
            hint={kind === 'admin'
              ? 'Admin shifts have no minimum.'
              : 'Blocks with fewer assigned flip the Studio Overview to amber. 0 = no floor.'}>
            {(p) => (
              <input {...p} type="number" min={0} max={maxCoaches} value={minCoaches} disabled={kind === 'admin'} className={CONTROL}
                onChange={e => {
                  const v = Math.max(0, Math.min(maxCoaches, parseInt(e.target.value || '0', 10)))
                  setMinCoaches(v)
                }} />
            )}
          </Field>
          <Field id="template-max-coaches" label="Maximum coaches" required hint="Set high enough to cover an “all-hands” day.">
            {(p) => (
              <input {...p} type="number" min={Math.max(1, minCoaches)} max={50} value={maxCoaches} className={CONTROL}
                onChange={e => {
                  const v = Math.max(1, Math.min(50, parseInt(e.target.value || '1', 10)))
                  setMaxCoaches(v)
                  // Keep min ≤ max — if the operator lowered max below
                  // the current min, snap min down too.
                  if (minCoaches > v) setMinCoaches(v)
                }} />
            )}
          </Field>
        </div>

        <Field id="template-role" label="Default role / position">
          {(p) => <input {...p} type="text" value={roleLabel} onChange={e => setRoleLabel(e.target.value)} placeholder="e.g. Floor Coach, Front Desk (optional)" className={CONTROL} />}
        </Field>

        <TemplateQualificationsField types={qualSnapshot?.types || null} selected={requiredQuals} onChange={setRequiredQuals} />

        <UsualCoachesField staff={usualSnapshot?.staff || null} selected={usualCoaches} onChange={setUsualCoaches} />

        <fieldset>
          <legend className={LEGEND}>Colour</legend>
          <div className="flex flex-wrap gap-1">
            {PRESET_COLORS.map(c => (
              <button
                key={c}
                type="button"
                onClick={() => setColor(c)}
                aria-label={COLOR_NAMES[c] || c}
                aria-pressed={color === c}
                title={COLOR_NAMES[c] || c}
                className={`grid h-11 w-11 place-items-center rounded-full border-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent ${color === c ? 'border-un1t-text' : 'border-transparent'}`}
              >
                <span className="h-8 w-8 rounded-full" style={{ backgroundColor: c }} aria-hidden="true" />
              </button>
            ))}
          </div>
        </fieldset>
      </div>
    </Modal>
  )
}

const tick = (on) =>
  `flex min-h-[44px] items-center gap-2 rounded-lg border px-3 text-sm md:min-h-[36px] ${on ? 'border-un1t-accent bg-un1t-selected' : 'border-un1t-border bg-un1t-bg'}`

// QUALS.1 — what a template asks for. Advisory: the coach picker badges a
// coach without a current record on the shift's date; nothing refuses.
function TemplateQualificationsField({ types, selected, onChange }) {
  if (!types || types.length === 0) return null
  const full = selected.length >= MAX_TEMPLATE_REQUIREMENTS
  return (
    <fieldset>
      <legend className={LEGEND}>Requires (advisory)</legend>
      <div className="flex flex-wrap gap-2">
        {types.map((t) => {
          const on = selected.includes(t.id)
          return (
            <label
              key={t.id}
              className={tick(on)}
            >
              <input
                type="checkbox"
                className="h-4 w-4 accent-un1t-accent"
                checked={on}
                disabled={!on && full}
                onChange={() => onChange(on ? selected.filter((id) => id !== t.id) : [...selected, t.id])}
              />
              {t.name}{t.active === false ? ' (archived)' : ''}
            </label>
          )
        })}
      </div>
      <p className={HINT}>
        The coach picker flags anyone without a current record on the day. It never stops you assigning them. Up to {MAX_TEMPLATE_REQUIREMENTS}.
      </p>
    </fieldset>
  )
}

// USUALCOACH.1 — the coaches who usually work this shift. Ticked order is fill
// order (the fill stops at the shift's maximum).
function UsualCoachesField({ staff, selected, onChange }) {
  if (!staff || staff.length === 0) return null
  const nameOf = (id) => staff.find((p) => p.id === id)?.full_name
  return (
    <fieldset>
      <legend className={LEGEND}>Usual coaches</legend>
      <div className="flex flex-wrap gap-2">
        {staff.map((p) => {
          const on = selected.includes(p.id)
          return (
            <label
              key={p.id}
              className={tick(on)}
            >
              <input
                type="checkbox"
                className="h-4 w-4 accent-un1t-accent"
                checked={on}
                onChange={() => onChange(on ? selected.filter((id) => id !== p.id) : [...selected, p.id])}
              />
              {p.full_name}
            </label>
          )
        })}
      </div>
      <p className={HINT}>
        Put on each new shift every night, and on an empty week with &ldquo;Fill usual coaches&rdquo;. Skipped when on leave, unable to work or already on another shift.
        {selected.length > 1 && <> Order: {selected.map(nameOf).filter(Boolean).join(', ')}.</>}
      </p>
    </fieldset>
  )
}
