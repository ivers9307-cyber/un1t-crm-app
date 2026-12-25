'use client'
// PRESENT — presenter remote. Prev/Next + arrow/space keys + jump grid.
// Each navigation POSTs /advance {index}; the public viewers follow on their poll.
import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { Button, EmptyState } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { clampIndex } from '@/lib/presentations'

export default function PresenterRemote({ id, title, initialIndex, slides }) {
  const [index, setIndex] = useState(clampIndex(initialIndex, slides.length))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const total = slides.length

  const go = useCallback(async (target) => {
    const next = clampIndex(target, total)
    setIndex(next) // optimistic
    setBusy(true)
    try {
      const r = await fetch(`/api/presentations/${id}/advance`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ index: next }),
      })
      const j = await r.json()
      if (j.success && typeof j.current_index === 'number') setIndex(j.current_index)
      setFailed(!j.success)
    } catch { setFailed(true) /* keep optimistic */ } finally { setBusy(false) }
  }, [id, total])

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); go(index + 1) }
      else if (e.key === 'ArrowLeft' || e.key === 'Backspace' || e.key === 'PageUp') { e.preventDefault(); go(index - 1) }
      else if (e.key === 'Home') { e.preventDefault(); go(0) }
      else if (e.key === 'End') { e.preventDefault(); go(total - 1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [index, total, go])

  if (total === 0) {
    return (
      <EmptyState
        title="This deck has no slides yet"
        description="Add slides on the edit page first."
      />
    )
  }
  const next = slides[index + 1]
  return (
    <div className="mx-auto max-w-5xl space-y-5 px-4 py-5 md:px-8">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h1 className="min-w-0 break-words text-xl font-bold text-un1t-text md:text-2xl">{title}</h1>
        <span className="text-lg font-semibold tabular-nums text-un1t-text">Slide {index + 1} / {total}</span>
      </div>

      {failed && <NoteStrip>That move didn&rsquo;t reach the screens, so they may be on a different slide. Press again to try once more.</NoteStrip>}

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[2fr_1fr]">
        <div className="flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-un1t-border bg-black">
          <img src={slides[index].url} alt={`Slide ${index + 1}, on the screens now`} className="max-h-full max-w-full object-contain" />
        </div>
        <div className="max-sm:w-1/2">
          <div className="flex aspect-video items-center justify-center overflow-hidden rounded-xl border border-un1t-border bg-black">
            {next ? <img src={next.url} alt={`Slide ${index + 2}, next`} className="max-h-full max-w-full object-contain" />
                  : <span className="text-sm text-white">End of deck</span>}
          </div>
          <p className="mt-1.5 text-sm text-un1t-subtle">{next ? 'Next slide' : 'Nothing after this'}</p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 sm:flex sm:justify-center">
        <Button variant="secondary" size="lg" className="min-h-[64px] green:min-h-[64px] green:text-lg sm:min-w-[180px]" disabled={busy || index === 0} onClick={() => go(index - 1)} icon={ChevronLeft}>
          Prev
        </Button>
        <Button size="lg" className="min-h-[64px] green:min-h-[64px] green:text-lg sm:min-w-[220px]" disabled={busy || index >= total - 1} onClick={() => go(index + 1)}>
          Next <ChevronRight className="h-6 w-6" aria-hidden="true" />
        </Button>
      </div>

      <div className="flex flex-wrap gap-2 pt-2">
        {slides.map((s, i) => (
          <button
            key={s.id}
            type="button"
            onClick={() => go(i)}
            aria-label={`Go to slide ${i + 1}`}
            aria-current={i === index ? 'true' : undefined}
            className={`h-14 w-24 overflow-hidden rounded-lg border bg-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-un1t-accent ${i === index ? 'border-un1t-accent ring-2 ring-un1t-accent' : 'border-un1t-border'}`}
          >
            <img src={s.url} alt="" className="h-full w-full object-cover" />
          </button>
        ))}
      </div>
      <p className="text-center text-sm text-un1t-subtle">Use ← → or space to advance. Viewers update within ~1 second.</p>
    </div>
  )
}
