// Who gets the email: the count, saved segments and the filter builder.
import { Users } from 'lucide-react'
import AudienceBuilder from '../AudienceBuilder'
import SavedSegmentChips from '../communications/SavedSegmentChips'
import { AUDIENCE_PRESETS } from '@/lib/audience-presets'

// FILTER-P1.6 — what the send path ACTUALLY gates on, per
// buildAudienceQueryAsync (src/lib/postmark.js): the campaign's location, the
// per-location consent flag for the stream, email_status not in
// (bounced, complained), and — marketing only — no inactivity suppression
// (email_suppressed_at, mig 395). The old banner claimed a ClassPass
// exclusion that exists NOWHERE in the send path, and a "valid email" check
// that is vacuous because contacts.email is NOT NULL.
const AUDIENCE_GATES = {
  marketing: "this location's marketing opt-in, no hard bounce or spam complaint, and no inactivity suppression.",
  utility: "this location's transactional opt-in, and no hard bounce or spam complaint.",
}

export default function AudienceTab({
  emailType, audienceState, audienceCount, audienceError, savedSegments, appliedSegmentId, applySegment, clearSegment,
  audienceFilter, editAudienceFilter, locationId, locationTimeZone,
}) {
  const isError = audienceState === 'error'
  const isLoading = audienceState === 'loading'
  const showCount = audienceState === 'ready' && audienceCount !== null
  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h2 className="text-lg font-bold text-un1t-text">Who gets it?</h2>
        <p className="mt-1 text-sm text-un1t-subtle">
          Define who receives this campaign.{' '}
          {emailType === 'utility'
            ? 'Utility (transactional) send — reaches contacts who have not opted out of transactional email; the marketing opt-out is ignored. Set the type in Settings.'
            : 'Only contacts who have opted in to email marketing will be included.'}
        </p>
      </div>

      {/* CAMPAIGN.5 — four distinct states, so the number is never a guess. */}
      <div className={`flex items-start gap-3 rounded-xl p-4 green:rounded-[16px] ${isError ? 'bg-tone-rose text-tone-rose-ink' : 'bg-tone-mint text-tone-mint-ink'}`}>
        <Users size={20} className="mt-1.5 shrink-0" aria-hidden="true" />
        <div className="min-w-0" role={isError ? 'alert' : undefined}>
          <div data-testid="audience-count" className="text-2xl font-bold tabular-nums">
            {showCount ? audienceCount.toLocaleString() : isLoading ? 'Computing…' : '—'}
          </div>
          <div className="text-sm">
            {showCount
              ? `contact${audienceCount === 1 ? '' : 's'} will receive this campaign — already filtered for ${AUDIENCE_GATES[emailType === 'utility' ? 'utility' : 'marketing']}`
              : isError
                ? `Couldn't compute recipient count: ${audienceError || 'unknown error'}`
                : isLoading
                  ? 'Counting matching contacts…'
                  : 'Save the campaign to compute the recipient count.'}
          </div>
        </div>
      </div>

      {/* EDITORRESEND.1 — saved segments and presets, as in the send page. */}
      <SavedSegmentChips segments={savedSegments} appliedSegmentId={appliedSegmentId} onApply={applySegment} onClear={clearSegment} />
      <AudienceBuilder
        filter={audienceFilter}
        // FILTER-P1.6 — setState only: CampaignEditor's debounced effect owns
        // the count. FILTER-C.3 — no seeded starting row: `Stage = member`
        // looked chosen and silently kept every lead out.
        onChange={editAudienceFilter}
        presets={AUDIENCE_PRESETS}
        audienceCount={audienceCount}
        locationId={locationId}
        timeZone={locationTimeZone}
      />
    </div>
  )
}
