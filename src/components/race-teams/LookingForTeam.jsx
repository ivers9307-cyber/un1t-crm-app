'use client'

import { useState } from 'react'
import { Users } from 'lucide-react'
import { Button, Tag } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { useAsk } from '@/components/use-ask'
import { isSoloWaiting } from '@/lib/find-team'
import { waveTimeText, soloNameOf, paidText } from './entry-format'

// Solo entrants (confirmed, looking_for_team) waiting for a team. Anyone who can
// open the page sees the list; Place in team / Pair up need `canPlace`.
export default function LookingForTeamGroup({ raceId, registrations, waves, canPlace, onChanged, onError }) {
  const solos = registrations.filter(isSoloWaiting)
  const [ticked, setTicked] = useState([])
  const [pairing, setPairing] = useState(false)
  if (solos.length === 0) return null

  // Ticks follow the list: a solo who has just been placed drops out of them.
  const liveTicked = ticked.filter((id) => solos.some((s) => s.id === id))
  const tickedSolos = liveTicked.map((id) => solos.find((s) => s.id === id))
  const waveById = (reg) => waves.find((w) => w.id === reg.wave_id) || reg.wave || null
  const toggle = (id) => setTicked((t) => (t.includes(id) ? t.filter((x) => x !== id) : [...t, id]))

  return (
    <section aria-label="Looking for a team" className="space-y-3 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-base font-semibold text-un1t-text green:text-lg green:font-bold">
          Looking for a team <Tag tone="apricot">{solos.length}</Tag>
        </h2>
        {canPlace && (
          <Button
            variant="secondary"
            size="sm"
            icon={Users}
            className="max-md:h-11"
            onClick={() => setPairing(true)}
            disabled={liveTicked.length < 2}
            title="Tick two or more solo entrants to make them a new team"
          >
            Pair up{liveTicked.length >= 2 ? ` (${liveTicked.length})` : ''}
          </Button>
        )}
      </div>

      {canPlace && pairing && tickedSolos.length >= 2 && (
        <PairUpPanel
          raceId={raceId}
          tickedSolos={tickedSolos}
          waves={waves}
          onClose={() => setPairing(false)}
          onPaired={() => { setTicked([]); setPairing(false); onChanged() }}
          onError={onError}
        />
      )}

      <ul className="divide-y divide-un1t-border border-t border-un1t-border">
        {solos.map((solo) => (
          <SoloRow
            key={solo.id}
            solo={solo}
            waveText={waveTimeText(waveById(solo))}
            registrations={registrations}
            waves={waves}
            canPlace={canPlace}
            ticked={liveTicked.includes(solo.id)}
            onToggle={() => toggle(solo.id)}
            onChanged={onChanged}
            onError={onError}
          />
        ))}
      </ul>
    </section>
  )
}

// One solo: who they are, whether they paid, and (for managers) a team to place
// them in. Teams offered are the event's confirmed, non-solo entries.
function SoloRow({ solo, waveText, registrations, waves, canPlace, ticked, onToggle, onChanged, onError }) {
  const [teamId, setTeamId] = useState('')
  const [busy, setBusy] = useState(false)
  const [ask, askDialog] = useAsk()
  const name = soloNameOf(solo)
  const teams = registrations.filter((r) => r.status === 'confirmed' && !r.looking_for_team)
  const sameWave = teams.filter((t) => t.wave_id === solo.wave_id)
  const otherWaves = teams.filter((t) => t.wave_id !== solo.wave_id)
  const teamName = (t) => t.teams?.name || soloNameOf(t)
  const timeOf = (t) => (waves.find((w) => w.id === t.wave_id)?.start_time || t.wave?.start_time || '').slice(0, 5)

  async function place() {
    if (!teamId) return
    // FINDTEAM.8 (M5) — placing never changes the solo's wave, so a team in
    // another wave means they run at a time they did not book: ask first.
    const target = teams.find((t) => t.id === teamId)
    if (target && target.wave_id !== solo.wave_id) {
      const ok = await ask({
        title: 'Place them anyway?',
        body: `${name} is in the ${timeOf(solo) || 'unassigned'} wave but this team runs at ${timeOf(target) || 'another time'}.`,
        confirmLabel: 'Place anyway',
      })
      if (!ok) return
    }
    setBusy(true)
    try {
      const r = await fetch(`/api/registrations/${solo.id}/place`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ team_registration_id: teamId }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        onError(j.message || j.error || 'Could not place the entrant')
        return
      }
      setTeamId('')
      onChanged()
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <li className="flex flex-col gap-2 py-3 text-sm md:flex-row md:items-center md:gap-4">
      <div className="flex min-w-0 flex-1 items-center gap-2">
        {canPlace && (
          <label className="-my-1 -ml-3 grid h-11 w-11 shrink-0 cursor-pointer place-items-center">
            <input type="checkbox" checked={ticked} onChange={onToggle} aria-label={`Select ${name}`} className="h-4 w-4 accent-un1t-accent" />
          </label>
        )}
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="break-words font-semibold text-un1t-text">{name}</span>
            <Tag tone={solo.payment?.status === 'completed' ? 'mint' : 'apricot'} className="!inline-block first-letter:uppercase">{paidText(solo)}</Tag>
          </p>
          <p className="flex flex-wrap gap-x-3 text-un1t-subtle">
            {waveText && <span>{waveText}</span>}
            {solo.contact?.email && <span className="break-all">{solo.contact.email}</span>}
            {solo.contact?.phone && <span>{solo.contact.phone}</span>}
          </p>
        </div>
      </div>
      {canPlace && (
        <span className="flex items-center gap-2">
          <select
            aria-label={`Place ${name} in a team`}
            value={teamId}
            onChange={(e) => setTeamId(e.target.value)}
            disabled={busy}
            className={`${INPUT} flex-1 md:w-56 md:flex-none`}
          >
            <option value="">Place in team…</option>
            {sameWave.length > 0 && (
              <optgroup label="Same wave">
                {sameWave.map((t) => <option key={t.id} value={t.id}>{teamName(t)}</option>)}
              </optgroup>
            )}
            {otherWaves.length > 0 && (
              <optgroup label="Other waves">
                {otherWaves.map((t) => <option key={t.id} value={t.id}>{`${teamName(t)} · ${timeOf(t)}`}</option>)}
              </optgroup>
            )}
          </select>
          <Button variant="secondary" onClick={place} disabled={!teamId} loading={busy} aria-label={`Place ${name}`} className="max-md:h-11">
            Place
          </Button>
        </span>
      )}
      {askDialog}
    </li>
  )
}

// The inline "make these solos a team" panel. The team name defaults to the
// ticked first names in tick order; a wave is asked for only when the ticked
// solos are in different waves. A wave_full refusal offers Place anyway.
function PairUpPanel({ raceId, tickedSolos, waves, onClose, onPaired, onError }) {
  const defaultName = `Team ${tickedSolos.map((s) => soloNameOf(s).split(/\s+/)[0]).join(' & ')}`
  const [typedName, setTypedName] = useState(null)
  const [waveId, setWaveId] = useState('')
  const [busy, setBusy] = useState(false)
  const [waveFull, setWaveFull] = useState(null)
  const teamName = typedName ?? defaultName
  const needsWave = new Set(tickedSolos.map((s) => s.wave_id || '')).size > 1

  async function create(force) {
    setBusy(true)
    try {
      const r = await fetch(`/api/events/${raceId}/pair-solos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          registration_ids: tickedSolos.map((s) => s.id),
          team_name: teamName.trim(),
          ...(needsWave && waveId ? { wave_id: waveId } : {}),
          ...(force ? { force: true } : {}),
        }),
      })
      const j = await r.json()
      if (!r.ok || j.success === false) {
        if (j.error === 'wave_full' || j.code === 'wave_full') setWaveFull(j.message || 'That wave has no team places left.')
        else onError(j.message || j.error || 'Could not pair the entrants')
        return
      }
      onPaired()
    } catch (e) {
      onError(e.message || 'Network error')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-un1t-border bg-un1t-bg p-3">
      <div className="text-sm text-un1t-text">
        New team of {tickedSolos.length}: {tickedSolos.map(soloNameOf).join(', ')}
      </div>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-end">
        <div className="sm:w-64">
          <label className="mb-1 block text-sm text-un1t-subtle" htmlFor="pair-team-name">Team name</label>
          <input
            id="pair-team-name"
            type="text"
            value={teamName}
            maxLength={80}
            onChange={(e) => { setTypedName(e.target.value); setWaveFull(null) }}
            className={`${INPUT} w-full`}
          />
        </div>
        {needsWave && (
          <div className="sm:w-56">
            <label className="mb-1 block text-sm text-un1t-subtle" htmlFor="pair-team-wave">Wave for the new team</label>
            <select
              id="pair-team-wave"
              value={waveId}
              required
              onChange={(e) => { setWaveId(e.target.value); setWaveFull(null) }}
              className={`${INPUT} w-full`}
            >
              <option value="">Choose a wave…</option>
              {waves.map((w) => <option key={w.id} value={w.id}>{waveTimeText(w)}</option>)}
            </select>
          </div>
        )}
      </div>
      {waveFull && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">
          <span className="min-w-0 flex-1">{waveFull}</span>
          <Button variant="secondary" size="sm" className="max-md:h-11" onClick={() => create(true)} disabled={busy}>Place anyway</Button>
        </div>
      )}
      <div className="flex items-center gap-2">
        <Button size="sm" className="max-md:h-11" onClick={() => create(false)} disabled={!teamName.trim() || (needsWave && !waveId)} loading={busy}>Create team</Button>
        <Button variant="ghost" size="sm" className="max-md:h-11" onClick={onClose} disabled={busy}>Cancel</Button>
      </div>
    </div>
  )
}
