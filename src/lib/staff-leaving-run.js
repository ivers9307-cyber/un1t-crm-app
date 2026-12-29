// ONBOARD.2 — the hourly half of leaving, an arm of /api/cron/contract-reminders
// with its own heartbeat, 'staff-leaving' (mig 936).
//
//   1. Doors. Once somebody's last day is over on the studio's own clock, their
//      doors there go off. Judged from what is true now, so a door that did not
//      go off is tried again every hour, and stays on "Needs you" meanwhile.
//      Nothing else is taken away: a person presses Finish leaving for that.
//   2. A notice, once, from a week before: owners and managers of the studio and
//      the organisation's admins, by email. It is recorded after it was sent, so
//      a failed send is tried again; the worst case is a second copy.
import { closeDoorsOfInactive } from '@/lib/staff-archive'
import { staffDay, LEAVING_NOTICE_DAYS, loadActiveLinks } from '@/lib/staff-start-leave'
import { addDaysISO, dayStrIn, zoneOfLocation } from '@/lib/location-time'
import { inStaffPushHours } from '@/lib/staff-push-hours'
import { selectAll, selectAllByKeys } from '@/lib/select-all'
import { sendEmail } from '@/lib/postmark'
import { getAppUrl } from '@/lib/app-url'
import { logAuditEvent } from '@/lib/audit'
import { logError } from '@/lib/log'

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/**
 * @returns {Promise<{ ok: boolean, outcome: object }>} ok only when every door
 *   that had to go off did, and every notice due went out. Throws on a failed read.
 */
export async function runStaffLeaving(db, { nowMs = Date.now() } = {}) {
  const outcome = { doors_closed: 0, doors_failed: 0, told: 0, notices_failed: 0 }
  // Two days wider than any studio's clock needs; each studio is judged below.
  const horizon = addDaysISO(new Date(nowMs).toISOString().slice(0, 10), LEAVING_NOTICE_DAYS + 2)
  const dates = await selectAll((from, to) => db.from('profile_compensation').select('profile_id, employment_end_date')
    .not('employment_end_date', 'is', null).lte('employment_end_date', horizon).order('profile_id').range(from, to))
  const endOf = new Map(dates.map((d) => [d.profile_id, d.employment_end_date]))
  if (endOf.size === 0) return { ok: true, outcome }

  const links = await loadActiveLinks(db, 'profile_id', [...endOf.keys()], ', locations(id, name, timezone, organization_id, settings)')
  const soon = []
  for (const link of links) {
    if (!link.locations) continue
    const last = endOf.get(link.profile_id)
    const today = dayStrIn(nowMs, zoneOfLocation(link.locations))
    if (last < today) {
      if (link.unifi_door_access) await closeDoors(db, link, last, outcome)
    } else if (last <= addDaysISO(today, LEAVING_NOTICE_DAYS) && inStaffPushHours(nowMs, link.locations.timezone)) {
      soon.push({ link, last })
    }
  }
  if (soon.length) await sendNotices(db, soon, outcome)
  return { ok: outcome.doors_failed === 0 && outcome.notices_failed === 0, outcome }
}

async function closeDoors(db, link, last, outcome) {
  const { profiles: person, ...row } = link
  const { openAt } = await closeDoorsOfInactive({ db, id: person.id, links: [row] })
  if (openAt.length) { outcome.doors_failed++; return }
  outcome.doors_closed++
  // The older flag on the profile says "a door somewhere".
  const { data: left, error } = await db.from('profile_locations').select('id').eq('profile_id', person.id).eq('unifi_door_access', true).limit(1)
  if (!error && !left?.length) {
    const { error: flagError } = await db.from('profiles').update({ unifi_door_access: false }).eq('id', person.id)
    if (flagError) logError('staff-leaving', 'doors are off but the profile flag was not cleared', { profileId: person.id, err: flagError })
  }
  await logAuditEvent({
    category: 'business', action: 'profile.doors_off_last_day',
    target: { id: person.id, label: person.full_name, resource: `profiles/${person.id}` },
    locationId: link.location_id, details: { last_day: last },
  })
}

// The key names the date, so a last day that moves is told again.
const noticeKey = (id, last) => `staff_leaving:${id}:${last}`

async function sendNotices(db, soon, outcome) {
  const studioIds = [...new Set(soon.map((s) => s.link.location_id))]
  const orgIds = [...new Set(soon.map((s) => s.link.locations.organization_id).filter(Boolean))]
  const keys = [...new Set(soon.map((s) => noticeKey(s.link.profile_id, s.last)))]
  const [bosses, admins, sent] = await Promise.all([
    loadActiveLinks(db, 'location_id', studioIds),
    selectAllByKeys(orgIds, (chunk, from, to) => db.from('profile_organizations').select('profile_id, organization_id')
      .in('organization_id', chunk).eq('role', 'org_admin').order('profile_id').order('organization_id').range(from, to)),
    selectAllByKeys(keys, (chunk, from, to) => db.from('push_event_sends').select('id, event_key, recipient_id')
      .in('event_key', chunk).order('id').range(from, to)),
  ])
  const done = new Set(sent.map((s) => `${s.event_key}|${s.recipient_id}`))

  // One email a person leaving, per reader, naming the studios that reader is told about.
  const plans = new Map()
  for (const { link, last } of soon) {
    const readers = [
      ...bosses.filter((b) => b.location_id === link.location_id && ['owner', 'manager'].includes(b.role)).map((b) => b.profile_id),
      ...admins.filter((a) => a.organization_id === link.locations.organization_id).map((a) => a.profile_id),
    ]
    for (const reader of new Set(readers)) {
      const key = noticeKey(link.profile_id, last)
      if (reader === link.profile_id || done.has(`${key}|${reader}`)) continue
      const id = `${key}|${reader}`
      if (!plans.has(id)) plans.set(id, { key, reader, person: link.profiles.full_name || 'Someone', last, studios: [] })
      plans.get(id).studios.push(link.locations.name)
    }
  }
  if (plans.size === 0) return
  const people = await selectAllByKeys([...new Set([...plans.values()].map((p) => p.reader))], (chunk, from, to) => db.from('profiles')
    .select('id, email, active, deleted_at').in('id', chunk).order('id').range(from, to))
  const emailOf = new Map(people.filter((p) => p.active && !p.deleted_at).map((p) => [p.id, p.email]))

  for (const plan of plans.values()) {
    const to = emailOf.get(plan.reader)
    if (!to) continue
    try {
      const res = await sendEmail({ to, ...leavingEmail(plan), stream: 'outbound', tag: 'staff-leaving' })
      if (res?.ErrorCode) throw new Error(`postmark ${res.ErrorCode}`)
    } catch (err) {
      outcome.notices_failed++
      logError('staff-leaving', 'last day notice not sent; the next run tries again', { recipientId: plan.reader, err: err?.message })
      continue
    }
    outcome.told++
    const { error } = await db.from('push_event_sends')
      .upsert({ event_key: plan.key, recipient_id: plan.reader }, { onConflict: 'event_key,recipient_id', ignoreDuplicates: true })
    if (error) {
      outcome.notices_failed++
      logError('staff-leaving', 'last day notice sent but not recorded; it may be sent again', { recipientId: plan.reader, err: error })
    }
  }
}

export function leavingEmail({ person, last, studios }) {
  const day = staffDay(last)
  const at = [...new Set(studios)].join(' and ')
  return {
    subject: `${person}'s last day is ${day}`,
    htmlBody: `
    <div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111;font-size:15px;line-height:1.5">
      <h2 style="font-size:18px;margin:0 0 12px 0">${esc(person)} is leaving ${esc(at)}</h2>
      <p>Their last day is <strong>${esc(day)}</strong>.</p>
      <p>On the day, an owner can press Finish leaving. That takes them off the studio and its coming shifts and turns off their doors. At their only studio it also ends their sign-in. If nobody does, their doors turn off by themselves at midnight, and their sign-in keeps working until somebody finishes.</p>
      <p><a href="${getAppUrl()}/settings/staff" style="color:#111">Open Team members</a></p>
    </div>`,
  }
}
