'use client'
// A key that is shown once, straight after it was made. Nothing closes this
// but its own button, so a stray click cannot lose the key.
import { useState } from 'react'
import { Check, Copy } from 'lucide-react'
import { Button, Modal } from '@/components/ui'
import { SMALL } from './parts'

/** `values` is [{ label, value }]. */
export default function OneTimeToken({ title, values, onDone, children }) {
  return (
    <Modal
      open
      onClose={onDone}
      dismissable={false}
      title={title}
      footer={<Button type="button" onClick={onDone}>Done, I&apos;ve saved the token</Button>}
    >
      <div className="space-y-4">
        <div className="space-y-2 rounded-lg bg-tone-apricot p-3 text-sm text-tone-apricot-ink">{children}</div>
        {values.map((v) => <CopyBox key={v.label} {...v} />)}
      </div>
    </Modal>
  )
}

function CopyBox({ label, value }) {
  const [state, setState] = useState(null) // 'copied' | 'failed'

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setState('copied')
      setTimeout(() => setState(null), 2000)
    } catch {
      setState('failed')
    }
  }

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-un1t-text">{label}</p>
        <Button type="button" variant="secondary" size="sm" className={SMALL} icon={state === 'copied' ? Check : Copy} onClick={copy}>
          {state === 'copied' ? 'Copied' : 'Copy'}<span className="sr-only"> {label}</span>
        </Button>
      </div>
      <pre className="whitespace-pre-wrap break-all rounded-lg border border-un1t-border bg-un1t-control p-3 text-sm text-un1t-text">{value}</pre>
      {state === 'failed' && <p role="alert" className="mt-1 text-sm text-tone-rose-ink">Could not copy it. Select the text above and copy it yourself.</p>}
    </div>
  )
}
