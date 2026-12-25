'use client'

// MCP.1 — /account: the apps (Claude, over the CRM's MCP connector) this
// person has connected, with when each was last used and how often this week.
//
// The grants are the signed-in session's own, so they are read and revoked in
// the browser through supabase.auth.oauth (listGrants / revokeGrant). Usage
// comes from /api/account/connected-apps, keyed by the OAuth client id. A
// failed usage read leaves the grants (and Revoke) in place without numbers:
// the list is the part that matters.

import { useCallback, useEffect, useState } from 'react'
import NoteStrip from '@/components/NoteStrip'
import { Button } from '@/components/ui'
import { useAsk } from '@/components/use-ask'
import { HINT, LABEL, ON_CARD, Panel } from './account/parts'
import { createBrowserClient } from '@/lib/supabase'
import { formatRecordTime } from '@/lib/record-time'
import { useViewerZone } from '@/lib/use-viewer-zone'

const ENDPOINT = '/api/account/connected-apps'

export function stamp(iso, zone, viewerZone = null) {
  const t = Date.parse(iso ?? '')
  if (!Number.isFinite(t)) return null
  return formatRecordTime(new Date(t), zone, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }, 'en-IE', viewerZone)
}

export default function ConnectedAppsCard({ connectorUrl, timezone = null }) {
  const viewerZone = useViewerZone()
  const [grants, setGrants] = useState(null) // null while loading
  const [usage, setUsage] = useState({})     // client_id -> { last_used_at, calls_7d }
  const [busyId, setBusyId] = useState(null)
  const [error, setError] = useState(null)
  const [ask, askDialog] = useAsk()

  const load = useCallback(async () => {
    try {
      const { data, error: grantError } = await createBrowserClient().auth.oauth.listGrants()
      if (grantError || !Array.isArray(data)) throw grantError || new Error('listGrants returned no list')
      // A grant with no client id cannot be shown or revoked: skip it.
      setGrants(data.filter((g) => g?.client?.id))
    } catch {
      // A failed read is unknown, never "none": grants stay null so neither
      // the empty state nor a stale list (a revoked app) renders.
      setGrants(null)
      setError('Could not load your connected apps.')
      return
    }
    try {
      const res = await fetch(ENDPOINT, { cache: 'no-store' })
      const body = await res.json()
      if (body.success) {
        setUsage(Object.fromEntries(body.data.clients.map((c) => [c.client_id, c])))
      }
    } catch {
      // Usage is a nicety: the grants above stay usable without it.
    }
  }, [])

  useEffect(() => { load() }, [load])

  async function revoke(grant) {
    const name = grant.client?.name || 'this app'
    if (!(await ask({ title: `Disconnect ${name}?`, body: 'It will stop being able to use the CRM on your behalf.', confirmLabel: 'Disconnect', danger: true }))) return
    setBusyId(grant.client.id)
    setError(null)
    try {
      const { error: revokeError } = await createBrowserClient().auth.oauth.revokeGrant({ clientId: grant.client.id })
      if (revokeError) {
        setError(`Could not disconnect ${name}. Try again.`)
        return
      }
      await load()
    } catch {
      setError(`Could not disconnect ${name}. Try again.`)
    } finally {
      setBusyId(null)
    }
  }

  return (
    <Panel
      title="Apps that can use the CRM as you"
      hint="An app you connect can only do what you can do here. Disconnect one and it stops straight away."
    >
      {askDialog}
      {error && <NoteStrip>{error}</NoteStrip>}

      {grants && grants.length === 0 && (
        <p className="break-words text-sm text-un1t-text">
          Nothing connected. Add the CRM in Claude{connectorUrl ? <> from {connectorUrl}</> : ''}.
        </p>
      )}

      {grants && grants.length > 0 && (
        <ul className="divide-y divide-un1t-border">
          {grants.map((g) => {
            const u = usage[g.client.id]
            const connected = stamp(g.granted_at ?? g.created_at, timezone, viewerZone)
            const lastUsed = stamp(u?.last_used_at, timezone, viewerZone)
            return (
              <li key={g.client.id} className="flex items-start justify-between gap-3 py-3 first:pt-0 last:pb-0">
                <div className="min-w-0">
                  <div className={LABEL}>{g.client.name}</div>
                  {connected && <div className={HINT}>Connected {connected}</div>}
                  {u ? (
                    <div className={HINT}>
                      {lastUsed ? `Last used ${lastUsed}. ` : ''}{u.calls_7d} {u.calls_7d === 1 ? 'call' : 'calls'} in the last 7 days.
                    </div>
                  ) : null}
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  className={ON_CARD}
                  loading={busyId === g.client.id}
                  disabled={busyId !== null}
                  onClick={() => revoke(g)}
                >
                  Revoke
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}
