'use client'

// StudioManagementPanel — door list + per-door unlock buttons.
//
// Lists every door from the active location's UniFi controller via
// /api/studio-management/doors. Clicking a button POSTs to the
// /unlock endpoint, which calls remoteUnlockDoor() on the controller.
// The relay opens for whatever duration the door is configured
// for in UniFi (typical: 5 seconds), then re-locks.
//
// UX details:
//   - Two-stage button: click once to "arm", click again within 3s
//     to actually fire. Stops a stray tap from buzzing the door
//     for everyone in the studio. Pattern matches how UniFi's own
//     mobile app does it.
//   - Per-door spinner during the request.
//   - "Unlocked just now" badge fades after 5s so the operator can
//     see the action took.

import { useEffect, useState } from 'react'
import { DoorOpen, Loader2, AlertCircle, CheckCircle2, RefreshCw } from 'lucide-react'
import { Button, EmptyState, Loading } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import AcControlPanel from './AcControlPanel'

export default function StudioManagementPanel() {
  const [doors, setDoors] = useState(null)
  const [loadError, setLoadError] = useState(null)
  const [refreshing, setRefreshing] = useState(false)

  async function loadDoors() {
    setRefreshing(true)
    setLoadError(null)
    try {
      const r = await fetch('/api/studio-management/doors', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setLoadError(j.error || `Failed to load doors (${r.status})`)
        setDoors([])
      } else {
        setDoors(j.data || [])
      }
    } catch (e) {
      setLoadError(e.message || 'Network error')
      setDoors([])
    } finally {
      setRefreshing(false)
    }
  }

  useEffect(() => { loadDoors() }, [])

  return (
    <div className="space-y-8">
      {/* Air conditioning — Sensibo-controlled, with a 90-min auto-off
          timer enforced by /api/cron/ac-auto-off. */}
      <AcControlPanel />

      <section>
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-un1t-text green:text-lg green:font-bold">Doors</h2>
          <Button
            variant="secondary"
            size="sm"
            className="max-md:h-11"
            onClick={loadDoors}
            loading={refreshing}
            icon={RefreshCw}
          >
            Refresh
          </Button>
        </div>

        {loadError && (
          <NoteStrip>
            <p>We couldn&rsquo;t load the doors. {loadError}</p>
            <p className="mt-1">
              If UniFi isn&rsquo;t configured for this location yet, ask a master to fill in the controller settings under Settings → Locations.
            </p>
          </NoteStrip>
        )}

        {doors === null && !loadError && <Loading label="Loading doors" />}

        {doors && doors.length === 0 && !loadError && (
          <EmptyState
            icon={<DoorOpen className="h-6 w-6" />}
            title="No doors found on the controller"
            description="Add at least one door in the UniFi Access console."
          />
        )}

        {doors && doors.length > 0 && (
          <div className="grid gap-3 sm:grid-cols-2">
            {doors.map(d => (
              <DoorTile key={d.id} door={d} />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function DoorTile({ door }) {
  const [stage, setStage] = useState('idle') // 'idle' | 'armed' | 'unlocking' | 'unlocked' | 'error'
  const [error, setError] = useState(null)

  // Auto-disarm after 3s of "armed" inactivity. Tap-twice-to-unlock
  // is only protective if the second tap is intentional.
  useEffect(() => {
    if (stage !== 'armed') return
    const id = setTimeout(() => setStage('idle'), 3000)
    return () => clearTimeout(id)
  }, [stage])

  // Fade the "unlocked" badge after 5s.
  useEffect(() => {
    if (stage !== 'unlocked') return
    const id = setTimeout(() => setStage('idle'), 5000)
    return () => clearTimeout(id)
  }, [stage])

  async function fire() {
    setStage('unlocking')
    setError(null)
    try {
      const r = await fetch('/api/studio-management/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ door_id: door.id, door_name: door.name }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        setError(j.error || `Unlock failed (${r.status})`)
        setStage('error')
        return
      }
      setStage('unlocked')
    } catch (e) {
      setError(e.message || 'Network error')
      setStage('error')
    }
  }

  function handleClick() {
    if (stage === 'idle' || stage === 'error') {
      setStage('armed')
      setError(null)
      return
    }
    if (stage === 'armed') {
      fire()
    }
    // unlocking / unlocked → ignore extra clicks until state resets
  }

  const labelByStage = {
    idle: 'Tap to unlock',
    armed: 'Tap again to confirm',
    unlocking: 'Unlocking…',
    unlocked: 'Unlocked',
    error: 'Try again',
  }

  const colorByStage = {
    idle: 'border-un1t-border bg-un1t-bg text-un1t-subtle hover:border-un1t-muted',
    armed: 'border-tone-apricot-ink bg-tone-apricot text-tone-apricot-ink',
    unlocking: 'border-un1t-muted bg-un1t-bg text-un1t-subtle',
    unlocked: 'border-tone-mint-ink bg-tone-mint text-tone-mint-ink',
    error: 'border-tone-rose-ink bg-tone-rose text-tone-rose-ink',
  }
  const Icon = { unlocking: Loader2, unlocked: CheckCircle2, error: AlertCircle }[stage] || DoorOpen

  return (
    <button
      type="button"
      onClick={handleClick}
      disabled={stage === 'unlocking'}
      className={`flex min-h-[72px] items-center gap-3 rounded-xl border p-4 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent disabled:cursor-wait ${colorByStage[stage]}`}
    >
      <Icon className={`h-6 w-6 shrink-0 ${stage === 'unlocking' ? 'animate-spin' : ''}`} aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-base font-semibold text-un1t-text">{door.name}</span>
        <span className="block text-sm" aria-live="polite">{labelByStage[stage]}</span>
        {stage === 'error' && error && <span className="mt-1 block break-words text-sm">{error}</span>}
      </span>
    </button>
  )
}
