// MCPWRITES.2 — /communications/email-images/upload?studio=<id>: where a
// person adds pictures to a studio's email image library. An agent cannot
// carry a file (its connector passes text only), so request_email_image_upload
// hands the person this link and they drop the file here from a Mac or phone.
//
// Signed in only, and on NO public allowlist: a signed-out visitor goes
// through /login and comes back. It sits under /communications, whose layout
// gates the segment. No token: the page judges the session, at the studio in
// the query. A studio the person does not belong to, a malformed id and a
// missing one are the same plain refusal.
//
// Server component: the client uploader gets only plain strings.

import Link from 'next/link'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/auth'
import { uuidLike } from '@/lib/schemas'
import { Card } from '@/components/ui'
import { canUploadEmailImagesAt, emailImageUploadHref } from '@/lib/email-image-upload'
import EmailImageUploader from './EmailImageUploader'

export const dynamic = 'force-dynamic'

function Shell({ children }) {
  return (
    <div className="max-w-2xl mx-auto py-8 px-4">
      <h1 className="text-2xl font-bold text-un1t-text mb-4">Add pictures for email</h1>
      <Card className="p-6 space-y-4">{children}</Card>
    </div>
  )
}

export default async function EmailImageUploadPage({ searchParams }) {
  const { studio } = (await searchParams) || {}
  const studioId = typeof studio === 'string' && uuidLike.safeParse(studio).success ? studio : null
  const user = await getCurrentUser()
  if (!user) {
    const back = studioId ? emailImageUploadHref(studioId) : '/communications'
    redirect(`/login?redirect=${encodeURIComponent(back)}`)
  }

  const location = studioId ? (user.locations || []).find((l) => l.id === studioId) : null
  if (!location) {
    return (
      <Shell>
        <p className="text-un1t-text">This link does not name a studio you work at. Ask for a new upload link.</p>
        <Link href="/communications" className="text-sm underline text-un1t-text">Go to communications</Link>
      </Shell>
    )
  }
  if (!canUploadEmailImagesAt(user, location.id)) {
    return (
      <Shell>
        <p className="text-un1t-text">
          Adding pictures at {location.name} needs the Email and Landing Page permissions there. Ask an admin to switch them on for you.
        </p>
        <Link href="/communications" className="text-sm underline text-un1t-text">Go to communications</Link>
      </Shell>
    )
  }

  return (
    <Shell>
      <p className="text-un1t-text">
        Pictures you add here go into the picture library for <strong>{location.name}</strong>, where they can be used in emails.
        Nothing is sent from this page.
      </p>
      <EmailImageUploader locationId={location.id} />
    </Shell>
  )
}
