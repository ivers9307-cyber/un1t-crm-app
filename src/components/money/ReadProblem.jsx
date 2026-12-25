'use client'
// A list or a figure that could not be read: what is missing, why, and a way
// to ask again. Never drawn as 0 or as an empty list.
import { AlertTriangle } from 'lucide-react'
import { Button, EmptyState } from '@/components/ui'

export default function ReadProblem({ title, children, onRetry, busy = false }) {
  return (
    <div role="alert">
      <EmptyState
        tone="rose"
        icon={<AlertTriangle size={24} aria-hidden="true" />}
        title={title}
        description={children}
        action={onRetry && <Button variant="secondary" className="max-md:min-h-[44px]" onClick={onRetry} loading={busy}>Try again</Button>}
      />
    </div>
  )
}
