'use client'

// CLASSCOACH.2 — the un1t.online tab's "Class coaches" block (masters): the
// switch that lets the published roster set each class's coach, and which
// un1t.online coach each member of staff is.

import { useCallback, useEffect, useState } from 'react'
import { Button, Loading } from '@/components/ui'
import { SwitchRow } from '../../staff-form/parts'
import { FULL, Group, HINT, TOUCH } from './parts'
import NoteStrip from '@/components/NoteStrip'

const LOAD_FAILED = 'Could not load the class coaches. Try again.'
const NOT_KNOWN = 'No answer came back, so this may not be saved. Reload the page to see what is set.'

export default function ClassCoachSyncCard({ locationId, writesEnabled }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const json = await (await fetch(`/api/locations/${locationId}/un1t-online/class-coaches`)).json()
      if (json.success) setData(json.data)
      else setError(json.error || LOAD_FAILED)
    } catch {
      setError(LOAD_FAILED)
    }
  }, [locationId])
  useEffect(() => { load() }, [load])

  async function save(patch, apply) {
    setSaving(true)
    setError(null)
    let answered = false
    try {
      const res = await fetch(`/api/locations/${locationId}/un1t-online/class-coaches`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      answered = true
      const json = await res.json()
      if (json.success) setData(apply)
      else setError(json.error || 'Could not save. Try again.')
    } catch {
      setError(answered ? 'Could not save. Try again.' : NOT_KNOWN)
    }
    setSaving(false)
  }

  const setLink = (profileId, coachId) => save(
    { link: { profile_id: profileId, un1t_user_id: coachId } },
    (d) => ({ ...d, staff: d.staff.map((s) => (s.id === profileId ? { ...s, un1t_user_id: coachId } : s)) }),
  )

  const taken = new Set((data?.staff || []).map((s) => s.un1t_user_id).filter(Boolean))

  return (
    <Group aria-label="Class coaches" title="Class coaches">
      {error && (
        <NoteStrip>
          {error}{' '}
          {!data && <Button variant="secondary" size="sm" onClick={load} className={TOUCH}>Try again</Button>}
        </NoteStrip>
      )}
      {!data && !error && <Loading inline size="sm" />}
      {data && (
        <>
          <SwitchRow
            label="Set class coaches from the published roster"
            hint={writesEnabled
              ? 'Checked every 15 minutes for the next four weeks, up to 6 classes at a time, soonest first. A coach someone set by hand in un1t.online is never changed.'
              : 'Turn writes on first.'}
            checked={data.enabled && writesEnabled}
            disabled={saving || !writesEnabled}
            onChange={(enabled) => save({ enabled }, (d) => ({ ...d, enabled }))}
          />
          <p className="pt-1 text-sm font-medium text-un1t-text">Who is who in un1t.online</p>
          <p className={HINT}>A rostered coach with the same full name in un1t.online is matched automatically. Anyone else needs matching here, or they are left off the class. Your choices here are never changed.</p>
          {data.coaches === null ? (
            <NoteStrip tone="apricot">un1t.online did not answer, so its coaches cannot be listed just now.</NoteStrip>
          ) : (
            <ul className="divide-y divide-un1t-border">
              {data.staff.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                  <label htmlFor={`class-coach-${s.id}`} className="min-w-[9rem] flex-1 text-sm text-un1t-text">{s.name}</label>
                  <select
                    id={`class-coach-${s.id}`}
                    value={s.un1t_user_id || ''}
                    disabled={saving}
                    onChange={(e) => setLink(s.id, e.target.value || null)}
                    className={`${FULL} min-w-[12rem] flex-1`}
                  >
                    <option value="">Not a coach there</option>
                    {/* A link to a coach un1t.online no longer lists still shows. */}
                    {s.un1t_user_id && !data.coaches.some((c) => c.id === s.un1t_user_id) && (
                      <option value={s.un1t_user_id}>No longer in un1t.online</option>
                    )}
                    {data.coaches.map((c) => (
                      <option key={c.id} value={c.id} disabled={taken.has(c.id) && c.id !== s.un1t_user_id}>
                        {c.active ? c.name : `${c.name} (inactive)`}
                      </option>
                    ))}
                  </select>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </Group>
  )
}
