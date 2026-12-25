// PromoCodesManager — operator CRUD surface for event checkout discount codes
// (EVENTS-PROMO.1). Backed by /api/promo-codes (list + create) and
// /api/promo-codes/[id] (activate/deactivate + delete). The `events` prop is
// the active location's own events, used both for the create-form picker and
// to resolve the Scope column's event name.
//
// Money maths note: the API stores a `fixed` discount as CENTS. The form takes
// euros and converts on submit; a `percent` discount is the integer percent
// (0-100) as-is.

'use client'

import { useState, useEffect, useCallback } from 'react'
import { Plus, Tag as TagIcon } from 'lucide-react'
import { Button, ConfirmDialog, EmptyState, Field, Loading, Tag } from '@/components/ui'
import { INPUT } from './field-classes'
import FormSection from './FormSection'

const inputClass = `${INPUT} w-full`
const ERROR = 'rounded-lg bg-tone-rose p-3 text-sm text-tone-rose-ink'

// ── Formatters ────────────────────────────────────────────────────
function valueLabel(row) {
  if (row.discount_type === 'percent') return `${row.discount_value}%`
  return `€${(Number(row.discount_value || 0) / 100).toFixed(2)}`
}

function usedLabel(row) {
  const used = row.redeemed_count ?? 0
  return row.max_redemptions == null ? `Used ${used}, no limit` : `Used ${used} of ${row.max_redemptions}`
}

function expiryLabel(iso) {
  if (!iso) return 'Never expires'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Expiry not known'
  const past = d.getTime() < Date.now()
  return `${past ? 'Expired' : 'Expires'} ${d.toLocaleDateString('en-IE', { dateStyle: 'medium' })}`
}

export default function PromoCodesManager({ events = [] }) {
  const [codes, setCodes] = useState(null) // null until a read has worked
  const [removing, setRemoving] = useState(null) // the code the dialog asks about
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState(null)
  const [listError, setListError] = useState(null)

  const eventNameById = new Map(events.map((e) => [e.id, e.name]))

  const fetchList = useCallback(async () => {
    setLoading(true)
    setListError(null)
    try {
      const res = await fetch('/api/promo-codes', { cache: 'no-store' })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || 'Could not load codes.')
      setCodes(json.data || [])
    } catch (e) {
      setListError(e.message)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { fetchList() }, [fetchList])

  async function toggleActive(row) {
    setBusyId(row.id)
    try {
      const res = await fetch(`/api/promo-codes/${row.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ active: !row.active }),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || 'Update failed.')
      setCodes((prev) => prev.map((c) => (c.id === row.id ? json.data : c)))
    } catch (e) {
      setListError(e.message)
    } finally {
      setBusyId(null)
    }
  }

  async function remove(row) {
    setBusyId(row.id)
    try {
      const res = await fetch(`/api/promo-codes/${row.id}`, { method: 'DELETE' })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || 'Delete failed.')
      setCodes((prev) => prev.filter((c) => c.id !== row.id))
    } catch (e) {
      setListError(e.message)
    } finally {
      setBusyId(null)
      setRemoving(null)
    }
  }

  const scopeLabel = (row) => (row.event_id ? (eventNameById.get(row.event_id) || 'Specific event') : 'Any event')

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <section aria-labelledby="promo-list" className="min-w-0 max-lg:order-last">
        <h2 id="promo-list" className="mb-2 text-lg font-bold text-un1t-text">
          Codes{codes ? ` (${codes.length})` : ''}
        </h2>
        {listError && <div role="alert" className={`mb-3 ${ERROR}`}>{listError}</div>}
        {!codes ? (
          loading && <Loading label="Loading codes…" />
        ) : codes.length === 0 ? (
          <EmptyState icon={<TagIcon size={28} aria-hidden="true" />} title="No promo codes yet" description="Create one with the form on this page." />
        ) : (
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {codes.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="break-all font-mono font-semibold text-un1t-text">{r.code}</span>
                    <span className="text-sm font-semibold text-un1t-text">{valueLabel(r)} off</span>
                    <Tag tone={r.active ? 'mint' : 'neutral'}>{r.active ? 'Active' : 'Inactive'}</Tag>
                    {r.member_only && <Tag tone="plum">Members only</Tag>}
                  </p>
                  <p className="mt-0.5 break-words text-sm text-un1t-subtle">
                    {[scopeLabel(r), usedLabel(r), expiryLabel(r.expires_at)].join(' · ')}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button variant="secondary" size="sm" className="max-md:min-h-[44px]" disabled={busyId === r.id} onClick={() => toggleActive(r)}>
                    {r.active ? 'Deactivate' : 'Activate'}
                  </Button>
                  <Button variant="ghost" size="sm" className="max-md:min-h-[44px]" disabled={busyId === r.id} onClick={() => setRemoving(r)}>
                    Delete
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <CreateForm events={events} onCreated={fetchList} />

      <ConfirmDialog
        open={!!removing}
        title={`Delete code ${removing?.code || ''}?`}
        confirmLabel="Delete code"
        danger
        busy={!!removing && busyId === removing.id}
        onConfirm={() => remove(removing)}
        onClose={() => setRemoving(null)}
      >
        Past redemptions keep their record.
      </ConfirmDialog>
    </div>
  )
}

// ── Create form ───────────────────────────────────────────────────

function CreateForm({ events, onCreated }) {
  const [code, setCode] = useState('')
  const [discountType, setDiscountType] = useState('percent')
  const [value, setValue] = useState('')
  const [eventId, setEventId] = useState('')
  const [cap, setCap] = useState('')
  const [expiry, setExpiry] = useState('')
  const [memberOnly, setMemberOnly] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState(null)
  const [success, setSuccess] = useState(false)

  function reset() {
    setCode('')
    setDiscountType('percent')
    setValue('')
    setEventId('')
    setCap('')
    setExpiry('')
    setMemberOnly(false)
  }

  async function handleSubmit(e) {
    e.preventDefault()
    setError(null)
    setSuccess(false)

    const trimmed = code.trim()
    if (!trimmed) {
      setError('Enter a code.')
      return
    }
    const numValue = Number(value)
    if (!Number.isFinite(numValue) || numValue < 0) {
      setError('Enter a valid discount amount.')
      return
    }
    if (discountType === 'percent' && numValue > 100) {
      setError('A percent discount cannot exceed 100.')
      return
    }
    if (discountType === 'fixed' && numValue === 0) {
      setError('A fixed discount must be more than €0.')
      return
    }

    const body = {
      code: trimmed,
      discount_type: discountType,
      // percent → integer percent; fixed → cents (form takes euros).
      discount_value: discountType === 'percent'
        ? Math.round(numValue)
        : Math.round(numValue * 100),
    }
    if (eventId) body.event_id = eventId
    if (cap !== '') {
      const capNum = Math.round(Number(cap))
      if (!Number.isFinite(capNum) || capNum < 1) {
        setError('Usage cap must be at least 1 (or leave it blank).')
        return
      }
      body.max_redemptions = capNum
    }
    if (expiry) {
      // Date-only input → end of that day in the operator's local (Dublin)
      // wall clock, then to a UTC ISO string the API accepts.
      const d = new Date(`${expiry}T23:59:59`)
      if (Number.isNaN(d.getTime())) {
        setError('Invalid expiry date.')
        return
      }
      body.expires_at = d.toISOString()
    }
    if (memberOnly) body.member_only = true

    setSubmitting(true)
    try {
      const res = await fetch('/api/promo-codes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const json = await res.json()
      if (!res.ok || !json.success) throw new Error(json.error || `Create failed (${res.status}).`)
      setSuccess(true)
      reset()
      onCreated?.()
    } catch (err) {
      setError(err.message)
    } finally {
      setSubmitting(false)
    }
  }

  const isPercent = discountType === 'percent'

  return (
    <FormSection title="New code">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-1">
          <Field id="promo-code" label="Code" required hint="Capitals or small letters both work.">
            {(props) => (
              <input
                {...props}
                type="text"
                value={code}
                onChange={(ev) => setCode(ev.target.value.toUpperCase())}
                placeholder="SUMMER25"
                maxLength={64}
                className={`${inputClass} font-mono`}
              />
            )}
          </Field>

          <Field id="promo-type" label="Discount type">
            {(props) => (
              <select
                {...props}
                value={discountType}
                onChange={(ev) => setDiscountType(ev.target.value)}
                className={inputClass}
              >
                <option value="percent">Percent (%)</option>
                <option value="fixed">Fixed (€)</option>
              </select>
            )}
          </Field>

          <Field
            id="promo-value"
            label={isPercent ? 'Discount (%)' : 'Discount (€)'}
            required
            hint={isPercent ? '0 to 100.' : 'Amount off each order, in euros.'}
          >
            {(props) => (
              <input
                {...props}
                type="number"
                value={value}
                onChange={(ev) => setValue(ev.target.value)}
                min={0}
                max={isPercent ? 100 : undefined}
                step={isPercent ? 1 : '0.01'}
                placeholder={isPercent ? '25' : '5.00'}
                className={inputClass}
              />
            )}
          </Field>

          <Field id="promo-event" label="Applies to" hint="Any event means any event at this location.">
            {(props) => (
              <select
                {...props}
                value={eventId}
                onChange={(ev) => setEventId(ev.target.value)}
                className={inputClass}
              >
                <option value="">Any event</option>
                {events.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}{e.race_date ? ` (${e.race_date})` : ''}
                  </option>
                ))}
              </select>
            )}
          </Field>

          <Field id="promo-cap" label="Usage cap" hint="Total redemptions allowed. Blank = unlimited.">
            {(props) => (
              <input
                {...props}
                type="number"
                value={cap}
                onChange={(ev) => setCap(ev.target.value)}
                min={1}
                step={1}
                placeholder="Unlimited"
                className={inputClass}
              />
            )}
          </Field>

          <Field id="promo-expiry" label="Expiry" hint="Blank = never expires.">
            {(props) => (
              <input
                {...props}
                type="date"
                value={expiry}
                onChange={(ev) => setExpiry(ev.target.value)}
                className={inputClass}
              />
            )}
          </Field>
        </div>

        <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-un1t-text md:min-h-0">
          <input
            type="checkbox"
            checked={memberOnly}
            onChange={(ev) => setMemberOnly(ev.target.checked)}
            className="h-5 w-5 shrink-0 accent-un1t-accent"
          />
          Members only
        </label>

        {error && <div role="alert" className={ERROR}>{error}</div>}
        {success && <div role="status" className="rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink">Code created.</div>}

        <Button type="submit" loading={submitting} icon={submitting ? undefined : Plus}>
          {submitting ? 'Creating…' : 'Create code'}
        </Button>
      </form>
    </FormSection>
  )
}
