'use client'

// MCP.1 — the "Agent access" card on the Integrations hub: the organisation's
// switch for the staff MCP server (org_settings.mcp_enabled, default off), the
// connector URL staff paste into Claude, and how many people used it lately.
// The switch PUTs /api/settings/org-mcp (organisation admins only; the hub
// shows this card only for organisations the viewer administers).

import { useState } from 'react'
import { Bot, Check, Copy } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { SwitchRow } from '../staff-form/parts'
import AgentsSection from './AgentsSection'
import { HubCard } from './integrations-hub/parts'
import { CODE, ErrorNote, HINT, TOUCH } from './integrations/parts'

const NOT_KNOWN = 'No answer came back, so it is not known whether the switch was saved. Reload the page to check.'

/**
 * @param {object} props
 * @param {{ id: string, name?: string|null }} props.organization
 * @param {{ enabled: boolean, connectorUrl: string|null, people30d: number }|null} props.mcp
 *        null = the state could not be read (no switch is shown)
 * @param {Array<object>|null} [props.agents]  MCPAGENT.1: the organisation's studio agents;
 *        null = they could not be read; omitted = no Agents section
 * @param {boolean} [props.canManage]
 */
export default function AgentAccessCard({ organization, mcp, agents, canManage = false }) {
  const [enabled, setEnabled] = useState(mcp?.enabled === true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(null)
  const [copied, setCopied] = useState(false)

  const url = mcp?.connectorUrl || null
  const people = mcp?.people30d ?? 0

  async function toggle() {
    if (!canManage || saving) return
    const next = !enabled
    setSaving(true)
    setError(null)
    try {
      const res = await fetch('/api/settings/org-mcp', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ organization_id: organization.id, enabled: next }),
      })
      const json = await res.json().catch(() => null)
      if (!res.ok || !json?.success) {
        setError(json?.error || 'Could not save the switch just now.')
        return
      }
      setEnabled(json.data?.mcp_enabled === true)
    } catch {
      setError(NOT_KNOWN)
    } finally {
      setSaving(false)
    }
  }

  async function copyUrl() {
    if (!url) return
    try {
      await navigator.clipboard?.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard blocked: the URL is on screen to select by hand.
    }
  }

  return (
    <HubCard
      icon={Bot}
      title="Agent access"
      locTag={organization?.name}
      provider="Staff MCP server · Claude connector"
      chip={mcp && <Tag tone={enabled ? 'mint' : 'neutral'}>{enabled ? 'On' : 'Off'}</Tag>}
    >
      {!mcp ? (
        <p className="text-sm text-tone-apricot-ink">Could not load the agent access settings just now. Reload the page to try again.</p>
      ) : (
        <>
          <SwitchRow
            label={`Let staff connect Claude and other agents to ${organization?.name || 'this organisation'}`}
            checked={enabled}
            disabled={!canManage || saving}
            onChange={toggle}
          />
          <ErrorNote>{error}</ErrorNote>

          {url ? (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <code className={`${CODE} min-w-0 flex-[1_1_200px] break-all px-2 py-1.5`}>{url}</code>
                <Button variant="secondary" size="sm" icon={copied ? Check : Copy} onClick={copyUrl} className={TOUCH}>
                  {copied ? 'Copied' : 'Copy'}
                </Button>
              </div>
              <p className={`break-words ${HINT}`}>
                In Claude: Settings → Connectors → Add custom connector → paste this URL. In Claude Code:{' '}
                <code className="break-all font-mono text-un1t-text">claude mcp add --transport http repset {url}</code>
              </p>
            </>
          ) : (
            <p className="text-sm text-tone-apricot-ink">The connector URL is not available: NEXT_PUBLIC_APP_URL is not set.</p>
          )}

          <p className={HINT}>
            {people === 1 ? '1 person used it in the last 30 days' : `${people} people used it in the last 30 days`}
          </p>

          {canManage && agents !== undefined && (
            <AgentsSection organizationId={organization.id} agents={agents} studios={organization.locations || []} />
          )}
        </>
      )}
    </HubCard>
  )
}
