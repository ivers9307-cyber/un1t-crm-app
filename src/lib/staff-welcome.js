// ONBOARD.3 — the welcome email: what a new member of staff gets instead of
// Supabase's generic invitation, and the record of what became of it
// (staff_setups, mig 937).
//
// The button carries no secret and never expires: it opens the sign-in page,
// which emails a code. A link that signs somebody in would be dead by the day
// they start, and an inbox scanner that opens links would use it up.
import { APP_STORE_URL, PLAY_STORE_URL } from './staff-app-links.js'
import { sendEmail } from './postmark.js'
import { getAppUrl } from './app-url.js'
import { PLATFORM_NAME } from './brand-name.js'
import { jobTitleOf } from './job-positions.js'
import { formatRecordDay } from './record-time.js'
import { dayStrIn, zoneOfLocation } from './location-time.js'
import { needsContract } from './staff-start-leave.js'
import { SETUP_PATH } from './my-setup.js'
import { logError } from './log.js'

export const WELCOME_TAG = 'staff-welcome'
export const WELCOME_PATH = '/login?welcome=1'

const escapeHtml = (s) => String(s || '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
))
const firstNameOf = (name) => String(name || '').trim().split(/\s+/)[0] || ''
const withArticle = (word) => `${/^[aeiou]/i.test(word) ? 'an' : 'a'} ${word.toLowerCase()}`

/** Pure: { subject, htmlBody }. `startsOn` is a calendar day still to come, or null. */
export function welcomeEmail({ fullName, studioName, position, startsOn, contract, url }) {
  const place = studioName || PLATFORM_NAME
  const name = firstNameOf(fullName)
  const job = jobTitleOf(position)
  const day = startsOn ? formatRecordDay(startsOn, null, { weekday: 'long', day: 'numeric', month: 'long' }) : null
  const intro = [
    `You are joining ${place}${job ? ` as ${withArticle(job)}` : ''}.`,
    day && `Your first day is ${day}.`,
  ].filter(Boolean).join(' ')
  const steps = [
    'Sign in with this email address. We send you a code, so there is no password to make up.',
    contract && 'Read and sign your contract when it arrives. We email you when it is ready.',
    `Get the ${PLATFORM_NAME} app, where your shifts are: <a href="${APP_STORE_URL}" style="color:#0F7A5F;">iPhone</a> or <a href="${PLAY_STORE_URL}" style="color:#0F7A5F;">Android</a>.`,
  ].filter(Boolean) // our own words, no typed text: printed as they are
  const p = 'margin:0 0 16px;font-size:16px;line-height:1.6;'
  return {
    subject: `Welcome to ${place}`,
    htmlBody: `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:16px;background:#f4f4f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1c1c1a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px 24px;">
    <p style="margin:0 0 24px;font-size:15px;font-weight:700;">${escapeHtml(place)}</p>
    <h1 style="margin:0 0 16px;font-size:26px;line-height:1.2;">Welcome to the team${name ? `, ${escapeHtml(name)}` : ''}</h1>
    <p style="${p}">${escapeHtml(intro)}</p>
    <p style="${p}">Here is what to do next:</p>
    <ol style="margin:0 0 24px;padding-left:22px;font-size:16px;line-height:1.6;">
      ${steps.map((s) => `<li style="margin:0 0 8px;">${s}</li>`).join('\n      ')}
    </ol>
    <p style="margin:0 0 24px;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0F7A5F;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:8px;font-size:16px;font-weight:600;">Start setup</a></p>
    <p style="margin:0;font-size:14px;line-height:1.6;color:#5d5d58;">Questions? Reply to this email and it goes to the person who sent it.</p>
  </div>
</body>
</html>`,
  }
}

// ONEASK.1 — one email about one step. [subject, what we ask, more, the button].
const ASK = {
  details: ['Please check your details', 'Please check the details we hold for you: your name, job and start date.', 'It takes about a minute.', 'Check your details'],
  policies: ['Please read our policies', 'Please read our policies and agree to them.', 'You can stop and come back. What you have agreed to is saved.', 'Read the policies'],
  photo: ['Please add your photo', 'Please add a photo of yourself, so the team can see who is on.', 'A clear headshot: just you, facing the camera, in good light, with nothing covering your face.', 'Add your photo'],
  app: [`Please get the ${PLATFORM_NAME} app`, `Please get the ${PLATFORM_NAME} app on your phone. Your shifts and messages are in it.`, 'Sign in with this email address. We send you a code, so there is no password to make up.', 'Get the app'],
}

/** What somebody who already works here gets when an owner asks for one step. Pure. */
export function askEmail({ fullName, studioName, step, url }) {
  const [subject, ask, more, button] = ASK[step]
  const p = 'margin:0 0 16px;font-size:16px;line-height:1.6;'
  return {
    subject,
    htmlBody: `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:16px;background:#f4f4f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1c1c1a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px 24px;">
    <p style="margin:0 0 24px;font-size:15px;font-weight:700;">${escapeHtml(studioName || PLATFORM_NAME)}</p>
    <p style="${p}">Hi ${escapeHtml(firstNameOf(fullName) || 'there')},</p>
    <p style="${p}">${ask}</p>
    <p style="${p}">${more}</p>
    <p style="margin:0 0 24px;"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0F7A5F;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:8px;font-size:16px;font-weight:600;">${button}</a></p>
    <p style="margin:0;font-size:14px;line-height:1.6;color:#5d5d58;">Questions? Reply to this email and it goes to the person who sent it.</p>
  </div>
</body>
</html>`,
  }
}

/**
 * Send (or send again) the welcome email, and record it. Never throws: the
 * person is already set up, and the Setup list is where a failure is put right.
 * @param {{ db: object, person: { id: string, full_name: string, email: string, role?: string, employment_type?: string|null },
 *   link: { location_id: string, role: string, position?: string|null }|null, start: string|null, askedStep?: string|null, replyTo?: string|null, nowMs?: number }} a
 *   `askedStep`: set for somebody who already works here: the one thing asked. They get askEmail().
 * @returns {Promise<{ sent: boolean }>}
 */
export async function sendStaffWelcome({ db, person, link, start, askedStep = null, replyTo, nowMs = Date.now() }) {
  const locationId = link?.location_id || null
  const fail = (what, err) => logError('staff-welcome', what, { profileId: person.id, err: err?.message || err })
  try {
    // Before the send: a bounce can come back before the message id is saved.
    // An unrecorded person would be on no list, but they still need the email.
    const { error } = await db.from('staff_setups').upsert(
      { profile_id: person.id, location_id: locationId, welcome_status: 'sending', welcome_message_id: null, welcome_at: new Date(nowMs).toISOString() },
      { onConflict: 'profile_id' },
    )
    if (error) fail('setup row not written; sending anyway', error)

    let studio = null
    if (locationId) {
      const { data, error: studioError } = await db.from('locations').select('name, timezone').eq('id', locationId).maybeSingle()
      if (studioError) throw studioError
      studio = data
    }
    const today = dayStrIn(nowMs, zoneOfLocation(studio))
    const result = await sendEmail({
      to: person.email,
      ...(askedStep ? askEmail({
        fullName: person.full_name, studioName: studio?.name, step: askedStep, url: `${getAppUrl()}${SETUP_PATH}/${askedStep}`,
      }) : welcomeEmail({
        fullName: person.full_name,
        studioName: studio?.name,
        position: link?.position,
        startsOn: start && start >= today ? start : null,
        contract: needsContract(person, link?.role),
        url: `${getAppUrl()}${WELCOME_PATH}`,
      })),
      stream: 'outbound',
      tag: WELCOME_TAG,
      replyTo: replyTo || undefined,
      locationId: locationId || undefined,
      metadata: { profile_id: person.id },
    })
    if (!result?.messageId) throw new Error('no message id came back')
    const { error: saveError } = await db.from('staff_setups')
      .update({ welcome_status: 'sent', welcome_message_id: result.messageId }).eq('profile_id', person.id)
    if (saveError) fail('sent, but that could not be recorded', saveError)
    return { sent: true }
  } catch (err) {
    // Postmark's words can quote the address, so only its code is logged.
    fail('welcome email not sent', `${err?.name || 'Error'} ${err?.errorCode ?? 'no code'}`)
    const { error } = await db.from('staff_setups').update({ welcome_status: 'not_sent' }).eq('profile_id', person.id)
    if (error) fail('the failed send could not be recorded', error)
    return { sent: false }
  }
}

// Postmark keeps trying after these by itself, or the mail did arrive.
const NOT_A_BOUNCE = new Set(['Transient', 'AutoResponder', 'Subscribe', 'Unsubscribe', 'AddressChange', 'ChallengeVerification', 'OpenRelayTest'])

/**
 * A delivery event for a welcome email. Only the latest email counts, so a late
 * bounce of the one before changes nothing.
 * @returns {Promise<{ ok: boolean, error?: string }>} not ok = let the queue try again
 */
export async function recordStaffWelcomeEvent(db, body) {
  const next = body.RecordType === 'Delivery' ? 'delivered'
    : body.RecordType === 'Bounce' && !NOT_A_BOUNCE.has(body.Type) ? 'bounced' : null
  const profileId = body.Metadata?.profile_id
  if (!next || !profileId) return { ok: true }
  const { data: row, error } = await db.from('staff_setups')
    .select('welcome_status, welcome_message_id').eq('profile_id', profileId).maybeSingle()
  if (error) return { ok: false, error: `staff_setups read failed: ${error.message}` }
  if (!row) return { ok: true }
  if (row.welcome_status === 'sending') return { ok: false, error: 'welcome email not recorded yet' }
  if (row.welcome_message_id !== body.MessageID || (next === 'delivered' && row.welcome_status !== 'sent')) return { ok: true }
  const { error: saveError } = await db.from('staff_setups')
    .update({ welcome_status: next }).eq('profile_id', profileId).eq('welcome_message_id', body.MessageID)
  return saveError ? { ok: false, error: `staff_setups write failed: ${saveError.message}` } : { ok: true }
}

/** Ask for a clearer photo (ONBOARD.5). Never throws: their setup page says it too. */
export async function sendPhotoAgain({ person, locationId, hereBefore = false, replyTo }) {
  const p = 'margin:0 0 16px;font-size:16px;line-height:1.6;'
  try {
    const result = await sendEmail({
      to: person.email,
      subject: 'We need a clearer photo of you',
      htmlBody: `<!DOCTYPE html>
<html lang="en">
<body style="margin:0;padding:16px;background:#f4f4f2;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#1c1c1a;">
  <div style="max-width:520px;margin:0 auto;background:#ffffff;border-radius:12px;padding:28px 24px;">
    <p style="${p}">Hi ${escapeHtml(firstNameOf(person.full_name) || 'there')},</p>
    <p style="${p}">We could not use the photo you added. Please take another: just you, facing the camera, in good light, with nothing covering your face.</p>
${hereBefore ? '' : `    <p style="${p}">Your studio doors can be turned on once we have it.</p>`}
    <p style="margin:0 0 24px;"><a href="${escapeHtml(`${getAppUrl()}/setup/photo`)}" style="display:inline-block;background:#0F7A5F;color:#ffffff;text-decoration:none;padding:14px 28px;border-radius:8px;font-size:16px;font-weight:600;">Add a new photo</a></p>
    <p style="margin:0;font-size:14px;line-height:1.6;color:#5d5d58;">Questions? Reply to this email and it goes to the person who sent it.</p>
  </div>
</body>
</html>`,
      stream: 'outbound',
      tag: 'staff-photo-again',
      replyTo: replyTo || undefined,
      locationId: locationId || undefined,
      metadata: { profile_id: person.id },
    })
    return { sent: !!result?.messageId }
  } catch (err) {
    logError('staff-welcome', 'photo email not sent', { profileId: person.id, err: `${err?.name || 'Error'} ${err?.errorCode ?? 'no code'}` })
    return { sent: false }
  }
}
