// RESENDDAY.1 — when a marketing campaign's resend to non-openers goes out.
// Pure and client-safe: the spawner, the campaign page, the editor and the
// approve page all read the time from here.
import { addDaysISO, dayStrIn, zonedWallClockToInstant, DEFAULT_TZ } from '@shared/zoned-time'

/** With no wait set (resend_wait_hours NULL): this time, the day after the send started. */
export const RESEND_TIME = '11:00'
/** A resend never reaches anybody sooner than this after their last marketing message. */
export const RESEND_MIN_GAP_HOURS = 24

/**
 * When the resend is due, in UTC ms, or null while the campaign has not
 * finished sending. The default counts from the day the send STARTED, so a
 * send that a held recipient kept open overnight does not slip a day.
 * @param {{ sent_at?: string|null, send_started_at?: string|null, resend_wait_hours?: number|null }} campaign
 * @param {string} [zone] the studio's zone
 */
export function resendDueMs(campaign, zone = DEFAULT_TZ) {
  if (!campaign?.sent_at) return null
  if (campaign.resend_wait_hours) return new Date(campaign.sent_at).getTime() + campaign.resend_wait_hours * 3_600_000
  const day = dayStrIn(new Date(campaign.send_started_at || campaign.sent_at), zone)
  return zonedWallClockToInstant(addDaysISO(day, 1), RESEND_TIME, zone)
}

/**
 * The marketing gap a resend keeps: 24 hours at every studio, even where the
 * studio's own limit is off, and the studio's own where that is longer.
 * @param {{ enabled: boolean, minHoursBetween: number }} studioSetting
 */
export function resendGapSetting(studioSetting) {
  const own = studioSetting?.enabled ? studioSetting.minHoursBetween : 0
  return { enabled: true, minHoursBetween: Math.max(RESEND_MIN_GAP_HOURS, own) }
}
