'use client'

// CANCEL-FORM.2 — the membership cancellation form's three steps (The form
// page, Sending the link, After you decide), moved verbatim from
// CustomerAgentClient (MIASETTINGS.2c). Placeholders and reason codes come
// from the pure copy module (no server-only imports), so the editor's
// defaults can never drift from what the form actually renders. The block is
// studio-only, always saved whole (no override bookkeeping). One panel a step.

import { useId } from 'react'
import { CANCELLATION_FORM_DEFAULTS, REASON_CODES } from '@/lib/cancellation-form/defaults'
import { SwitchRow } from '@/components/staff-form/parts'
import { Field } from '@/components/ui'
import TemplateSelect from '../components/TemplateSelect'
import { CARD, CARD_TITLE, FIELD_LABEL, FULL, HINT } from '../components/look'

const CF_DEFAULTS = CANCELLATION_FORM_DEFAULTS
const CF_REASON_CODES = REASON_CODES

export default function CancellationFormFields({ settings, templates, setField }) {
  const setCancelForm = (key, value) => setField(`cancellation_form.${key}`, value)
  const setCancelReason = (code, value) => setField(`cancellation_form.reason_labels.${code}`, value)
  return (
    <>
      <section className={CARD}>
      <h3 className={`mb-3 ${CARD_TITLE}`}>The form page</h3>
      <div className="space-y-4">
        <Row label="Intro">
          {(p) => (
            <textarea {...p} className={FULL} rows={2} maxLength={1000} value={settings.cancellation_form?.form_intro || ''}
            onChange={e => setCancelForm('form_intro', e.target.value)}
            placeholder={CF_DEFAULTS.form_intro} />
          )}
        </Row>
        <SwitchRow label="Offer a pause before the cancel details" checked={settings.cancellation_form?.pause_offer_enabled !== false}
          onChange={(on) => setCancelForm('pause_offer_enabled', on)} />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Row label="Pause offer text">
            {(p) => (
              <textarea {...p} className={FULL} rows={2} maxLength={500} value={settings.cancellation_form?.pause_offer_text || ''}
              onChange={e => setCancelForm('pause_offer_text', e.target.value)}
              placeholder={CF_DEFAULTS.pause_offer_text} />
            )}
          </Row>
          <Row label="Longest pause (weeks)">
            {(p) => (
              <input {...p} type="number" min={1} max={26} className={FULL}
              value={settings.cancellation_form?.pause_max_weeks ?? ''}
              placeholder={String(CF_DEFAULTS.pause_max_weeks)}
              onChange={e => setCancelForm('pause_max_weeks', e.target.value === '' ? null : Number(e.target.value))} />
            )}
          </Row>
        </div>
        <div>
          <p className={`mb-1 ${FIELD_LABEL}`}>Reason options (shown as the member&apos;s choices)</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {CF_REASON_CODES.map(code => (
              <input key={code} aria-label={`Reason: ${CF_DEFAULTS.reason_labels[code]}`} className={FULL} maxLength={80}
                value={settings.cancellation_form?.reason_labels?.[code] || ''}
                onChange={e => setCancelReason(code, e.target.value)}
                placeholder={CF_DEFAULTS.reason_labels[code]} />
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Row label="End date help text">
            {(p) => (
              <textarea {...p} className={FULL} rows={2} maxLength={500} value={settings.cancellation_form?.end_date_help_text || ''}
                onChange={e => setCancelForm('end_date_help_text', e.target.value)}
                placeholder={CF_DEFAULTS.end_date_help_text} />
            )}
          </Row>
          <Row label="Notice period (days)" hint="The earliest end date the member can pick is this many days from today.">
            {(p) => (
              <input {...p} type="number" min={0} max={90} className={FULL}
                value={settings.cancellation_form?.notice_days ?? ''}
                placeholder={String(CF_DEFAULTS.notice_days)}
                onChange={e => setCancelForm('notice_days', e.target.value === '' ? null : Number(e.target.value))} />
            )}
          </Row>
        </div>
        <Row label="Review step text">
          {(p) => (
            <input {...p} className={FULL} maxLength={500} value={settings.cancellation_form?.confirm_text || ''}
              onChange={e => setCancelForm('confirm_text', e.target.value)}
              placeholder={CF_DEFAULTS.confirm_text} />
          )}
        </Row>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Row label="Thanks (cancellation submitted)">
            {(p) => (
              <textarea {...p} className={FULL} rows={2} maxLength={500} value={settings.cancellation_form?.thanks_cancel_text || ''}
              onChange={e => setCancelForm('thanks_cancel_text', e.target.value)}
              placeholder={CF_DEFAULTS.thanks_cancel_text} />
            )}
          </Row>
          <Row label="Thanks (pause submitted)">
            {(p) => (
              <textarea {...p} className={FULL} rows={2} maxLength={500} value={settings.cancellation_form?.thanks_pause_text || ''}
              onChange={e => setCancelForm('thanks_pause_text', e.target.value)}
              placeholder={CF_DEFAULTS.thanks_pause_text} />
            )}
          </Row>
        </div>
      </div>
      </section>

      <section className={CARD}>
      <h3 className={`mb-3 ${CARD_TITLE}`}>Sending the link</h3>
      <div className="space-y-4">
        <Row label="Email subject">
          {(p) => (
            <input {...p} className={FULL} maxLength={200} value={settings.cancellation_form?.email_subject || ''}
            onChange={e => setCancelForm('email_subject', e.target.value)}
            placeholder={CF_DEFAULTS.email_subject} />
          )}
        </Row>
        <Row label={<>Email body (must include <code>{'{link}'}</code>)</>}>
          {(p) => (
            <textarea {...p} className={FULL} rows={5} maxLength={4000} value={settings.cancellation_form?.email_body || ''}
            onChange={e => setCancelForm('email_body', e.target.value)}
            placeholder={CF_DEFAULTS.email_body} />
          )}
        </Row>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <Row className="sm:col-span-2" label="WhatsApp message (the link becomes a tappable button)">
            {(p) => (
              <textarea {...p} className={FULL} rows={3} maxLength={1024} value={settings.cancellation_form?.whatsapp_text || ''}
              onChange={e => setCancelForm('whatsapp_text', e.target.value)}
              placeholder={CF_DEFAULTS.whatsapp_text} />
            )}
          </Row>
          <Row label="Button label" hint={<>20 characters max (WhatsApp&apos;s limit).</>}>
            {(p) => (
              <input {...p} className={FULL} maxLength={20} value={settings.cancellation_form?.whatsapp_button_text || ''}
              onChange={e => setCancelForm('whatsapp_button_text', e.target.value)}
              placeholder={CF_DEFAULTS.whatsapp_button_text} />
            )}
          </Row>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <Row label="Outside-window WhatsApp template" hint={<>An approved UTILITY template whose URL button ends in <code>{'{{1}}'}</code> (the link token). It lets staff send the form when the member has not messaged in 24 hours.</>}>
            {(p) => (
              <TemplateSelect {...p} value={settings.cancellation_form?.whatsapp_template_name} templates={templates}
              onChange={(v) => setCancelForm('whatsapp_template_name', v)}
              noneLabel="None (send by WhatsApp only inside the 24h window)" />
            )}
          </Row>
          <Row label="Link host (optional)" hint={<>e.g. <code>https://un1tdublin.com</code> to hand members a link on the marketing site instead of the CRM address.</>}>
            {(p) => (
              <input {...p} className={FULL} maxLength={512} value={settings.cancellation_form?.public_base_url || ''}
              onChange={e => setCancelForm('public_base_url', e.target.value)}
              placeholder="Default: this CRM's address" />
            )}
          </Row>
        </div>
      </div>
      </section>

      <section className={CARD}>
      <h3 className={CARD_TITLE}>After you decide</h3>
      <p className={`mb-3 mt-1 ${HINT}`}>Sent to the member on the channel the link went out on (email, or the WhatsApp thread).</p>
      <div className="space-y-4">
        <Row label="Cancellation approved">
          {(p) => (
            <textarea {...p} className={FULL} rows={2} maxLength={500} value={settings.cancellation_form?.cancel_confirmation_text || ''}
            onChange={e => setCancelForm('cancel_confirmation_text', e.target.value)}
            placeholder={CF_DEFAULTS.cancel_confirmation_text} />
          )}
        </Row>
        <Row label="Pause approved">
          {(p) => (
            <textarea {...p} className={FULL} rows={2} maxLength={500} value={settings.cancellation_form?.pause_confirmation_text || ''}
            onChange={e => setCancelForm('pause_confirmation_text', e.target.value)}
            placeholder={CF_DEFAULTS.pause_confirmation_text} />
          )}
        </Row>
        <Row label="Marked as saved (member stays)">
          {(p) => (
            <textarea {...p} className={FULL} rows={2} maxLength={500} value={settings.cancellation_form?.saved_confirmation_text || ''}
            onChange={e => setCancelForm('saved_confirmation_text', e.target.value)}
            placeholder={CF_DEFAULTS.saved_confirmation_text} />
          )}
        </Row>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[['confirmation_template_cancel', 'Cancellation template'], ['confirmation_template_pause', 'Pause template'], ['confirmation_template_saved', 'Saved template']].map(([key, label]) => (
            <Row key={key} label={<>{label} (WhatsApp, window closed)</>}>
              {(p) => (
                <TemplateSelect {...p} value={settings.cancellation_form?.[key]} templates={templates}
                onChange={(v) => setCancelForm(key, v)} noneLabel="None" />
              )}
            </Row>
          ))}
        </div>
        <p className={HINT}>
          A WhatsApp-delivered form rarely reopens the 24h window, so without a template the card tells you the member has not been told and you follow up yourself.
          Templates take <code>{'{{1}}'}</code> first name and <code>{'{{2}}'}</code> the date.
        </p>
      </div>
      </section>
    </>
  )
}

/** Label, control and help line, tied together. */
function Row({ children, ...rest }) {
  const id = useId()
  return <Field id={id} {...rest}>{children}</Field>
}
