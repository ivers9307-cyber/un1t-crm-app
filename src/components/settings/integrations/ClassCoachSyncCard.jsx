'use client'

// CLASSCOACH.2 — the un1t.online tab's "Class coaches" block (masters): the
// switch that lets the published roster set each class's coach, and which
// un1t.online coach each member of staff is.

import { useCallback, useEffect, useState } from 'react'

const LOAD_FAILED = 'Could not load the class coaches. Try again.'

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
    try {
      const res = await fetch(`/api/locations/${locationId}/un1t-online/class-coaches`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      })
      const json = await res.json()
      if (json.success) setData(apply)
      else setError(json.error || 'Could not save. Try again.')
    } catch {
      setError('Could not save. Try again.')
    }
    setSaving(false)
  }

  const setLink = (profileId, coachId) => save(
    { link: { profile_id: profileId, un1t_user_id: coachId } },
    (d) => ({ ...d, staff: d.staff.map((s) => (s.id === profileId ? { ...s, un1t_user_id: coachId } : s)) }),
  )

  const taken = new Set((data?.staff || []).map((s) => s.un1t_user_id).filter(Boolean))

  return (
    <section aria-label="Class coaches" className="border border-un1t-border rounded-md p-3 space-y-2 text-xs">
      <div className="text-sm font-semibold text-un1t-text">Class coaches</div>
      {error && (
        <div role="alert" className="text-red-700">
          {error}{' '}
          {!data && <button type="button" onClick={load} className="underline">Try again</button>}
        </div>
      )}
      {!data && !error && <div role="status" className="text-un1t-subtle">Loading…</div>}
      {data && (
        <>
          <label className="flex items-center gap-2 text-un1t-text">
            <input
              type="checkbox"
              checked={data.enabled && writesEnabled}
              disabled={saving || !writesEnabled}
              onChange={(e) => { const enabled = e.target.checked; save({ enabled }, (d) => ({ ...d, enabled })) }}
            />
            Set class coaches from the published roster
          </label>
          <div className="text-un1t-subtle">
            {writesEnabled
              ? 'Checked every 15 minutes for the next four weeks, up to 10 classes at a time, soonest first. A coach someone set by hand in un1t.online is never changed.'
              : 'Turn writes on first.'}
          </div>
          <div className="pt-1 font-medium text-un1t-text">Who is who in un1t.online</div>
          {data.coaches === null ? (
            <div className="text-amber-700">un1t.online did not answer, so its coaches cannot be listed just now.</div>
          ) : (
            <ul className="space-y-1.5">
              {data.staff.map((s) => (
                <li key={s.id} className="flex flex-wrap items-center gap-2">
                  <label htmlFor={`class-coach-${s.id}`} className="min-w-[9rem] flex-1 text-un1t-text">{s.name}</label>
                  <select
                    id={`class-coach-${s.id}`}
                    value={s.un1t_user_id || ''}
                    disabled={saving}
                    onChange={(e) => setLink(s.id, e.target.value || null)}
                    className="min-w-[12rem] flex-1 bg-un1t-bg border border-un1t-border rounded-md px-2 py-1.5 text-sm text-un1t-text"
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
          <div className="text-un1t-subtle">A rostered coach with the same full name in un1t.online is matched automatically. Anyone else needs matching here, or they are left off the class. Your choices here are never changed.</div>
        </>
      )}
    </section>
  )
}
