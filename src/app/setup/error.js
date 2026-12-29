'use client'
import { Button } from '@/components/ui'

export default function SetupError({ reset }) {
  return (
    <div className="py-10">
      <h1 className="text-2xl font-bold text-un1t-text">Your setup did not load</h1>
      <p className="mb-5 mt-2 text-base text-un1t-subtle">Nothing you did is lost. Check your connection and try again.</p>
      <Button size="lg" onClick={() => reset()}>Try again</Button>
    </div>
  )
}
