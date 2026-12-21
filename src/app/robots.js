// /robots.txt — EVENTSHARE.1. Says one thing: where this host's sitemap is
// (src/app/sitemap.xml/route.js). It allows everything, which is what having no
// robots.txt already meant: the public pages are meant to be read (a link
// preview fetches the share image under /api/public/, so that is not closed
// here either), and every staff page is behind the sign-in gate whatever a
// crawler is told.
import { headers } from 'next/headers'
import { normalizeHost } from '@/lib/brands'

// Read per request: the sitemap address is on the Host being asked.
export const dynamic = 'force-dynamic'

export default async function robots() {
  const host = normalizeHost((await headers()).get('host'))
  return {
    rules: [{ userAgent: '*', allow: '/' }],
    ...(host ? { sitemap: `https://${host}/sitemap.xml` } : {}),
  }
}
