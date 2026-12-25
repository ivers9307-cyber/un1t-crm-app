'use client'

// MIASETTINGS.2c — Follow-ups: proactive follow-ups, the first-class
// check-in (with its live stats), the trial finisher at a un1t.online studio
// and the inline suggestion after approvals. Moved from CustomerAgentClient;
// the two template pickers take their label, help and empty option from the
// registry (fields.js), and the card intros lose their dashes.

import { useId, useState } from 'react'
import { Field, Tag } from '@/components/ui'
import { SwitchRow } from '@/components/staff-form/parts'
import { zoneCity } from '@/lib/record-time'
import { TRIAL_DONE_MIA_INSTRUCTION_DEFAULT } from '@/lib/agent/settings-overrides'
import { trialDoneErrors, parseTrialDoneContactIds } from '../save-payload'
import FieldLabel from '../components/FieldLabel'
import TemplateSelect from '../components/TemplateSelect'
import { registryField } from './field-renderer'
import { CARD, CARD_TITLE, FULL, HINT, PLAIN_SET, QUIET_BUTTON } from '../components/look'

// AGENT-CHECKIN.2 — humanise the last tick's skip-reason tally.
function describeCheckinReasons(checkins) {
  const reasons = checkins?.reasons || {}
  const parts = Object.entries(reasons).map(([k, n]) => `${k.replace(/_/g, ' ')} ×${n}`)
  if (checkins?.reason === 'quiet_hours') parts.unshift('quiet hours')
  return parts.length ? ` (${parts.join(', ')})` : ''
}

// CHECKINSTALL.1 — one line per Dublin day from last_outcome.checkins_day.
// Counts are per 15-minute run, not per person (one lead skipped all
// afternoon shows ×20). Staff copy, not customer-facing.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
function describeCheckinDay(d) {
  if (!d?.day) return null
  const [, mm, dd] = d.day.split('-')
  const label = `${Number(dd)} ${MONTHS[Number(mm) - 1] || ''}`
  const sent = (d.freeform || 0) + (d.templates || 0)
  const runs = d.daytime_ticks || 0
  const checks = d.candidates || 0
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`
  const failed = d.failed_ticks ? ` · ${plural(d.failed_ticks, 'failed run')}` : ''
  const partial = d.carry_failed ? ' (partial: an earlier run could not be read)' : ''
  return `${label}: ${plural(runs, 'daytime run')} · ${plural(checks, 'candidate check')} · ${sent} sent · ${d.skipped || 0} skipped${describeCheckinReasons({ reasons: d.reasons })}${failed}${partial}`
}

// AGENT-FOLLOWUP.1 — a picker of this studio's approved templates. The
// template COPY lives in the WhatsApp Templates manager; this selects which
// one is used.
function TemplatePicker({ field, value, onChange, templates, tag }) {
  const id = useId()
  return (
    <div>
      <FieldLabel tag={tag} htmlFor={id}>{field.label}</FieldLabel>
      <TemplateSelect id={id} value={value} onChange={onChange} templates={templates} noneLabel={field.noneLabel} />
      {field.help && <p className={`mt-1 ${HINT}`}>{field.help}</p>}
    </div>
  )
}

// MIASETTINGS.3b — a card whose details fold away while its switch is off.
// The details are not rendered then, but the values stay in state and still
// save. "Show settings" opens them without switching the feature on; turning
// the switch on shows them. `forceOpen` keeps an invalid field in view.
function FoldCard({ title, intro, header, on, forceOpen = false, always = null, testId, canEdit, children }) {
  const [shown, setShown] = useState(false)
  const folded = !on && !forceOpen
  const open = !folded || shown
  // The fieldset disables the inputs of a read-only viewer; the Show settings
  // toggle sits outside it so they can still look at the details.
  return (
    <section className={CARD} data-testid={testId}>
      <h3 className={CARD_TITLE}>{title}</h3>
      <p className={`mb-3 mt-1 max-w-prose ${HINT}`}>{intro}</p>
      <fieldset disabled={!canEdit} className={PLAIN_SET}>
        <div className="mb-2">{header}</div>
        {always}
        {open && children}
      </fieldset>
      {folded && (
        <button type="button" aria-expanded={shown} onClick={() => setShown(v => !v)}
          className={QUIET_BUTTON}>
          {shown ? 'Hide settings' : 'Show settings'}
        </button>
      )}
    </section>
  )
}

export default function FollowupsSection({ agent, renderField, canEdit }) {
  const { settings, setField, sourceTag, templates, checkinStats, location, membershipSourceKey, ctx } = agent
  const followupTemplate = registryField('followups.template_name', ctx)
  const checkinTemplate = registryField('first_class_checkin.template_name', ctx)
  const staffNudgeTemplate = registryField('followups.staff_threads.template_name', ctx)
  // TRIALDONE.3 — the trial finisher is studio-only and a un1t.online studio only.
  const showTrialDone = membershipSourceKey === 'un1t_online'
  const trialErrors = showTrialDone ? trialDoneErrors(settings) : {}
  const setTrialDone = (key, value) => setField(`trial_done.${key}`, value)

  return (
    <div className="space-y-5">
      {/* ── Proactive follow-ups (AGENT-FOLLOWUP.1) ───────── */}
      <FoldCard canEdit={canEdit} title="Proactive follow-ups" on={!!settings.followups?.enabled}
        header={renderField('followups.enabled')}
        intro={<>
          When someone goes quiet on an open request, the agent sends one gentle in-window nudge,
          then (if they stay quiet past WhatsApp&apos;s 24-hour window) one approved template inviting
          a reply. A reply re-opens the window and the agent picks the conversation back up.
        </>}>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {renderField('followups.nudge_after_hours')}
          <TemplatePicker field={followupTemplate} value={settings.followups?.template_name}
            onChange={(v) => setField('followups.template_name', v)} templates={templates}
            tag={sourceTag(['followups.template_name'])} />
          {renderField('followups.daily_cap')}
        </div>
      </FoldCard>

      {/* ── Threads your team is waiting on (INBOXFOLLOW.3) ──
          Studio-only, and it does not depend on the follow-ups switch above:
          the quiet period moves a thread back to Needs reply whether or not
          Mia nudges. */}
      <section className={CARD} data-testid="staff-threads-card">
        <h3 className={CARD_TITLE}>Threads your team is waiting on</h3>
        <p className={`mb-3 mt-1 max-w-prose ${HINT}`}>
          When a coach has replied and the customer goes quiet.
        </p>
        <fieldset disabled={!canEdit} className={PLAIN_SET}>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {renderField('followups.staff_threads.quiet_after_hours')}
            {renderField('followups.staff_threads.nudge_enabled', { className: 'sm:col-span-2' })}
            <TemplatePicker field={staffNudgeTemplate} value={settings.followups?.staff_threads?.template_name}
              onChange={(v) => setField('followups.staff_threads.template_name', v)} templates={templates}
              tag={undefined} />
          </div>
        </fieldset>
      </section>

      {/* ── First-class check-in (AGENT-CHECKIN.1) ────────── */}
      <FoldCard canEdit={canEdit} title="First-class check-in" on={!!settings.first_class_checkin?.enabled}
        header={renderField('first_class_checkin.enabled')}
        intro={<>
          After a new lead or trial member attends their first class, the agent checks in once:
          free-form when they have an open chat window (e.g. they booked through the agent), or via
          the approved template below otherwise. Good replies get offered their next booking;
          complaints hand off to the team immediately.
        </>}
        always={(checkinStats && (
          <div className="mb-4 space-y-1 rounded-lg bg-un1t-control px-3 py-2 text-sm text-un1t-subtle">
            <p>
              {/* CHECKINRISKS.1 — both counts are SENDS (the cap's own counter);
                  null means the read failed, which is never shown as 0. */}
              <span className="font-semibold text-un1t-text">
                {checkinStats.sent_today == null
                  ? 'Sent today: could not be read'
                  : `Sent today ${checkinStats.sent_today}/${settings.first_class_checkin?.daily_cap ?? 20}`}
              </span>
              {' · '}Sent all time {checkinStats.total == null ? 'could not be read' : checkinStats.total}
              {' · '}Last:{' '}
              {checkinStats.last_unreadable
                ? 'could not be read'
                : checkinStats.last
                  ? `${checkinStats.last.contact_name || 'contact'}: ${checkinStats.last.note || 'sent'} (${new Date(checkinStats.last.at).toLocaleString('en-IE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })})`
                  : 'none yet'}
            </p>
            {checkinStats.last_run && (
              <p>
                Last run {new Date(checkinStats.last_run.at).toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' })}
                {checkinStats.last_run.checkins
                  ? `: ${(checkinStats.last_run.checkins.freeform || 0) + (checkinStats.last_run.checkins.templates || 0)} sent · ${checkinStats.last_run.checkins.skipped || 0} skipped${describeCheckinReasons(checkinStats.last_run.checkins)}`
                  // TZ.16 — the window is the studio's own clock (TZ.5): name its zone.
                  : `: no check-in summary yet (runs every 15 min, 9:00 to 20:00 ${location?.timezone ? zoneCity(location.timezone) : 'studio time'})`}
              </p>
            )}
            {checkinStats.last_run?.day && (
              <p>{describeCheckinDay(checkinStats.last_run.day)}</p>
            )}
            {checkinStats.last_run?.day?.previous && (
              <p>{describeCheckinDay(checkinStats.last_run.day.previous)}</p>
            )}
          </div>
        ))}>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {renderField('first_class_checkin.delay_hours')}
          <TemplatePicker field={checkinTemplate} value={settings.first_class_checkin?.template_name}
            onChange={(v) => setField('first_class_checkin.template_name', v)} templates={templates}
            tag={sourceTag(['first_class_checkin.template_name'])} />
          {renderField('first_class_checkin.daily_cap')}
        </div>
      </FoldCard>

      {/* ── Trial finisher follow-up (TRIALDONE.3) ────────────
          Studio-only (an organisation can never switch it on) and shown only
          at a un1t.online studio (Hatch Street). After a trial member's last
          class the studio sends the opener template below; a reply goes to
          Mia, briefed by the instruction. Off by default. A list of test
          contacts makes it a test: nobody else is messaged. */}
      {showTrialDone && settings.trial_done && (() => {
        const td = settings.trial_done
        const idsText = td.only_contact_ids_text ?? (Array.isArray(td.only_contact_ids) ? td.only_contact_ids : []).join('\n')
        const testCount = parseTrialDoneContactIds(idsText).length
        return (
          <FoldCard canEdit={canEdit} title="Trial finisher follow-up" testId="trial-done-card" on={!!td.enabled}
            forceOpen={Object.keys(trialErrors).length > 0}
            intro={<>
              After a trial member has done 3 trial classes, or 2 classes and the trial has expired, the studio
              sends them the opener template below. If they reply, Mia helps them choose between a membership and a class pack
              and sends the payment link. A second message follows if they stay quiet.
            </>}
            header={(
              <SwitchRow label="Enable trial finisher follow-up" checked={!!td.enabled} onChange={(on) => setTrialDone('enabled', on)}
                tag={testCount > 0 ? <Tag tone="apricot">{`Test: ${testCount} contact${testCount === 1 ? '' : 's'} only`}</Tag> : undefined} />
            )}>
            <div className="grid grid-cols-1 sm:grid-cols-3 items-start gap-4">
              <Field id="trial-opener-template" label="Opener template" error={trialErrors.opener_template} hint={trialErrors.opener_template ? undefined : <>The approved WhatsApp template name sent first. Variables: {'{{1}}'} first name.</>}>
                {(p) => (
                  <input {...p} className={FULL} maxLength={512}
                  value={td.opener_template ?? ''}
                  onChange={e => setTrialDone('opener_template', e.target.value)} />
                )}
              </Field>
              <Field id="trial-followup-template" label="Follow-up template" error={trialErrors.followup_template} hint={trialErrors.followup_template ? undefined : <>The approved template name sent once if they have not replied.</>}>
                {(p) => (
                  <input {...p} className={FULL} maxLength={512}
                  value={td.followup_template ?? ''}
                  onChange={e => setTrialDone('followup_template', e.target.value)} />
                )}
              </Field>
              <Field id="trial-delay-hours" label="Send after (hours)" error={trialErrors.delay_hours} hint={trialErrors.delay_hours ? undefined : <>Hours after the trial ends before the opener goes out.</>}>
                {(p) => (
                  <input {...p} type="number" min={1} max={72} className={FULL}
                  value={td.delay_hours ?? ''}
                  placeholder="2"
                  onChange={e => setTrialDone('delay_hours', e.target.value === '' ? null : Number(e.target.value))} />
                )}
              </Field>
            </div>
            <Field id="trial-mia-instruction" className="mt-4" label={<>Mia&apos;s instruction</>} error={trialErrors.mia_instruction}
              hint={trialErrors.mia_instruction ? undefined : <>What Mia is told when a trial finisher replies. Leave blank for the default shown. Placeholders: {'{studio}'} {'{date}'}. No long dashes.</>}>
              {(p) => (
                <textarea {...p} className={FULL} rows={4}
                value={td.mia_instruction ?? ''}
                placeholder={TRIAL_DONE_MIA_INSTRUCTION_DEFAULT}
                onChange={e => setTrialDone('mia_instruction', e.target.value)} />
              )}
            </Field>
            <Field id="trial-only-contact-ids" className="mt-4" label={<>Test contact ids</>} error={trialErrors.only_contact_ids}
              hint={trialErrors.only_contact_ids ? undefined : <>Up to 20 contact ids, one per line. While this list has anyone in it, ONLY those contacts are messaged: use it to test before clearing it to go live for everyone.</>}>
              {(p) => (
                <textarea {...p} className={FULL} rows={2}
                value={idsText}
                onChange={e => setTrialDone('only_contact_ids_text', e.target.value)} />
              )}
            </Field>
          </FoldCard>
        )
      })()}

      {/* ── Inline suggestion after approvals (INBOX-APPROVALS-AI.4) ── */}
      <section className={CARD}>
        <h3 className={CARD_TITLE}>Inline suggestion after approvals</h3>
        <p className={`mb-3 mt-1 max-w-prose ${HINT}`}>
          After staff decide a request in the inbox, Mia drafts a suggested follow-up they can send.
        </p>
        <fieldset disabled={!canEdit} className={PLAIN_SET}>
          {renderField('inline_suggestion.enabled')}
        </fieldset>
      </section>
    </div>
  )
}
