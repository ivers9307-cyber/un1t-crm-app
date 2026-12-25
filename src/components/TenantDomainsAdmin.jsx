'use client'

// /admin/tenant-domains manager (SAAS-8). Add / toggle / delete rows
// in tenant_domains. W1.L1 (mig 716): a source='platform' row (the
// org's automatic <slug>.repset.ie) can be toggled but not deleted. The "mode" select covers the two brand shapes
// operators actually need — the marketing defaults (brand {}) and a
// locked-down payment-style config; anything bespoke is a row edit
// via the API (the brand column is validated jsonb, not a UI form).

import { useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Button, Field, Tag } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import FormSection from '@/components/FormSection'
import RecordTable from '@/components/requests/RecordTable'
import { FULL, SMALL, Section } from '@/components/admin/parts'
import { NOT_KNOWN } from '@/components/money/answers'
import { useAsk } from '@/components/use-ask'

const MODES = [
  {
    value: 'marketing',
    label: 'Marketing site: any other page goes to the welcome page',
    brand: undefined, // omit — the row's {} default is exactly this
  },
  {
    value: 'locked',
    label: 'Locked: nothing opens until its pages are allowed',
    brand: { rootHandler: 'reject', fallbackHandler: 'reject', allowedPaths: [] },
  },
]

function modeSummary(brand) {
  const cfg = brand && typeof brand === 'object' ? brand : {}
  if (!Object.keys(cfg).length) return 'Marketing site'
  const root = cfg.rootHandler || 'rewrite'
  const fallback = cfg.fallbackHandler || 'rewrite'
  return `Home page: ${root}. Other pages: ${fallback}`
}

export default function TenantDomainsAdmin({ initialDomains, organizations, locations = [], legacyDomains = [] }) {
  const [rows, setRows] = useState(initialDomains)
  const [error, setError] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [ask, askDialog] = useAsk()

  const orgName = (row) =>
    row.organizations?.name
    || organizations.find((o) => o.id === row.organization_id)?.name
    || row.organization_id

  // "Whole organisation" when unscoped; the studio name otherwise (from the GET
  // embed, or the preloaded locations list for a just-created row).
  const locName = (row) =>
    !row.location_id
      ? 'Whole organisation'
      : row.locations?.name
        || locations.find((l) => l.id === row.location_id)?.name
        || row.location_id

  async function call(url, options) {
    setError(null)
    try {
      const res = await fetch(url, {
        headers: { 'content-type': 'application/json' },
        ...options,
      })
      const json = await res.json()
      if (!json.success) {
        setError(json.error || 'Request failed')
        return null
      }
      return json.data
    } catch {
      setError(NOT_KNOWN)
      return null
    }
  }

  async function add({ hostname, organizationId, locationId, mode }) {
    const brand = MODES.find((m) => m.value === mode)?.brand
    const data = await call('/api/admin/tenant-domains', {
      method: 'POST',
      body: JSON.stringify({
        hostname,
        organization_id: organizationId,
        ...(locationId ? { location_id: locationId } : {}),
        ...(brand ? { brand } : {}),
      }),
    })
    if (!data) return false
    setRows((rs) => [...rs, data].sort((a, b) => a.hostname.localeCompare(b.hostname)))
    return true
  }

  async function toggle(row) {
    setBusyId(row.id)
    const data = await call(`/api/admin/tenant-domains/${row.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: !row.active }),
    })
    setBusyId(null)
    if (data) setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, ...data } : r)))
  }

  async function remove(row) {
    if (!(await ask({
      title: `Remove ${row.hostname}?`,
      body: 'Anyone who opens it will get the CRM sign-in page instead.',
      confirmLabel: 'Remove domain',
      danger: true,
    }))) return
    setBusyId(row.id)
    const data = await call(`/api/admin/tenant-domains/${row.id}`, { method: 'DELETE' })
    setBusyId(null)
    if (data) setRows((rs) => rs.filter((r) => r.id !== row.id))
  }

  const platformTag = (
    <Tag title="Made with the organisation. It can be turned off, not edited or deleted.">platform</Tag>
  )

  return (
    <div className="space-y-10">
      {error && <NoteStrip onDismiss={() => setError(null)}>{error}</NoteStrip>}

      <AddForm organizations={organizations} locations={locations} onAdd={add} />

      <Section title="Domains">
        {rows.length === 0 ? (
          <p className="border-y border-un1t-border py-4 text-sm text-un1t-subtle">No domains added yet.</p>
        ) : (
          <RecordTable
            rows={rows}
            rowKey={(r) => r.id}
            columns={[
              { key: 'host', header: 'Domain', lead: true, render: (r) => <span className="flex flex-wrap items-center gap-2"><span className="break-all font-medium">{r.hostname}</span>{r.source === 'platform' && platformTag}</span> },
              { key: 'org', header: 'Organisation', render: orgName },
              { key: 'loc', header: 'Location', render: locName },
              { key: 'mode', header: 'Opens', render: (r) => modeSummary(r.brand) },
              { key: 'status', header: 'Status', render: (r) => <Tag tone={r.active ? 'mint' : 'neutral'}>{r.active ? 'On' : 'Off'}</Tag> },
              {
                key: 'do',
                header: <span className="sr-only">Actions</span>,
                bare: true,
                align: 'right',
                render: (r) => (
                  <span className="inline-flex gap-2">
                    <Button type="button" variant="secondary" size="sm" className={SMALL} loading={busyId === r.id} onClick={() => toggle(r)}>
                      {r.active ? 'Disable' : 'Enable'}
                    </Button>
                    {/* W1.L1: the platform row lives and dies with the org —
                        the API answers 409 to DELETE, so don't offer it.
                        Enable/Disable stays: active is the hostname kill
                        switch the suspend route leaves to this screen. */}
                    {r.source !== 'platform' && (
                      <Button type="button" variant="ghost" size="sm" icon={Trash2} className={`${SMALL} max-md:w-11`} disabled={busyId === r.id} onClick={() => remove(r)} aria-label={`Delete ${r.hostname}`} />
                    )}
                  </span>
                ),
              },
            ]}
          />
        )}
      </Section>

      {/* Legacy in-code hostnames — READ-ONLY. Pulled from the BRANDS
          registry (+ CRM default) so the operator sees the full domain
          picture; these are never writable via the API (mig 415 forbids
          seeding them). */}
      {legacyDomains.length > 0 && (
        <Section title="Built in" hint="These are set in the code and cannot be changed here.">
          <RecordTable
            rows={legacyDomains}
            rowKey={(d) => d.key}
            columns={[
              { key: 'host', header: 'Domain', lead: true, render: (d) => <span className="break-all">{[d.hostname, ...(d.extraHostnames || [])].join(', ')}</span> },
              { key: 'label', header: 'For', render: (d) => d.label },
              { key: 'what', header: 'Opens', render: (d) => d.description || null },
            ]}
          />
        </Section>
      )}
      {askDialog}
    </div>
  )
}

function AddForm({ organizations, locations, onAdd }) {
  const [hostname, setHostname] = useState('')
  const [organizationId, setOrganizationId] = useState(organizations[0]?.id || '')
  const [locationId, setLocationId] = useState('') // '' = whole organisation
  const [mode, setMode] = useState('marketing')
  const [saving, setSaving] = useState(false)

  // The picked org's studios (empty '' option = whole organisation).
  const orgLocations = locations.filter((l) => l.organization_id === organizationId)

  function onOrgChange(id) {
    setOrganizationId(id)
    setLocationId('') // org changed → its locations differ; reset to whole-org
  }

  async function submit(e) {
    e.preventDefault()
    if (!hostname.trim() || !organizationId || saving) return
    setSaving(true)
    const ok = await onAdd({
      hostname: hostname.trim(),
      organizationId,
      locationId: locationId || null,
      mode,
    })
    setSaving(false)
    if (ok) { setHostname(''); setLocationId('') }
  }

  return (
    <form onSubmit={submit}>
      <FormSection title="Add a domain" hint="Point the domain at this platform first. Once added, it works within about 5 minutes.">
      <div className="grid gap-4 sm:grid-cols-2">
      <Field id="td-hostname" label="Hostname">
        {(props) => (
          <input
            {...props}
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            placeholder="members.acmegym.ie"
            className={FULL}
          />
        )}
      </Field>
      <Field id="td-org" label="Organisation">
        {(props) => (
          <select
            {...props}
            value={organizationId}
            onChange={(e) => onOrgChange(e.target.value)}
            className={FULL}
          >
            {organizations.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        )}
      </Field>
      <Field id="td-location" label="Location (optional)">
        {(props) => (
          <select
            {...props}
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className={FULL}
          >
            <option value="">Whole organisation</option>
            {orgLocations.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </select>
        )}
      </Field>
      <Field id="td-mode" label="Mode">
        {(props) => (
          <select
            {...props}
            value={mode}
            onChange={(e) => setMode(e.target.value)}
            className={FULL}
          >
            {MODES.map((m) => (
              <option key={m.value} value={m.value}>{m.label}</option>
            ))}
          </select>
        )}
      </Field>
      </div>
      <Button type="submit" icon={Plus} loading={saving} disabled={!hostname.trim() || !organizationId}>Add domain</Button>
      </FormSection>
    </form>
  )
}
