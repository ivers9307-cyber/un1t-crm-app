'use client'
import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { UserRound } from 'lucide-react'
import { Button } from '@/components/ui'
import { CARD_NOTE } from '../approvals/card-styles'
import { send } from './send'
import { shrinkPhoto } from './photo-shrink'
import { QUIET, WIDE, WideLink } from './parts'

/** `laterHref`: where "Do this later" leads, when that is not the next step. */
export default function PhotoForm({ url, state, nextHref, laterHref = nextHref }) {
  const router = useRouter()
  const input = useRef(null)
  const [picked, setPicked] = useState(null) // { blob, src }
  const [busy, setBusy] = useState(null) // 'reading' | 'saving'
  const [error, setError] = useState(null)
  useEffect(() => () => { if (picked) URL.revokeObjectURL(picked.src) }, [picked])

  async function pick(e) {
    const file = e.target.files?.[0]
    e.target.value = '' // the same photo can be chosen again
    if (!file) return
    setError(null); setBusy('reading')
    const blob = await shrinkPhoto(file)
    setPicked({ blob, src: URL.createObjectURL(blob) })
    setBusy(null)
  }
  async function save() {
    setBusy('saving'); setError(null)
    const body = new FormData()
    body.append('photo', picked.blob, 'photo.jpg')
    const r = await send('/api/me/photo', { method: 'POST', body })
    if (r.error) { setError(r.error); setBusy(null); return }
    router.push(nextHref)
    router.refresh()
  }
  // One that was turned down, or from before they were asked, is not one to carry on with.
  const standing = !!url && !!state && state !== 'again'
  const src = picked?.src || (standing ? url : null)
  return (
    <div>
      <div className="flex justify-center py-4">
        {src
           
          ? <img src={src} alt={picked ? 'The photo you chose' : 'Your photo'} className="h-48 w-48 rounded-full bg-un1t-surface object-cover" />
          : <span className="flex h-48 w-48 items-center justify-center rounded-full bg-un1t-surface text-un1t-muted"><UserRound className="h-20 w-20" aria-hidden="true" /></span>}
      </div>
      {error && <p role="alert" className={`mb-3 ${CARD_NOTE.bad}`}>{error}</p>}
      {/* The phone's own picker offers the camera and the library. */}
      <input ref={input} type="file" accept="image/*" aria-label="Choose a photo" tabIndex={-1} onChange={pick} className="sr-only" />
      <div className="flex flex-col gap-2">
        {picked && <Button size="lg" className={WIDE} loading={busy === 'saving'} disabled={!!busy} onClick={save}>Use this photo</Button>}
        {!picked && standing && <WideLink href={nextHref}>Continue</WideLink>}
        <Button size="lg" variant={src ? 'secondary' : 'primary'} className={WIDE} loading={busy === 'reading'} disabled={!!busy} onClick={() => input.current?.click()}>
          {src ? 'Choose another photo' : 'Take or choose a photo'}
        </Button>
        {!standing && !picked && <Link href={laterHref} className={QUIET}>Do this later</Link>}
      </div>
    </div>
  )
}
