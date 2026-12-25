'use client'
// Drawn by a server page whose read failed, so a broken read is never shown as
// "nothing here". Try again asks the server for the page once more.
import { useRouter } from 'next/navigation'
import { AlertTriangle } from 'lucide-react'
import { Button, EmptyState } from '@/components/ui'

export default function LoadProblem({ title, description = 'Something went wrong on our side. Nothing has been changed.' }) {
  const router = useRouter()
  return (
    <div role="alert">
      <EmptyState
        tone="rose"
        icon={<AlertTriangle size={24} />}
        title={title}
        description={description}
        action={<Button type="button" variant="secondary" onClick={() => router.refresh()}>Try again</Button>}
      />
    </div>
  )
}
