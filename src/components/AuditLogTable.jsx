'use client'

// AuditLogTable — interactive client component for the unified
// audit log viewer at /settings/audit-log (ADMIN.2h Task 1 moved it
// out of /admin).
//
// AUDIT-EXPAND.1: previously a viewer for assignment_change_log
// only; now reads from audit_events which covers auth, business,
// mutation, and assignment events. The filter bar gains a
// Category control to slice by top-level event type, and the
// Action dropdown is populated dynamically from facets returned by
// the API (so newly-instrumented actions show up without a code
// change here).
//
// Expandable rows render the JSONB `details` payload. For
// assignment + mutation events `details` carries `before` / `after`
// snapshots; for auth + business events it's whatever the
// instrumentation site supplied. The panel handles both shapes.

import { useEffect, useId, useMemo, useState } from 'react'
import { Download, ChevronDown, ChevronRight, RefreshCw } from 'lucide-react'
import { Button, EmptyState, Field, Loading, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import LoadProblem from '@/components/maintenance/LoadProblem'
import { PLATFORM_TZ } from '@shared/zoned-time'

const CATEGORY_LABELS = {
  auth: 'Authentication',
  business: 'Business event',
  mutation: 'Data mutation',
  assignment: 'Assignment / role',
}

const CATEGORY_OPTIONS = [
  { value: '', label: 'All categories' },
  { value: 'auth', label: CATEGORY_LABELS.auth },
  { value: 'business', label: CATEGORY_LABELS.business },
  { value: 'mutation', label: CATEGORY_LABELS.mutation },
  { value: 'assignment', label: CATEGORY_LABELS.assignment },
]

// Friendly labels for known actions. Anything not in this map
// falls through to the raw action key (e.g. 'contract.issued').
const ACTION_LABELS = {
  // legacy assignment events (still present from mig 080 backfill)
  'assignment.assignment_create': 'Assignment created',
  'assignment.assignment_update': 'Assignment updated',
  'assignment.assignment_delete': 'Assignment deleted',
  'assignment.master_promote': 'Master promoted',
  'assignment.master_demote': 'Master demoted',
  'assignment.profile_deactivate': 'Profile deactivated',
  'assignment.profile_reactivate': 'Profile reactivated',
  // auth
  'auth.sign_in': 'Sign-in',
  'auth.sign_out': 'Sign-out',
  'auth.password_reset_requested': 'Password reset requested',
  'auth.password_changed': 'Password changed',
  'auth.impersonate_start': 'Impersonation started',
  'auth.impersonate_stop': 'Impersonation stopped',
  'master.granted': 'Master granted',
  'master.revoked': 'Master revoked',
  // business
  'contract.issued': 'Contract issued',
  'contract.signed': 'Contract signed',
  'contract.declined': 'Contract declined',
  'contract.revoked': 'Contract revoked',
  'policy.published': 'Policy version published',
  'profile.deactivated': 'Profile deactivated',
  'profile.reactivated': 'Profile reactivated',
  'permissions.updated': 'Permissions updated',
}

// TZ.16 (D4 = A) — the audit log is a master-only platform console, so it
// reads on the platform's clock (PLATFORM_TZ), whichever studio a row is from.
export function fmtDt(iso) {
  if (!iso) return '—'
  try {
    const d = new Date(iso)
    return d.toLocaleString('en-IE', {
      timeZone: PLATFORM_TZ,
      year: 'numeric', month: 'short', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    })
  } catch {
    return iso
  }
}

/**
 * @param {object} props
 * @param {{ id: string, full_name: string }[]|null} props.staff      null: could not be read
 * @param {{ id: string, name: string }[]|null} props.locations       null: could not be read
 */
export default function AuditLogTable({ staff, locations }) {
  const [filters, setFilters] = useState({
    actor_id: '',
    target_profile_id: '',
    location_id: '',
    category: '',
    action: '',
    from: '',
    to: '',
  })
  const [page, setPage] = useState(1)
  const PAGE_SIZE = 50

  const [rows, setRows] = useState([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [expanded, setExpanded] = useState(new Set())
  const [facetActions, setFacetActions] = useState([])

  async function fetchRows() {
    setLoading(true)
    setError(null)
    try {
      // AUDIT-DATE-FIX — `from` and `to` live in state as the native
      // datetime-local string (YYYY-MM-DDTHH:MM, local time). Convert
      // to ISO only here at the API boundary; everywhere else keeps
      // the input-friendly shape so the picker can round-trip cleanly.
      const params = new URLSearchParams()
      for (const [k, v] of Object.entries(filters)) {
        if (!v) continue
        if (k === 'from' || k === 'to') {
          const iso = toApiDate(v)
          if (iso) params.set(k, iso)
        } else {
          params.set(k, v)
        }
      }
      params.set('page', String(page))
      params.set('page_size', String(PAGE_SIZE))
      const r = await fetch(`/api/admin/audit-log?${params}`)
      const body = await r.json()
      if (!r.ok || body.success === false) {
        throw new Error(body.error || `Fetch failed (${r.status})`)
      }
      setRows(body.data || [])
      setTotal(body.total || 0)
      // Facets only come back on page=1; otherwise leave the
      // existing dropdown alone so the user's choice doesn't reset.
      if (body.facets?.actions) setFacetActions(body.facets.actions)
    } catch (e) {
      setError(e.message || 'Fetch failed')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { fetchRows() }, [page]) // eslint-disable-line

  function applyFilters() {
    setPage(1)
    fetchRows()
  }
  function resetFilters() {
    setFilters({
      actor_id: '', target_profile_id: '', location_id: '',
      category: '', action: '', from: '', to: '',
    })
    setPage(1)
    setTimeout(fetchRows, 0)
  }
  function toggleExpand(id) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function handleExportCsv() {
    // Same ISO conversion as fetchRows — see comment there.
    const params = new URLSearchParams()
    for (const [k, v] of Object.entries(filters)) {
      if (!v) continue
      if (k === 'from' || k === 'to') {
        const iso = toApiDate(v)
        if (iso) params.set(k, iso)
      } else {
        params.set(k, v)
      }
    }
    params.set('format', 'csv')
    // Trigger a regular download via window.location — the route's
    // Content-Disposition header makes the browser save it.
    window.location.href = `/api/admin/audit-log?${params}`
  }

  // Action options derive from the facets the API returns, scoped
  // to the active category. If the user changes category we reset
  // the action filter so a stale value doesn't survive.
  const actionOptions = useMemo(() => {
    const base = [{ value: '', label: 'All actions' }]
    for (const a of facetActions) {
      base.push({ value: a, label: ACTION_LABELS[a] || a })
    }
    return base
  }, [facetActions])

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const people = [{ value: '', label: 'Anyone' }, ...(staff || []).map((s) => ({ value: s.id, label: s.full_name }))]
  const peopleHint = staff ? undefined : 'The names did not load. Reload the page to filter by person.'

  return (
    <div className="space-y-5">
      <div className="space-y-4 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0 sm:p-5">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <FilterSelect
            label="Category"
            value={filters.category}
            onChange={(v) => setFilters({ ...filters, category: v, action: '' })}
            options={CATEGORY_OPTIONS}
          />
          <FilterSelect
            label="Action"
            value={filters.action}
            onChange={(v) => setFilters({ ...filters, action: v })}
            options={actionOptions}
          />
          <FilterSelect
            label="Actor"
            value={filters.actor_id}
            onChange={(v) => setFilters({ ...filters, actor_id: v })}
            options={people}
            hint={peopleHint}
          />
          <FilterSelect
            label="Affected user"
            value={filters.target_profile_id}
            onChange={(v) => setFilters({ ...filters, target_profile_id: v })}
            options={people}
            hint={peopleHint}
          />
          <FilterSelect
            label="Location"
            value={filters.location_id}
            onChange={(v) => setFilters({ ...filters, location_id: v })}
            options={[{ value: '', label: 'Any location' }, ...(locations || []).map((l) => ({ value: l.id, label: l.name }))]}
            hint={locations ? undefined : 'The locations did not load. Reload the page to filter by location.'}
          />
          <FilterDate
            label="From"
            value={filters.from}
            onChange={(v) => setFilters({ ...filters, from: v })}
          />
          <FilterDate
            label="To"
            value={filters.to}
            onChange={(v) => setFilters({ ...filters, to: v })}
          />
        </div>
        <div className="flex flex-wrap items-center gap-2 max-md:[&>button]:h-11">
          <Button size="sm" onClick={applyFilters} disabled={loading}>Apply</Button>
          <Button size="sm" variant="secondary" onClick={resetFilters} disabled={loading}>Reset</Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm font-medium tabular-nums text-un1t-text" role="status">
          {loading ? 'Loading…' : error ? '' : `${total.toLocaleString()} entries`}
        </p>
        <div className="flex flex-wrap items-center gap-2 max-md:[&>button]:h-11">
          <Button size="sm" variant="secondary" icon={RefreshCw} onClick={fetchRows} disabled={loading}>Reload</Button>
          <Button size="sm" variant="secondary" icon={Download} onClick={handleExportCsv} disabled={loading || total === 0}
            title="Download the current filtered set as CSV">
            Export CSV
          </Button>
        </div>
      </div>

      {/* A failed read shows no list and no count: the last ones may belong to
          other filters, and none is not the same as unknown. */}
      {error && !loading && <LoadProblem what="The audit log could not be loaded." detail={error} onRetry={fetchRows} />}
      {loading && rows.length === 0 && <Loading label="Loading entries…" />}
      {!error && !loading && rows.length === 0 && <EmptyState title="No audit entries match the current filters." />}

      {!error && rows.length > 0 && (
        <div className={`border-y border-un1t-border lg:overflow-x-auto ${loading ? 'opacity-60' : ''}`} aria-busy={loading || undefined}>
          <table role="table" className="w-full border-collapse text-sm max-lg:block">
            <thead role="rowgroup" className="max-lg:sr-only">
              <tr role="row" className="border-b border-un1t-border text-left text-un1t-subtle">
                <th role="columnheader" scope="col" className="w-9 py-2"><span className="sr-only">Details</span></th>
                {['When', 'Category', 'Actor', 'Action', 'Affected user', 'Location'].map((h) => (
                  <th key={h} role="columnheader" scope="col" className="whitespace-nowrap px-3 py-2 font-medium">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody role="rowgroup" className="divide-y divide-un1t-border max-lg:block">
              {rows.map((r) => (
                <Row key={r.id} row={r} isOpen={expanded.has(r.id)} onToggle={() => toggleExpand(r.id)} />
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!error && total > PAGE_SIZE && (
        <div className="flex flex-wrap items-center justify-between gap-3 text-sm tabular-nums text-un1t-subtle">
          <div>Page {page} of {totalPages}</div>
          <div className="flex items-center gap-2 max-md:[&>button]:h-11">
            <Button size="sm" variant="secondary" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={loading || page === 1}>← Prev</Button>
            <Button size="sm" variant="secondary" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={loading || page === totalPages}>Next →</Button>
          </div>
        </div>
      )}
    </div>
  )
}

const none = <><span aria-hidden="true">–</span><span className="sr-only">None</span></>

/** A cell: a column on a wide screen, a "label  value" line below `lg`. */
function Cell({ label, children }) {
  return (
    <td
      role="cell"
      data-label={label}
      className="px-3 py-2.5 text-un1t-text max-lg:flex max-lg:justify-between max-lg:gap-4 max-lg:px-0 max-lg:py-1 max-lg:before:shrink-0 max-lg:before:text-un1t-subtle max-lg:before:content-[attr(data-label)]"
    >
      <div className="min-w-0 break-words max-lg:text-right">{children}</div>
    </td>
  )
}

function Row({ row, isOpen, onToggle }) {
  const detailId = useId()
  const actorName = row.actor?.full_name || row.actor_label
  const targetName = row.target?.full_name || row.target_label
  const actionName = ACTION_LABELS[row.action] || row.action
  // Details may carry the legacy { before, after } shape (assignment
  // events) OR be a flat payload (auth/business). Detect and render.
  const details = row.details || null
  const hasBeforeAfter = details && (Object.prototype.hasOwnProperty.call(details, 'before')
    || Object.prototype.hasOwnProperty.call(details, 'after'))
  const Chevron = isOpen ? ChevronDown : ChevronRight
  return (
    <>
      <tr role="row" className="cursor-pointer hover:bg-un1t-surface max-lg:relative max-lg:block max-lg:py-3 max-lg:pr-12" onClick={onToggle}>
        <td role="cell" className="max-lg:absolute max-lg:right-0 max-lg:top-1">
          <button
            type="button"
            aria-expanded={isOpen}
            aria-controls={isOpen ? detailId : undefined}
            aria-label={`Details of ${actionName}, ${fmtDt(row.occurred_at)}`}
            onClick={(e) => { e.stopPropagation(); onToggle() }}
            className="grid h-11 w-11 place-items-center rounded-lg text-un1t-subtle hover:text-un1t-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-un1t-accent lg:h-9 lg:w-9"
          >
            <Chevron size={16} aria-hidden="true" />
          </button>
        </td>
        <Cell label="When"><span className="tabular-nums">{fmtDt(row.occurred_at)}</span></Cell>
        <Cell label="Category">{row.category ? <Tag>{CATEGORY_LABELS[row.category] || row.category}</Tag> : none}</Cell>
        <Cell label="Actor">
          {actorName
            ? <span title={row.actor?.email || row.actor_label || ''}>{actorName}</span>
            : <span className="text-un1t-subtle">system</span>}
        </Cell>
        <Cell label="Action"><span className="font-medium">{actionName}</span></Cell>
        <Cell label="Affected user">{targetName ? <span title={row.target?.email || ''}>{targetName}</span> : none}</Cell>
        <Cell label="Location">{row.location ? row.location.name : none}</Cell>
      </tr>
      {isOpen && (
        <tr role="row" id={detailId} className="max-lg:block">
          <td role="cell" colSpan={7} className="px-3 pb-4 pt-1 max-lg:block max-lg:px-0">
            <div className="grid gap-4 md:grid-cols-2">
              {hasBeforeAfter ? (
                <>
                  <Payload title="Before" data={details.before} />
                  <Payload title="After" data={details.after} />
                </>
              ) : (
                <>
                  <Payload title="Details" data={row.details} />
                  <Context row={row} />
                </>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  )
}

const PANEL = 'rounded-lg border border-un1t-border bg-un1t-surface p-3 text-sm text-un1t-text'

function Payload({ title, data }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1.5 text-sm font-semibold text-un1t-text">{title}</h3>
      <pre className={`${PANEL} whitespace-pre-wrap break-words font-mono text-xs leading-relaxed`}>
        {data ? JSON.stringify(data, null, 2) : <span className="text-un1t-subtle">(none)</span>}
      </pre>
    </div>
  )
}

function Context({ row }) {
  return (
    <div className="min-w-0">
      <h3 className="mb-1.5 text-sm font-semibold text-un1t-text">Context</h3>
      <dl className={`${PANEL} grid grid-cols-[auto_1fr] gap-x-3 gap-y-1`}>
        <dt className="text-un1t-subtle">Resource</dt>
        <dd className="break-all">{row.target_resource || none}</dd>
        <dt className="text-un1t-subtle">IP</dt>
        <dd className="break-all">{row.ip_address || none}</dd>
        <dt className="text-un1t-subtle">User agent</dt>
        <dd className="min-w-0 break-words">{row.user_agent || none}</dd>
      </dl>
    </div>
  )
}

function FilterSelect({ label, value, onChange, options, hint }) {
  return (
    <Field id={useId()} label={label} hint={hint}>
      {(p) => (
        <select {...p} value={value} onChange={(e) => onChange(e.target.value)} className={`${INPUT} w-full`}>
          {options.map((o) => (
            <option key={o.value} value={o.value}>{o.label}</option>
          ))}
        </select>
      )}
    </Field>
  )
}

// AUDIT-DATE-FIX — `<input type="datetime-local">` expects values in
// the form `YYYY-MM-DDTHH:MM` (local-time, no seconds or tz). The
// previous version of this component converted the input value to an
// ISO 8601 string (`new Date(value).toISOString()`) on every change
// and fed that ISO string back to the input. The browser rejected the
// out-of-spec value, the input rendered empty, and the user could
// never lock in a date.
//
// Fix: store the input's NATIVE local-time string in state. Convert
// to ISO ONLY at the moment the value leaves the component (the
// audit-log API call), via the helper exported below. That way the
// round-trip into the input stays valid and the picker locks in.
function FilterDate({ label, value, onChange }) {
  return (
    <Field id={useId()} label={label}>
      {(p) => <input {...p} type="datetime-local" value={value} onChange={(e) => onChange(e.target.value)} className={`${INPUT} w-full`} />}
    </Field>
  )
}

// Convert the input's `YYYY-MM-DDTHH:MM` (local time) into the ISO
// string the API expects. Empty string → '' (signal "no filter").
function toApiDate(localValue) {
  if (!localValue) return ''
  const d = new Date(localValue)
  if (Number.isNaN(d.getTime())) return ''
  return d.toISOString()
}
