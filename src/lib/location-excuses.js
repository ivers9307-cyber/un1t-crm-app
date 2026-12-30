// ONBOARD.7 — "I can't or don't want to use this": a person asks to use the
// staff app without location. The app opens at once and they clock in by hand.
// Whoever approves time off at the studio answers. There is no "no": the
// handbook (2.8) promises the exemption, so the two answers are "excused" and
// "they have agreed to use location after all".
import { after } from 'next/server'
import { hasPermissionForLocation } from '@/lib/permissions'
import { resolveTimeOffApproverIds } from '@/lib/time-off-leave'
import { notifyUsersOnce } from '@/lib/push-dedup'
import { checkedWrite } from '@/lib/checked-write'
import { loadLocationRule } from '@/lib/location-rule'
import { logError } from '@/lib/log'

export const EXCUSE_PERMISSION = 'approvals_time_off'
export const EXCUSE_NOTE_MAX = 500

const no = (error, status) => ({ ok: false, error, status })
const quietly = (what, run) => after(() => run().catch((err) => logError('location-excuses', what, { err: err?.message })))

/** Ask, at every studio that asks this person for location. Asking twice is one ask. */
export async function askToBeExcused({ db, user, note }) {
  const studios = (await loadLocationRule(db, user.id)).filter((s) => s.asked)
  for (const studio of studios) {
    const { data, error } = await db.from('location_excuses')
      .insert({ profile_id: user.id, location_id: studio.id, note: note || null }).select('id').single()
    if (error?.code === '23505') continue
    if (error) {
      logError('location-excuses', 'the ask was not saved', { profileId: user.id, locationId: studio.id, err: error.message })
      return no('That was not sent. Try again.', 500)
    }
    quietly('approvers not told', async () => {
      const { ids, error: whoError } = await resolveTimeOffApproverIds(db, [studio.id])
      if (whoError) throw new Error(whoError.message)
      const others = ids.filter((id) => id !== user.id)
      if (!others.length) return
      // Never their note: it can be about their health, and this shows on a lock screen.
      await notifyUsersOnce(db, `location_excuse:${data.id}`, others, {
        title: 'Asked to use the app without location',
        body: `${user.full_name || 'Somebody on your team'} is clocking in by hand for now. Open Approvals to answer.`,
        category: 'time_off',
        emailSubject: `${user.full_name || 'Somebody on your team'} asked to use the app without location`,
        data: { type: 'location_excuse', request_id: data.id },
      })
    })
  }
  return { ok: true }
}

/** @param {'excuse'|'close'} a.decision */
export async function answerExcuse({ db, user, id, decision }) {
  const { data: ask, error } = await db.from('location_excuses').select('id, profile_id, location_id, status').eq('id', id).maybeSingle()
  if (error) return no('That could not be read. Try again.', 500)
  const mine = ask && (user.profileRole === 'master' || (user.locations || []).some((l) => l.id === ask.location_id))
  if (!mine || !hasPermissionForLocation(user, ask.location_id, EXCUSE_PERMISSION)) return no('Not found', 404)
  if (ask.profile_id === user.id) return no('Somebody else has to answer your own request.', 403)
  if (ask.status !== 'waiting') return no('This was already answered.', 409)

  const excuse = decision === 'excuse'
  const write = (patch, from) => db.from('location_excuses').update(patch).eq('id', id).eq('status', from).select('id')
  const { data: claimed, error: claimError } = await write({
    status: excuse ? 'excused' : 'closed', decided_at: new Date().toISOString(), decided_by: user.id, ...(excuse ? {} : { note: null }),
  }, 'waiting')
  if (claimError) return no('That was not saved. Try again.', 500)
  if (!claimed?.length) return no('This was already answered.', 409)

  if (excuse) {
    const saved = await checkedWrite('location-excuses', () => db.from('profile_locations').update({ geofence_exempt: true })
      .eq('profile_id', ask.profile_id).eq('location_id', ask.location_id).select('id'),
    { message: 'exemption not saved', expectRows: 1, retries: 1, meta: { excuseId: id } })
    if (!saved.ok) {
      // Waiting again, so the app stays open to them and somebody can press it again.
      await checkedWrite('location-excuses', () => write({ status: 'waiting', decided_at: null, decided_by: null }, 'excused'),
        { message: 'the ask could not be put back', expectRows: 1, retries: 1, meta: { excuseId: id } })
      return no('That was not saved. Try again.', 500)
    }
    await checkedWrite('location-excuses', () => write({ note: null }, 'excused'), { message: 'note not cleared', expectRows: 1, retries: 1, meta: { excuseId: id } })
  }
  quietly('the person was not told', () => notifyUsersOnce(db, `location_excuse:${id}:${decision}`, [ask.profile_id], {
    title: excuse ? 'You can use the app without location' : 'Location in the app',
    body: excuse ? 'Clock in by hand when you get to the studio.' : 'Your manager noted that you will use location. Open the app to turn it on.',
    category: 'time_off',
    emailSubject: excuse ? 'You can use the app without location' : 'Location in the staff app',
    data: { type: 'location_excuse_answer', request_id: id },
  }))
  return { ok: true }
}
