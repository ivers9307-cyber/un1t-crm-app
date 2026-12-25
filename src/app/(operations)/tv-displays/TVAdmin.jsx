'use client'

// TV.1 — TV admin UI.
//
// Each TV row shows:
//   - Label, URL (with copy button — paste into UC Cast Pro's
//     Web URL setting once when registering the cast)
//   - What's currently displayed
//   - Buttons: Push image (upload OR URL), Clear (back to idle),
//     Delete (remove the TV from the location)
//
// MEMBERWRITESWEEP.1f — every read and write goes through the session
// routes /api/admin/tv-displays* and /api/admin/tv-templates*
// (src/lib/tv-admin-client.js): tv_displays permission (web or mobile) at
// the TV's studio, pushes validated and stamped on the server. Until then
// this page wrote tv_displays / tv_content / tv_templates straight from
// the browser Supabase client under nothing but the membership policy;
// mig 685 closes the tables to client sessions. The /tv/cast page reads
// via the service role through /api/public/tv*; this page never needs
// that public path.

import { useState, useCallback } from 'react'
import { useRefetchOnVisible } from './TvSchedule'
import { tvRequest, tvAdminPaths, withTvContent } from '@/lib/tv-admin-client'
import { Tv } from 'lucide-react'
import { Button, EmptyState, PageHeader } from '@/components/ui'
import NoteStrip from '@/components/NoteStrip'
import { LIST } from '@/components/requests/row-styles'
import TVCard from './TVCard'
import TemplatesSection from './TemplatesSection'
import RegisterTVModal from './RegisterTVModal'

export default function TVAdmin({ initialDisplays, initialTemplates, locationId, timeZone, displaysUnread = false, templatesUnread = false, scheduledUnread = false }) {
  const [displays, setDisplays] = useState(initialDisplays)
  const [templates, setTemplates] = useState(initialTemplates || [])
  const [registerOpen, setRegisterOpen] = useState(false)
  const [error, setError] = useState(null)
  // What the page itself could not read, until a refresh brings it: an empty
  // list then means "not known", never "none".
  const [tvsUnread, setTvsUnread] = useState(displaysUnread)
  const [tplUnread, setTplUnread] = useState(templatesUnread)
  const [todayUnread, setTodayUnread] = useState(scheduledUnread)

  // A list we could not read keeps what is on screen and says why: an empty
  // list would read as "no TVs".
  const refresh = useCallback(async () => {
    const r = await tvRequest(tvAdminPaths.displays(locationId))
    if (!r.ok) { setError(r.error); return }
    setDisplays(withTvContent(r.data))
    setTvsUnread(false)
    setTodayUnread(false)
  }, [locationId])

  // TVDATE.1 — re-read the list when the window comes back (each card does
  // the same for its schedule), throttled to once per 30 s.
  useRefetchOnVisible(refresh)

  const refreshTemplates = useCallback(async () => {
    const r = await tvRequest(tvAdminPaths.templates(locationId))
    if (!r.ok) { setError(r.error); return }
    setTemplates(r.data || [])
    setTplUnread(false)
  }, [locationId])

  return (
    <div className="max-w-6xl px-4 py-5 md:px-8">
      <PageHeader
        title="TV displays"
        context="Each TV gets a unique URL. Paste it into UC Cast Pro&rsquo;s &ldquo;Web URL&rdquo; content source. The cast will render whatever the CRM serves at that URL."
        action={<Button className="max-md:h-11" onClick={() => setRegisterOpen(true)}>Register TV</Button>}
      />

      {error && <NoteStrip className="mb-4">{error}</NoteStrip>}
      {todayUnread && !tvsUnread && (
        <NoteStrip tone="apricot" className="mb-4">We couldn&rsquo;t check for images scheduled for today, so a TV may be showing one that isn&rsquo;t listed here.</NoteStrip>
      )}

      {tvsUnread ? (
        <NoteStrip>
          <p>We couldn&rsquo;t load the TVs.</p>
          <Button variant="secondary" size="sm" className="mt-2 max-md:h-11" onClick={() => { setError(null); refresh() }}>Try again</Button>
        </NoteStrip>
      ) : displays.length === 0 ? (
        <EmptyState
          icon={<Tv className="h-6 w-6" />}
          title="No TVs registered yet"
          description="Press Register TV to add one and get a URL for UC Cast Pro."
        />
      ) : (
        <ul className={LIST}>
          {displays.map(d => (
            <TVCard
              key={d.id}
              display={d}
              templates={templates}
              templatesUnread={tplUnread}
              timeZone={timeZone}
              onError={setError}
              onChange={refresh}
            />
          ))}
        </ul>
      )}

      {/* TV-TEMPLATE.1 — reusable base-image templates. */}
      <TemplatesSection
        templates={templates}
        unread={tplUnread}
        locationId={locationId}
        onError={setError}
        onChange={refreshTemplates}
      />

      {registerOpen && (
        <RegisterTVModal
          onClose={() => setRegisterOpen(false)}
          onCreate={async (label) => {
            setError(null)
            const r = await tvRequest(tvAdminPaths.register(), { method: 'POST', body: { location_id: locationId, label } })
            if (!r.ok) return r.error
            await refresh()
            setRegisterOpen(false)
          }}
        />
      )}
    </div>
  )
}
