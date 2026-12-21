// CLASSCOACH.2 — GET/PATCH /api/locations/[id]/un1t-online/class-coaches: the
// switch that lets the roster set un1t.online class coaches, and which
// un1t.online coach each member of staff is.
//
//   GET   → { enabled, writes_enabled, staff: [{ id, name, un1t_user_id }], coaches: [{ id, name, active }] | null }
//           coaches is null when un1t.online could not be read just now.
//   PATCH { enabled } or { link: { profile_id, un1t_user_id | null } }
//
// Masters only, like every un1t.online write setting, and judged at the studio
// in the URL. Links are made by hand: the two systems can hold different emails
// for one person. No email leaves this route.

import { NextResponse } from 'next/server'
import { z } from 'zod'
import { withAuth } from '@/lib/with-auth'
import { uuidLike } from '@/lib/schemas'
import { excludeNonPeople } from '@/lib/staff-tombstone'
import { mergeLocationSettings } from '@/lib/location-settings'
import { readUn1tWriteSettings } from '@/lib/un1t-online-settings'
import { createUn1tWriter } from '@/lib/un1t-online-write'
import { logError } from '@/lib/log'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const LOG = 'un1t-class-coaches'
const COACH_PAGES = 3
const fail = (status, error) => NextResponse.json({ success: false, error }, { status })

const PatchSchema = z.union([
  z.object({ enabled: z.boolean() }).strict(),
  z.object({ link: z.object({ profile_id: uuidLike, un1t_user_id: uuidLike.nullable() }).strict() }).strict(),
])

async function readStaff(db, locationId) {
  const { data: at, error } = await db.from('profile_locations').select('profile_id').eq('location_id', locationId)
  if (error) return { error }
  if (at.length === 0) return { staff: [] }
  const { data, error: profileError } = await excludeNonPeople(
    db.from('profiles').select('id, full_name').in('id', at.map((r) => r.profile_id)).eq('active', true),
  )
  if (profileError) return { error: profileError }
  return {
    staff: data
      .map((p) => ({ id: p.id, name: p.full_name?.trim() || 'Unnamed' }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  }
}

// un1t.online's coaches at this studio, or null when it did not answer.
async function readCoaches(db, locationId) {
  try {
    const writer = await createUn1tWriter(db, locationId, { sleep: async () => { throw new Error('a page load does not wait') } })
    const rows = await writer.readAll('/users/coaches', { maxPages: COACH_PAGES })
    return rows
      .filter((c) => c?.id)
      .map((c) => ({ id: String(c.id), name: c.name || [c.first_name, c.last_name].filter(Boolean).join(' ') || 'Unnamed coach', active: c.status === 'active' }))
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch (err) {
    logError(LOG, 'un1t.online coach list failed', { locationId, code: err?.code ?? err?.name ?? 'error' })
    return null
  }
}

export const GET = withAuth({ permission: null, location: 'param', master: true }, async ({ db, locationId }) => {
  const [{ settings }, links, staffRead, coaches] = await Promise.all([
    readUn1tWriteSettings(db, locationId),
    db.from('un1t_coach_links').select('profile_id, un1t_user_id').eq('location_id', locationId),
    readStaff(db, locationId),
    readCoaches(db, locationId),
  ])
  if (links.error || staffRead.error) {
    logError(LOG, 'read failed', { locationId, code: (links.error || staffRead.error).code ?? null })
    return fail(503, 'Could not read the class coaches. Try again.')
  }
  const linked = new Map(links.data.map((l) => [l.profile_id, l.un1t_user_id]))
  return NextResponse.json({
    success: true,
    data: {
      enabled: settings.classCoachesEnabled,
      writes_enabled: settings.writesEnabled,
      staff: staffRead.staff.map((s) => ({ ...s, un1t_user_id: linked.get(s.id) ?? null })),
      coaches,
    },
  })
})

export const PATCH = withAuth({ permission: null, location: 'param', master: true, schema: PatchSchema }, async ({ db, user, locationId, input }) => {
  if (input.link) return saveLink(db, user, locationId, input.link)

  let writesOff = false
  const merged = await mergeLocationSettings(db, locationId, (current) => {
    const block = current.un1t_online && typeof current.un1t_online === 'object' ? current.un1t_online : {}
    if (input.enabled && block.writes_enabled !== true) {
      writesOff = true
      return null
    }
    return { ...current, un1t_online: { ...block, class_coaches_enabled: input.enabled } }
  }, { scope: LOG })
  if (writesOff) return fail(400, 'Turn writes on first.')
  if (!merged.ok) return fail(merged.reason === 'not_found' ? 404 : 503, 'Could not save. Try again.')
  return NextResponse.json({ success: true, data: { enabled: input.enabled } })
})

async function saveLink(db, user, locationId, { profile_id, un1t_user_id }) {
  if (un1t_user_id === null) {
    const { error } = await db.from('un1t_coach_links').delete().eq('location_id', locationId).eq('profile_id', profile_id)
    if (error) return fail(503, 'Could not save. Try again.')
    return NextResponse.json({ success: true, data: { profile_id, un1t_user_id } })
  }
  const [staffRead, coaches] = await Promise.all([readStaff(db, locationId), readCoaches(db, locationId)])
  if (staffRead.error) return fail(503, 'Could not save. Try again.')
  if (!coaches) return fail(503, 'un1t.online did not answer, so nothing was saved. Try again in a minute.')
  if (!staffRead.staff.some((s) => s.id === profile_id)) return fail(400, 'That person is not on this studio\'s staff.')
  if (!coaches.some((c) => c.id === un1t_user_id)) return fail(400, 'That coach is not at this studio in un1t.online.')
  const { error } = await db.from('un1t_coach_links').upsert(
    { location_id: locationId, profile_id, un1t_user_id, updated_by: user.id, updated_at: new Date().toISOString() },
    { onConflict: 'location_id,profile_id' },
  )
  if (error?.code === '23505') return fail(409, 'That un1t.online coach is already matched to someone else.')
  if (error) {
    logError(LOG, 'link write failed', { locationId, code: error.code ?? null })
    return fail(503, 'Could not save. Try again.')
  }
  return NextResponse.json({ success: true, data: { profile_id, un1t_user_id } })
}
