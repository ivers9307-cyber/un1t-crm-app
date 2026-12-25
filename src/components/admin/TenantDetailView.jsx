'use client'

// INTEG-D2 — /admin/tenants/[orgId] drill-in. Rendered by the RSC page
// with the getTenantDetail() payload as props.
//
// Per-location blocks: pinned plan + version price, wallet balance +
// period + last-50 ledger (kind-labelled chips), MTD meters vs
// allowance,
// integrations summary (hub-derived) and stale tenant heartbeats.
//
// The ONE write on the whole console lives here: "Adjust wallet"
// (master-only goodwill credit/debit) → POST
// /api/admin/tenants/wallet-adjust → wallet_apply kind='adjustment'.
// On success the returned balance is applied locally and the RSC data
// refreshed.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button, Field, Modal, PageHeader, Stat, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import FormSection from '@/components/FormSection'
import RecordTable from '@/components/requests/RecordTable'
import { ON_CARD, SwitchRow } from '@/components/staff-form/parts'
import { changeProblem } from '@/components/money/answers'
import {
  euro, euroSigned, num, shortDate, shortDateTime,
  LEDGER_KINDS, STATUS_TONES,
} from '@/components/admin/tenants-format'
import { BackLink, FULL, SMALL } from './parts'

const MAX_ADJUST_EUR = 10000
const LABEL = 'font-semibold text-un1t-text'

// Shared error extractor for the plan-assignment fetches (structured
// { success, error, issues } shape).
function errFromJson(json, res) {
  const detail = (json?.issues || []).map((i) => `${i.path}: ${i.message}`).join('; ')
  return detail || json?.error || `Request failed (${res?.status ?? '?'})`
}

async function postPlan(orgId, body) {
  const res = await fetch(`/api/admin/tenants/${orgId}/plans`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!json.success) throw new Error(errFromJson(json, res))
  return json.data
}

async function deletePlan(orgId, body) {
  const res = await fetch(`/api/admin/tenants/${orgId}/plans`, {
    method: 'DELETE',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => ({}))
  if (!json.success) throw new Error(errFromJson(json, res))
  return json.data
}

function MeterRow({ label, used, allowance }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1 text-sm">
      <span className="text-un1t-subtle">{label}</span>
      <span className="font-medium tabular-nums text-un1t-text">
        {num(used)}
        {allowance != null && <span className="font-normal text-un1t-subtle"> of {num(allowance)}</span>}
      </span>
    </div>
  )
}

const LEDGER_COLUMNS = [
  { key: 'created_at', header: 'When', lead: true, render: (t) => <span className="whitespace-nowrap">{shortDateTime(t.created_at)}</span> },
  { key: 'kind', header: 'Kind', render: (t) => <Tag tone={LEDGER_KINDS[t.kind]?.tone}>{LEDGER_KINDS[t.kind]?.label || t.kind}</Tag> },
  { key: 'amount', header: 'Amount', align: 'right', render: (t) => (
    <span className={Number(t.amount_cents) < 0 ? 'text-un1t-danger' : undefined}>{euroSigned(t.amount_cents)}</span>
  ) },
  { key: 'balance', header: 'Balance', align: 'right', render: (t) => euro(t.balance_after_cents) },
  { key: 'note', header: 'Note', render: (t) => t.note || (t.meter ? `${t.meter}${t.qty != null ? ` ×${num(t.qty)}` : ''}` : null) },
]

function AdjustWalletModal({ location, onClose, onApplied }) {
  const [direction, setDirection] = useState('credit')
  const [amount, setAmount] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const parsed = Number.parseFloat(String(amount).replace(',', '.'))
  const amountValid = Number.isFinite(parsed) && parsed > 0 && parsed <= MAX_ADJUST_EUR
  const noteValid = note.trim().length >= 5
  const canSubmit = amountValid && noteValid && !busy

  async function submit() {
    if (!canSubmit) return
    setBusy(true)
    setError(null)
    const amountCents = Math.round(parsed * 100) * (direction === 'debit' ? -1 : 1)
    try {
      const res = await fetch('/api/admin/tenants/wallet-adjust', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ locationId: location.id, amountCents, note: note.trim() }),
      })
      const json = await res.json().catch(() => ({}))
      if (!json.success) {
        const detail = (json.issues || []).map((i) => `${i.path}: ${i.message}`).join('; ')
        throw new Error(detail || json.error || `Request failed (${res.status})`)
      }
      onApplied(location.id, json.data.balanceCents)
    } catch (e) {
      setError(changeProblem(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`Adjust ${location.name}'s wallet`}
      dismissable={!busy}
      dismissOnBackdrop={false}
      size="sm"
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" onClick={submit} loading={busy} disabled={!canSubmit}>
            {direction === 'credit' ? 'Apply credit' : 'Apply debit'}
          </Button>
        </>
      )}
    >
      <p className="mb-4 text-sm text-un1t-subtle">
        For goodwill credit or a correction. It is kept in the wallet&apos;s history under your name and cannot be edited
        afterwards. Top-ups and usage add themselves.
      </p>

      <div className="space-y-4">
        <Field id="adjust-direction" label="Direction">
          {(props) => (
            <select {...props} className={FULL} value={direction} onChange={(e) => setDirection(e.target.value)}>
              <option value="credit">Credit (add funds)</option>
              <option value="debit">Debit (remove funds)</option>
            </select>
          )}
        </Field>
        <Field
          id="adjust-amount"
          label="Amount (EUR)"
          required
          hint={`Up to €${MAX_ADJUST_EUR.toLocaleString('en-IE')} per adjustment.`}
          error={amount !== '' && !amountValid ? 'Enter an amount between €0.01 and €10,000.' : undefined}
        >
          {(props) => (
            <input
              {...props}
              className={FULL}
              type="number"
              min="0.01"
              max={MAX_ADJUST_EUR}
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="25.00"
            />
          )}
        </Field>
        <Field
          id="adjust-note"
          label="Note"
          required
          hint="Why you are making it. It shows in the wallet's history."
          error={note !== '' && !noteValid ? 'At least 5 characters.' : undefined}
        >
          {(props) => (
            <textarea
              {...props}
              className={FULL}
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Goodwill credit — WhatsApp outage on 14 Jul"
            />
          )}
        </Field>
        {error && <NoteStrip>{error}</NoteStrip>}
      </div>
    </Modal>
  )
}

// Assign / change the TIER pinned to a location. Picks a tier from the
// active catalogue (defaulting the version to the plan's current active
// version, price shown) and POSTs the pin. The consequence is stated
// plainly: pinning a tier turns billing ON for this location.
function AssignPlanModal({ orgId, location, catalogue, onClose, onDone }) {
  const tiers = catalogue?.tiers || []
  const current = location.plan // active tier or null
  const [planId, setPlanId] = useState(current?.planId || tiers[0]?.planId || '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  const selected = tiers.find((t) => t.planId === planId) || null
  const isChange = Boolean(current)
  const isSameAsCurrent = current && selected && current.planId === selected.planId
  const canSubmit = Boolean(selected) && !busy

  async function submit() {
    if (!canSubmit) return
    setBusy(true)
    setError(null)
    try {
      await postPlan(orgId, {
        location_id: location.id,
        plan_id: selected.planId,
        plan_version_id: selected.version.id,
        kind: 'tier',
      })
      onDone()
    } catch (e) {
      setError(changeProblem(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={`${isChange ? 'Change' : 'Assign'} ${location.name}'s plan`}
      dismissable={!busy}
      size="sm"
      footer={(
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
          <Button type="button" onClick={submit} loading={busy} disabled={!canSubmit || isSameAsCurrent}>
            {isChange ? 'Change tier' : 'Assign and start'}
          </Button>
        </>
      )}
    >
      <p className="mb-4 text-sm text-un1t-text">
        A tier <strong>turns on billing, the wallet and usage limits for this location</strong>. Its messages start counting
        against what the plan includes. Other locations are not affected.
      </p>

      {tiers.length === 0 ? (
        <p className="text-sm text-un1t-subtle">There are no active tiers. Make one in Plans and pricing first.</p>
      ) : (
        <div className="space-y-4">
          <Field id="assign-tier" label="Tier">
            {(props) => (
              <select {...props} className={FULL} value={planId} onChange={(e) => setPlanId(e.target.value)}>
                {tiers.map((t) => (
                  <option key={t.planId} value={t.planId}>
                    {t.name}, {euro(t.version.priceCents)} a month
                  </option>
                ))}
              </select>
            )}
          </Field>
          {selected && (
            <div className="text-sm text-un1t-subtle">
              <p>The price from {shortDate(selected.version.effectiveFrom)}, which is the current one.</p>
              {isSameAsCurrent && <p className="mt-1 text-tone-apricot-ink">This location is already on this tier.</p>}
            </div>
          )}
          {error && <NoteStrip>{error}</NoteStrip>}
        </div>
      )}
    </Modal>
  )
}

function LocationBlock({ loc, orgId, catalogue, onAdjust, onChanged }) {
  const usage = loc.usage || {}
  const allowances = loc.allowances || null
  const [assigning, setAssigning] = useState(false)
  const [busyAction, setBusyAction] = useState(null) // 'unassign' | addon planId | null
  const [actionError, setActionError] = useState(null)

  const activeAddonIds = new Set((loc.addons || []).map((a) => a.planId))

  async function runAction(key, fn) {
    setBusyAction(key)
    setActionError(null)
    try {
      await fn()
      onChanged()
    } catch (e) {
      setActionError(changeProblem(e))
    } finally {
      setBusyAction(null)
    }
  }

  function unassignTier() {
    if (!loc.plan) return
    runAction('unassign', () =>
      deletePlan(orgId, { location_id: loc.id, plan_version_id: loc.plan.planVersionId }))
  }

  function toggleAddon(addon) {
    const active = activeAddonIds.has(addon.planId)
    const activePin = (loc.addons || []).find((a) => a.planId === addon.planId)
    runAction(addon.planId, () =>
      active
        ? deletePlan(orgId, { location_id: loc.id, plan_version_id: activePin.planVersionId })
        : postPlan(orgId, {
            location_id: loc.id,
            plan_id: addon.planId,
            plan_version_id: addon.version.id,
            kind: 'addon',
          }))
  }

  const integrations = loc.integrations
  return (
    <FormSection
      title={<span className="inline-flex flex-wrap items-center gap-2">{loc.name}{loc.active === false && <Tag>Not active</Tag>}</span>}
      action={<Button type="button" variant="secondary" size="sm" className={ON_CARD} onClick={() => onAdjust(loc)}>Adjust wallet</Button>}
    >
      <div className="grid gap-x-10 gap-y-6 md:grid-cols-3">
        <div className="space-y-2 text-sm">
          <h3 className={LABEL}>Plan</h3>
          {loc.plan ? (
            <p className="text-un1t-text">
              <span className="block font-semibold">{loc.plan.name}, {euro(loc.plan.priceCents)} a month</span>
              <span className="block text-un1t-subtle">The price from {shortDate(loc.plan.effectiveFrom)}. Billing is on.</span>
            </p>
          ) : (
            <p className="text-un1t-text">
              <span className="block font-semibold">No plan</span>
              <span className="block text-un1t-subtle">No billing, wallet or usage limits.</span>
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="secondary" size="sm" className={ON_CARD} onClick={() => setAssigning(true)}>
              {loc.plan ? 'Change plan' : 'Assign plan'}
            </Button>
            {loc.plan && (
              <Button type="button" variant="ghost" size="sm" className={SMALL} loading={busyAction === 'unassign'} disabled={busyAction != null} onClick={unassignTier}>Set dormant</Button>
            )}
          </div>
        </div>

        <div className="text-sm">
          <h3 className={`mb-2 ${LABEL}`}>Wallet</h3>
          {loc.wallet
            ? <Stat label={`Since ${loc.wallet.periodStart ? shortDate(loc.wallet.periodStart) : 'it was opened'}`} value={euro(loc.wallet.balanceCents)} danger={Number(loc.wallet.balanceCents) < 0} />
            : <p className="text-un1t-subtle">No wallet yet. One opens with the first top-up or charge.</p>}
        </div>

        <div>
          <h3 className={`mb-1 ${LABEL}`}>Used this month</h3>
          <MeterRow label="WhatsApp templates" used={usage.wa_template_send} allowance={allowances?.wa_template_send} />
          <MeterRow label="Emails" used={usage.email_send} allowance={allowances?.email_send} />
          <MeterRow label="AI messages" used={usage.ai_message} allowance={allowances?.ai_message} />
        </div>
      </div>

      {catalogue?.addons?.length > 0 && (
        <div>
          <h3 className={LABEL}>Add-ons</h3>
          <div className="md:max-w-md">
            {catalogue.addons.map((addon) => (
              <SwitchRow
                key={addon.planId}
                label={addon.name}
                hint={`${euro(addon.version.priceCents)} a month`}
                checked={activeAddonIds.has(addon.planId)}
                disabled={busyAction != null}
                onChange={() => toggleAddon(addon)}
              />
            ))}
          </div>
        </div>
      )}
      {actionError && <NoteStrip>{actionError}</NoteStrip>}

      <div className="grid gap-x-10 gap-y-6 text-sm md:grid-cols-2">
        <div>
          <h3 className={`mb-2 ${LABEL}`}>Connections</h3>
          {integrations?.unreadable ? (
            <p className="text-tone-apricot-ink">Could not load integrations just now. Reload to try again.</p>
          ) : integrations?.connections?.length ? (
            <div className="flex flex-wrap gap-1.5">
              {integrations.connections.map((c) => (
                <Tag key={c.key} tone={STATUS_TONES[c.status]}>
                  {`${c.label}, ${c.status === 'unknown' ? 'could not load' : c.status.replaceAll('_', ' ')}`}
                </Tag>
              ))}
            </div>
          ) : (
            <p className="text-un1t-subtle">None set up.</p>
          )}
          {integrations?.attention?.length > 0 && (
            <ul className="mt-2 space-y-1">
              {integrations.attention.map((a, i) => (
                <li key={`${a.cardKey}-${i}`} className="text-tone-apricot-ink">{a.label}: {a.message}</li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className={`mb-2 ${LABEL}`}>Background jobs</h3>
          {loc.staleHeartbeats?.length ? (
            <div className="flex flex-wrap gap-1.5">
              {loc.staleHeartbeats.map((h) => <Tag key={h.name} tone="rose">{`${h.name}, stopped`}</Tag>)}
            </div>
          ) : (
            <p className="text-un1t-subtle">None have stopped.</p>
          )}
        </div>
      </div>

      <div>
        <h3 className={`mb-2 ${LABEL}`}>Wallet history, last 50</h3>
        {loc.ledger?.length
          ? <RecordTable columns={LEDGER_COLUMNS} rows={loc.ledger} rowKey={(t) => t.id ?? `${t.created_at}-${t.balance_after_cents}`} />
          : <p className="text-sm text-un1t-subtle">Nothing yet.</p>}
      </div>

      {assigning && (
        <AssignPlanModal
          orgId={orgId}
          location={loc}
          catalogue={catalogue}
          onClose={() => setAssigning(false)}
          onDone={() => { setAssigning(false); onChanged() }}
        />
      )}
    </FormSection>
  )
}

export default function TenantDetailView({ detail }) {
  const router = useRouter()
  const [adjusting, setAdjusting] = useState(null) // location or null
  const [balanceOverrides, setBalanceOverrides] = useState({})

  const { org } = detail
  const catalogue = detail.catalogue || { tiers: [], addons: [] }
  const locations = detail.locations.map((loc) => (
    balanceOverrides[loc.id] != null
      ? { ...loc, wallet: { ...(loc.wallet || {}), balanceCents: balanceOverrides[loc.id] } }
      : loc
  ))

  function handleApplied(locationId, balanceCents) {
    setBalanceOverrides((prev) => ({ ...prev, [locationId]: balanceCents }))
    setAdjusting(null)
    router.refresh() // pull the fresh ledger row into the RSC payload
  }

  // Re-grade the drill-in after a plan pin/unpin so the pin, MRR-relevant
  // price and allowances reflect immediately.
  function handlePlanChanged() {
    router.refresh()
  }

  return (
    <div>
      <BackLink href="/admin/tenants">Tenants</BackLink>
      <PageHeader
        title={<span className="inline-flex flex-wrap items-center gap-2">{org.name}{org.active === false && <Tag>Suspended</Tag>}</span>}
        context={`Joined ${shortDate(org.createdAt)}, ${num(org.locationsCount)} location${org.locationsCount === 1 ? '' : 's'}. Short name: ${org.slug}`}
      />

      {locations.length === 0 && <p className="text-sm text-un1t-subtle">No locations in this organisation yet.</p>}
      <div className="space-y-5">
        {locations.map((loc) => (
          <LocationBlock
            key={loc.id}
            loc={loc}
            orgId={org.id}
            catalogue={catalogue}
            onAdjust={setAdjusting}
            onChanged={handlePlanChanged}
          />
        ))}
      </div>

      {adjusting && (
        <AdjustWalletModal
          location={adjusting}
          onClose={() => setAdjusting(null)}
          onApplied={handleApplied}
        />
      )}
    </div>
  )
}
