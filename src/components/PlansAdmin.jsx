'use client'

// /admin/plans editor (INTEG-C1). Master-only surface, rendered by
// src/app/admin/plans/page.js.
//
// Editing model: plan NUMBERS are immutable per version — the only
// write for pricing is "New version" (POST /api/admin/plans/[id]/versions)
// with an effective_from date. The form prefills from the newest
// version so a price change is edit-one-field-and-save. Plan metadata
// (name, active) PATCHes /api/admin/plans/[id].

import { useState } from 'react'
import { Plus, Pencil } from 'lucide-react'
import { Button, Field, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import FormSection from '@/components/FormSection'
import RecordTable from '@/components/requests/RecordTable'
import { SwitchRow } from '@/components/staff-form/parts'
import { FULL, SMALL, Section } from '@/components/admin/parts'
import { changeProblem } from '@/components/money/answers'
import { METERS, UNIT_RATE_KEYS, FEATURE_KEYS } from '@shared/plans'

const METER_ENTRIES = Object.entries(METERS)
const RATE_ENTRIES = Object.entries(UNIT_RATE_KEYS)
const FEATURE_ENTRIES = Object.entries(FEATURE_KEYS)

function pad2(n) {
  return String(n).padStart(2, '0')
}
// Local calendar date for DISPLAY grouping of current vs scheduled
// versions (a master eyeballing the editor). Server-side date logic
// uses dublinTodayStr() — see src/lib/plans.js.
function localTodayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function euro(cents) {
  if (cents == null || Number.isNaN(Number(cents))) return '—'
  return `€${(Number(cents) / 100).toFixed(2)}`
}
function centsFromEuroInput(value) {
  if (value === '' || value == null) return null
  const n = Number.parseFloat(String(value).replace(',', '.'))
  if (!Number.isFinite(n) || n < 0) return null
  return Math.round(n * 100)
}

async function api(path, method, body) {
  const res = await fetch(path, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!json.success) {
    const detail = (json.issues || []).map((i) => `${i.path}: ${i.message}`).join('; ')
    throw new Error(detail || json.error || `Request failed (${res.status})`)
  }
  return json.data
}

export default function PlansAdmin({ initial }) {
  const [plans, setPlans] = useState(initial)

  function upsertPlan(updated) {
    setPlans((ps) => {
      const exists = ps.some((p) => p.id === updated.id)
      const next = exists
        ? ps.map((p) => (p.id === updated.id ? { ...p, ...updated } : p))
        : [...ps, { ...updated, versions: updated.versions || [] }]
      return next.sort((a, b) => (a.sort - b.sort) || a.slug.localeCompare(b.slug))
    })
  }
  function addVersion(planId, version) {
    setPlans((ps) => ps.map((p) => (
      p.id === planId
        ? {
            ...p,
            versions: [version, ...(p.versions || [])].sort((a, b) =>
              b.effective_from.localeCompare(a.effective_from)),
          }
        : p
    )))
  }

  const shared = { onPlanChange: upsertPlan, onVersionCreated: addVersion }
  return (
    <div className="space-y-10">
      <PlanGroup
        title="Tiers"
        blurb="The monthly plan for one location, with what it includes. Anything over is charged at the overage rates."
        kind="tier"
        plans={plans.filter((p) => p.kind === 'tier')}
        {...shared}
      />
      <PlanGroup
        title="Add-ons"
        blurb="Monthly extras a location can have on top of its tier."
        kind="addon"
        plans={plans.filter((p) => p.kind === 'addon')}
        {...shared}
      />
    </div>
  )
}

function PlanGroup({ title, blurb, kind, plans, onPlanChange, onVersionCreated }) {
  const [adding, setAdding] = useState(false)
  return (
    <Section
      title={title}
      hint={blurb}
      action={!adding && (
        <Button type="button" variant="secondary" size="sm" icon={Plus} className={SMALL} onClick={() => setAdding(true)}>
          New {kind === 'tier' ? 'tier' : 'add-on'}
        </Button>
      )}
    >
      {adding && (
        <NewPlanForm
          kind={kind}
          onCancel={() => setAdding(false)}
          onCreated={(plan) => { setAdding(false); onPlanChange(plan) }}
        />
      )}
      {plans.length === 0 && !adding && (
        <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">None yet.</p>
      )}
      <div className="divide-y divide-un1t-border">
        {plans.map((p) => (
          <PlanBlock key={p.id} plan={p} onPlanChange={onPlanChange} onVersionCreated={onVersionCreated} />
        ))}
      </div>
    </Section>
  )
}

function NewPlanForm({ kind, onCancel, onCreated }) {
  const [name, setName] = useState('')
  const [slug, setSlug] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function submit(e) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const created = await api('/api/admin/plans', 'POST', {
        name: name.trim(),
        slug: slug.trim(),
        kind,
      })
      onCreated({ ...created, versions: [] })
    } catch (err) {
      setError(changeProblem(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="mb-4">
      <FormSection
        title={kind === 'tier' ? 'New tier' : 'New add-on'}
        hint="This makes the plan with no price. Add its first version next: it cannot be given to a location until a version is in effect."
      >
        {error && <NoteStrip>{error}</NoteStrip>}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`new-${kind}-name`} label="Name">
            {(p) => <input {...p} className={FULL} type="text" value={name} onChange={(e) => setName(e.target.value)} placeholder={kind === 'tier' ? 'e.g. Pro' : 'e.g. Extra AI pack'} required />}
          </Field>
          <Field id={`new-${kind}-slug`} label="Short code" hint="Small letters and underscores. It cannot be changed later.">
            {(p) => <input {...p} className={FULL} type="text" value={slug} onChange={(e) => setSlug(e.target.value)} placeholder={kind === 'tier' ? 'pro' : 'extra_ai_pack'} required />}
          </Field>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>Create {kind === 'tier' ? 'tier' : 'add-on'}</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </FormSection>
    </form>
  )
}

function PlanBlock({ plan, onPlanChange, onVersionCreated }) {
  const [showForm, setShowForm] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [busyMeta, setBusyMeta] = useState(false)
  const [error, setError] = useState(null)
  const today = localTodayStr()

  const versions = plan.versions || []
  const current = versions.find((v) => v.effective_from <= today) || null

  async function patchMeta(patch) {
    setBusyMeta(true)
    setError(null)
    try {
      const updated = await api(`/api/admin/plans/${plan.id}`, 'PATCH', patch)
      onPlanChange({ ...plan, ...updated })
      return true
    } catch (err) {
      setError(changeProblem(err))
      return false
    } finally {
      setBusyMeta(false)
    }
  }

  return (
    <div className="py-5">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        {renaming ? (
          <RenameForm
            name={plan.name}
            busy={busyMeta}
            onCancel={() => setRenaming(false)}
            onSave={async (name) => { if (await patchMeta({ name })) setRenaming(false) }}
          />
        ) : (
          <div className="min-w-0 flex-[1_1_260px]">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-semibold text-un1t-text">{plan.name}</h3>
              <Tag tone={plan.active ? 'mint' : 'neutral'}>{plan.active ? 'Active' : 'Retired'}</Tag>
            </div>
            <p className="mt-0.5 text-sm text-un1t-subtle">
              {current ? `${euro(current.price_cents)} a month` : 'No version in effect'}. Code: {plan.slug}
            </p>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {!renaming && (
            <Button type="button" variant="ghost" size="sm" icon={Pencil} className={SMALL} disabled={busyMeta} onClick={() => setRenaming(true)}>Rename</Button>
          )}
          <Button type="button" variant="secondary" size="sm" className={SMALL} disabled={busyMeta} onClick={() => patchMeta({ active: !plan.active })}>
            {plan.active ? 'Retire' : 'Reactivate'}
          </Button>
          {!showForm && (
            <Button type="button" variant="secondary" size="sm" icon={Plus} className={SMALL} onClick={() => setShowForm(true)}>New version</Button>
          )}
        </div>
      </div>

      {error && <NoteStrip className="mb-3">{error}</NoteStrip>}

      {showForm && (
        <NewVersionForm
          plan={plan}
          prefill={versions[0] || null}
          onCancel={() => setShowForm(false)}
          onCreated={(v) => { setShowForm(false); onVersionCreated(plan.id, v) }}
        />
      )}

      <VersionHistory versions={versions} currentId={current?.id} today={today} kind={plan.kind} />
    </div>
  )
}

function RenameForm({ name, busy, onSave, onCancel }) {
  const [value, setValue] = useState(name)
  return (
    <div className="flex flex-wrap items-center gap-2">
      <input aria-label="Plan name" className={`${FULL} sm:w-56`} type="text" value={value} onChange={(e) => setValue(e.target.value)} />
      <Button type="button" size="sm" className={SMALL} loading={busy} disabled={!value.trim()} onClick={() => onSave(value.trim())}>Save name</Button>
      <Button type="button" variant="secondary" size="sm" className={SMALL} disabled={busy} onClick={onCancel}>Cancel</Button>
    </div>
  )
}

function VersionHistory({ versions, currentId, today, kind }) {
  if (versions.length === 0) {
    return <p className="text-sm text-un1t-subtle">No versions yet, so this plan has no price.</p>
  }
  const status = (v) => (v.id === currentId
    ? <Tag tone="mint">Current</Tag>
    : v.effective_from > today ? <Tag tone="plum">Scheduled</Tag> : <Tag>Replaced</Tag>)
  const rate = (label, cents) => <span className="block whitespace-nowrap">{label} {euro(cents)}</span>
  return (
    <RecordTable
      rows={versions}
      rowKey={(v) => v.id}
      columns={[
        { key: 'from', header: 'From', lead: true, render: (v) => <span className="whitespace-nowrap">{v.effective_from}</span> },
        { key: 'status', header: 'Status', render: status },
        { key: 'price', header: 'A month', align: 'right', render: (v) => euro(v.price_cents) },
        ...(kind === 'tier' ? [
          { key: 'wa', header: 'WhatsApp templates', align: 'right', render: (v) => fmtQty(v.allowances?.wa_template_send) },
          { key: 'email', header: 'Emails', align: 'right', render: (v) => fmtQty(v.allowances?.email_send) },
          { key: 'ai', header: 'AI messages', align: 'right', render: (v) => fmtQty(v.allowances?.ai_message) },
          {
            key: 'over',
            header: 'Overage',
            render: (v) => (
              <span className="text-sm text-un1t-subtle">
                {rate('WhatsApp marketing', v.unit_rates_cents?.wa_marketing)}
                {rate('WhatsApp utility', v.unit_rates_cents?.wa_utility)}
                {rate('1,000 emails', v.unit_rates_cents?.email_per_1k)}
                {rate('AI message', v.unit_rates_cents?.ai_message)}
              </span>
            ),
          },
        ] : []),
        { key: 'features', header: 'Features', render: (v) => FEATURE_ENTRIES.filter(([k]) => v.features?.[k]).map(([, def]) => def.label).join(', ') || null },
        { key: 'notes', header: 'Notes', render: (v) => v.notes || null },
      ]}
    />
  )
}

function fmtQty(n) {
  if (n == null) return null
  return Number(n).toLocaleString('en-IE')
}

function NewVersionForm({ plan, prefill, onCancel, onCreated }) {
  const [effectiveFrom, setEffectiveFrom] = useState(localTodayStr())
  const [priceEuro, setPriceEuro] = useState(
    prefill ? (prefill.price_cents / 100).toFixed(2) : ''
  )
  const [allowances, setAllowances] = useState(() =>
    Object.fromEntries(METER_ENTRIES.map(([k]) => [k, prefill?.allowances?.[k] ?? ''])))
  const [rates, setRates] = useState(() =>
    Object.fromEntries(RATE_ENTRIES.map(([k]) => [
      k,
      prefill?.unit_rates_cents?.[k] != null ? (prefill.unit_rates_cents[k] / 100).toFixed(2) : '',
    ])))
  const [features, setFeatures] = useState(() =>
    Object.fromEntries(FEATURE_ENTRIES.map(([k]) => [k, Boolean(prefill?.features?.[k])])))
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const isTier = plan.kind === 'tier'

  async function submit(e) {
    e.preventDefault()
    setError(null)
    const priceCents = centsFromEuroInput(priceEuro)
    if (priceCents == null) { setError('Price is required (EUR).'); return }

    const body = {
      effective_from: effectiveFrom,
      price_cents: priceCents,
      features,
      notes: notes.trim() || null,
    }
    if (isTier) {
      const allowancesOut = {}
      for (const [k] of METER_ENTRIES) {
        const n = Number.parseInt(allowances[k], 10)
        allowancesOut[k] = Number.isFinite(n) && n > 0 ? n : 0
      }
      const ratesOut = {}
      for (const [k] of RATE_ENTRIES) {
        const cents = centsFromEuroInput(rates[k])
        if (cents == null) { setError(`Overage rate "${UNIT_RATE_KEYS[k].label}" is required (EUR).`); return }
        ratesOut[k] = cents
      }
      body.allowances = allowancesOut
      body.unit_rates_cents = ratesOut
    }

    setBusy(true)
    try {
      const created = await api(`/api/admin/plans/${plan.id}/versions`, 'POST', body)
      onCreated(created)
    } catch (err) {
      setError(changeProblem(err))
    } finally {
      setBusy(false)
    }
  }

  const fid = (name) => `version-${plan.id}-${name}`
  return (
    <form onSubmit={submit} className="mb-4">
      <FormSection
        title={`New version of ${plan.name}`}
        hint="Older versions, and any location on one, stay as they are. This one becomes the live price on its start date."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={fid('from')} label="Effective from">
            {(p) => <input {...p} className={FULL} type="date" value={effectiveFrom} onChange={(e) => setEffectiveFrom(e.target.value)} required />}
          </Field>
          <Field id={fid('price')} label="Price € / month">
            {(p) => <input {...p} className={FULL} type="number" min="0" step="0.01" value={priceEuro} onChange={(e) => setPriceEuro(e.target.value)} required />}
          </Field>
        </div>

        {isTier && (
          <>
            <fieldset>
              <legend className="mb-2 font-semibold text-un1t-text">Included each month</legend>
              <div className="grid gap-4 sm:grid-cols-3">
                {METER_ENTRIES.map(([k, def]) => (
                  <Field key={k} id={fid(k)} label={def.label}>
                    {(p) => (
                      <input
                        {...p} className={FULL} type="number" min="0" step="1"
                        value={allowances[k]}
                        onChange={(e) => setAllowances((a) => ({ ...a, [k]: e.target.value }))}
                        placeholder="0"
                      />
                    )}
                  </Field>
                ))}
              </div>
            </fieldset>
            <fieldset>
              <legend className="mb-2 font-semibold text-un1t-text">Overage rates in euro</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                {RATE_ENTRIES.map(([k, def]) => (
                  <Field key={k} id={fid(`rate-${k}`)} label={`${def.label} / ${def.per}`}>
                    {(p) => (
                      <input
                        {...p} className={FULL} type="number" min="0" step="0.01"
                        value={rates[k]}
                        onChange={(e) => setRates((r) => ({ ...r, [k]: e.target.value }))}
                        placeholder="0.00"
                      />
                    )}
                  </Field>
                ))}
              </div>
            </fieldset>
          </>
        )}

        <fieldset>
          <legend className="mb-1 font-semibold text-un1t-text">Included features</legend>
          {FEATURE_ENTRIES.map(([k, def]) => (
            <SwitchRow key={k} label={def.label} checked={features[k]} onChange={(on) => setFeatures((f) => ({ ...f, [k]: on }))} />
          ))}
        </fieldset>

        <Field id={fid('notes')} label="Notes" hint="Only masters see these.">
          {(p) => <textarea {...p} className={FULL} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Why this version exists — e.g. 2027 price review" />}
        </Field>

        {error && <NoteStrip>{error}</NoteStrip>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={busy}>Create version</Button>
          <Button type="button" variant="secondary" disabled={busy} onClick={onCancel}>Cancel</Button>
        </div>
      </FormSection>
    </form>
  )
}
