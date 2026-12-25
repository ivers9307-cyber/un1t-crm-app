'use client'

// The Xero connection card, hosted in the Integrations hub's Manage drawer
// (/settings/integrations-hub?manage=xero&location=<id>, INTEGONE.1; it was
// on the retired per-location Integrations tab). Shows the current
// connection state and offers a Connect / Disconnect / Reconnect
// action depending on the row's state. Also captures the per-org
// Xero "Email to Bills" address so the document → draft bill
// auto-forward has somewhere to send to.

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Plug, RefreshCw, Unlink } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { useAsk } from '@/components/use-ask'
import { Box, ErrorNote, Group, noAnswer, SavedNote, TOUCH } from './integrations/parts'

function fmt(d) {
  if (!d) return '—'
  return new Date(d).toLocaleString()
}

// "5 min ago" / "2 hours ago" — short, friendly. Falls back to
// fmt() for anything older than a day so the operator gets the
// real timestamp instead of "23 hours ago" round-down ambiguity.
function fmtRelative(d) {
  if (!d) return 'Never synced'
  const t = new Date(d).getTime()
  if (!Number.isFinite(t)) return 'Never synced'
  const diffMs = Date.now() - t
  if (diffMs < 60_000) return 'just now'
  const mins = Math.floor(diffMs / 60_000)
  if (mins < 60) return `${mins} min ago`
  const hrs = Math.floor(diffMs / 3_600_000)
  if (hrs < 24) return `${hrs} hour${hrs === 1 ? '' : 's'} ago`
  return fmt(d)
}

// `returnTo` (optional, INTEGONE.1): an internal path the OAuth callback
// bounces back to (the Integrations hub's drawer passes its own URL, so the
// connect lands back on the hub with the Xero drawer open). The connect route
// and callback validate it against the return-to allowlist
// (src/lib/xero/return-to.js); omitted, the callback's default applies.
export default function XeroLocationCard({ location, connection, returnTo = null }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  // XERO-API.1 — chart-of-accounts + contacts cache sync state.
  // Per-button busy flag so the user can fire both back-to-back
  // without one button getting wedged in a "Saving…" state.
  const [syncingAccounts, setSyncingAccounts] = useState(false)
  const [syncingContacts, setSyncingContacts] = useState(false)
  const [accountsResult, setAccountsResult] = useState(null) // {count, deleted} or {error}
  const [contactsResult, setContactsResult] = useState(null)

  const onConnect = () => {
    const q = new URLSearchParams({ location_id: location.id })
    if (returnTo) q.set('return_to', returnTo)
    window.location.href = `/api/xero/connect?${q.toString()}`
  }

  const onDisconnect = async () => {
    if (!(await ask({
      title: `Disconnect Xero from ${location.name}?`,
      body: 'Future invoice pushes will fail until you reconnect.',
      confirmLabel: 'Disconnect Xero',
      danger: true,
    }))) return
    setBusy(true); setError(null)
    try {
      const res = await fetch('/api/xero/disconnect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: location.id }),
      }).catch(noAnswer('No answer came back, so it is not known whether Xero was disconnected. Reload the page to check.'))
      const j = await res.json()
      if (!j.success) setError(j.error || 'Disconnect failed')
      router.refresh()
    } catch (e) {
      setError(e.message || 'Disconnect failed')
    } finally {
      setBusy(false)
    }
  }

  // XERO-API.1 — sync helpers. The API routes return the counts so
  // the user gets immediate feedback ("Synced 142 accounts, removed
  // 3 archived"). router.refresh() then re-fetches the connection
  // row so the timestamp + error fields re-flow into props.
  const onSyncAccounts = async () => {
    setSyncingAccounts(true)
    setAccountsResult(null)
    try {
      const res = await fetch(`/api/locations/${location.id}/xero/sync-accounts`, {
        method: 'POST',
      }).catch(noAnswer('No answer came back, so it is not known whether the refresh finished. Reload the page to check.'))
      const j = await res.json()
      if (!j.success) {
        setAccountsResult({ error: j.error || 'Sync failed' })
        return
      }
      setAccountsResult({ count: j.syncedCount, deleted: j.deletedCount })
      router.refresh()
    } catch (e) {
      setAccountsResult({ error: e.message || 'Network error' })
    } finally {
      setSyncingAccounts(false)
    }
  }

  const onSyncContacts = async () => {
    setSyncingContacts(true)
    setContactsResult(null)
    try {
      const res = await fetch(`/api/locations/${location.id}/xero/sync-contacts`, {
        method: 'POST',
      }).catch(noAnswer('No answer came back, so it is not known whether the refresh finished. Reload the page to check.'))
      const j = await res.json()
      if (!j.success) {
        setContactsResult({ error: j.error || 'Sync failed' })
        return
      }
      setContactsResult({ count: j.syncedCount, deleted: j.deletedCount, pages: j.pages })
      router.refresh()
    } catch (e) {
      setContactsResult({ error: e.message || 'Network error' })
    } finally {
      setSyncingContacts(false)
    }
  }

  // XERO-ONE-ORG.1 — one location, one Xero organisation. The OAuth callback
  // has to store SOME org before anyone can see what it picked, so this is how
  // a wrong binding gets corrected: the stored token already grants every org
  // the login authorised, so switching needs no new consent.
  const [orgs, setOrgs] = useState(null)
  const [orgBusy, setOrgBusy] = useState(false)
  const [orgError, setOrgError] = useState(null)

  const loadOrgs = async () => {
    setOrgBusy(true); setOrgError(null)
    try {
      const res = await fetch(`/api/xero/select-tenant?location_id=${location.id}`)
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'Could not list organisations')
      setOrgs(j.data)
    } catch (e) { setOrgError(e.message) } finally { setOrgBusy(false) }
  }

  const switchOrg = async (tenantId, tenantName) => {
    if (!(await ask({
      title: `Point ${location.name} at "${tenantName}"?`,
      body: 'Future bills will be filed there. Cached accounts, tax rates and contacts are cleared and re-synced from the new organisation. Bills already sent are NOT moved.',
      confirmLabel: 'Change organisation',
      danger: true,
    }))) return
    setOrgBusy(true); setOrgError(null)
    try {
      const res = await fetch('/api/xero/select-tenant', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ location_id: location.id, tenant_id: tenantId }),
      }).catch(noAnswer('No answer came back, so it is not known whether the organisation changed. Reload the page to check.'))
      const j = await res.json()
      if (!j.success) throw new Error(j.error || 'Switch failed')
      window.location.reload()
    } catch (e) { setOrgError(e.message); setOrgBusy(false) }
  }

  const otherOrgs = orgs ? orgs.available.filter((o) => o.tenant_id !== orgs.current_tenant_id) : []

  return (
    <div className="space-y-5">
      <Group
        first
        title={location.name}
        tag={<Tag tone={connection ? 'mint' : 'neutral'}>{connection ? 'Connected' : 'Not connected'}</Tag>}
        action={(
          <div className="flex flex-wrap items-center gap-2">
            {connection ? (
              <>
                <Button variant="secondary" size="sm" icon={RefreshCw} onClick={onConnect} disabled={busy} className={TOUCH}>Reconnect</Button>
                <Button variant="danger" size="sm" icon={Unlink} onClick={onDisconnect} loading={busy} className={TOUCH}>Disconnect</Button>
              </>
            ) : (
              <Button icon={Plug} onClick={onConnect} disabled={busy} className={TOUCH}>Connect Xero</Button>
            )}
          </div>
        )}
      >
        <ErrorNote>{error}</ErrorNote>
        {connection ? (
          <div className="space-y-1 text-sm text-un1t-subtle">
            <p>Connected to <span className="font-medium text-un1t-text">{connection.tenant_name || connection.tenant_id}</span></p>
            <p>
              Linked {fmt(connection.connected_at)}
              {connection.last_refreshed_at && <> · refreshed {fmt(connection.last_refreshed_at)}</>}
            </p>
            <div className="pt-1">
              {orgs === null ? (
                <Button variant="secondary" size="sm" onClick={loadOrgs} loading={orgBusy} className={TOUCH}>
                  {orgBusy ? 'Checking…' : 'Change organisation'}
                </Button>
              ) : (
                <ul className="divide-y divide-un1t-border border-t border-un1t-border">
                  {otherOrgs.map((o) => (
                    <li key={o.tenant_id} className="py-2">
                      <Button variant="secondary" size="sm" onClick={() => switchOrg(o.tenant_id, o.tenant_name)} disabled={orgBusy} className={`${TOUCH} max-w-full !h-auto min-h-[32px] whitespace-normal py-1 text-left`}>
                        Use “{o.tenant_name || o.tenant_id}”
                      </Button>
                    </li>
                  ))}
                  {orgs.unavailable.map((o) => (
                    <li key={o.tenant_id} className="py-2 text-un1t-subtle">
                      “{o.tenant_name || o.tenant_id}” — already used by {o.claimed_by}
                    </li>
                  ))}
                  {!otherOrgs.length && <li className="py-2 text-un1t-subtle">No other organisation is free for this location.</li>}
                </ul>
              )}
              <ErrorNote className="mt-2">{orgError}</ErrorNote>
            </div>
          </div>
        ) : null}
      </Group>

      {/* XERO-API.3 — the Email-to-Bills input was removed when the
          /invoices send path switched from Postmark → Hubdoc to a
          direct /Invoices API push. The bills_email_address column
          is kept nullable on xero_connections for rollback safety
          (see mig 187 header); no UI surface for it anymore. */}

      {connection && (
        <Group
          title="Xero data cache"
          hint="The CRM keeps a copy of the chart of accounts, tax rates and contacts, so invoice review can suggest the exact account, VAT rate and supplier. Press Refresh after adding a new contact, account or tax rate in Xero."
        >
          <div className="divide-y divide-un1t-border border-t border-un1t-border">
            {/* XERO-BILL-VAT.2 — this Refresh also syncs the location's Xero tax
                rates (same tenant, same cadence), so their freshness sits beside
                the accounts line. */}
            <CacheRow
              title={<>Chart of accounts &amp; tax rates</>}
              busy={syncingAccounts}
              onRefresh={onSyncAccounts}
              done={accountsResult?.count !== undefined && (
                <>Synced {accountsResult.count} account{accountsResult.count === 1 ? '' : 's'}{accountsResult.deleted > 0 ? ` (removed ${accountsResult.deleted} stale)` : ''}.</>
              )}
              errors={accountsResult
                ? [accountsResult.error]
                : [connection.tax_rates_sync_error && `Tax rates: ${connection.tax_rates_sync_error}`, connection.accounts_sync_error]}
            >
              <p>Accounts last synced: <span className="text-un1t-text">{fmtRelative(connection.accounts_last_synced_at)}</span></p>
              <p>Tax rates last synced: <span className="text-un1t-text">{fmtRelative(connection.tax_rates_last_synced_at)}</span></p>
            </CacheRow>
            <CacheRow
              title="Contacts (suppliers)"
              busy={syncingContacts}
              onRefresh={onSyncContacts}
              done={contactsResult?.count !== undefined && (
                <>
                  Synced {contactsResult.count} contact{contactsResult.count === 1 ? '' : 's'}
                  {contactsResult.pages > 1 ? ` (${contactsResult.pages} pages)` : ''}
                  {contactsResult.deleted > 0 ? `, removed ${contactsResult.deleted} stale` : ''}.
                </>
              )}
              errors={contactsResult ? [contactsResult.error] : [connection.contacts_sync_error]}
            >
              <p>Last synced: <span className="text-un1t-text">{fmtRelative(connection.contacts_last_synced_at)}</span></p>
            </CacheRow>
          </div>
        </Group>
      )}

      {/* CAR-SALES-ACCOUNT.1 — per-location car-sales account code.
          Surfaces the connected tenant's chart of accounts (from
          the xero_accounts cache) so the operator picks the right
          REVENUE/SALES account for car-invoice pushes. */}
      {connection && (
        <CarSalesAccountSection location={location} connection={connection} />
      )}
      {askDialog}
    </div>
  )
}

// One cached list: when it was last synced, its Refresh, and how that went.
function CacheRow({ title, busy, onRefresh, done, errors, children }) {
  return (
    <div className="space-y-2 py-3">
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 space-y-0.5 text-sm text-un1t-subtle">
          <p className="font-medium text-un1t-text">{title}</p>
          {children}
        </div>
        <Button variant="secondary" size="sm" icon={RefreshCw} loading={busy} onClick={onRefresh} className={TOUCH}>
          {busy ? 'Syncing…' : 'Refresh'}
        </Button>
      </div>
      {done && <SavedNote>{done}</SavedNote>}
      {errors.filter(Boolean).map((e) => <ErrorNote key={e}>{e}</ErrorNote>)}
    </div>
  )
}

// CAR-SALES-ACCOUNT.1 — picker for the per-location car-invoice
// sales account. Reads options from the cached xero_accounts via
// /api/locations/[id]/xero/accounts?type=ALL and filters client-
// side to REVENUE + SALES + ACTIVE. Saves via POST
// /api/locations/[id]/xero/car-sales-account.
function CarSalesAccountSection({ location, connection }) {
  const router = useRouter()
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [stale, setStale] = useState(false)
  const [picked, setPicked] = useState(connection?.car_sales_account_code || '')
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [saveError, setSaveError] = useState(null)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    fetch(`/api/locations/${location.id}/xero/accounts?type=ALL`)
      .then((r) => r.json())
      .then((j) => {
        if (cancelled) return
        if (!j.success) {
          setError(j.error || 'Failed to load accounts')
          return
        }
        // Filter client-side: REVENUE or SALES account types that
        // are ACTIVE. Status filter is already applied server-side.
        const filtered = (j.accounts || []).filter((a) =>
          a.account_type === 'REVENUE' || a.account_type === 'SALES'
        )
        setAccounts(filtered)
        setStale(!!j.stale)
      })
      .catch((e) => !cancelled && setError(e.message || 'Network error'))
      .finally(() => !cancelled && setLoading(false))
    return () => { cancelled = true }
  }, [location.id])

  async function onSave(e) {
    e?.preventDefault?.()
    setSaving(true); setSaved(false); setSaveError(null)
    try {
      const res = await fetch(`/api/locations/${location.id}/xero/car-sales-account`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_code: picked || null }),
      }).catch(noAnswer())
      const j = await res.json()
      if (!j.success) { setSaveError(j.error || 'Save failed'); return }
      setSaved(true)
      setTimeout(() => setSaved(false), 1500)
      router.refresh()
    } catch (err) {
      setSaveError(err.message || 'Save failed')
    } finally {
      setSaving(false)
    }
  }

  // A list that did not load is not an empty list.
  const blank = loading
    ? 'Loading…'
    : error
      ? 'Could not load the accounts'
      : accounts.length === 0 ? 'No REVENUE/SALES accounts cached — refresh above' : 'Use default (env or 200)'

  return (
    <Group
      title="Car-invoice sales account"
      hint={(
        <>
          Used when a car invoice is sent to Xero from car processing. Pick the REVENUE or SALES account this location
          books car sales against. If a new account is missing, press <strong>Refresh</strong> on the chart of accounts above.
        </>
      )}
    >
      <form onSubmit={onSave} className="flex flex-wrap items-end gap-2">
        <Box
          as="select"
          label="Sales account"
          className="min-w-[220px] flex-1"
          value={picked}
          onChange={(e) => setPicked(e.target.value)}
          disabled={loading || saving || accounts.length === 0}
        >
          <option value="">{blank}</option>
          {accounts.map((a) => (
            <option key={a.xero_account_id} value={a.code || ''}>
              {a.code ? `${a.code} — ` : ''}{a.name}{a.account_type === 'SALES' ? ' (sales)' : ''}
            </option>
          ))}
        </Box>
        <Button type="submit" loading={saving} disabled={saving || loading} className={TOUCH}>{saving ? 'Saving…' : 'Save'}</Button>
        {saved && <SavedNote className="py-2" />}
      </form>
      <ErrorNote>{saveError}</ErrorNote>
      <ErrorNote>{error}</ErrorNote>
      {stale && !error && accounts.length > 0 && (
        <p className="text-sm text-tone-apricot-ink">
          This list of accounts is more than 30 days old. Press Refresh above to make sure your options are current.
        </p>
      )}
    </Group>
  )
}
