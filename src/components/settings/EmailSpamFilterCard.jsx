'use client'

// MAIL-SPAM.1 — per-location inbound spam filter card.
//
// Settings -> Locations -> <name> -> Messages. One switch and one number,
// backed by company_settings.email_spam_filter_enabled / email_spam_threshold
// (mig 584).
//
// WHAT THE NUMBER DOES: Postmark scores every inbound email with SpamAssassin
// (SpamScore). At or above this threshold the conversation is created but
// QUARANTINED — it shows only on Mail's Spam view, pings nobody, and does not
// count towards the badge — until an operator clicks Not spam or the 30-day
// purge removes it. Below it, mail files normally. No score at all is never
// spam (a lost lead is worse than a spam ticket), and switching the filter off
// quarantines nothing while still recording the score.
//
// Operator-editable rather than a constant because 5.0 is a sensible default
// for one studio's mail and wrong for another's: a studio drowning in junk
// tightens it, one that has lost a real enquiry loosens it.
//
// Reads + writes via /api/locations/[id]/email-spam-filter.

import { useState } from 'react'
import {
  DEFAULT_EMAIL_SPAM_SETTINGS,
  SPAM_THRESHOLD_MIN,
  SPAM_THRESHOLD_MAX,
  SPAM_RETENTION_DAYS,
} from '@/lib/email-spam'
import { INPUT } from '../field-classes'
import { HINT } from '../staff-form/parts'
import { MainSwitch, Problem, SaveRow, SettingSection } from '../location-settings/parts'
import { sendSave, useSavedFlash, useStored } from '../location-settings/save'

export default function EmailSpamFilterCard({ locationId }) {
  const [error, setError] = useState(null)
  const [canEdit, setCanEdit] = useState(false)
  const [enabled, setEnabled] = useState(DEFAULT_EMAIL_SPAM_SETTINGS.enabled)
  // Kept as the operator's TEXT while editing so "5." and "" are typeable;
  // parsed at save and for validity.
  const [thresholdText, setThresholdText] = useState(String(DEFAULT_EMAIL_SPAM_SETTINGS.threshold))
  const [defaultThreshold, setDefaultThreshold] = useState(DEFAULT_EMAIL_SPAM_SETTINGS.threshold)
  const [saved, setSaved] = useState(null)
  const [saving, setSaving] = useState(false)
  const [savedFlash, flashSaved] = useSavedFlash()

  function apply(d) {
    setEnabled(d.enabled)
    setThresholdText(String(d.threshold))
    setSaved({ enabled: d.enabled, threshold: d.threshold })
  }
  const [state, reload, reason] = useStored(`/api/locations/${locationId}/email-spam-filter`, (d) => {
    apply(d)
    setDefaultThreshold(d.default_threshold)
    setCanEdit(!!d.can_edit)
  })

  const threshold = thresholdText.trim() === '' ? NaN : Number(thresholdText)
  const thresholdValid = Number.isFinite(threshold)
    && threshold >= SPAM_THRESHOLD_MIN && threshold <= SPAM_THRESHOLD_MAX
  const dirty = !saved || enabled !== saved.enabled || threshold !== saved.threshold

  async function save() {
    if (!thresholdValid || saving) return
    setSaving(true); setError(null)
    const { data, error: problem } = await sendSave(
      `/api/locations/${locationId}/email-spam-filter`, { enabled, threshold },
    )
    setSaving(false)
    if (problem) { setError(problem); return }
    apply(data)
    flashSaved()
  }

  return (
    <SettingSection
      title="Inbound spam filter"
      hint={`Every email that arrives carries a spam score from the mail provider. At or above this number the conversation is kept but quarantined: it appears only on Mail's Spam view, nobody is notified, and it does not count towards the badge. Not spam releases it to the inbox. Anything still quarantined after ${SPAM_RETENTION_DAYS} days is deleted. Mail with no score is never treated as spam.`}
      state={state} what="the spam filter" onRetry={reload} reason={reason}
    >
      <MainSwitch canEdit={canEdit} label="Filter spam" name="Enable inbound spam filter" checked={enabled} onChange={setEnabled} />
      <div className="space-y-2 border-t border-un1t-border pt-4">
        <div className={`flex flex-wrap items-center gap-x-3 gap-y-2 text-sm font-medium ${enabled ? 'text-un1t-text' : 'text-un1t-subtle'}`}>
          <label htmlFor="spam-threshold">Quarantine at a score of</label>
          <input
            id="spam-threshold"
            type="number"
            inputMode="decimal"
            step="0.5"
            min={SPAM_THRESHOLD_MIN}
            max={SPAM_THRESHOLD_MAX}
            value={thresholdText}
            disabled={!canEdit}
            onChange={(e) => setThresholdText(e.target.value)}
            className={`${INPUT} w-24`}
          />
          <span>or more</span>
        </div>
        <p className={HINT}>Default {defaultThreshold}. Lower catches more, higher lets more through.</p>
        {!thresholdValid && <Problem>Enter a number from {SPAM_THRESHOLD_MIN} to {SPAM_THRESHOLD_MAX}.</Problem>}
        {!enabled && <p className={HINT}>Off: every email files normally. Scores are still recorded on each conversation.</p>}
      </div>
      <SaveRow canEdit={canEdit} error={error} saving={saving} saved={savedFlash} disabled={!dirty || !thresholdValid} onSave={save} />
    </SettingSection>
  )
}
