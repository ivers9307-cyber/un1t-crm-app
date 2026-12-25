'use client'

// MIASETTINGS.2c — Overview: Mia's Off / Test / Live switch and quiet hours.
// The switch sits straight in the section (no source tag: enabled and
// test_mode are studio-only).

import StatusSwitch from '../components/StatusSwitch'
import FieldLabel from '../components/FieldLabel'
import { INPUT } from '@/components/field-classes'
import { SwitchRow } from '@/components/staff-form/parts'
import { flagsFor } from '../status'
import { CARD, CARD_TITLE, HINT, PLAIN_SET, QUIET_BUTTON } from '../components/look'
import { SECTIONS } from '../sections'
import { overrideCountsBySection } from '../overview-counts'

export default function OverviewSection({ agent, canEdit, onOpenSection }) {
  const { settings, location, setField, setQuietHours, setNoQuietHours, sourceTag, holds, overridden, org } = agent
  const counts = overrideCountsBySection(overridden)
  const changed = SECTIONS.filter((s) => counts[s.key] > 0)
  const noQuietHours = settings?.quiet_hours?.off === true
  // MIAORG.1 Task 4 — one end of the window only holds Save ("Set both times").
  const quietHalf = holds.some((h) => h.section === 'overview')
  return (
    <>
    {org != null && (
      <section className={`mb-4 ${CARD}`}>
        <h3 className={`mb-1 ${CARD_TITLE}`}>What this studio has changed</h3>
        {changed.length === 0 ? (
          <p className={HINT}>This studio uses the organisation&apos;s settings for everything.</p>
        ) : (
          <ul>
            {changed.map((s) => (
              <li key={s.key}>
                <button type="button" onClick={() => onOpenSection?.(s.key)}
                  className={QUIET_BUTTON}>
                  {`${s.label}: ${counts[s.key]} ${counts[s.key] === 1 ? 'setting' : 'settings'}`}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    )}
    <fieldset disabled={!canEdit} className={PLAIN_SET}>
      <section className={`space-y-5 ${CARD}`}>
        {/* MIAORG.1 Task 3 — what the source tags mean (staff copy). */}
        <p className={`max-w-prose ${HINT}`}>
          A field tagged Organisation default or Default follows your organisation&apos;s setting, or the
          built-in default, until you change it here. Changing it sets it for this studio only.
          Use organisation default puts it back.
        </p>
        {/* MIASETTINGS.2b — one Off / Test / Live switch over enabled + test_mode.
            Choosing never touches test_phones. */}
        <StatusSwitch settings={settings} disabled={!canEdit}
          onChoose={(choice) => { const f = flagsFor(choice); setField('enabled', f.enabled); setField('test_mode', f.test_mode) }}
          onTestPhones={(list) => setField('test_phones', list)} />

        <div>
          <FieldLabel tag={sourceTag(['quiet_hours'])}>Quiet hours (optional)</FieldLabel>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <input type="time" className={INPUT}
              aria-label="Quiet hours start" disabled={noQuietHours}
              value={settings.quiet_hours?.start || ''}
              onChange={e => setQuietHours('start', e.target.value)} />
            <span className="text-un1t-subtle">to</span>
            <input type="time" className={INPUT}
              aria-label="Quiet hours end" disabled={noQuietHours}
              value={settings.quiet_hours?.end || ''}
              onChange={e => setQuietHours('end', e.target.value)} />
            <span className={HINT}>{settings.quiet_hours?.tz || location?.timezone || "the studio's timezone"}. The agent stays quiet and a human replies.</span>
          </div>
          {quietHalf && <p className="mt-1 text-sm text-un1t-danger" role="alert">Set both times</p>}
          <div className="mt-2">
            <SwitchRow label="No quiet hours (ignore the organisation's)" checked={noQuietHours} onChange={setNoQuietHours} />
          </div>
        </div>
      </section>
    </fieldset>
    </>
  )
}
