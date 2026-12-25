'use client'

// HOST-METRICS.1 — Postmark backfill for host_campaign_sends (mig 590
// delivered/opened/clicked/bounced/unsubscribed columns). Preview (dry run)
// first; "Run backfill" only appears once a preview has come back, and asks
// before writing.
import { useState } from 'react'
import NoteStrip from '@/components/NoteStrip'
import { useAsk } from '@/components/use-ask'
import { send, problem } from './requests'
import { ACTIONS, CardButton, Note } from './parts'

export default function CampaignBackfill({ hostId }) {
  const [backfill, setBackfill] = useState({ running: false, result: null, error: null })
  const [ask, askDialog] = useAsk()

  const post = (dry) => send(`/api/hosts/${hostId}/backfill-campaign-events?dry=${dry ? '1' : '0'}`)

  async function preview() {
    if (backfill.running) return
    setBackfill({ running: true, result: null, error: null })
    try {
      setBackfill({ running: false, result: await post(true), error: null })
    } catch (e) {
      setBackfill({ running: false, result: null, error: problem(e, 'A preview changes nothing, so it is safe to press again.') })
    }
  }

  async function run() {
    if (backfill.running) return
    if (!(await ask({
      title: 'Run the backfill for this host?',
      body: "Postmark delivery, open and click events for the last 45 days are folded into this host's campaign reports.",
      confirmLabel: 'Run backfill',
    }))) return
    setBackfill((prev) => ({ ...prev, running: true, error: null }))
    try {
      setBackfill({ running: false, result: await post(false), error: null })
    } catch (e) {
      setBackfill((prev) => ({ ...prev, running: false, error: problem(e, 'Preview again to see what is left. Running it twice does no harm.') }))
    }
  }

  const r = backfill.result
  return (
    <div className="space-y-3 border-t border-un1t-border pt-4">
      <div>
        <h3 className="text-sm font-medium text-un1t-text green:text-[15px]">Campaign outcomes</h3>
        <Note>
          Fold Postmark delivery, open, click, bounce and unsubscribe events for the last 45 days into this host&apos;s email reports. Preview first; the live run is idempotent.
        </Note>
      </div>
      <div className={ACTIONS}>
        <CardButton type="button" loading={backfill.running} onClick={preview}>Backfill Postmark events (preview)</CardButton>
        {r && <CardButton type="button" loading={backfill.running} onClick={run}>Run backfill</CardButton>}
      </div>
      {r && (
        <Note>
          Scanned {r.scanned} · matched {r.matched} · stamped {r.stamped} ·
          {' '}updated {r.updated} · skipped {r.skipped} · errors {r.errors.length}
          {r.dry ? ' (preview)' : ''}
        </Note>
      )}
      {backfill.error && <NoteStrip>{backfill.error}</NoteStrip>}
      {askDialog}
    </div>
  )
}
