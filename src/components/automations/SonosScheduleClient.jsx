// SONOS.13 — the studio-music operator surface. Talks to the routes under
// src/app/api/sonos/** (read their doc comments before touching this file —
// the response shapes here are matched exactly, not guessed):
//   GET  /api/sonos/household            → connection + live players/favourites
//   GET  /api/sonos/schedules            → this location's schedules
//   POST /api/sonos/schedules            → create
//   PATCH/DELETE /api/sonos/schedules/[id]
//   POST /api/sonos/schedules/[id]/run-now
//
// Visual style mirrors ClassClimateCard/BathroomClimateCard (the closest
// "operator-facing automation config card" siblings) and the CRUD shape
// mirrors TapoDevicesClient (a list of independently-editable entities, not
// a single PUT-a-config-blob card) — sonos_schedules is a list resource
// (mig-backed, POST creates, PATCH/DELETE address one row by id), so a
// studio can run more than one named schedule (e.g. "Weekday classes" and
// "Weekend chill") each with its own speakers and windows.
//
// The OAuth connect/callback dance lives entirely in src/app/api/sonos/
// connect + callback — this file only ever LINKS to /api/sonos/connect
// (a real browser navigation: it 302s to Sonos, so it must be an <a>, never
// a fetch()) and reads the `?sonos=` status callback.js redirects back with.

'use client'

import { Suspense, useState, useEffect, useCallback } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { AlertTriangle, Music2, ExternalLink, Plus } from 'lucide-react'
import { Button, buttonClasses, EmptyState, Loading } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
// TZ.10 — the studio's clock: GET /api/sonos/schedules returns the zone the
// schedules' windows are wall clock in, and everything below takes it.
import { resolveZone } from '@shared/zoned-time'
import SonosLiveControl from './SonosLiveControl'
import SonosScheduleCard from './SonosScheduleCard'
import ReadFailedNote from '@/components/settings/ReadFailedNote'
import { ResultLine, TOUCH } from './device-parts'

export { fmtScheduleTime, scheduleHealth, untilMidnightTonightIso } from './sonos-schedule-health'

// Every value src/app/api/sonos/callback/route.js can redirect back with,
// verified against that file directly (not assumed): denied, bad_callback,
// not_configured (x2 — dormant/misconfigured and CRON_SECRET unset),
// bad_state, state_expired, exchange_failed, no_household, pick_household
// (handled separately below — it needs an interactive picker, not a
// banner), bad_household, household_taken (x2 — pre-check and the 23505
// race), save_failed (x2 — clash lookup and the final upsert), connected.
const CALLBACK_MESSAGES = {
  connected: {
    tone: 'success',
    text: 'Sonos connected. Set up a schedule below.',
  },
  denied: {
    tone: 'warning',
    text: 'The Sonos connection was cancelled on the Sonos side — nothing changed here.',
  },
  bad_callback: {
    tone: 'error',
    text: 'That connection link was incomplete. Try connecting again below.',
  },
  not_configured: {
    tone: 'info',
    text: "Sonos isn't configured on this deploy yet, so there was nothing to connect.",
  },
  bad_state: {
    tone: 'error',
    text: "That connection link wasn't valid (it may be stale). Try connecting again below.",
  },
  state_expired: {
    tone: 'warning',
    text: 'That connection attempt took too long and expired — links are only valid for 10 minutes. Try connecting again below.',
  },
  exchange_failed: {
    tone: 'error',
    text: "Sonos didn't accept that connection attempt. Try again below.",
  },
  no_household: {
    tone: 'error',
    text: 'That Sonos account has no households set up. Add speakers to it in the Sonos app, then try connecting again.',
  },
  bad_household: {
    tone: 'error',
    text: "The Sonos household you picked isn't available on that account any more. Try connecting again below.",
  },
  household_taken: {
    tone: 'error',
    text: "That Sonos household is already connected to another location on this account. There's no way to disconnect it from in here yet — an engineer will need to free it up in the database before this location can link it.",
  },
  save_failed: {
    tone: 'error',
    text: 'Saving the Sonos connection failed. Try again below, and let an engineer know if it keeps happening.',
  },
}

function toneClasses(tone) {
  if (tone === 'success') return 'bg-tone-mint text-tone-mint-ink'
  if (tone === 'warning') return 'bg-tone-apricot text-tone-apricot-ink'
  if (tone === 'error') return 'bg-tone-rose text-tone-rose-ink'
  return 'bg-un1t-surface text-un1t-subtle' // info
}

const HEADING = 'text-base font-semibold text-un1t-text green:text-lg green:font-bold'

// useSearchParams wants dynamic rendering; the Suspense boundary lets
// Next.js skip prerender at build time (same pattern as src/app/login/page.js).
export default function SonosScheduleClient({ locationName, canConnect = true }) {
  return (
    <Suspense fallback={<Loading />}>
      <SonosScheduleInner locationName={locationName} canConnect={canConnect} />
    </Suspense>
  )
}

function SonosScheduleInner({ locationName, canConnect }) {
  const router = useRouter()
  const searchParams = useSearchParams()

  // Captured once on mount (lazy initializer), then the URL is stripped so a
  // refresh or back-navigation doesn't replay a stale banner.
  const [callback] = useState(() => ({
    status: searchParams.get('sonos'),
    ids: (searchParams.get('ids') || '').split(',').map((s) => s.trim()).filter(Boolean),
  }))
  useEffect(() => {
    if (callback.status) router.replace('/automations/sonos', { scroll: false })
  }, [callback.status, router])

  const [household, setHousehold] = useState(null)
  const [loading, setLoading] = useState(true)
  // CHANNELREAD.1 — true when the household read failed (a non-2xx, a
  // network error, or `db_error`). Renders the shared ReadFailedNote, like
  // the other connection screens, and nothing that can act.
  const [loadError, setLoadError] = useState(false)

  const loadHousehold = useCallback(async () => {
    try {
      const res = await fetch('/api/sonos/household')
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Failed to load Sonos status')
      // CHANNELREAD.1 — `db_error` means OUR read of sonos_connections
      // failed, not that the studio has no Sonos. It is a load error (Try
      // again), never the not-connected panel and its Connect Sonos button.
      if (j.connected === false && j.reason === 'db_error') {
        throw new Error('sonos_connections read failed (db_error)')
      }
      setHousehold(j)
      setLoadError(false)
    } catch (e) {
      console.error('[sonos] household load failed:', e?.message || e)
      setLoadError(true)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { loadHousehold() }, [loadHousehold])

  // `connected` gates the schedule LIST — it's our own DB, unaffected by
  // whether Sonos itself is answering right now. `canEditSchedules` additionally
  // requires `reachable` and gates EDITING — new windows, speaker picks and
  // favourites all need live Sonos data. An unreachable cloud must not hide the
  // existing schedules and their health state; it should only disable changing
  // them (see SchedulesSection's `canEdit` prop).
  const connected = Boolean(household?.connected)
  const canEditSchedules = Boolean(connected && household?.reachable)

  // null until a read has worked: "no schedules" is a claim we can only make then.
  const [schedules, setSchedules] = useState(null)
  // The zone the schedules' windows are wall clock in, from the same response.
  // resolveZone(undefined) is the platform default, for a response without it.
  const [schedZone, setSchedZone] = useState(() => resolveZone(undefined))
  const [schedLoading, setSchedLoading] = useState(false)
  const [schedError, setSchedError] = useState(null)

  const loadSchedules = useCallback(async () => {
    setSchedLoading(true)
    try {
      const res = await fetch('/api/sonos/schedules')
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Failed to load schedules')
      setSchedules(j.schedules || [])
      setSchedZone(resolveZone(j.timezone))
      setSchedError(null)
    } catch (e) {
      setSchedError(e.message)
    } finally {
      setSchedLoading(false)
    }
  }, [])

  useEffect(() => {
    if (connected) loadSchedules()
  }, [connected, loadSchedules])

  // Mirrors the per-minute reconcile cron so last_applied/last_state on
  // screen don't need a manual refresh to catch up. Keyed on `connected`,
  // not `canEditSchedules` — the health state is our own DB and stays worth
  // refreshing even while Sonos itself is unreachable.
  useEffect(() => {
    if (!connected) return undefined
    const t = setInterval(loadSchedules, 60_000)
    return () => clearInterval(t)
  }, [connected, loadSchedules])

  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState(null)

  async function addSchedule() {
    setAdding(true); setAddError(null)
    try {
      const res = await fetch('/api/sonos/schedules', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'New schedule', enabled: false, player_ids: [], windows: [] }),
      })
      const j = await res.json()
      if (!res.ok || j.success === false) throw new Error(j.error || 'Could not create a schedule')
      await loadSchedules()
    } catch (e) {
      setAddError(e.message)
    } finally {
      setAdding(false)
    }
  }

  const msg = callback.status && callback.status !== 'pick_household' ? CALLBACK_MESSAGES[callback.status] : null
  // pick_household needs its own interactive panel (below), not a plain
  // banner — and showing the generic "Connect Sonos" retry underneath it
  // would invite restarting the whole OAuth round trip instead of using the
  // fresh-code re-pick link that panel already offers.
  const showGenericNotConnected = callback.status !== 'pick_household'

  return (
    <div className="space-y-8">
      {msg && (
        <div role={msg.tone === 'error' ? 'alert' : 'status'} className={`rounded-lg p-3 text-sm ${toneClasses(msg.tone)}`}>
          {msg.text}
        </div>
      )}

      {callback.status === 'pick_household' && callback.ids.length > 0 && (
        <HouseholdPicker ids={callback.ids} locationName={locationName} />
      )}

      {loading && (
        <Loading label="Loading Sonos status…" />
      )}

      {!loading && loadError && (
        <div className="rounded-lg bg-un1t-surface p-4">
          <ReadFailedNote what="the Sonos connection" onRetry={loadHousehold} />
        </div>
      )}

      {!loading && !loadError && household && !household.connected && showGenericNotConnected && (
        <NotConnectedPanel canConnect={canConnect} reason={household.reason} />
      )}

      {!loading && !loadError && household?.connected && !household.reachable && (
        <UnreachableNotice statusCode={household.statusCode} />
      )}

      {/* SONOSGRP.3 — live controls per current Sonos GROUP, no schedule
          required (Hatch has a connected household but zero schedules).
          Rendered whenever the household answered with groups — always, not
          only when the schedule list is empty. onRegrouped is the household
          refetch: group ids are ephemeral, so when a strip learns its id is
          stale the section heals itself to the new grouping. */}
      {!loading && !loadError && connected && household?.reachable && (household.groups?.length > 0) && (
        <LiveNowSection
          groups={household.groups}
          players={household.players || []}
          favorites={household.favorites || []}
          onRegrouped={loadHousehold}
        />
      )}

      {!loading && !loadError && connected && (
        <SchedulesSection
          canEdit={canEditSchedules}
          players={household.players || []}
          favorites={household.favorites || []}
          favoritesFailed={Boolean(household.favoritesFailed)}
          onRetryFavorites={loadHousehold}
          schedules={schedules}
          zone={schedZone}
          schedLoading={schedLoading}
          schedError={schedError}
          onReload={loadSchedules}
          onAdd={addSchedule}
          adding={adding}
          addError={addError}
        />
      )}
    </div>
  )
}

function NotConnectedPanel({ reason, canConnect }) {
  if (reason === 'not_configured') {
    return (
      <div className="rounded-xl bg-un1t-surface p-5 green:rounded-[16px]">
        <div className="flex items-center gap-2">
          <Music2 size={18} className="text-un1t-subtle" aria-hidden="true" />
          <h2 className={HEADING}>Studio music isn&apos;t set up yet</h2>
        </div>
        <p className="mt-1 max-w-prose text-sm text-un1t-subtle">
          Sonos isn&apos;t configured on this deploy yet — ask an engineer to add the Sonos credentials before this can be connected.
        </p>
      </div>
    )
  }

  const detail = {
    refresh_failed: "Sonos revoked or expired this studio's connection. Reconnect to restore control.",
    household_gone: "The Sonos household this studio was linked to no longer exists on Sonos's side (the system was reset or set up again), so its speakers can't be reached. Reconnect to link the current one.",
  }[reason] || "This studio hasn't connected a Sonos system yet."

  const buttonLabel = reason === 'refresh_failed' || reason === 'household_gone' ? 'Reconnect Sonos' : 'Connect Sonos'

  return (
    <div className="rounded-xl bg-un1t-surface p-5 green:rounded-[16px]">
      <div className="flex items-center gap-2">
        <Music2 size={18} className="text-un1t-subtle" aria-hidden="true" />
        <h2 className={HEADING}>Studio music</h2>
      </div>
      <p className="mt-1 max-w-prose text-sm text-un1t-subtle">{detail}</p>
      {canConnect ? (
        <a
          href="/api/sonos/connect"
          className={buttonClasses({ className: 'mt-4 max-md:min-h-[44px]' })}
        >
          <ExternalLink size={16} aria-hidden="true" /> {buttonLabel}
        </a>
      ) : (
        <p className="mt-3 text-sm text-un1t-text">Ask an owner or manager to connect it.</p>
      )}
    </div>
  )
}

function UnreachableNotice({ statusCode }) {
  return (
    <NoteStrip tone="apricot">
      <p className="font-semibold">Sonos isn&apos;t answering right now</p>
      <p className="mt-1 max-w-prose">
        The connection itself is fine, but the Sonos cloud isn&apos;t responding
        {typeof statusCode === 'number' ? ` (HTTP ${statusCode})` : ''} right now. Scheduled playback
        keeps running on its own — this only affects the controls on this page. Try refreshing shortly.
      </p>
    </NoteStrip>
  )
}

function HouseholdPicker({ ids, locationName }) {
  return (
    <div className="rounded-lg bg-tone-apricot p-4 text-sm text-tone-apricot-ink">
      <p className="font-semibold">Pick a Sonos household</p>
      <p className="mt-1 max-w-prose">
        That Sonos account has more than one household, so we can&apos;t tell which one is{' '}
        {locationName || 'this studio'} automatically — guessing is exactly how the wrong studio got linked
        to the wrong system before, so choose below rather than picking blind. If you&apos;re not sure which
        is which, check the Sonos app installed at the studio. Choosing sends you back to Sonos to finish
        connecting.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {ids.map((id) => (
          <a
            key={id}
            href={`/api/sonos/connect?household_id=${encodeURIComponent(id)}`}
            className={buttonClasses({ variant: 'secondary', size: 'sm', className: 'max-w-full break-all max-md:h-auto max-md:min-h-[44px]' })}
          >
            Use {id}
          </a>
        ))}
      </div>
    </div>
  )
}

// SONOSGRP.3 — one live-control strip per current Sonos group, keyed by the
// (ephemeral) group id. Only rendered while connected AND reachable, so the
// strips are always editable — there is no read-only fallback to design for:
// with the Sonos cloud not answering there are no groups to list at all.
// Never touches sonos_schedules; a group's name falls back to its first
// player's NAME (Sonos allows unnamed groups, and a raw RINCON_… id tells
// an operator nothing), then the raw ids as a last resort.
function LiveNowSection({ groups, players, favorites, onRegrouped }) {
  return (
    <section>
      <div className="mb-3">
        <h2 className={HEADING}>Live now</h2>
        <p className="mt-0.5 text-sm text-un1t-subtle">What&apos;s playing on each speaker group right now.</p>
      </div>
      <ul className="divide-y divide-un1t-border border-y border-un1t-border">
      {groups.map((g) => {
        const count = Array.isArray(g.playerIds) ? g.playerIds.length : 0
        const fallbackName = players.find((p) => p.id === g.playerIds?.[0])?.name
        return (
          <li key={g.id} className="py-4">
            <div className="mb-2 flex items-baseline justify-between gap-3">
              <p className="min-w-0 break-words text-base font-semibold text-un1t-text">{g.name || fallbackName || g.playerIds?.[0] || g.id}</p>
              <p className="shrink-0 text-sm text-un1t-subtle">
                {count} speaker{count === 1 ? '' : 's'}
              </p>
            </div>
            <SonosLiveControl groupId={g.id} favorites={favorites} editable={true} onRegrouped={onRegrouped} />
          </li>
        )
      })}
      </ul>
    </section>
  )
}

// `canEdit` is false whenever the Sonos cloud isn't reachable — the schedule
// list itself is still shown (it's our own DB), but nothing that needs live
// players/favourites renders as editable. See the `connected`/`canEditSchedules`
// split in SonosScheduleInner above.
function SchedulesSection({ canEdit, players, favorites, favoritesFailed, onRetryFavorites, schedules, zone, schedLoading, schedError, onReload, onAdd, adding, addError }) {
  const hasPlayers = players.length > 0
  const hasFavorites = favorites.length > 0

  const refresh = (
    <Button size="sm" variant="secondary" className={`shrink-0 ${TOUCH}`} onClick={onReload}>
      {schedLoading ? 'Refreshing…' : 'Refresh'}
    </Button>
  )

  return (
    <section className="space-y-4">
      <h2 className={HEADING}>Schedules</h2>
      {canEdit && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm font-medium text-tone-mint-ink">
              Sonos connected · {players.length} speaker{players.length === 1 ? '' : 's'} ✓
            </p>
            {refresh}
          </div>
          {!hasPlayers && (
            <ResultLine tone="warn">No speakers found on this Sonos system — add one in the Sonos app, then refresh.</ResultLine>
          )}
          {favoritesFailed ? (
            // A failed favourites fetch is NOT the same fact as a genuinely
            // favourite-less account (the groups call already proved the
            // household itself answered) — say so, and offer a retry rather
            // than a false "nothing saved" statement that also silently
            // blocks adding a window.
            <NoteStrip>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <span>Couldn&apos;t load favourites from Sonos just now — that&apos;s a loading problem, not an empty account.</span>
                <Button size="sm" variant="secondary" className={TOUCH} onClick={onRetryFavorites}>Retry</Button>
              </div>
            </NoteStrip>
          ) : !hasFavorites && (
            <ResultLine tone="warn">
              No favourites saved on this Sonos system — save one (a playlist or station) in the Sonos app so a
              window has something to play.
            </ResultLine>
          )}
          <p className="max-w-prose text-sm text-un1t-subtle">
            Each window is applied once, right at the moment it opens — volume set (per speaker, where a
            speaker has its own level), then the favourite starts playing — and paused once, when it closes. Nothing re-applies in between: if someone pauses the
            music or changes the volume mid-window, it stays that way until the next window opens.
          </p>
        </div>
      )}

      {!canEdit && (
        <div className="flex items-center justify-between gap-3">
          <p className="max-w-prose text-sm text-un1t-subtle">
            Showing your saved schedules read-only below — speakers, favourites and editing come back once
            Sonos answers again.
          </p>
          {refresh}
        </div>
      )}

      {/* Never "no schedules" on a failed read: say it could not be loaded. */}
      {schedError && (schedules === null ? (
        <div role="alert" className="rounded-xl bg-un1t-surface green:rounded-[16px]">
          <EmptyState
            tone="rose"
            icon={<AlertTriangle size={24} />}
            title="We couldn’t load the schedules"
            description={`${schedError.replace(/\.$/, '')}. Nothing has been changed. This page tries again every minute.`}
          />
        </div>
      ) : (
        <NoteStrip>{schedError}</NoteStrip>
      ))}

      {schedules === null && !schedError && <Loading label="Loading the schedules…" />}

      {schedules?.length === 0 && !schedLoading && (
        <p className="text-sm text-un1t-subtle">
          No schedules yet{canEdit ? ' — add one below to start playing music on a timer.' : '.'}
        </p>
      )}

      {(schedules || []).map((s) => (
        <SonosScheduleCard key={s.id} schedule={s} zone={zone} players={players} favorites={favorites} onReload={onReload} editable={canEdit} />
      ))}

      {canEdit && (
        <div>
          <Button variant="secondary" className={TOUCH} icon={Plus} onClick={onAdd} loading={adding}>Add a schedule</Button>
          {addError && <ResultLine tone="error" role="alert" className="mt-2">{addError}</ResultLine>}
        </div>
      )}
    </section>
  )
}
