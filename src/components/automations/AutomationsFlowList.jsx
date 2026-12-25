// "Your automations" — the custom flow list on the /automations home.
// Lifted from the retired /communications/sequences list page; rows link
// to the re-homed editor at /automations/[id]. Server component; the
// action buttons it renders are client components.
import Link from 'next/link'
import { Zap } from 'lucide-react'
import { EmptyState, buttonClasses } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import SequenceTemplatePicker from '@/components/SequenceTemplatePicker'
import NewSequenceButton from '@/components/sequences/NewSequenceButton'
import CloneSequenceButton from '@/components/CloneSequenceButton'
import DeleteSequenceButton from '@/components/sequences/DeleteSequenceButton'
import { StateTag } from './on-off'

const triggerLabels = {
  manual: 'Manual enrolment', audience_match: 'Everyone who matches an audience', achievement_unlocked: 'Achievement unlocked', booking_created: 'Booking created', first_booking: 'First booking',
  status_change: 'Status change', pipeline_stage_change: 'Pipeline stage change',
  membership_state_change: 'Membership state change', contact_created: 'New lead created',
  un1t_account_created: 'New un1t.online account',
  un1t_paid_trial_purchased: '€39 trial bought',
  paid_trial_checkout_purchased: '€39 trial bought (checkout)',
  paid_trial_checkout_abandoned: '€39 trial checkout not paid',
  event_reminder: 'Event reminder', tag_added: 'Tag added',
  segment_added: 'Segment entered', segment_removed: 'Segment exited',
  race_registered: 'Race registered', race_finished: 'Race finished',
  order_completed: 'Order completed', order_failed: 'Order failed', order_abandoned: 'Order abandoned',
  anniversary: 'Anniversary', inactivity: 'Inactivity', webhook: 'Webhook (inbound)',
}

// C123 GATES-4 (b) — `canClone` is the clone route's rule at the listed
// studio (canCloneSequenceAt, computed by the page): the list opens on email
// OR whatsapp, and /clone needs email, so a WhatsApp-only builder saw a
// Clone button that always refused.
export default function AutomationsFlowList({ sequences, loadFailed = false, canClone = false }) {
  const countUnread = (sequences || []).some((s) => s.enrolled_count === null)
  return (
    <section aria-labelledby="your-automations">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-[1_1_260px]">
          <h2 id="your-automations" className="text-lg font-bold text-un1t-text">Your automations</h2>
          <p className="text-sm text-un1t-subtle">Flows you build from steps and yes/no paths, started by an event.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 max-md:w-full max-md:[&>*]:flex-auto">
          <Link href="/automations/templates" className={buttonClasses({ variant: 'secondary', className: 'max-md:h-11' })}>
            Browse recipes
          </Link>
          <SequenceTemplatePicker />
          <NewSequenceButton />
        </div>
      </div>

      {countUnread && (
        <NoteStrip tone="apricot" className="mb-3">The number of people enrolled couldn&apos;t be counted, so it is not shown. Reload to try again.</NoteStrip>
      )}

      {loadFailed ? (
        // SEQCOUNTERS.1 — a failed read is not an empty list: no "No
        // automations yet", and no Build button over a list that may exist.
        <NoteStrip>Couldn&apos;t load your automations. Reload to try again.</NoteStrip>
      ) : (!sequences || sequences.length === 0) ? (
        <EmptyState
          icon={<Zap size={24} />}
          title="No automations yet"
          description="Build a flow that starts on a booking, a new lead, a stage change or a tag."
          action={<NewSequenceButton label="Build an automation" />}
        />
      ) : (
        <ul className="divide-y divide-un1t-border border-y border-un1t-border">
          {sequences.map(seq => {
            const steps = seq.sequence_steps?.length || 0
            return (
              <li key={seq.id} className="flex flex-wrap items-center gap-x-6 gap-y-1 py-2">
                <Link href={`/automations/${seq.id}`} className="group block min-h-[44px] min-w-0 flex-[1_1_280px] rounded-lg py-1.5">
                  <span className="block break-words text-[15px] font-semibold text-un1t-text group-hover:underline">{seq.name}</span>
                  <span className="block text-sm text-un1t-subtle">
                    {triggerLabels[seq.trigger_type] || seq.trigger_type} · {steps ? `${steps} step${steps !== 1 ? 's' : ''}` : 'no published steps'}
                    {/* SEQCOUNTERS.1 — counted by the page from sequence_enrollments. */}
                    {seq.enrolled_count > 0 && <> · <span className="tabular-nums">{`${seq.enrolled_count} enrolled`}</span></>}
                  </span>
                </Link>
                <div className="flex items-center gap-1 max-md:w-full">
                  <span className="max-md:mr-auto md:mr-3"><StateTag status={seq.status} /></span>
                  {canClone && <CloneSequenceButton sequenceId={seq.id} sequenceName={seq.name} />}
                  <DeleteSequenceButton sequenceId={seq.id} sequenceName={seq.name} />
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
