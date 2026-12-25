// The email editor's buttons: which show depends on where the campaign is in
// its life. Every handler belongs to CampaignEditor.
import { Save, Send, Users, Mail, Loader2, CheckCircle2, Calendar, X, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui'

const PHONE = 'max-md:min-h-[44px]'
const LINE = 'inline-flex items-center gap-1.5 text-sm text-un1t-subtle'

function DeleteButton({ onClick, title }) {
  return (
    <Button
      variant="ghost" size="icon" icon={Trash2} onClick={onClick} data-testid="campaign-delete" title={title} aria-label={title}
      className="!text-un1t-danger max-md:h-11 max-md:w-11"
    />
  )
}

export default function EditorActions({
  audienceCount, audienceState, contentEditable, handleSave, saving, savedAt, setTestOpen, campaignStatus, setScheduleOpen,
  sending, subject, handleSend, handleDelete, handleCancel, campaign, progress,
}) {
  return (
    <div className="flex flex-wrap items-center gap-2 lg:justify-end">
      {audienceState === 'error' ? (
        <span className="mr-2 inline-flex items-center gap-1.5 text-sm text-un1t-danger"><Users size={14} aria-hidden="true" />Recipients not counted</span>
      ) : audienceCount !== null && (
        <span className={`${LINE} mr-2 tabular-nums`}><Users size={14} aria-hidden="true" />{audienceCount.toLocaleString()} recipients</span>
      )}
      {contentEditable && (
        <Button variant="secondary" size="sm" className={PHONE} icon={Save} onClick={handleSave} disabled={saving}>
          {saving ? 'Saving...' : 'Save'}
        </Button>
      )}
      {/* CAMPAIGN.2 — visible save confirmation. */}
      {savedAt && !saving && (
        <span role="status" className="inline-flex items-center gap-1 text-sm text-tone-mint-ink">
          <CheckCircle2 size={14} aria-hidden="true" />
          Saved {savedAt.toLocaleTimeString('en-IE', { hour: '2-digit', minute: '2-digit' })}
        </span>
      )}
      <Button
        variant="secondary" size="sm" className={PHONE} icon={Mail} onClick={() => setTestOpen((v) => !v)}
        title="Send a test copy to your inbox before broadcasting"
      >
        Send test
      </Button>
      {/* CAMPAIGN.13 — status-aware action buttons. */}
      {campaignStatus === 'draft' && (
        <>
          <Button
            variant="secondary" size="sm" className={PHONE} icon={Calendar} onClick={() => setScheduleOpen((v) => !v)}
            disabled={sending || !subject} title="Send at a later date and time"
          >
            Schedule
          </Button>
          <Button size="sm" className={PHONE} icon={Send} onClick={handleSend} disabled={sending || !subject}>
            {sending ? 'Queueing…' : 'Send Campaign'}
          </Button>
          <DeleteButton onClick={handleDelete} title="Delete this draft" />
        </>
      )}
      {campaignStatus === 'scheduled' && (
        <>
          <span className={LINE}>
            <Calendar size={14} aria-hidden="true" />
            Scheduled {campaign?.scheduled_at ? new Date(campaign.scheduled_at).toLocaleString('en-IE') : ''}
          </span>
          <Button variant="secondary" size="sm" className={PHONE} icon={X} onClick={handleCancel}>Unschedule</Button>
          <DeleteButton onClick={handleDelete} title="Delete this campaign" />
        </>
      )}
      {['queued', 'sending'].includes(campaignStatus) && (
        <>
          <span className={LINE}>
            <Loader2 size={14} className="animate-spin" aria-hidden="true" />
            {progress.cancel_requested_at
              ? 'Cancelling…'
              : (campaignStatus === 'queued'
                  ? 'Queued — sending will start within 60s'
                  : `Sending ${progress.total_sent.toLocaleString()} / ${progress.total_recipients.toLocaleString()}`)}
          </span>
          <Button variant="secondary" size="sm" className={`${PHONE} !text-un1t-danger`} icon={X} onClick={handleCancel} disabled={!!progress.cancel_requested_at}>
            Cancel
          </Button>
        </>
      )}
      {['sent', 'cancelled'].includes(campaignStatus) && (
        <span className={LINE}>
          {campaignStatus === 'sent'
            ? `Sent ${progress.total_sent.toLocaleString()} / ${progress.total_recipients.toLocaleString()}`
            : 'Cancelled'}
        </span>
      )}
    </div>
  )
}
