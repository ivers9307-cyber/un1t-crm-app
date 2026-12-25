'use client'

// Operator UI for /achievements (ADMIN.2h Task 1 moved it out of
// /admin). Lists rules with inline
// edit, add-new, backfill, and a read-only "test against contact"
// preview panel.
//
// Conventions match /settings/audit-log: client component owns all
// mutation traffic via /api/admin/*; the server page just hydrates
// the initial list.

import { createContext, useContext, useState } from 'react'
import {
  Plus, Pencil, Trash2, ArrowUp, ArrowDown, Power, PowerOff,
  RefreshCw, ChevronDown, ChevronUp,
} from 'lucide-react'
import { Button, EmptyState, Tag, useToast } from '@/components/ui'
import FormSection from './FormSection'
import NoteStrip from './NoteStrip'
import { INPUT } from './field-classes'
import { useAsk } from './use-ask'

const IPT = `${INPUT} w-full`

const RULE_TYPES = [
  { value: 'first_event',         label: 'First event' },
  { value: 'streak',              label: 'Streak (consecutive days)' },
  { value: 'aggregate_threshold', label: 'Aggregate threshold' },
  { value: 'session_property',    label: 'Session property' },
  { value: 'class_type_count',    label: 'Class type count' },
  { value: 'location_visit',      label: 'Location visit count' },
]
const CATEGORIES = ['milestone', 'streak', 'volume', 'class_type', 'session_quality', 'exploration']
// W1.S2 — the points field is named after the brand ("{Brand} Points"); the
// label reaches ConfigEditor through a context so the three layers between
// need not carry it.
const PointsLabelContext = createContext('Points')
const fieldOptions = (pointsLabel) => [
  { value: 'effort_points',   label: pointsLabel },
  { value: 'classes',         label: 'Classes' },
  { value: 'z3_minutes',      label: 'Z3 minutes' },
  { value: 'z4_minutes',      label: 'Z4 minutes' },
  { value: 'z5_minutes',      label: 'Z5 minutes' },
  { value: 'z3plus_minutes',  label: 'Z3+ minutes' },
  { value: 'total_minutes',   label: 'Total minutes' },
]
const PERIODS = ['week', 'month', 'year', 'all_time']

export default function AchievementsAdminTable({ initialRules, eventTypes, locations, pointsLabel = 'Points' }) {
  const [rules, setRules] = useState(initialRules)
  const [expandedId, setExpandedId] = useState(null)
  const [adding, setAdding] = useState(false)
  const [globalError, setGlobalError] = useState(null)
  const [busyMap, setBusyMap] = useState({})
  const [ask, askDialog] = useAsk()
  const toast = useToast()

  function setBusy(id, state) {
    setBusyMap((m) => ({ ...m, [id]: state }))
  }

  async function refresh() {
    const res = await fetch('/api/admin/achievements')
    const json = await res.json()
    if (json.ok) setRules(json.rules)
  }

  async function patchRule(id, patch) {
    setBusy(id, 'saving')
    setGlobalError(null)
    const res = await fetch(`/api/admin/achievements/${id}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const json = await res.json()
    setBusy(id, null)
    if (!json.ok) {
      setGlobalError(json.error || 'Update failed')
      return false
    }
    setRules((rs) => rs.map((r) => (r.id === id ? { ...r, ...json.rule } : r)))
    return true
  }

  async function createRule(payload) {
    setGlobalError(null)
    const res = await fetch('/api/admin/achievements', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    })
    const json = await res.json()
    if (!json.ok) {
      setGlobalError(json.error || 'Create failed')
      return false
    }
    await refresh()
    setAdding(false)
    return true
  }

  async function deleteRule(id, slug, earnedCount) {
    const lost = earnedCount == null
      ? 'How many members hold this badge could not be read. Anyone who does will lose it.'
      : earnedCount > 0
        ? `This will remove ${earnedCount} earned achievement${earnedCount === 1 ? '' : 's'} from members. They'll lose this badge.`
        : null
    if (!(await ask({ title: `Delete "${slug}"?`, body: lost, confirmLabel: 'Delete the rule', cancelLabel: 'Keep it', danger: true }))) return
    setBusy(id, 'deleting')
    const res = await fetch(`/api/admin/achievements/${id}`, { method: 'DELETE' })
    const json = await res.json()
    setBusy(id, null)
    if (!json.ok) {
      setGlobalError(json.error || 'Delete failed')
      return
    }
    setRules((rs) => rs.filter((r) => r.id !== id))
  }

  async function moveRule(id, direction) {
    const idx = rules.findIndex((r) => r.id === id)
    const swap = direction === 'up' ? idx - 1 : idx + 1
    if (swap < 0 || swap >= rules.length) return
    const a = rules[idx]
    const b = rules[swap]
    // Swap sort_orders. If they're equal we still need distinct values,
    // so nudge by 1.
    const aOrder = a.sort_order
    const bOrder = b.sort_order === a.sort_order ? a.sort_order + (direction === 'up' ? -1 : 1) : b.sort_order
    await Promise.all([
      patchRule(a.id, { sort_order: bOrder }),
      patchRule(b.id, { sort_order: aOrder }),
    ])
    await refresh()
  }

  async function backfillRule(id, slug) {
    if (!(await ask({
      title: `Backfill "${slug}" against all members?`,
      body: 'This grants the achievement retroactively to anyone who already qualifies.',
      confirmLabel: 'Grant it',
    }))) return
    setBusy(id, 'backfilling')
    setGlobalError(null)
    const res = await fetch(`/api/admin/achievements/${id}/backfill`, { method: 'POST' })
    const json = await res.json()
    setBusy(id, null)
    if (!json.ok) {
      setGlobalError(json.error || 'Backfill failed')
      return
    }
    toast.success(`Backfill complete: granted ${json.granted} of ${json.candidates_total} candidates (skipped ${json.already_earned} who already had it).`)
    await refresh()
  }

  return (
    <PointsLabelContext.Provider value={pointsLabel}>
      {globalError && <NoteStrip className="mb-4">{globalError}</NoteStrip>}

      <TestPanel />

      <div className="mb-3 mt-6 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-un1t-subtle">{rules.length} rules ({rules.filter((r) => r.is_active).length} active)</p>
        {!adding && <Button icon={Plus} className="max-md:h-11" onClick={() => setAdding(true)}>New rule</Button>}
      </div>

      {adding && (
        <div className="mb-4">
          <FormSection title="New rule">
            <RuleEditor
              isCreate
              eventTypes={eventTypes}
              locations={locations}
              onCancel={() => setAdding(false)}
              onSubmit={createRule}
            />
          </FormSection>
        </div>
      )}

      {rules.length === 0 ? (
        <EmptyState title="No rules yet" description="Add one with New rule." />
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {rules.map((r, i) => (
            <RuleRow
              key={r.id}
              rule={r}
              expanded={expandedId === r.id}
              onToggleExpand={() => setExpandedId(expandedId === r.id ? null : r.id)}
              onMoveUp={i > 0 ? () => moveRule(r.id, 'up') : null}
              onMoveDown={i < rules.length - 1 ? () => moveRule(r.id, 'down') : null}
              onToggleActive={() => patchRule(r.id, { is_active: !r.is_active })}
              onBackfill={() => backfillRule(r.id, r.slug)}
              onDelete={() => deleteRule(r.id, r.slug, r.earned_count)}
              onSubmitEdit={(patch) => patchRule(r.id, patch).then((ok) => ok && setExpandedId(null))}
              eventTypes={eventTypes}
              locations={locations}
              busy={busyMap[r.id]}
            />
          ))}
        </ul>
      )}
      {askDialog}
    </PointsLabelContext.Provider>
  )
}

// ── Single row ────────────────────────────────────────────────

const ICON_TAP = 'max-md:h-11 max-md:w-11'
const plain = (v) => String(v || '').replaceAll('_', ' ')

function RuleRow({
  rule, expanded, onToggleExpand, onMoveUp, onMoveDown, onToggleActive,
  onBackfill, onDelete, onSubmitEdit, eventTypes, locations, busy,
}) {
  const typeLabel = RULE_TYPES.find((t) => t.value === rule.rule_type)?.label || rule.rule_type
  return (
    <li className="py-3 text-sm">
      <div className="flex flex-col gap-2 md:flex-row md:items-center md:gap-4">
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="break-words text-base font-semibold text-un1t-text">{rule.name}</span>
            {!rule.is_active && <Tag>Off</Tag>}
          </p>
          <p className="break-words text-un1t-subtle">
            <span className="inline-block first-letter:uppercase">{plain(rule.category)}</span> · {typeLabel} · Tier {rule.tier} · {rule.slug}
          </p>
        </div>
        <p className="shrink-0 tabular-nums text-un1t-subtle md:w-32 md:text-right">
          {rule.earned_count == null ? 'Earned: not known' : `Earned by ${rule.earned_count}`}
        </p>
        <div className="flex shrink-0 flex-wrap items-center max-md:-ml-3">
          <Button variant="ghost" size="icon" icon={ArrowUp} className={ICON_TAP} onClick={onMoveUp} disabled={!onMoveUp} title="Move up" aria-label={`Move ${rule.name} up`} />
          <Button variant="ghost" size="icon" icon={ArrowDown} className={ICON_TAP} onClick={onMoveDown} disabled={!onMoveDown} title="Move down" aria-label={`Move ${rule.name} down`} />
          <Button variant="ghost" size="icon" icon={rule.is_active ? PowerOff : Power} className={ICON_TAP} onClick={onToggleActive} title={rule.is_active ? 'Deactivate' : 'Activate'} aria-label={`${rule.is_active ? 'Deactivate' : 'Activate'} ${rule.name}`} />
          <Button variant="ghost" size="icon" icon={RefreshCw} className={ICON_TAP} onClick={onBackfill} loading={busy === 'backfilling'} title="Backfill against all members" aria-label={`Backfill ${rule.name} against all members`} />
          <Button variant="ghost" size="icon" icon={Trash2} className={ICON_TAP} onClick={onDelete} loading={busy === 'deleting'} title="Delete" aria-label={`Delete ${rule.name}`} />
          <Button variant="secondary" size="sm" icon={Pencil} className="ml-1 max-md:h-11" onClick={onToggleExpand} aria-expanded={expanded} title="Edit" aria-label={`Edit ${rule.name}`}>Edit</Button>
        </div>
      </div>
      {expanded && (
        <div className="mt-3">
          <FormSection title={`Edit ${rule.name}`}>
            <RuleEditor
              rule={rule}
              eventTypes={eventTypes}
              locations={locations}
              onCancel={onToggleExpand}
              onSubmit={onSubmitEdit}
            />
          </FormSection>
        </div>
      )}
    </li>
  )
}

// ── Editor (used for both add + edit) ─────────────────────────

function RuleEditor({ rule, isCreate, eventTypes, locations, onCancel, onSubmit }) {
  const [form, setForm] = useState(() => ({
    slug: rule?.slug || '',
    name: rule?.name || '',
    description: rule?.description || '',
    icon: rule?.icon || '',
    category: rule?.category || 'milestone',
    family: rule?.family || '',
    tier: rule?.tier || 1,
    rule_type: rule?.rule_type || 'first_event',
    rule_config: rule?.rule_config || {},
    is_active: rule?.is_active !== false,
    sort_order: rule?.sort_order || 0,
  }))
  const [busy, setBusy] = useState(false)

  function field(k, v) { setForm((f) => ({ ...f, [k]: v })) }

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    const payload = isCreate ? form : {
      // On edit we don't send slug or rule_type (we lock those).
      name: form.name, description: form.description, icon: form.icon,
      category: form.category, family: form.family, tier: form.tier,
      rule_config: form.rule_config, is_active: form.is_active,
      sort_order: form.sort_order,
    }
    await onSubmit(payload)
    setBusy(false)
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Field label="Name" required>
          <input
            type="text" required
            value={form.name}
            onChange={(e) => field('name', e.target.value)}
            className={IPT}
          />
        </Field>
        <Field label="Slug" hint={isCreate ? 'lowercase_underscored, immutable' : 'cannot be changed'}>
          <input
            type="text"
            value={form.slug}
            onChange={(e) => field('slug', e.target.value)}
            disabled={!isCreate}
            className={IPT}
          />
        </Field>
        <Field label="Category">
          <select
            value={form.category}
            onChange={(e) => field('category', e.target.value)}
            className={IPT}
          >
            {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </Field>
      </div>

      <Field label="Description">
        <textarea
          rows={2}
          value={form.description}
          onChange={(e) => field('description', e.target.value)}
          className={IPT}
        />
      </Field>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <Field label="Icon" hint="Lucide name (e.g. Heart, Flame, Trophy)">
          <input
            type="text"
            value={form.icon}
            onChange={(e) => field('icon', e.target.value)}
            className={IPT}
          />
        </Field>
        <Field label="Family" hint="groups tiers">
          <input
            type="text"
            value={form.family}
            onChange={(e) => field('family', e.target.value)}
            className={IPT}
          />
        </Field>
        <Field label="Tier (1–4)">
          <input
            type="number" min="1" max="4"
            value={form.tier}
            onChange={(e) => field('tier', parseInt(e.target.value, 10))}
            className={IPT}
          />
        </Field>
        <Field label="Sort order">
          <input
            type="number"
            value={form.sort_order}
            onChange={(e) => field('sort_order', parseInt(e.target.value, 10))}
            className={IPT}
          />
        </Field>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Field label="Rule type" hint={isCreate ? '' : 'cannot be changed'}>
          <select
            value={form.rule_type}
            onChange={(e) => field('rule_type', e.target.value)}
            disabled={!isCreate}
            className={IPT}
          >
            {RULE_TYPES.map((rt) => <option key={rt.value} value={rt.value}>{rt.label}</option>)}
          </select>
        </Field>
        <div className="md:col-span-2">
          <ConfigEditor
            ruleType={form.rule_type}
            config={form.rule_config}
            onChange={(c) => field('rule_config', c)}
            eventTypes={eventTypes}
            locations={locations}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 pt-2">
        <Button type="submit" className="max-md:h-11" loading={busy}>{isCreate ? 'Create' : 'Save'}</Button>
        <Button variant="ghost" className="max-md:h-11" onClick={onCancel}>Cancel</Button>
        {!isCreate && (
          <label className="ml-auto inline-flex min-h-[44px] items-center gap-2 text-sm text-un1t-text md:min-h-0">
            <input
              type="checkbox"
              checked={form.is_active}
              onChange={(e) => field('is_active', e.target.checked)}
            />
            Active
          </label>
        )}
      </div>
    </form>
  )
}

// ── ConfigEditor — switches form per rule_type ────────────────

function ConfigEditor({ ruleType, config, onChange, eventTypes, locations }) {
  const FIELDS = fieldOptions(useContext(PointsLabelContext))
  function set(patch) { onChange({ ...config, ...patch }) }

  if (ruleType === 'first_event') {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Event">
          <select className={IPT} value={config.event || 'session'} onChange={(e) => set({ event: e.target.value, event_type_id: undefined, location_id: undefined })}>
            <option value="session">First session</option>
            <option value="z5_minute">First Z5 minute</option>
            <option value="class_type">First of a class type</option>
            <option value="location_visit">First visit to a location</option>
          </select>
        </Field>
        {config.event === 'class_type' && (
          <Field label="Class type">
            <select className={IPT} value={config.event_type_id || ''} onChange={(e) => set({ event_type_id: e.target.value || undefined })}>
              <option value="">Select…</option>
              {eventTypes.map((et) => <option key={et.id} value={et.id}>{et.name}</option>)}
            </select>
          </Field>
        )}
        {config.event === 'location_visit' && (
          <Field label="Location">
            <select className={IPT} value={config.location_id || ''} onChange={(e) => set({ location_id: e.target.value || undefined })}>
              <option value="">Select…</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
          </Field>
        )}
      </div>
    )
  }

  if (ruleType === 'streak') {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Days required" required>
          <input className={IPT} type="number" min="2" value={config.days || ''} onChange={(e) => set({ days: parseInt(e.target.value, 10) || 0 })} />
        </Field>
        <Field label="Gap tolerance (days)" hint="0 = strict consecutive">
          <input className={IPT} type="number" min="0" value={config.gap_tolerance_days || 0} onChange={(e) => set({ gap_tolerance_days: parseInt(e.target.value, 10) || 0 })} />
        </Field>
      </div>
    )
  }

  if (ruleType === 'aggregate_threshold') {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Field label="Field">
          <select className={IPT} value={config.field || 'effort_points'} onChange={(e) => set({ field: e.target.value })}>
            {FIELDS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </Field>
        <Field label="Period">
          <select className={IPT} value={config.period || 'all_time'} onChange={(e) => set({ period: e.target.value })}>
            {PERIODS.map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
        </Field>
        <Field label="Threshold" required>
          <input className={IPT} type="number" min="1" value={config.threshold || ''} onChange={(e) => set({ threshold: parseInt(e.target.value, 10) || 0 })} />
        </Field>
      </div>
    )
  }

  if (ruleType === 'session_property') {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Predicate">
          <select className={IPT} value={config.predicate || 'all_zones_present'} onChange={(e) => set({ predicate: e.target.value, threshold: undefined })}>
            <option value="all_zones_present">All zones present</option>
            <option value="sustained_z5">Sustained Z5 (seconds)</option>
            <option value="new_personal_record">New personal record (per class type)</option>
          </select>
        </Field>
        {config.predicate === 'sustained_z5' && (
          <Field label="Threshold (seconds)">
            <input className={IPT} type="number" min="60" value={config.threshold || 60} onChange={(e) => set({ threshold: parseInt(e.target.value, 10) || 60 })} />
          </Field>
        )}
      </div>
    )
  }

  if (ruleType === 'class_type_count') {
    return (
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Class type" required>
          <select className={IPT} value={config.event_type_id || ''} onChange={(e) => set({ event_type_id: e.target.value || undefined })}>
            <option value="">Select…</option>
            {eventTypes.map((et) => <option key={et.id} value={et.id}>{et.name}</option>)}
          </select>
        </Field>
        <Field label="Count required">
          <input className={IPT} type="number" min="1" value={config.count || ''} onChange={(e) => set({ count: parseInt(e.target.value, 10) || 0 })} />
        </Field>
      </div>
    )
  }

  if (ruleType === 'location_visit') {
    return (
      <Field label="Distinct locations required">
        <input className={IPT} type="number" min="2" value={config.location_count || ''} onChange={(e) => set({ location_count: parseInt(e.target.value, 10) || 0 })} />
      </Field>
    )
  }

  return null
}

// ── Test panel: read-only "would Sarah unlock anything?" preview ──

function TestPanel() {
  const [contactId, setContactId] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [open, setOpen] = useState(false)

  async function run() {
    if (!contactId.trim()) return
    setBusy(true); setResult(null)
    const res = await fetch('/api/admin/achievements/test', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contact_id: contactId.trim() }),
    })
    const json = await res.json()
    setBusy(false)
    setResult(json)
  }

  return (
    <div className="rounded-xl border border-un1t-border bg-un1t-surface green:rounded-[16px] green:border-0">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex min-h-[48px] w-full items-center justify-between gap-3 px-4 py-3 text-left text-base font-semibold text-un1t-text"
      >
        Test against a contact (read-only preview)
        {open ? <ChevronUp size={18} aria-hidden="true" /> : <ChevronDown size={18} aria-hidden="true" />}
      </button>
      {open && (
        <div className="border-t border-un1t-border px-4 py-4">
          <p className="mb-3 max-w-prose text-sm text-un1t-subtle">
            Paste a contact ID. We&apos;ll run every active rule against
            their session history and show what would unlock, without
            writing anything.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={contactId}
              onChange={(e) => setContactId(e.target.value)}
              placeholder="contact uuid"
              aria-label="Contact ID"
              className={`${INPUT} flex-1`}
            />
            <Button variant="secondary" className="max-md:h-11" onClick={run} loading={busy} disabled={!contactId.trim()}>Run</Button>
          </div>

          {result && !result.ok && <NoteStrip className="mt-3">{result.error}</NoteStrip>}
          {result?.ok && result.fired.length === 0 && (
            <p className="mt-3 text-sm text-un1t-subtle">
              No rules would fire for this contact ({result.sessions_in_window} sessions in window).
            </p>
          )}
          {result?.ok && result.fired.length > 0 && (
            <div className="mt-4">
              <p className="mb-2 text-sm text-un1t-subtle">
                {result.fired.length} rule{result.fired.length === 1 ? '' : 's'} would fire (across {result.sessions_in_window} sessions):
              </p>
              <ul className="divide-y divide-un1t-border border-y border-un1t-border">
                {result.fired.map((f) => (
                  <li key={f.rule_id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0 break-words">
                      <span className="font-medium text-un1t-text">{f.name}</span> <span className="text-un1t-subtle">{f.slug}</span>
                    </span>
                    {f.already_earned_at
                      ? <span className="text-un1t-subtle">already earned {new Date(f.already_earned_at).toLocaleDateString()}</span>
                      : <Tag tone="mint">Would unlock</Tag>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ── Field label primitive ─────────────────────────────────────

function Field({ label, hint, required, children }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-un1t-text">
        {label}{required && <span className="text-tone-rose-ink"> *</span>}
        {hint && <span className="ml-2 font-normal text-un1t-subtle">{hint}</span>}
      </span>
      {children}
    </label>
  )
}
