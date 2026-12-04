'use client'

// MCPAGENT.1 — the Agents section of the Agent access card (Integrations
// hub, organisation admins only). An agent works as a studio, not as a
// person: it has a role and permissions like a staff member, but it is never
// listed as staff, so it is managed here and nowhere else. Reads and writes
// go through /api/settings/org-agents (organisation admins only).
//
// MCPAGENT.2 — each row has a Jobs button that opens the agent's jobs under
// the row (AgentJobs), which loads them when it opens.

import { useState } from 'react'
import { Plus } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { WEB_PERMISSIONS, DEFAULT_WEB_PERMISSIONS_BY_ROLE, permissionOfferedToRole } from 'shared/permissions'
import { AGENT_ROLES, AGENT_ROLE_LABELS, MAX_DAILY_SPEND_CAP_CENTS } from '@/lib/studio-agents/constants'
import AgentJobs from './AgentJobs'

const SAVE_FAILED = 'Could not save the agent just now.'
const defaultName = (studio) => (studio?.name ? `${studio.name} Agent` : '')

/** One request to the org-agents routes. Never throws: `{ ok, data, error }`. */
async function callApi(method, path, body) {
  try {
    const res = await fetch(`/api/settings/org-agents${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) return { ok: false, error: json?.error || SAVE_FAILED }
    return { ok: true, data: json.data }
  } catch {
    return { ok: false, error: SAVE_FAILED }
  }
}

function Switch({ checked, onClick, disabled, label, labelledBy }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      aria-labelledby={labelledBy}
      disabled={disabled}
      onClick={onClick}
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors disabled:opacity-50 ${
        checked ? 'bg-emerald-600' : 'bg-un1t-border'
      }`}
    >
      <span className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-4' : 'translate-x-0.5'}`} />
    </button>
  )
}

const inputClass = 'w-full rounded-md border border-un1t-border bg-white px-2 py-1.5 text-sm text-un1t-text'
const ErrorLine = ({ children }) => (children
  ? <p role="alert" className="text-xs text-red-700 bg-red-500/10 rounded px-2 py-1">{children}</p>
  : null)

/**
 * @param {object} props
 * @param {string} props.organizationId
 * @param {Array<object>|null} props.agents  null = the agents could not be read
 * @param {Array<{ id: string, name: string }>} props.studios  the organisation's active studios
 */
export default function AgentsSection({ organizationId, agents: initial, studios = [] }) {
  const [agents, setAgents] = useState(initial)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [editingId, setEditingId] = useState(null)
  const [removingId, setRemovingId] = useState(null)
  const [jobsOpenId, setJobsOpenId] = useState(null)

  const replace = (agent) => setAgents((list) => list.map((a) => (a.id === agent.id ? agent : a)))
  const editing = agents?.find((a) => a.id === editingId) || null
  const removing = agents?.find((a) => a.id === removingId) || null

  /** PATCH one agent; on success the saved agent replaces the row. */
  async function patch(agent, body) {
    setBusy(true)
    const out = await callApi('PATCH', `/${agent.id}`, body)
    setBusy(false)
    if (out.ok && out.data?.agent) replace(out.data.agent)
    return out
  }

  async function toggle(agent) {
    setError(null)
    const out = await patch(agent, { enabled: !agent.enabled })
    if (!out.ok) setError(out.error)
  }

  async function remove(agent) {
    setBusy(true)
    const out = await callApi('DELETE', `/${agent.id}`)
    setBusy(false)
    setRemovingId(null)
    if (!out.ok) { setError(out.error); return }
    setError(null)
    setAgents((list) => list.filter((a) => a.id !== agent.id))
  }

  return (
    <div className="border-t border-un1t-border pt-3 flex flex-col gap-2">
      <div>
        <h4 className="text-sm font-semibold text-un1t-text">Agents</h4>
        <p className="text-xs text-un1t-muted mt-0.5">An agent works as the studio, not as a person. Give it a job to put it to work.</p>
      </div>

      {agents === null ? (
        <p className="text-xs text-amber-700">Could not load the agents just now. Reload the page to try again.</p>
      ) : (
        <>
          {agents.length === 0 && !adding && <p className="text-xs text-un1t-subtle">No agents yet.</p>}

          {agents.length > 0 && (
            <ul className="flex flex-col divide-y divide-un1t-border rounded-lg border border-un1t-border">
              {agents.map((agent) => (
                // The name keeps at least 10rem; on a narrow card the buttons wrap under it, so it is never cut to "Test …".
                <li key={agent.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2">
                  <div className="min-w-40 flex-1">
                    <p id={`agent-name-${agent.id}`} className="text-sm font-medium text-un1t-text break-words">{agent.name}</p>
                    <p className="text-xs text-un1t-muted">{`${agent.location_name || 'Unknown studio'} · ${AGENT_ROLE_LABELS[agent.role] || agent.role}`}</p>
                  </div>
                  <Button variant="ghost" size="sm" aria-expanded={jobsOpenId === agent.id} onClick={() => setJobsOpenId(jobsOpenId === agent.id ? null : agent.id)}>Jobs</Button>
                  <Button variant="ghost" size="sm" onClick={() => { setError(null); setEditingId(agent.id) }}>Permissions</Button>
                  <Button variant="ghost" size="sm" onClick={() => { setError(null); setRemovingId(agent.id) }}>Remove</Button>
                  <Switch checked={agent.enabled} disabled={busy} onClick={() => toggle(agent)} labelledBy={`agent-name-${agent.id}`} />
                  {jobsOpenId === agent.id && (
                    <div className="basis-full">
                      <AgentJobs agentId={agent.id} agentName={agent.name} />
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {!adding && <ErrorLine>{error}</ErrorLine>}

          {adding ? (
            <AddAgentForm
              organizationId={organizationId}
              studios={studios}
              onCancel={() => setAdding(false)}
              onCreated={(agent) => { setAgents((list) => [...list, agent]); setAdding(false) }}
            />
          ) : (
            <div>
              <Button variant="secondary" size="sm" icon={Plus} disabled={studios.length === 0} onClick={() => { setError(null); setAdding(true) }}>Add agent</Button>
            </div>
          )}
        </>
      )}

      {editing && (
        <AgentPermissionsDialog agent={editing} busy={busy} onPatch={(body) => patch(editing, body)} onClose={() => setEditingId(null)} />
      )}

      <Modal
        open={Boolean(removing)}
        onClose={() => setRemovingId(null)}
        title="Remove agent"
        size="sm"
        footer={(
          <>
            <Button variant="secondary" size="sm" onClick={() => setRemovingId(null)}>Cancel</Button>
            <Button variant="danger" size="sm" loading={busy} onClick={() => remove(removing)}>Remove agent</Button>
          </>
        )}
      >
        <p className="text-sm text-un1t-text">{`Remove ${removing?.name}? Its history is kept under its name. This cannot be undone.`}</p>
      </Modal>
    </div>
  )
}

function AddAgentForm({ organizationId, studios, onCancel, onCreated }) {
  const [studioId, setStudioId] = useState(studios[0]?.id || '')
  const [name, setName] = useState(defaultName(studios[0]))
  const [nameTouched, setNameTouched] = useState(false)
  const [role, setRole] = useState('staff')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)

  function pickStudio(id) {
    setStudioId(id)
    // Keep a name the admin typed; follow the studio only while it is ours.
    if (!nameTouched) setName(defaultName(studios.find((s) => s.id === id)))
  }

  async function create() {
    setSaving(true)
    setError(null)
    const out = await callApi('POST', '', { organization_id: organizationId, location_id: studioId, name: name.trim(), role })
    setSaving(false)
    if (!out.ok || !out.data?.agent) { setError(out.error || SAVE_FAILED); return }
    onCreated(out.data.agent)
  }

  return (
    <div className="rounded-lg border border-un1t-border bg-un1t-surface p-3 flex flex-col gap-2">
      <label className="flex flex-col gap-1 text-xs text-un1t-text">
        Studio
        <select className={inputClass} value={studioId} onChange={(e) => pickStudio(e.target.value)}>
          {studios.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label className="flex flex-col gap-1 text-xs text-un1t-text">
        Name
        <input className={inputClass} value={name} maxLength={60} onChange={(e) => { setNameTouched(true); setName(e.target.value) }} />
      </label>
      <label className="flex flex-col gap-1 text-xs text-un1t-text">
        Role
        <select className={inputClass} value={role} onChange={(e) => setRole(e.target.value)}>
          {AGENT_ROLES.map((r) => <option key={r} value={r}>{AGENT_ROLE_LABELS[r]}</option>)}
        </select>
      </label>
      <ErrorLine>{error}</ErrorLine>
      <div className="flex gap-2">
        <Button size="sm" loading={saving} disabled={!studioId || name.trim().length < 2} onClick={create}>Create agent</Button>
        <Button variant="ghost" size="sm" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

/** What an agent holds: its own override, else the code default for its role. */
function effective(agent, key) {
  const overrides = agent.permissions || {}
  if (Object.prototype.hasOwnProperty.call(overrides, key)) return { on: overrides[key] === true, overridden: true }
  return { on: DEFAULT_WEB_PERMISSIONS_BY_ROLE[agent.role]?.[key] === true, overridden: false }
}

function AgentPermissionsDialog({ agent, busy, onPatch, onClose }) {
  const [error, setError] = useState(null)
  const [cap, setCap] = useState((agent.daily_spend_cap_cents / 100).toFixed(2))

  async function save(body) {
    setError(null)
    const out = await onPatch(body)
    if (!out.ok) setError(out.error)
  }

  function saveCap() {
    const euro = Number(cap)
    const cents = Math.round(euro * 100)
    if (cap.trim() === '' || !Number.isFinite(euro) || cents < 0 || cents > MAX_DAILY_SPEND_CAP_CENTS) {
      setError(`Enter an amount between €0 and €${MAX_DAILY_SPEND_CAP_CENTS / 100}.`)
      return
    }
    save({ daily_spend_cap_cents: cents })
  }

  // Connect an Agent is for people who sign in from Claude; an agent the CRM
  // runs does not come through that door.
  const entries = WEB_PERMISSIONS.filter((p) => p.key !== 'mcp_access' && permissionOfferedToRole(p, agent.role))
  const payLabelId = `agent-pay-${agent.id}`

  return (
    <Modal open onClose={onClose} title={`${agent.name}: permissions`} size="lg" footer={<Button variant="secondary" size="sm" onClick={onClose}>Done</Button>}>
      <div className="flex flex-col gap-4">
        <ErrorLine>{error}</ErrorLine>

        <label className="flex flex-col gap-1 text-xs text-un1t-text max-w-xs">
          Role
          <select className={inputClass} value={agent.role} disabled={busy} onChange={(e) => save({ role: e.target.value })}>
            {AGENT_ROLES.map((r) => <option key={r} value={r}>{AGENT_ROLE_LABELS[r]}</option>)}
          </select>
        </label>

        <div className="flex items-start justify-between gap-3">
          <div>
            <p id={payLabelId} className="text-sm font-medium text-un1t-text">May read pay</p>
            <p className="text-xs text-un1t-muted">Lets this agent read salaries and hourly rates where a tool allows it. Off unless you switch it on.</p>
          </div>
          <Switch checked={agent.may_read_pay} disabled={busy} onClick={() => save({ may_read_pay: !agent.may_read_pay })} labelledBy={payLabelId} />
        </div>

        <div className="flex items-end gap-2">
          <label className="flex flex-col gap-1 text-xs text-un1t-text">
            Daily spend ceiling (€)
            <input className={`${inputClass} w-28`} inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
          </label>
          <Button variant="secondary" size="sm" disabled={busy} onClick={saveCap}>Save ceiling</Button>
        </div>

        <ul className="flex flex-col divide-y divide-un1t-border rounded-lg border border-un1t-border">
          {entries.map((p) => {
            const { on, overridden } = effective(agent, p.key)
            const labelId = `agent-perm-${agent.id}-${p.key}`
            return (
              <li key={p.key} data-permission={p.key} className="flex items-center gap-3 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p id={labelId} className="text-sm text-un1t-text">{p.label}</p>
                  <p className="text-xs text-un1t-muted">{overridden ? (on ? 'On' : 'Off') : `${on ? 'On' : 'Off'} (role default)`}</p>
                </div>
                {overridden && (
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      const next = { ...(agent.permissions || {}) }
                      delete next[p.key]
                      save({ permissions: next })
                    }}
                  >
                    Reset to default
                  </Button>
                )}
                <Switch
                  checked={on}
                  disabled={busy}
                  labelledBy={labelId}
                  onClick={() => save({ permissions: { ...(agent.permissions || {}), [p.key]: !on } })}
                />
              </li>
            )
          })}
        </ul>
      </div>
    </Modal>
  )
}
