// TPLLOCK.1 — what Claude may write emails from at a studio, and the
// organisation's own settings for the approved templates (mig 951).
//
//   off     as before: Claude writes an email from blocks
//   try     the approved templates are offered as well
//   locked  the approved templates only
//
// No row is 'off'. A read that failed THROWS: it is never taken for 'off',
// because that would open a locked studio whenever the database is slow.

export const EMAIL_MODES = Object.freeze(['off', 'try', 'locked'])

const MODES = 'agent_email_modes'
const SETTINGS = 'agent_email_template_settings'

/** @returns {Promise<'off' | 'try' | 'locked'>} */
export async function studioEmailMode(db, locationId) {
  const { data, error } = await db.from(MODES).select('mode').eq('location_id', locationId).maybeSingle()
  if (error) throw new Error(`The studio's email setting could not be read: ${error.message}`)
  if (!data) return 'off'
  if (!EMAIL_MODES.includes(data.mode)) throw new Error(`The studio's email setting is not one this version knows: ${data.mode}`)
  return data.mode
}

export async function setStudioEmailMode(db, { locationId, mode, userId }) {
  if (!EMAIL_MODES.includes(mode)) throw new Error(`Not an email setting: ${mode}`)
  const { error } = await db.from(MODES).upsert(
    { location_id: locationId, mode, updated_by: userId, updated_at: new Date().toISOString() },
    { onConflict: 'location_id' },
  )
  if (error) throw new Error(`The studio's email setting was not saved: ${error.message}`)
}

/**
 * Only the templates somebody has changed: one with no entry is on, as built.
 * @returns {Promise<Map<string, { enabled: boolean, starter: Record<string, unknown> }>>}
 */
export async function templateSettings(db, organizationId) {
  const { data, error } = await db.from(SETTINGS).select('template_id, enabled, starter').eq('organization_id', organizationId)
  if (error) throw new Error(`The template settings could not be read: ${error.message}`)
  return new Map((data || []).map((r) => [r.template_id, { enabled: r.enabled, starter: r.starter || {} }]))
}

export async function saveTemplateSetting(db, { organizationId, templateId, enabled, starter, userId }) {
  const { error } = await db.from(SETTINGS).upsert(
    { organization_id: organizationId, template_id: templateId, enabled, starter, updated_by: userId, updated_at: new Date().toISOString() },
    { onConflict: 'organization_id,template_id' },
  )
  if (error) throw new Error(`The template setting was not saved: ${error.message}`)
}
