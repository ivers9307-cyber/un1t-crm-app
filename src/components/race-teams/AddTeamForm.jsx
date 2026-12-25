'use client'

import { useEffect, useState } from 'react'
import { Button } from '@/components/ui'
import FormSection from '@/components/FormSection'
import { INPUT } from '@/components/field-classes'

const FULL_TIME_LINE = 'That time is full. If you add them anyway, the event will be over its limit.'

export default function AddTeamForm({ race, waves, onCancel, onAdded, onError }) {
  const sizes = (race.allowed_team_sizes || [1, 2, 4]).slice().sort((a, b) => a - b)
  const [teamName, setTeamName] = useState('')
  const [teamSize, setTeamSize] = useState(sizes[0])
  const [waveId, setWaveId] = useState(waves[0]?.id || '')
  const [members, setMembers] = useState(() =>
    Array.from({ length: sizes[0] }, (_, i) => ({ name: '', email: '', role: i === 0 ? 'captain' : 'member' }))
  )
  const [busy, setBusy] = useState(false)
  // The time is full: the route's own sentence (full, or N places left and
  // not enough for this party), until the person adds anyway or changes the
  // time or the size (the answer was about that time and that size).
  const [full, setFull] = useState(null)

  // Reshape members when size changes.
  useEffect(() => {
    setMembers((prev) => {
      const next = []
      for (let i = 0; i < teamSize; i++) {
        next.push(prev[i] || { name: '', email: '', role: i === 0 ? 'captain' : 'member' })
      }
      return next
    })
  }, [teamSize])

  async function handleSubmit(e) {
    e.preventDefault()
    await submit(false)
  }

  // `confirmOverCapacity` is the person's own "Add anyway" press, never a default.
  async function submit(confirmOverCapacity) {
    if (!teamName.trim()) return onError('Team name is required.')
    if (!waveId) return onError('Pick a wave.')
    for (const m of members) {
      if (!m.name.trim()) return onError('Every member needs a name.')
    }

    setBusy(true)
    try {
      const r = await fetch(`/api/events/${race.id}/teams`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          team_name: teamName.trim(),
          team_size: teamSize,
          wave_id: waveId,
          members: members.map((m, i) => ({
            name: m.name.trim(),
            email: m.email.trim() || null,
            role: i === 0 ? 'captain' : 'member',
          })),
          ...(confirmOverCapacity ? { confirm_over_capacity: true } : {}),
        }),
      })
      const j = await r.json()
      if (r.status === 409 && j.code === 'over_capacity') {
        setFull({ message: (typeof j.error === 'string' && j.error) || FULL_TIME_LINE })
        setBusy(false)
        return
      }
      if (!r.ok || j.success === false) {
        setFull(null)
        onError(j.error || `Add failed (${r.status})`)
        setBusy(false)
        return
      }
      onAdded()
    } catch (e) {
      onError(e.message || 'Network error')
      setBusy(false)
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      <FormSection title="New team">
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
        <input
          type="text"
          required
          aria-label="Team name"
          placeholder="Team name *"
          value={teamName}
          onChange={(e) => setTeamName(e.target.value)}
          className={INPUT}
        />
        <select
          aria-label="Team size"
          value={teamSize}
          onChange={(e) => { setTeamSize(Number(e.target.value)); setFull(null) }}
          className={INPUT}
        >
          {sizes.map((s) => <option key={s} value={s}>{s}-person</option>)}
        </select>
        <select
          aria-label="Wave"
          value={waveId}
          onChange={(e) => { setWaveId(e.target.value); setFull(null) }}
          className={INPUT}
        >
          {waves.map((w) => (
            <option key={w.id} value={w.id}>
              {w.label ? `${w.label} · ` : ''}{(w.start_time || '').slice(0, 5)}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2 border-t border-un1t-border pt-4">
        <p className="text-sm font-medium text-un1t-text">People <span className="font-normal text-un1t-subtle">(the first is the captain)</span></p>
        {members.map((m, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-2">
            <input
              type="text"
              required
              placeholder={i === 0 ? 'Captain name *' : `Member ${i + 1} name *`}
              value={m.name}
              onChange={(e) => setMembers((prev) => prev.map((x, j) => j === i ? { ...x, name: e.target.value } : x))}
              className={INPUT}
            />
            <input
              type="email"
              placeholder="Email (optional)"
              value={m.email}
              onChange={(e) => setMembers((prev) => prev.map((x, j) => j === i ? { ...x, email: e.target.value } : x))}
              className={INPUT}
            />
          </div>
        ))}
      </div>
      {full && (
        <div role="alert" className="flex flex-wrap items-center gap-3 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">
          <span className="min-w-0 flex-1">{full.message}</span>
          <Button type="button" variant="secondary" size="sm" className="max-md:h-11" onClick={() => submit(true)} disabled={busy}>Add anyway</Button>
        </div>
      )}
      <div className="flex justify-end gap-2 pt-2">
        <Button type="button" variant="ghost" className="max-md:h-11" onClick={onCancel} disabled={busy}>Cancel</Button>
        <Button type="submit" className="max-md:h-11" loading={busy}>{busy ? 'Adding…' : 'Add team'}</Button>
      </div>
      </FormSection>
    </form>
  )
}
