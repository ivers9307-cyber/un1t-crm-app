'use client'

import { useState } from 'react'
import { Mail } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { INPUT } from '@/components/field-classes'
import { toJsDay, DAY_NAMES_MONDAY_FIRST } from '@/lib/report-schedule-days'
import { isRateReportType } from '@/lib/report-access'
import { FREQ_OPTIONS, REPORT_TYPES } from './report-types'
import { TOUCH } from './rota-styles'

const LABEL = 'mb-1 block text-sm font-medium text-un1t-text'

export default function ScheduleReportModal({ reportType: initialReportType, schedule, allowedReportTypes, locationId, onClose, onSave }) {
  // REPORTS.2 — one form for create (POST) and edit (PATCH). Editing may change
  // the report type, but only among the types this caller may see here; the
  // API enforces the same rule at the schedule's location.
  const editing = !!schedule
  const [reportType, setReportType] = useState(schedule?.report_type || initialReportType)
  const typeInfo = REPORT_TYPES.find(r => r.key === reportType)
  const [name, setName] = useState(schedule?.report_name ?? (typeInfo ? `Weekly ${typeInfo.label}` : ''))
  const [frequency, setFrequency] = useState(schedule?.frequency || 'weekly')
  // ROSTER-FIX.5 — this is the STORED value, a JS weekday. 1 = Monday.
  const [dayOfWeek, setDayOfWeek] = useState(schedule?.day_of_week ?? 1)
  const [dayOfMonth, setDayOfMonth] = useState(schedule?.day_of_month ?? 1)
  const [deliverEmail, setDeliverEmail] = useState(schedule?.deliver_email === true)
  const [emailRecipients, setEmailRecipients] = useState((schedule?.email_recipients || []).join(', '))
  const [saving, setSaving] = useState(false)
  // ROSTER-FIX.6a — a failed save used to alert() and, if the fetch threw,
  // leave the button on "Saving…" with the modal open and nothing said.
  const [saveError, setSaveError] = useState(null)
  // REPORTS.2 — addresses the API wants confirmed as external before a staff
  // cost schedule may email them. Cleared whenever the recipients change, so
  // a confirmation always names the list being saved.
  const [externalToConfirm, setExternalToConfirm] = useState(null)
  const rateReport = isRateReportType(reportType)

  async function handleSave({ confirmExternal = false } = {}) {
    setSaving(true)
    setSaveError(null)
    try {
      const payload = {
        report_type: reportType,
        report_name: name,
        frequency,
        day_of_week: frequency === 'weekly' || frequency === 'fortnightly' ? dayOfWeek : null,
        day_of_month: frequency === 'monthly' ? dayOfMonth : null,
        deliver_email: deliverEmail,
        email_recipients: deliverEmail ? emailRecipients.split(',').map(e => e.trim()).filter(Boolean) : [],
        ...(confirmExternal ? { confirm_external: true } : {}),
      }
      const res = editing
        ? await fetch(`/api/schedule/reports/scheduled?id=${encodeURIComponent(schedule.id)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
        : await fetch('/api/schedule/reports/scheduled', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...payload, location_id: locationId }),
        })
      const data = await res.json().catch(() => ({}))
      if (res.status === 409 && data.code === 'confirm_external_recipients') {
        setExternalToConfirm(data.external_recipients || [])
        return
      }
      if (!res.ok || !data.success) {
        setSaveError(data.error || (editing ? 'Failed to save changes' : 'Failed to schedule report'))
        return
      }
      onSave()
    } catch {
      setSaveError('Network error, please try again')
    } finally {
      setSaving(false)
    }
  }

  return (
    // ROSTER-FIX.6b — the close control used to be a Plus icon rotated 45°
    // with no accessible name at all; the primitive's own labelled close
    // button replaces it.
    <Modal open onClose={onClose} title={editing ? 'Edit scheduled report' : 'Schedule a recurring report'} dismissOnBackdrop={false}>
      <div>
        {/* ROSTER-FIX.6a — a failed save used to alert(); it reports in place
            now, inside the dialog that still holds the operator's form. */}
        {saveError && (
          <div role="alert" className="mb-4 rounded-xl bg-tone-rose px-4 py-3 text-sm text-tone-rose-ink">
            {saveError}
          </div>
        )}

        <div className="space-y-4">
          {editing && (
            <div>
              <label htmlFor="schedule-report-type" className={LABEL}>Report</label>
              <select
                id="schedule-report-type"
                value={reportType}
                onChange={e => { setReportType(e.target.value); setExternalToConfirm(null) }}
                className={`w-full ${INPUT}`}
              >
                {(allowedReportTypes || REPORT_TYPES).map(rt => <option key={rt.key} value={rt.key}>{rt.label}</option>)}
              </select>
            </div>
          )}

          <div>
            <label htmlFor="schedule-report-name" className={LABEL}>Report name</label>
            <input
              id="schedule-report-name"
              type="text"
              value={name}
              onChange={e => setName(e.target.value)}
              className={`w-full ${INPUT}`}
            />
          </div>

          <div>
            <label htmlFor="schedule-report-frequency" className={LABEL}>Frequency</label>
            <select
              id="schedule-report-frequency"
              value={frequency}
              onChange={e => setFrequency(e.target.value)}
              className={`w-full ${INPUT}`}
            >
              {FREQ_OPTIONS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
            </select>
          </div>

          {(frequency === 'weekly' || frequency === 'fortnightly') && (
            <div>
              <label htmlFor="schedule-report-weekday" className={LABEL}>Day of week</label>
              <select
                id="schedule-report-weekday"
                value={dayOfWeek}
                onChange={e => setDayOfWeek(Number(e.target.value))}
                className={`w-full ${INPUT}`}
              >
                {DAY_NAMES_MONDAY_FIRST.map((d, i) => <option key={i} value={toJsDay(i)}>{d}</option>)}
              </select>
            </div>
          )}

          {frequency === 'monthly' && (
            <div>
              <label htmlFor="schedule-report-monthday" className={LABEL}>Day of month</label>
              <input
                id="schedule-report-monthday"
                type="number"
                min={1}
                max={28}
                value={dayOfMonth}
                onChange={e => setDayOfMonth(Number(e.target.value))}
                className={`w-full ${INPUT}`}
              />
            </div>
          )}

          <div className="space-y-3">
            <p className="text-sm font-medium text-un1t-text">Delivery</p>
            <p className="text-sm text-un1t-subtle">Every run is saved to Report history.</p>
            {/* REPORTS.2 — this was "Email (PDF)", but the email is an HTML
                summary of the report's totals; no PDF is attached. The
                "In-app notification" option beside it never notified anyone
                and is gone. */}
            <label className="flex min-h-[44px] cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={deliverEmail}
                onChange={e => { setDeliverEmail(e.target.checked); setExternalToConfirm(null) }}
                className="h-4 w-4 accent-un1t-accent"
              />
              <span className="text-sm flex items-center gap-1.5"><Mail size={16} aria-hidden="true" /> Email summary</span>
            </label>
            {deliverEmail && (
              <div>
                <label htmlFor="schedule-report-recipients" className={LABEL}>Recipients (separated by commas)</label>
                <input
                  id="schedule-report-recipients"
                  type="text"
                  value={emailRecipients}
                  onChange={e => { setEmailRecipients(e.target.value); setExternalToConfirm(null) }}
                  placeholder="manager@un1t.ie, owner@un1t.ie"
                  className={`w-full ${INPUT}`}
                />
                {rateReport && (
                  <p className="text-xs text-un1t-subtle mt-1">
                    {reportType === 'utilisation'
                      ? 'Utilisation figures go only to owners and managers at this studio, or to outside addresses you confirm.'
                      : 'Staff cost figures go only to owners and managers at this studio, or to outside addresses you confirm.'}
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        {externalToConfirm && externalToConfirm.length > 0 ? (
          <div role="alertdialog" aria-label="Confirm external recipients" className="mt-5 rounded-xl bg-tone-apricot px-4 py-3 text-sm">
            <p className="font-semibold text-tone-apricot-ink">These addresses are not staff at this studio:</p>
            <ul className="mt-1 text-un1t-text list-disc pl-5">
              {externalToConfirm.map(e => <li key={e}>{e}</li>)}
            </ul>
            <p className="mt-2 text-un1t-text">
              They will receive this studio&apos;s {reportType === 'utilisation' ? 'utilisation' : 'staff cost'} figures every time the report runs. Only confirm addresses outside the team, like your accountant.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button className={`flex-1 ${TOUCH}`} onClick={() => handleSave({ confirmExternal: true })} disabled={saving}>
                {saving ? 'Saving...' : 'Confirm and save'}
              </Button>
              <Button variant="secondary" className={TOUCH} onClick={() => setExternalToConfirm(null)} disabled={saving}>Go back</Button>
            </div>
          </div>
        ) : (
          <Button className={`mt-5 w-full ${TOUCH}`} onClick={() => handleSave()} disabled={!name || saving}>
            {saving ? 'Saving...' : editing ? 'Save changes' : 'Create schedule'}
          </Button>
        )}
      </div>
    </Modal>
  )
}
