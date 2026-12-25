// The WhatsApp broadcast's buttons while it can still change. Every handler
// belongs to WABroadcastEditor.
import { Save, Send, Ban, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui'

const PHONE = 'max-md:min-h-[44px]'

export default function BroadcastActions({
  isScheduled, canSignOffHere, needsSignoff, signoff, handleSave, saving, handleSignOff, signingOff,
  handleUnschedule, cancelling, handleSend, sending, templateId,
}) {
  // Review of #2108, Minor 1 — an unsigned blast inside the window is refused:
  // an org admin can sign it off here, as a draft or once scheduled.
  const signOff = canSignOffHere && (
    <Button variant="secondary" size="sm" className={PHONE} icon={ShieldCheck} onClick={handleSignOff} disabled={signingOff} title={signoff.message}>
      {signingOff ? 'Signing off…' : 'Sign off'}
    </Button>
  )
  return (
    <>
      <Button variant="secondary" size="sm" className={PHONE} icon={Save} onClick={handleSave} disabled={saving}>
        {saving ? 'Saving...' : 'Save'}
      </Button>
      {/* A scheduled broadcast is fired by the cron, not this button — offer
          cancel-schedule instead (sendBroadcast would refuse the 'scheduled'
          entry state anyway). */}
      {isScheduled ? (
        <>
          {signOff}
          <Button variant="secondary" size="sm" className={`${PHONE} !text-un1t-danger`} icon={Ban} onClick={handleUnschedule} disabled={cancelling}>
            {cancelling ? 'Cancelling…' : 'Cancel schedule'}
          </Button>
        </>
      ) : needsSignoff ? (
        // WAORGNUMBER.4 — in place of the button: the routes would 403.
        <div className="max-w-sm text-sm">
          <p className="font-medium text-tone-apricot-ink">{signoff.message}</p>
          <p className="text-un1t-subtle">Request sign-off: ask an organisation admin to open this broadcast and press Sign off.</p>
        </div>
      ) : (
        <>
          {signOff}
          <Button size="sm" className={PHONE} icon={Send} onClick={handleSend} disabled={sending || !templateId}>
            {sending ? 'Sending...' : 'Send Broadcast'}
          </Button>
        </>
      )}
    </>
  )
}
