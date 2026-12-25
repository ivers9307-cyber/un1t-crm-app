'use client'

// FLEET-CMD.1 — the operator surface for studio device actions.
//
// Three things this UI is deliberately careful about:
//
//  1. It never renders a button the API would refuse. Applicability (role) and
//     permission are both resolved server-side in page.js, so a coach simply
//     does not see Reboot rather than seeing it and being told no.
//
//  2. Shutdown requires the device name to be TYPED, and says plainly that the
//     Pi stays off until someone physically power-cycles it. It is the one
//     action a keyboard cannot undo — a Pi has no usable wake-on-LAN over WiFi.
//
//  3. A device that has been shut down stays visible in a standing list.
//     Suppressed devices never alert, by design, so a forgotten shutdown would
//     otherwise be invisible precisely because the feature is working.

import { useState, useEffect, useCallback, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { Button, EmptyState, Field, Loading, Modal, PageHeader, Tag } from '@/components/ui'
import { INPUT, TEXT_LINK } from '@/components/field-classes'
import NoteStrip from '@/components/NoteStrip'
import { ACTIONS, availableActions } from '@/lib/fleet-commands'
import ScreensSection from './ScreensSection'
import { timeAgo } from './time-ago'

// Every value fleet_device_health.state can hold (mig 472 + 531 + 537). An
// unlisted state falls back to neutral below, which reads as "we have no
// opinion", wrong for a fault, so this map has to grow with the CHECK constraint.
// Rose = go and find the box; apricot = it is up and not doing its job.
const STATE_TONE = {
  ok: 'mint',
  unreachable: 'rose',
  service_down: 'apricot',
  // Losing data on a clock, so it reads as urgently as an unreachable box.
  undelivered: 'rose',
  adapter_down: 'apricot',
  blind: 'apricot',
}

const STATUS_TONE = {
  succeeded: 'mint',
  failed: 'rose',
  rejected: 'rose',
  expired: 'neutral',
  pending: 'apricot',
  claimed: 'apricot',
}

const sentence = (word) => word.replace('_', ' ').replace(/^./, (c) => c.toUpperCase())

// Poll cadences for the actions list.
//
// Deliberately adaptive rather than a flat interval. A command lands in about
// a second, so what matters is the few seconds AFTER one is issued; the rest of
// the time this page is a wall display that nobody is watching closely.
//
// Not Realtime, though the CRM uses it elsewhere: fleet_commands denies
// anon/authenticated outright (mig 475), and postgres_changes honours RLS, so a
// browser subscription would receive nothing. Opening a hole for it would
// expose the whole command stream to any signed-in user to save a poll on one
// admin page. The GET route already applies the per-location permission checks.
// A real shell stays OUT of the CRM, on purpose.
//
// This whole feature works by sending an action NAME that the Pi maps to a
// fixed command — that is what stops a compromised admin session becoming root
// on a box inside the gym. A web terminal here would hand back precisely the
// capability the design spends its effort removing.
//
// So the portal POINTS AT the tool instead of becoming it: Tailscale's own
// console offers browser SSH, authenticated by Tailscale, audited by Tailscale
// and gated by the tailnet ACL. Nothing about that session flows through the
// CRM. `?q=` filters the machine list to the one device.
const TAILSCALE_MACHINES = 'https://login.tailscale.com/admin/machines'

const BUSY_POLL_MS = 2000
const IDLE_POLL_MS = 20000

export default function FleetAdmin({
  devices,
  screens = [],
  locations = [],
  displays = [],
  commands: initialCommands,
  isMaster,
  healthUnread = false,
  commandsUnread = false,
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(null)
  const [confirming, setConfirming] = useState(null)
  const [typed, setTyped] = useState('')
  const [notice, setNotice] = useState(null)
  const [commands, setCommands] = useState(initialCommands)
  // The page could not read the list, until a poll brings it.
  const [unread, setUnread] = useState(commandsUnread)
  const [token, setToken] = useState(null)
  const [shot, setShot] = useState(null)

  // Anything still in flight means a result is imminent — poll fast until the
  // queue drains, then fall back so an idle page is not chatty.
  const hasPending = commands.some((c) => c.status === 'pending' || c.status === 'claimed')
  // Mirrored into a ref so the self-scheduling poll below reads the CURRENT
  // value without the effect re-subscribing on every status change. Written in
  // an effect, not during render — React 19 rejects touching a ref mid-render,
  // and rightly: it makes the render impure.
  const pendingRef = useRef(hasPending)
  useEffect(() => { pendingRef.current = hasPending }, [hasPending])

  const refresh = useCallback(async () => {
    try {
      const res = await fetch('/api/admin/fleet/commands', { cache: 'no-store' })
      const json = await res.json()
      if (json.ok && Array.isArray(json.commands)) { setCommands(json.commands); setUnread(false) }
    } catch {
      // A failed poll is not worth surfacing — the next one is 2-20s away.
    }
  }, [])

  useEffect(() => {
    let handle
    let cancelled = false
    const tick = async () => {
      // Nothing changes for a hidden tab, and a wall-mounted admin screen left
      // open overnight should not poll until morning.
      if (document.visibilityState === 'visible') await refresh()
      if (!cancelled) handle = setTimeout(tick, pendingRef.current ? BUSY_POLL_MS : IDLE_POLL_MS)
    }
    handle = setTimeout(tick, pendingRef.current ? BUSY_POLL_MS : IDLE_POLL_MS)

    // Catch up immediately on return rather than waiting out the idle interval.
    const onVisible = () => { if (document.visibilityState === 'visible') refresh() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      clearTimeout(handle)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [refresh])

  // Shut-down devices never alert, so they need somewhere to stay visible.
  const poweredOff = devices.filter((d) => d.health?.suppressed_until)

  async function issue(deviceName, action) {
    setBusy(`${deviceName}:${action}`)
    setNotice(null)
    try {
      const res = await fetch('/api/admin/fleet/commands', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device_name: deviceName, action }),
      })
      const json = await res.json()
      if (!res.ok || !json.ok) {
        setNotice({ tone: 'error', text: json.error || 'Could not issue the command' })
      } else {
        setNotice({
          tone: 'ok',
          text: `${ACTIONS[action].label} sent to ${deviceName}. `
            + 'It expires in 2 minutes if the device is offline.',
        })
        // Show the pending row straight away; the poll takes over from here.
        refresh()
      }
    } catch {
      setNotice({ tone: 'error', text: 'Could not reach the server' })
    } finally {
      setBusy(null)
      setConfirming(null)
      setTyped('')
    }
  }

  function onAction(device, action) {
    // Anything that can strand or disrupt gets a confirm step; only the
    // stranding class demands the name be typed.
    if (ACTIONS[action].danger === 'safe') return issue(device.device_name, action)
    setConfirming({ device, action })
    setTyped('')
  }

  // The bucket is private, so a fresh signed URL is minted per view rather
  // than a link being stored anywhere. It expires in minutes.
  async function viewShot(commandId, deviceName) {
    setShot({ deviceName, url: null, loading: true })
    try {
      const res = await fetch(`/api/admin/fleet/screenshot/${commandId}`)
      const json = await res.json()
      if (json.ok) setShot({ deviceName, url: json.url, loading: false })
      else setShot({ deviceName, url: null, loading: false, error: json.error || 'Not available' })
    } catch {
      setShot({ deviceName, url: null, loading: false, error: 'Could not load' })
    }
  }

  async function rotateToken(deviceName) {
    setBusy(`${deviceName}:token`)
    try {
      const res = await fetch(`/api/admin/fleet/devices/${deviceName}/token`, { method: 'POST' })
      const json = await res.json()
      if (json.ok) {
        // The instructions differ by role: a screen's token is typed into the
        // box's provisioning screen, a Pi's goes in its agent.env.
        setToken({ deviceName, value: json.token, role: screens.some((s) => s.device_name === deviceName) ? 'screen' : 'pi' })
        // hasToken is read server-side, so the row must be re-read to flip it.
        router.refresh()
      } else setNotice({ tone: 'error', text: json.error || 'Could not issue a token' })
    } catch {
      setNotice({ tone: 'error', text: 'Could not reach the server' })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="max-w-6xl flex flex-col gap-8 px-4 py-5 md:px-8">
      <PageHeader
        title="Studio devices"
        context="Remote actions for the Raspberry Pis driving the TVs and the heart-rate bridge."
        className="mb-0"
      />

      {notice && (notice.tone === 'error'
        ? <NoteStrip>{notice.text}</NoteStrip>
        : <p role="status" className="rounded-lg bg-tone-mint p-3 text-sm text-tone-mint-ink">{notice.text}</p>)}

      {healthUnread && (
        <NoteStrip tone="apricot">We couldn&rsquo;t read which devices are online or powered off. The buttons still work. Reload to try again.</NoteStrip>
      )}

      {poweredOff.length > 0 && (
        <section className="rounded-lg bg-tone-apricot p-4 text-sm text-tone-apricot-ink">
          <h2 className="text-base font-semibold">Powered off</h2>
          <p className="mt-1">
            These devices will not raise alerts. Each one needs somebody to
            physically power it back on.
          </p>
          <ul className="mt-2 space-y-1">
            {poweredOff.map((d) => (
              <li key={d.device_name}>
                <span className="font-semibold">{d.label || d.device_name}</span>
                {', off since '}
                {timeAgo(d.health.state_since) || 'recently'}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(screens.length > 0 || isMaster) && (
        <ScreensSection
          screens={screens}
          locations={locations}
          displays={displays}
          isMaster={isMaster}
          onChanged={() => router.refresh()}
          onIssueToken={rotateToken}
          busy={busy}
        />
      )}

      {devices.length > 0 && (
        <section>
          <h2 className="mb-2 text-base font-semibold text-un1t-text green:text-lg green:font-bold">Raspberry Pis</h2>
          <ul className="divide-y divide-un1t-border border-y border-un1t-border">
            {devices.map((device) => {
              const actions = availableActions(device.role, (key) => (
                key === 'fleet_admin' ? device.canAdmin : device.canRestart
              ))
              const state = device.health?.state
              return (
                <li key={device.device_name} className="flex flex-wrap gap-x-8 gap-y-3 py-4">
                  <div className="min-w-0 flex-[1_1_280px] space-y-1.5">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <p className="min-w-0 break-words text-base font-semibold text-un1t-text">{device.label || device.device_name}</p>
                      {state
                        ? <Tag tone={STATE_TONE[state] || 'neutral'}>{state === 'ok' ? 'Online' : sentence(state)}</Tag>
                        : healthUnread && <Tag tone="apricot">Not known</Tag>}
                    </div>
                    <p className="break-words text-sm text-un1t-subtle">
                      {device.device_name}
                      {device.location ? ` · ${device.location}` : ''}
                      {device.role ? ` · ${device.role}` : ''}
                    </p>
                    {!device.claimed && (
                      <p className="text-sm text-tone-apricot-ink">
                        Discovered on the tailnet but not assigned to a studio yet.
                        {isMaster ? ' Assign it a location and role to enable actions.' : ''}
                      </p>
                    )}
                    {device.role === 'kiosk' && device.claimed && (
                      <p className="text-sm text-un1t-subtle">
                        {device.lastRenderAt
                          ? `Screen last drew ${timeAgo(device.lastRenderAt)}`
                          : 'Screen never reported. Redeploy the kiosk to enable render monitoring.'}
                      </p>
                    )}
                    {device.claimed && !device.hasToken && (
                      <p className="text-sm text-un1t-subtle">
                        No agent token issued. Actions will expire undelivered until
                        the Pi has one.
                      </p>
                    )}
                  </div>

                  <div className="flex-[1_1_320px] space-y-2">
                    {actions.length > 0 && (
                      <div className="flex flex-wrap gap-2 md:justify-end">
                        {actions.map(({ action, label, danger }) => (
                          <Button
                            key={action}
                            size="sm"
                            className="max-md:h-11"
                            variant={danger === 'safe' ? 'secondary' : 'danger'}
                            loading={busy === `${device.device_name}:${action}`}
                            onClick={() => onAction(device, action)}
                          >
                            {label}
                          </Button>
                        ))}
                      </div>
                    )}
                    {(device.canAdmin || isMaster) && (
                      <div className="flex flex-wrap items-center gap-2 md:justify-end">
                        {device.canAdmin && (
                          <Button
                            as="a"
                            size="sm"
                            variant="ghost"
                            className="max-md:h-11"
                            href={`${TAILSCALE_MACHINES}?q=${encodeURIComponent(device.device_name)}`}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            Shell (Tailscale) ↗
                          </Button>
                        )}
                        {isMaster && (
                          <Button
                            size="sm"
                            variant="ghost"
                            className="max-md:h-11"
                            loading={busy === `${device.device_name}:token`}
                            onClick={() => rotateToken(device.device_name)}
                          >
                            {device.hasToken ? 'Rotate agent token' : 'Issue agent token'}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section>
        <h2 className="mb-2 text-base font-semibold text-un1t-text green:text-lg green:font-bold">Recent actions</h2>
        {unread ? (
          <NoteStrip tone="apricot">We couldn&rsquo;t load the recent actions. This page tries again on its own.</NoteStrip>
        ) : commands.length === 0 ? (
          <EmptyState title="Nothing yet" description="Actions you take will be logged here." />
        ) : (
          <ul className="divide-y divide-un1t-border border-y border-un1t-border text-sm">
            {commands.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-3">
                <div className="min-w-0 flex-[1_1_280px] break-words">
                  <span className="font-semibold text-un1t-text">{ACTIONS[c.action]?.label || c.action}</span>
                  <span className="text-un1t-subtle">
                    {' · '}{c.device_name}
                    {c.profiles?.full_name ? ` · ${c.profiles.full_name}` : ''}
                  </span>
                  {c.error ? <p className="text-tone-rose-ink">{c.error}</p> : null}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {c.screenshot_path && (
                    <button type="button" onClick={() => viewShot(c.id, c.device_name)} className={`max-md:min-h-[44px] ${TEXT_LINK}`}>
                      View<span className="sr-only"> the capture from {c.device_name}</span>
                    </button>
                  )}
                  <span className="text-un1t-subtle">{timeAgo(c.issued_at)}</span>
                  <Tag tone={STATUS_TONE[c.status] || 'neutral'}>
                    {/* 'succeeded' would be a lie for a shutdown: the device
                        is gone and is not coming back on its own. */}
                    {c.action === 'shutdown' && c.status === 'succeeded' ? 'Halted' : sentence(c.status)}
                  </Tag>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Modal
        open={Boolean(confirming)}
        onClose={() => { setConfirming(null); setTyped('') }}
        title={confirming ? `${ACTIONS[confirming.action].label}: ${confirming.device.label || confirming.device.device_name}` : ''}
        footer={confirming && (
          <>
            <Button variant="secondary" className="max-md:h-11" onClick={() => { setConfirming(null); setTyped('') }}>Cancel</Button>
            <Button
              variant="danger"
              className="max-md:h-11"
              disabled={
                ACTIONS[confirming.action].danger === 'stranding'
                && typed.trim() !== confirming.device.device_name
              }
              loading={busy === `${confirming.device.device_name}:${confirming.action}`}
              onClick={() => issue(confirming.device.device_name, confirming.action)}
            >
              {ACTIONS[confirming.action].label}
            </Button>
          </>
        )}
      >
        {confirming && (
          <div className="space-y-4">
            <p className="text-sm text-un1t-text">{ACTIONS[confirming.action].blurb}</p>

            {ACTIONS[confirming.action].danger === 'stranding' && (
              <>
                <NoteStrip>
                  <strong>{confirming.device.device_name}</strong> will stay off
                  until someone physically power-cycles it. There is no way to
                  switch it back on remotely.
                </NoteStrip>
                <Field id="fleet-confirm-name" label={`Type ${confirming.device.device_name} to confirm`}>
                  {(props) => (
                    <input
                      {...props}
                      className={`${INPUT} w-full`}
                      value={typed}
                      onChange={(e) => setTyped(e.target.value)}
                      autoComplete="off"
                    />
                  )}
                </Field>
              </>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(shot)}
        onClose={() => setShot(null)}
        title={shot ? `Screen capture: ${shot.deviceName}` : ''}
        size="lg"
      >
        {shot && (
          <div className="space-y-3">
            {shot.loading && <Loading label="Loading the capture" />}
            {shot.error && <NoteStrip>We couldn&rsquo;t show this capture. {shot.error}</NoteStrip>}
            {shot.url && (
              <>
                { }
                <img src={shot.url} alt={`What ${shot.deviceName} is displaying`}
                     className="w-full rounded-lg border border-un1t-border" />
                <p className="text-sm text-un1t-subtle">
                  Deleted automatically after 24 hours. Shows member names and
                  heart rates, so treat it as health data.
                </p>
              </>
            )}
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(token)}
        onClose={() => setToken(null)}
        title="Agent token"
        footer={token && <Button className="max-md:h-11" onClick={() => setToken(null)}>Done</Button>}
      >
        {token && (
          <div className="space-y-3">
            {token.role === 'screen' ? (
              <p className="text-sm">
                Enter this on <strong>{token.deviceName}</strong> at provisioning, on the
                UN1T Screen setup screen. It is shown once and cannot be retrieved again.
              </p>
            ) : (
              <p className="text-sm">
                Copy this into <code>/etc/un1t-pi/agent.env</code> on{' '}
                <strong>{token.deviceName}</strong> as <code>FLEET_AGENT_TOKEN</code>,
                then restart the agent. It is shown once and cannot be retrieved again.
              </p>
            )}
            <pre className="whitespace-pre-wrap break-all rounded-lg border border-un1t-border bg-un1t-control p-3 text-sm text-un1t-text">
              {token.value}
            </pre>
          </div>
        )}
      </Modal>
    </div>
  )
}
