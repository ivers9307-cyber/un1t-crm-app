import { useState } from 'react'
import { Button } from '@/components/ui'
import { uploadEventVideo } from '@/lib/landing-media-upload'
import { CHARITY_DEFAULTS } from '@/lib/charity-donations'
import FormSection from '../FormSection'
import EventEmailFields from './EventEmailFields'
import { CheckRow, FormField, HINT, SubHeading, SwitchRow, UploadError } from './parts'

// CHARITY.9 — the "Charity day" section: a switch plus every field of the
// charity settings. Presentation only; state lives in RaceEventForm.
export default function CharityDaySection({ enabled, onEnabled, values, onChange, eventId = null }) {
  // CHARITY.14 — an uploaded video file (straight to Storage via the event's
  // signed-upload route; needs a saved event for the storage path).
  const [videoBusy, setVideoBusy] = useState(false)
  const [videoPct, setVideoPct] = useState(null)
  const [videoErr, setVideoErr] = useState(null)
  async function pickVideo(file) {
    if (!file || !eventId) return
    setVideoBusy(true)
    setVideoErr(null)
    setVideoPct(0)
    const r = await uploadEventVideo({ file, eventId, onProgress: (p) => setVideoPct(Number.isFinite(p?.percent) ? Math.round(p.percent) : null) })
    setVideoBusy(false)
    setVideoPct(null)
    if (r?.success && r.url) onChange('video_file_url', r.url)
    else setVideoErr(r?.error || 'Upload failed. Please try again.')
  }
  const tagHint = (
    <>Merge tags: <code>{'{{charity}}'}</code>, <code>{'{{brand}}'}</code>, <code>{'{{first_name}}'}</code>, <code>{'{{amount}}'}</code>, <code>{'{{matched}}'}</code>.</>
  )
  const text = (key, label, placeholder, { rows, hint } = {}) => (
    <FormField
      id={`charity-${key}`}
      label={label}
      as={rows ? 'textarea' : 'input'}
      rows={rows}
      value={values[key]}
      onChange={(e) => onChange(key, e.target.value)}
      placeholder={placeholder}
      hint={hint}
    />
  )
  const number = (key, label, placeholder, rest = {}) => (
    <FormField
      id={`charity-${key}`}
      label={label}
      type="number"
      min={0}
      step="0.01"
      value={values[key]}
      onChange={(e) => onChange(key, e.target.value)}
      placeholder={placeholder}
      {...rest}
    />
  )
  const check = (key, label) => (
    <CheckRow label={label} checked={!!values[key]} onChange={(e) => onChange(key, e.target.checked)} />
  )
  const RULE = 'border-t border-un1t-border pt-4'

  return (
    <FormSection title="Charity day">
      <SwitchRow
        label="Take card donations"
        name="Charity day"
        hint="Adds a donation panel beside the signup on the public event page. Your settings below are kept when you switch it off."
        checked={enabled}
        onChange={onEnabled}
      />

      {enabled && (
        <div className={`space-y-4 ${RULE}`}>
          <p className={HINT}>Leave any text blank to use the default shown in grey.</p>

          {/* CHARITYSIGNUPOFF.1 — the page keeps only the donate and raffle cards. */}
          <div className="space-y-1">
            {check('signup_off', 'Donations and raffle only (hide the sign-up form)')}
            <p className={HINT}>The event page shows the donate card and raffle tickets, with no sign-up form, and new entries are refused. Existing entries are kept.</p>
          </div>

          {text('name', 'Charity name', 'e.g. Example Charity')}
          {text('heading', 'Heading', CHARITY_DEFAULTS.heading)}
          {text('blurb', 'Blurb', CHARITY_DEFAULTS.blurb, { rows: 2, hint: <>Merge tags: <code>{'{{charity}}'}</code>, <code>{'{{brand}}'}</code>.</> })}

          {/* CHARITYENTRY.1 — the entry fee becomes "pay what you like". */}
          <div className="space-y-2">
            {check('entry_choose_amount', 'Let entrants choose their entry amount')}
            <p className={HINT}>Each person pays the amount the person registering types, at or above the minimum. The entry price above is the suggested amount the box starts on. Member pricing and price tiers do not apply while this is on.</p>
            {values.entry_choose_amount && number('entry_min', 'Minimum entry per person (€)', '5', { wrapClassName: 'sm:max-w-[14rem]' })}
          </div>

          {text('presets', 'Preset amounts (€)', CHARITY_DEFAULTS.presets_cents.map((c) => c / 100).join(', '), { hint: 'Comma-separated euros, shown on the page in the order you type them. Up to 8.' })}

          <div className="space-y-2">
            {check('custom_allowed', 'Let donors enter another amount')}
            <div className="grid max-w-md grid-cols-1 gap-3 sm:grid-cols-2">
              {number('min', 'Minimum custom amount (€)', String(CHARITY_DEFAULTS.min_cents / 100))}
              {number('max', 'Maximum custom amount (€)', String(CHARITY_DEFAULTS.max_cents / 100))}
            </div>
            <p className={HINT}>With other amounts on, every preset must sit between the minimum and maximum.</p>
          </div>

          <div className="grid max-w-md grid-cols-1 gap-3 sm:grid-cols-2">
            {number('match_multiplier', 'Match multiplier', String(CHARITY_DEFAULTS.match_multiplier), { min: 1, max: 5, step: 0.5, hint: '1 = no match. 2 = every euro doubled.' })}
            {number('goal', 'Goal (€)', 'No goal', { hint: 'Blank = no goal bar.' })}
          </div>
          {text('match_label', 'Match label', CHARITY_DEFAULTS.match_label)}

          <div className="space-y-2">
            {check('show_total', 'Show the running total on the page')}
            {check('include_entries', 'Count paid event entries toward the total')}
          </div>
          {text('consent_label', 'Consent checkbox label', 'Blank = the default organisation line')}
          {text('video_url', 'Video beside the event summary (YouTube or Instagram link)', 'https://youtu.be/… (blank = no video)')}
          <div className="space-y-2">
            <label htmlFor="charity-video-file" className="block text-sm font-medium text-un1t-text green:text-[15px] green:font-semibold">Or upload a video file</label>
            {!eventId ? (
              <p className={HINT}>Save the event first. You can upload a video once it exists.</p>
            ) : values.video_file_url ? (
              <div className="flex flex-wrap items-center gap-3">
                <video src={values.video_file_url} controls preload="metadata" className="h-24 max-w-full rounded-lg bg-un1t-control" />
                <Button variant="ghost" size="sm" onClick={() => onChange('video_file_url', '')}>Remove video</Button>
              </div>
            ) : (
              <input
                id="charity-video-file"
                type="file"
                accept="video/mp4,video/webm,video/quicktime"
                disabled={videoBusy}
                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; pickVideo(f) }}
                className="block w-full min-w-0 text-sm text-un1t-subtle max-md:min-h-[44px]"
              />
            )}
            {videoBusy && <p role="status" className={HINT}>Uploading{videoPct != null ? ` ${videoPct}%` : '…'}</p>}
            {videoErr && <UploadError>{videoErr}</UploadError>}
            <p className={HINT}>MP4, WebM or MOV up to 200MB, compressed in the browser where possible. When both a link and a file are set, the file is what plays; the hero image is its poster.</p>
          </div>

          <div className={`space-y-4 ${RULE}`}>
            <SubHeading title="Thank-you screen">Shown after a donation is paid. {tagHint}</SubHeading>
            {text('thank_you_title', 'Thank-you title', CHARITY_DEFAULTS.thank_you_title)}
            {text('thank_you_body', 'Thank-you body (matched)', CHARITY_DEFAULTS.thank_you_body, { rows: 3 })}
            {text('thank_you_body_unmatched', 'Thank-you body (no match)', CHARITY_DEFAULTS.thank_you_body_unmatched, { rows: 3 })}
          </div>

          <div className="border-t border-un1t-border pt-4">
            <EventEmailFields
              title="Donation receipt"
              description="Emailed to the donor once their donation is paid."
              subject={values.receipt_subject}
              onSubject={(v) => onChange('receipt_subject', v)}
              subjectPlaceholder={CHARITY_DEFAULTS.receipt_subject}
              intro={values.receipt_intro}
              onIntro={(v) => onChange('receipt_intro', v)}
              introPlaceholder="Optional note above the receipt"
              showTemplate={false}
              extraTags={['{{charity}}', '{{amount}}', '{{matched}}', '{{brand}}', '{{first_name}}']}
            />
          </div>
        </div>
      )}
    </FormSection>
  )
}
