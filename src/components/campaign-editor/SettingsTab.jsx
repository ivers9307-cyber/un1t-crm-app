// How the email goes out: subject, subject test, type, resend, and who it is
// from. Every value belongs to CampaignEditor.
import { Field } from '@/components/ui'
import FormSection from '@/components/FormSection'
import { INPUT, chipClasses } from '@/components/field-classes'
import CopyAssist from '../communications/CopyAssist'
import ResendSettings from '../communications/ResendSettings'
import { MERGE_TAG_REFERENCE } from '@/lib/merge-tags'

const WIDE = `${INPUT} w-full`

export default function SettingsTab({
  subject, setSubject, locationId, stashUnlayerToState, abEnabled, setAbEnabled, abSubjectB, setAbSubjectB,
  abTestPct, setAbTestPct, abWaitHours, setAbWaitHours, emailType, setEmailType, resend, setResend,
  previewText, setPreviewText, fromName, setFromName, brand, fromEmail, setFromEmail, replyTo, setReplyTo,
}) {
  return (
    <div className="max-w-2xl space-y-5">
      <FormSection title="Email type">
        <div className="flex flex-wrap gap-2">
          <button type="button" aria-pressed={emailType === 'marketing'} onClick={() => setEmailType('marketing')} className={chipClasses(emailType === 'marketing')}>Marketing</button>
          <button type="button" aria-pressed={emailType === 'utility'} onClick={() => setEmailType('utility')} className={chipClasses(emailType === 'utility')}>Utility</button>
        </div>
        {emailType === 'utility' && (
          <p className="text-sm text-tone-apricot-ink">
            Booking/transactional only — ignores marketing opt-out and never resends. Using this for marketing breaches consent.
          </p>
        )}
        {/* EDITORRESEND.1 — resend to non-openers, marketing only. */}
        {emailType === 'marketing' && (
          <div className="border-t border-un1t-border pt-4">
            <ResendSettings value={resend} onChange={setResend} originalSubject={subject} />
          </div>
        )}
      </FormSection>

      <FormSection title="Who it is from">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id="campaign-from-name" label="From Name">
            {(p) => <input {...p} type="text" value={fromName} onChange={e => setFromName(e.target.value)} placeholder={brand || 'Sender name'} className={WIDE} />}
          </Field>
          <div>
            <label htmlFor="campaign-from-address" className="mb-1 block text-sm font-medium text-un1t-text green:mb-1.5 green:text-[15px] green:font-semibold">From address</label>
            <input
              id="campaign-from-address"
              type="email"
              value={fromEmail}
              onChange={e => setFromEmail(e.target.value)}
              placeholder="e.g. hello@yourstudio.com"
              aria-describedby="campaign-from-address-note"
              className={WIDE}
            />
          </div>
        </div>
        <p id="campaign-from-address-note" className="text-sm text-un1t-subtle" data-testid="campaign-from-address-note">
          Must be on your verified sending domain (Settings → Email domain); otherwise mail sends from the platform address with your From name.
        </p>
        <Field id="campaign-reply-to" label="Reply-To Email">
          {(p) => <input {...p} type="email" value={replyTo} onChange={e => setReplyTo(e.target.value)} placeholder="The studio's own address if left empty" className={WIDE} />}
        </Field>
      </FormSection>

      <FormSection title="Subject">
        <div>
          <Field id="campaign-subject" label="Subject Line" required>
            {(p) => <input {...p} type="text" value={subject} onChange={e => setSubject(e.target.value)} placeholder="Your subject line — use {{first_name}} for personalisation" className={WIDE} />}
          </Field>
          {/* GAPS-P8 — suggestions only. Nothing is applied until the operator
              clicks Use; body variants copy to the clipboard rather than
              overwrite the Unlayer design. */}
          <CopyAssist
            className="mt-2"
            locationId={locationId}
            subject={subject}
            getBody={async () => (await stashUnlayerToState()).html || ''}
            onUseSubject={setSubject}
          />
        </div>
        <Field id="campaign-preview-text" label="Preview Text">
          {(p) => <input {...p} type="text" value={previewText} onChange={e => setPreviewText(e.target.value)} placeholder="Short text shown in inbox preview (optional)" className={WIDE} />}
        </Field>

        {/* CAMPAIGN-AB — optional subject-line A/B test. The send cron mails
            variant A/B to a small slice, waits, then sends everyone else the
            better-opening subject. */}
        <div className="space-y-3 border-t border-un1t-border pt-4">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-un1t-text max-md:min-h-[44px]">
            <input type="checkbox" checked={abEnabled} onChange={e => setAbEnabled(e.target.checked)} className="h-4 w-4 accent-un1t-accent" />
            A/B test the subject line
          </label>
          {abEnabled ? (
            <>
              <p className="text-sm text-un1t-subtle">
                A test slice gets subject A (above) or subject B; after the wait,
                the rest of the audience automatically gets whichever subject was
                opened more. Ties go to subject A.
              </p>
              <Field id="campaign-subject-b" label="Subject B" required>
                {(p) => <input {...p} type="text" value={abSubjectB} onChange={e => setAbSubjectB(e.target.value)} placeholder="The alternative subject line to test" className={WIDE} />}
              </Field>
              {!abSubjectB.trim() && (
                <p className="text-sm text-tone-apricot-ink">Leave this empty and the campaign sends without a test.</p>
              )}
              <div className="grid gap-4 sm:grid-cols-2">
                <Field id="campaign-ab-pct" label="Test slice (% of audience)" hint="5–50%, split half A / half B">
                  {(p) => <input {...p} type="number" min={5} max={50} value={abTestPct} onChange={e => setAbTestPct(e.target.value)} className={WIDE} />}
                </Field>
                <Field id="campaign-ab-wait" label="Wait before deciding (hours)" hint="1–24h after the slice finishes">
                  {(p) => <input {...p} type="number" min={1} max={24} value={abWaitHours} onChange={e => setAbWaitHours(e.target.value)} className={WIDE} />}
                </Field>
              </div>
            </>
          ) : (
            <p className="text-sm text-un1t-subtle">
              Send two subject lines to a small test slice and let the rest of the
              audience get the one that performs better.
            </p>
          )}
        </div>
      </FormSection>

      <FormSection title="Merge tags" hint="Use these in your subject line or email body for personalisation:">
        <dl className="divide-y divide-un1t-border border-y border-un1t-border text-sm">
          {MERGE_TAG_REFERENCE.map(([tag, desc]) => (
            <div key={tag} className="flex flex-wrap items-baseline gap-x-3 py-2">
              <dt className="min-w-0 break-all sm:w-52 sm:shrink-0"><code className="text-un1t-text">{tag}</code></dt>
              <dd className="min-w-0 text-un1t-subtle">{desc}</dd>
            </div>
          ))}
        </dl>
      </FormSection>
    </div>
  )
}
