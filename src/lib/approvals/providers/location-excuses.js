// ONBOARD.7 — people who asked to use the staff app without location. Answered
// by whoever approves time off at the studio (src/lib/location-excuses.js).
import { viewerActiveLocationId } from '../registry'

export const locationExcusesProvider = {
  key: 'location_excuses',
  permissionKey: 'approvals_time_off',
  label: 'App without location',
  reviewBase: '/approvals',

  async fetchPending(db, user) {
    const activeId = viewerActiveLocationId(user)
    if (!activeId) return { count: 0, items: [] }
    const { data, error } = await db.from('location_excuses').select('id, note, created_at, profile_id')
      .eq('location_id', activeId).eq('status', 'waiting').order('created_at', { ascending: false }).limit(50)
    if (error) throw new Error(`location_excuses: ${error.message}`)
    const rows = data || []
    const { data: people, error: peopleError } = rows.length
      ? await db.from('profiles').select('id, full_name').in('id', rows.map((r) => r.profile_id))
      : { data: [], error: null }
    if (peopleError) throw new Error(`profiles: ${peopleError.message}`)
    const names = new Map((people || []).map((p) => [p.id, p.full_name]))
    const items = rows.map((r) => ({
      id: r.id,
      title: names.get(r.profile_id) || 'Employee',
      subtitle: r.note ? `“${r.note}”` : 'Asked to use the app without location.',
      meta: 'Clocking in by hand for now',
      submittedAt: r.created_at,
      amount: null,
      currency: null,
      reviewUrl: null,
    }))
    return { count: items.length, items }
  },

  async countPending(db, user) {
    const activeId = viewerActiveLocationId(user)
    if (!activeId) return 0
    const { count, error } = await db.from('location_excuses').select('*', { count: 'exact', head: true })
      .eq('location_id', activeId).eq('status', 'waiting')
    if (error) throw new Error(`location_excuses count: ${error.message}`)
    return count || 0
  },
}
