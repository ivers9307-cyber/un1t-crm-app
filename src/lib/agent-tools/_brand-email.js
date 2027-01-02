// TPLLOCK.1 — what the email tools share about the approved templates
// (src/lib/brand-emails). Not a tool itself (no defineTool). The checks live
// here, inside the tools, so both doors (MCP and the studio agents) keep them.

import { z } from 'zod'
import { ToolRefusal } from './registry.js'
import { allowedImageUrls, htmlSha256 } from './_email-campaign.js'
import { getEmailLogoUrl } from '@/lib/email-logo'
import { studioEmailMode, templateSettings } from '@/lib/brand-emails/mode.js'
import { BRAND_TEMPLATES, brandTemplate, fillBrandEmail } from '@/lib/brand-emails/index.js'
import { checkFields, mayHaveStarter } from '@/lib/brand-emails/fields.js'
import { cropEmailPhoto } from '@/lib/brand-emails/photo.js'
import { dateProblem } from '@/lib/brand-emails/release.js'

/** Templates that are never sent a second time to people who did not open them. */
const NO_RESEND = new Set(['last-call', 'need-to-know'])
export const ASK_THE_MEMBER = 'This email uses a member’s own words and photo. Ask the person whether that member has agreed to both being used in an email, '
  + 'and pass member_agreed: true only when they say yes.'

export const FieldsSchema = z.record(z.string(), z.unknown())
export const TemplateIdSchema = z.enum(BRAND_TEMPLATES.map((t) => t.id))
export const FIELDS_HELP = 'The blanks of the approved template, by key, as list_email_templates gives them. Words are plain text with **bold** and merge tags like {{first_name}}; '
  + 'no HTML and no links inside them. A photo is { url, alt, focus } with a url from list_email_images and focus top, centre or bottom. '
  + 'Never make up a price, a date, a name or a quote: ask the person.'
export const MEMBER_AGREED_HELP = 'Only for the member-story template: true once the person has told you the member agreed to their words and photo being used.'

/** What Claude may write emails from at this studio. A failed read throws. */
export const emailMode = (ctx) => studioEmailMode(ctx.db, ctx.studio.id)

/** The approved templates this studio may start an email from, with their blanks. */
export async function offeredTemplates(ctx) {
  const settings = await templateSettings(ctx.db, ctx.studio.organization_id)
  return BRAND_TEMPLATES.filter((t) => settings.get(t.id)?.enabled !== false).map((t) => {
    const own = settings.get(t.id)?.starter || {}
    return {
      template: t.id,
      name: t.name,
      type: t.type,
      when_to_use: t.whenToUse,
      photo_shape: t.photo,
      fields: t.fields.map((f) => {
        const starter = mayHaveStarter(f) ? (own[f.key] || f.starter) : undefined
        return {
          key: f.key, label: f.label, kind: f.kind, required: f.required === true,
          ...(f.max ? { max: f.max } : {}),
          ...(f.options ? { options: f.options } : {}),
          ...(starter ? { starter } : {}),
        }
      }),
      ...(t.together ? { fill_together: t.together } : {}),
    }
  })
}

/** True when the body is still exactly what filling the template gave. */
export const isAsFilled = (campaign) => Boolean(campaign?.brand_template)
  && htmlSha256(campaign.html_content) === campaign.brand_template.html_sha256

/** A last call or a service message is refused a resend, and a last call a subject test. */
export function refuseSecondSends(templateId, { resend, ab_test: abTest } = {}) {
  if (NO_RESEND.has(templateId) && resend != null) {
    throw new ToolRefusal('invalid_input', templateId === 'last-call'
      ? 'A last call is never resent: the second one would arrive after the offer has ended.'
      : 'A service message is never resent to people who did not open it.')
  }
  if (templateId === 'last-call' && abTest != null) {
    throw new ToolRefusal('invalid_input', 'A last call takes no subject test: the wait for a winner would eat into the time that is left.')
  }
}

/**
 * Filled blanks → the campaign columns to write together, and what to tell the
 * person. `isNew`: starting an email, when a switched-off template is refused
 * and starter wording fills what was left out.
 * @returns {Promise<{ row: object, notes: string[] }>}
 */
export async function fillForStudio(ctx, { templateId, fields, memberAgreed = false, isNew }) {
  const { db, user, studio, nowMs } = ctx
  const template = brandTemplate(templateId)
  if (!template) throw new ToolRefusal('not_found', 'No such approved template. Check list_email_templates.')
  let starter = {}
  if (isNew) {
    const own = (await templateSettings(db, studio.organization_id)).get(template.id)
    if (own?.enabled === false) throw new ToolRefusal('conflict', `The template "${template.name}" is switched off. Choose another from list_email_templates.`)
    starter = own?.starter || {}
  }
  if (template.id === 'member-story' && memberAgreed !== true) throw new ToolRefusal('invalid_input', ASK_THE_MEMBER)

  const checked = checkFields(template, fields, { starter })
  if (!checked.ok) throw new ToolRefusal('invalid_input', checked.message)
  const { values, outsideLinks } = checked

  let photoUrl = null
  if (values.photo) {
    const { url, focus } = values.photo
    const cut = await cropEmailPhoto(db, { studioId: studio.id, url, allowed: await allowedImageUrls(db, user, studio), shape: template.photo, focus })
    if (!cut.ok) throw new ToolRefusal('invalid_input', cut.message)
    photoUrl = cut.url
  }
  const { html, mark } = fillBrandEmail({
    template, values, photoUrl,
    studio: { name: studio.name, zone: studio.timezone },
    logoUrl: await getEmailLogoUrl(db, studio.id),
  })
  // Over already, whatever day it is sent. ("Tonight" is judged by the send time, later.)
  const late = dateProblem({ ...mark, fields: {} }, { atMs: nowMs, zone: studio.timezone })
  if (late) throw new ToolRefusal('invalid_input', late)

  const notes = []
  if (outsideLinks.length) notes.push(`A button leads to a site that is not ours: ${outsideLinks.join(', ')}. Tell the person and check it is right.`)
  if (template.type === 'update') notes.push('This is a service message: a person opens it in the CRM, sets it to utility and sends it from there. It cannot be sent for approval from here.')
  return {
    row: {
      html_content: html,
      design_json: null,
      agent_blocks: null,
      template_id: null,
      brand_template: mark,
      ...(NO_RESEND.has(template.id) ? { resend_enabled: false, resend_wait_hours: null, resend_subject: null } : {}),
    },
    notes,
  }
}
