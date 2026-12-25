// The two trays under the email editor's buttons: pick a send time, and send a
// test copy. Every handler belongs to CampaignEditor.
import { Send, CheckCircle2, AlertCircle, Calendar } from 'lucide-react'
import { Button } from '@/components/ui'
import { INPUT } from '@/components/field-classes'

const TRAY = 'mb-4 rounded-xl border border-un1t-border bg-un1t-surface p-4 green:rounded-[16px] green:border-0'
const LABEL = 'mb-1 block text-sm font-medium text-un1t-text'
const PHONE = 'max-md:min-h-[44px]'

export function ScheduleTray({ scheduleAt, setScheduleAt, handleSchedule, sending, setScheduleOpen }) {
  return (
    <div className={`${TRAY} flex flex-wrap items-end gap-3`}>
      <label className="block max-sm:w-full">
        <span className={LABEL}>Send at</span>
        <input type="datetime-local" value={scheduleAt} onChange={(e) => setScheduleAt(e.target.value)} className={`${INPUT} max-sm:w-full`} />
      </label>
      <Button className={PHONE} icon={Calendar} loading={sending} onClick={handleSchedule} disabled={!scheduleAt}>
        {sending ? 'Scheduling…' : 'Schedule'}
      </Button>
      <Button variant="ghost" className={PHONE} onClick={() => setScheduleOpen(false)}>Cancel</Button>
    </div>
  )
}

export function TestTray({ testEmail, setTestEmail, handleSendTest, testStatus }) {
  const sending = testStatus.kind === 'sending'
  return (
    <div className={TRAY}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-0 flex-[1_1_260px] md:max-w-md">
          <span className={LABEL}>Send a test copy to</span>
          <input
            type="email"
            value={testEmail}
            onChange={(e) => setTestEmail(e.target.value)}
            placeholder="your@email.com (defaults to your account email)"
            className={`${INPUT} w-full`}
          />
        </label>
        <Button className={PHONE} icon={Send} loading={sending} onClick={handleSendTest}>{sending ? 'Sending…' : 'Send'}</Button>
      </div>
      {testStatus.kind === 'sent' && (
        <p role="status" className="mt-2 flex items-start gap-1.5 text-sm text-tone-mint-ink">
          <CheckCircle2 size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> {testStatus.msg}
        </p>
      )}
      {testStatus.kind === 'error' && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-sm text-un1t-danger">
          <AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden="true" /> {testStatus.msg}
        </p>
      )}
    </div>
  )
}
