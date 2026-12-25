'use client'
// "On with you today" on /dashboard/today: the other people working at the
// active studio today (GET /api/schedule/shifts), one row per person with
// their first start to last end. Renders nothing when there is nobody.
import { useCallback, useEffect, useState } from 'react'
import { Row, Rows, Section } from '@/components/dashboard/Report'
import { groupTeamShiftsByCoach, coachSpanLabel } from '@shared/team-today'

export default function OnWithYouToday({ locationId, todayIso, currentProfileId }) {
  const [onToday, setOnToday] = useState([])

  const loadOnToday = useCallback(async () => {
    if (!locationId || !todayIso) return
    try {
      const qs = `location_id=${encodeURIComponent(locationId)}&start_date=${todayIso}&end_date=${todayIso}`
      const res = await fetch(`/api/schedule/shifts?${qs}`)
      const json = await res.json().catch(() => ({}))
      if (res.ok && json.success) {
        const others = (json.data || []).filter((s) => s.profile_id && s.profile_id !== currentProfileId)
        setOnToday(others)
      } else {
        setOnToday([])
      }
    } catch (e) {
      console.error('[OnWithYouToday] load on-today error:', e?.message || e)
    }
  }, [locationId, todayIso, currentProfileId])

  useEffect(() => { loadOnToday() }, [loadOnToday])

  const people = groupTeamShiftsByCoach(onToday)
  if (people.length === 0) return null
  return (
    <Section title="On with you today" count={people.length}>
      <Rows>
        {people.map((c) => (
          <Row
            key={c.profileId}
            title={c.name}
            subtitle={c.count > 1 ? `${c.count} shifts` : undefined}
            end={<span className="tabular-nums">{coachSpanLabel(c).replace(' – ', ' to ')}</span>}
          />
        ))}
      </Rows>
    </Section>
  )
}
