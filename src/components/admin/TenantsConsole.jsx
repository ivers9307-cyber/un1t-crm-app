'use client'

// INTEG-D2 — /admin/tenants roster: stat tiles + one row per
// organization. Read-only (the wallet-adjust write lives on the
// drill-in). Rendered by src/app/admin/tenants/page.js with the
// getTenantsRoster() payload as props.

import Link from 'next/link'
import { useState } from 'react'
import { Button, Modal, Stat, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import RecordTable from '@/components/requests/RecordTable'
import { TEXT_LINK } from '@/components/field-classes'
import { NOT_KNOWN } from '@/components/money/answers'
import { euro, num, healthCellState } from '@/components/admin/tenants-format'
import { SMALL, Section } from './parts'

// SUPPORT-ACCESS — per-row "View into ↗" which asks for a mode. Opens a
// support session against the org in the chosen mode, then lands the
// master on that tenant's /portfolio. Read-only is server-enforced at the
// proxy; act-on-behalf allows scoped writes.
function SupportAccessCell({ org }) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function start(mode) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/support-session/start', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ organization_id: org.id, mode }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok || !json?.success) {
        setError(json?.error || 'Failed to start')
        setBusy(false)
        return
      }
      // Hard navigation so every server component re-resolves getCurrentUser
      // with the new support + impersonation cookies.
      window.location.assign(json.data?.landing || '/portfolio')
    } catch {
      setError(NOT_KNOWN)
      setBusy(false)
    }
  }

  return (
    <>
      <Button type="button" variant="secondary" size="sm" className={SMALL} onClick={() => { setError(null); setOpen(true) }}>View into</Button>
      {open && (
        <Modal open size="sm" title={`View into ${org.name}`} dismissable={!busy} onClose={() => setOpen(false)}>
          <div className="space-y-3">
            {error && <NoteStrip>{error}</NoteStrip>}
            <Button type="button" variant="secondary" fullWidth disabled={busy} onClick={() => start('read_only')}>Read-only</Button>
            <p className="text-sm text-un1t-subtle">Look around. Nothing can be changed.</p>
            <Button type="button" variant="secondary" fullWidth disabled={busy} onClick={() => start('act_on_behalf')}>Act on behalf</Button>
            <p className="text-sm text-un1t-subtle">Changes you make are real and affect this organisation straight away.</p>
          </div>
        </Modal>
      )}
    </>
  )
}

function HealthCell({ health }) {
  // HUBREAD.1 — a null count is a read that failed: "unknown", never OK.
  const { ok, unknown, attentionCount, staleHeartbeatCount } = healthCellState(health)
  if (ok) return <Tag tone="mint">OK</Tag>
  return (
    <span className="inline-flex flex-wrap gap-1">
      {unknown.length > 0 && <Tag tone="apricot">{`${unknown.join(' + ')} unknown`}</Tag>}
      {attentionCount > 0 && <Tag tone="apricot">{`${attentionCount} connection${attentionCount === 1 ? '' : 's'} to check`}</Tag>}
      {staleHeartbeatCount > 0 && <Tag tone="rose">{`${staleHeartbeatCount} job${staleHeartbeatCount === 1 ? '' : 's'} stopped`}</Tag>}
    </span>
  )
}

function fmtWhen(iso) {
  if (!iso) return '—'
  try {
    return new Date(iso).toLocaleString('en-IE', { dateStyle: 'medium', timeStyle: 'short' })
  } catch {
    return iso
  }
}

// SUPPORT-ACCESS — recent support-session audit panel (master-only data).
function SupportSessionsPanel({ sessions }) {
  if (!sessions || sessions.length === 0) return null
  return (
    <Section title="Recent support sessions" hint="Each time a master viewed into an organisation, in which mode, and when it ended.">
      <RecordTable
        rows={sessions}
        rowKey={(s) => s.id ?? `${s.startedAt}-${s.organizationName}`}
        columns={[
          { key: 'tenant', header: 'Organisation', lead: true, render: (s) => s.organizationName || null },
          { key: 'master', header: 'Master', render: (s) => s.masterName || null },
          { key: 'mode', header: 'Mode', render: (s) => (s.mode === 'act_on_behalf' ? <Tag tone="apricot">Act on behalf</Tag> : <Tag>Read-only</Tag>) },
          { key: 'started', header: 'Started', render: (s) => fmtWhen(s.startedAt) },
          { key: 'ended', header: 'Ended', render: (s) => (s.active ? <Tag tone="mint">Still open</Tag> : `${fmtWhen(s.endedAt)}${s.autoClosed ? ' (on its own)' : ''}`) },
        ]}
      />
    </Section>
  )
}

export default function TenantsConsole({ roster, supportSessions = [] }) {
  const { stats, orgs } = roster

  const columns = [
    {
      key: 'name',
      header: 'Organisation',
      lead: true,
      render: (org) => (
        <span className="flex flex-wrap items-center gap-2">
          <Link href={`/admin/tenants/${org.id}`} className={`inline-flex min-h-[44px] items-center md:min-h-0 ${TEXT_LINK}`}>{org.name}</Link>
          {org.active === false && <Tag>Suspended</Tag>}
        </span>
      ),
    },
    { key: 'locations', header: 'Locations', align: 'right', render: (org) => num(org.locationsCount) },
    { key: 'plan', header: 'Plan', render: (org) => org.planSummary || null },
    {
      key: 'wallet',
      header: 'Wallet',
      align: 'right',
      render: (org) => (org.walletBalanceCents == null
        ? null
        : <span className={Number(org.walletBalanceCents) < 0 ? 'font-semibold text-un1t-danger' : undefined}>{euro(org.walletBalanceCents)}</span>),
    },
    {
      key: 'usage',
      header: 'Used this month',
      render: (org) => (
        <span className="text-un1t-subtle">
          <span className="block whitespace-nowrap">{num(org.usage?.wa_template_send)} WhatsApp</span>
          <span className="block whitespace-nowrap">{num(org.usage?.email_send)} email</span>
          <span className="block whitespace-nowrap">{num(org.usage?.ai_message)} AI</span>
        </span>
      ),
    },
    { key: 'health', header: 'Health', render: (org) => <HealthCell health={org.health} /> },
    { key: 'support', header: <span className="sr-only">Support</span>, bare: true, align: 'right', render: (org) => <SupportAccessCell org={org} /> },
  ]

  return (
    <div className="space-y-10">
      <div className="grid grid-cols-2 gap-6 md:grid-cols-4">
        <Stat label="A month from plans" value={euro(stats.mrrCents)} />
        <Stat label="Trials" value={num(stats.trials?.count || 0)} hint={stats.trials?.live ? undefined : 'Trials are not switched on yet'} />
        <Stat label="Owing" value={num(stats.pastDueCount)} hint="Locations with a wallet below zero" />
        <Stat label="Topped up this month" value={euro(stats.topupsMtdCents)} />
      </div>

      {orgs.length === 0
        ? <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">No organisations yet.</p>
        : <RecordTable columns={columns} rows={orgs} rowKey={(o) => o.id} />}

      <SupportSessionsPanel sessions={supportSessions} />
    </div>
  )
}
